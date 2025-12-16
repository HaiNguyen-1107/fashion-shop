const express = require("express");
const router = express.Router();
const { sql, config } = require("../config/db");
const VNPayUtil = require("../config/vnpay.util");
const QRCode = require("qrcode");

// HÀM LẤY IP CHUẨN CHO VNPAY
// HÀM LẤY IP - SỬA THÀNH IP CỦA BẠN
function getClientIp(req) {
    // DEVELOPMENT: Dùng IP public thật của bạn
    return "1.55.21.3"; // ← ĐÂY LÀ IP PUBLIC CỦA BẠN
}

// Trang checkout
router.get("/", (req, res) => {
    if (!req.session.user) return res.redirect("/login");

    res.render("checkout", {
        title: "Thanh toán",
        user: req.session.user
    });
});

// API tạo đơn hàng
router.post("/create-order", async (req, res) => {
    if (!req.session.user) {
        return res.json({ success: false, message: "Bạn cần đăng nhập!" });
    }

    const userId = req.session.user.UserID;

    // HỖ TRỢ CẢ BuyNow (items) VÀ Cart (cartItems)
    const items = req.body.items || req.body.cartItems;
    const paymentMethod = req.body.paymentMethod;

    if (!items || items.length === 0) {
        return res.json({ success: false, message: "Giỏ hàng rỗng!" });
    }

    try {
        let pool = await sql.connect(config);

        // 🔍 BƯỚC 1: KIỂM TRA STOCK TRƯỚC KHI TẠO ĐƠN
        for (let item of items) {
            const stockCheck = await pool.request()
                .input("variantId", sql.Int, item.variantId)
                .query("SELECT Stock FROM ProductVariants WHERE VariantID = @variantId");

            if (stockCheck.recordset.length === 0) {
                return res.json({
                    success: false,
                    message: `Sản phẩm không tồn tại!`
                });
            }

            const currentStock = stockCheck.recordset[0].Stock;

            if (currentStock < item.quantity) {
                return res.json({
                    success: false,
                    message: `Sản phẩm "${item.name}" (${item.color} - ${item.size}) chỉ còn ${currentStock} sản phẩm trong kho!`
                });
            }
        }

        // Tính tổng tiền
        let subtotal = 0;
        items.forEach(item => {
            subtotal += item.price * item.quantity;
        });

        const shippingFee = 30000;
        const totalAmount = subtotal + shippingFee;

        // 🔥 PHÂN BIỆT LOGIC: VNPAY vs COD
        // VNPay: Tạo đơn tạm, KHÔNG trừ stock (chờ thanh toán thành công)
        // COD: Tạo đơn và trừ stock ngay

        const orderStatus = paymentMethod === "vnpay" ? "Pending Payment" : "Pending";

        // Tạo ORDER
        const orderResult = await pool.request()
            .input("UserID", sql.Int, userId)
            .input("TotalAmount", sql.Money, totalAmount)
            .input("ShippingFee", sql.Money, shippingFee)
            .input("PaymentMethod", sql.NVarChar, paymentMethod)
            .input("Status", sql.NVarChar, orderStatus)
            .query(`
                INSERT INTO Orders (UserID, TotalAmount, ShippingFee, PaymentMethod, Status, CreatedAt)
                OUTPUT INSERTED.OrderID
                VALUES (@UserID, @TotalAmount, @ShippingFee, @PaymentMethod, @Status, GETDATE())
            `);

        const orderId = orderResult.recordset[0].OrderID;

        // INSERT OrderItems
        for (let item of items) {
            await pool.request()
                .input("OrderID", sql.Int, orderId)
                .input("ProductID", sql.Int, item.id)
                .input("VariantID", sql.Int, item.variantId)
                .input("Quantity", sql.Int, item.quantity)
                .input("Price", sql.Money, item.price)
                .input("Subtotal", sql.Money, item.price * item.quantity)
                .input("Color", sql.NVarChar, item.color)
                .input("Size", sql.NVarChar, item.size)
                .query(`
                    INSERT INTO OrderItems (OrderID, ProductID, VariantID, Quantity, Price, Subtotal, Color, Size)
                    VALUES (@OrderID, @ProductID, @VariantID, @Quantity, @Price, @Subtotal, @Color, @Size)
                `);

            // ⚠️ CHỈ TRỪ STOCK NẾU LÀ COD (thanh toán khi nhận hàng)
            // VNPay sẽ trừ stock khi callback về với thanh toán thành công
            if (paymentMethod === "cod") {
                await pool.request()
                    .input("variantId", sql.Int, item.variantId)
                    .input("quantity", sql.Int, item.quantity)
                    .query(`
                        UPDATE ProductVariants 
                        SET Stock = Stock - @quantity,
                            Sold = Sold + @quantity
                        WHERE VariantID = @variantId
                    `);

                console.log(`✅ [COD] Trừ stock ngay: VariantID ${item.variantId}, Quantity: ${item.quantity}`);
            } else {
                console.log(`⏳ [VNPay] Chưa trừ stock: VariantID ${item.variantId}, Quantity: ${item.quantity} (chờ thanh toán)`);
            }
        }

        // Tạo PAYMENT
        const paymentStatus = paymentMethod === "vnpay" ? "Pending" : "Pending";
        await pool.request()
            .input("OrderID", sql.Int, orderId)
            .input("Amount", sql.Money, totalAmount)
            .input("Method", sql.NVarChar, paymentMethod)
            .input("Status", sql.NVarChar, paymentStatus)
            .query(`
                INSERT INTO Payments (OrderID, Amount, Method, Status, CreatedAt)
                VALUES (@OrderID, @Amount, @Method, @Status, GETDATE())
            `);

        // PHÂN BIỆT COD VÀ VNPAY
        if (paymentMethod === "vnpay") {
            // TẠO URL THANH TOÁN VNPAY
            const clientIp = req.headers['x-forwarded-for'] || req.connection.remoteAddress || "127.0.0.1";
            const orderInfo = `Thanh toan don hang #${orderId}`;

            const paymentUrl = VNPayUtil.createPaymentUrl(
                orderId,
                totalAmount,
                orderInfo,
                clientIp
            );

            console.log("✅ VNPay payment URL created for order:", orderId);
            console.log("🔗 Redirecting to QR page...");

            // Trả về URL trang QR thay vì paymentUrl
            return res.json({
                success: true,
                paymentMethod: "vnpay",
                redirectUrl: `/checkout/vnpay-qr/${orderId}`
            });
        } else {
            // COD - Chuyển về trang orders
            console.log("✅ COD order created:", orderId);
            return res.json({
                success: true,
                paymentMethod: "cod",
                redirectUrl: `/profile?tab=orders`
            });
        }

    } catch (err) {
        console.error("CREATE ORDER ERROR:", err);
        return res.json({ success: false, message: "Lỗi server khi tạo đơn hàng!" });
    }
});

// Route hiển thị trang QR code VNPay
router.get("/vnpay-qr/:orderId", async (req, res) => {
    try {
        const orderId = req.params.orderId;
        let pool = await sql.connect(config);

        // Lấy thông tin đơn hàng
        const orderResult = await pool.request()
            .input("orderId", sql.Int, orderId)
            .query(`
                SELECT o.*, p.Status as PaymentStatus 
                FROM Orders o 
                LEFT JOIN Payments p ON o.OrderID = p.OrderID 
                WHERE o.OrderID = @orderId
            `);

        if (orderResult.recordset.length === 0) {
            return res.render("order-failed", {
                user: req.session.user,
                message: "Đơn hàng không tồn tại"
            });
        }

        const order = orderResult.recordset[0];

        // Tạo URL VNPay
        const clientIp = req.headers['x-forwarded-for'] || req.connection.remoteAddress || "127.0.0.1";
        const orderInfo = `Thanh toan don hang #${orderId}`;

        const paymentUrl = VNPayUtil.createPaymentUrl(
            orderId,
            order.TotalAmount,
            orderInfo,
            clientIp
        );

        // Generate QR code từ payment URL
        const qrCodeDataUrl = await QRCode.toDataURL(paymentUrl, {
            width: 300,
            margin: 2,
            color: {
                dark: '#000000',
                light: '#FFFFFF'
            }
        });

        console.log("📱 QR Code generated for order:", orderId);

        // Render trang QR
        res.render("vnpay-qr", {
            user: req.session.user,
            orderId: orderId,
            amount: order.TotalAmount,
            qrCodeDataUrl: qrCodeDataUrl,
            paymentUrl: paymentUrl
        });

    } catch (err) {
        console.error("VNPay QR Error:", err);
        res.render("order-failed", {
            user: req.session.user,
            message: "Lỗi khi tạo mã QR thanh toán"
        });
    }
});

// API check payment status (được gọi từ trang QR)
router.get("/check-payment-status/:orderId", async (req, res) => {
    try {
        const orderId = req.params.orderId;
        let pool = await sql.connect(config);

        const orderResult = await pool.request()
            .input("orderId", sql.Int, orderId)
            .query(`
                SELECT Status 
                FROM Orders 
                WHERE OrderID = @orderId
            `);

        if (orderResult.recordset.length === 0) {
            return res.json({ status: "NotFound" });
        }

        const status = orderResult.recordset[0].Status;
        return res.json({ status: status });

    } catch (err) {
        console.error("Check payment status error:", err);
        return res.json({ status: "Error" });
    }
});

// Trang success sau khi thanh toán
router.get("/order-success", (req, res) => {
    const orderId = req.query.orderId;
    res.render("order-success", {
        user: req.session.user,
        orderId: orderId,
        message: "Thanh toán VNPay thành công!"
    });
});


// VNPay Return URL
router.get("/vnpay_return", async (req, res) => {
    try {
        const params = req.query;
        console.log("=== VNPAY RETURN ===");
        console.log("Params:", params);

        const valid = VNPayUtil.verifyReturn(params);
        console.log("Signature valid:", valid);

        if (!valid) {
            return res.render("order-failed", {
                user: req.session.user,
                message: "Chữ ký không hợp lệ!"
            });
        }

        let orderId = params["vnp_TxnRef"];
        let responseCode = params["vnp_ResponseCode"];
        let transactionStatus = params["vnp_TransactionStatus"];

        let pool = await sql.connect(config);

        // Thanh toán thành công
        if (responseCode === "00" && transactionStatus === "00") {
            // 🎯 TRỪ STOCK KHI THANH TOÁN THÀNH CÔNG
            // Lấy danh sách OrderItems để trừ stock
            const orderItems = await pool.request()
                .input("orderId", sql.Int, orderId)
                .query(`
                    SELECT VariantID, Quantity 
                    FROM OrderItems 
                    WHERE OrderID = @orderId
                `);

            // Trừ stock cho từng variant
            for (let item of orderItems.recordset) {
                await pool.request()
                    .input("variantId", sql.Int, item.VariantID)
                    .input("quantity", sql.Int, item.Quantity)
                    .query(`
                        UPDATE ProductVariants 
                        SET Stock = Stock - @quantity,
                            Sold = Sold + @quantity
                        WHERE VariantID = @variantId
                    `);

                console.log(`✅ [VNPay Success] Trừ stock: VariantID ${item.VariantID}, Quantity: ${item.Quantity}`);
            }

            // Cập nhật trạng thái đơn hàng và thanh toán
            await pool.request()
                .input("orderId", sql.Int, orderId)
                .query(`
                    UPDATE Orders SET Status = 'Completed' WHERE OrderID = @orderId;
                    UPDATE Payments SET Status = 'Paid' WHERE OrderID = @orderId;
                `);

            console.log("✅ Payment SUCCESS for order:", orderId);

            return res.render("order-success", {
                user: req.session.user,
                orderId,
                message: "Thanh toán VNPay thành công!"
            });
        }

        // Thanh toán thất bại
        let errorMessage = "Thanh toán thất bại";
        if (responseCode === "24") {
            errorMessage = "Giao dịch đã bị hủy";
        } else if (responseCode === "09") {
            errorMessage = "Thẻ/Tài khoản chưa đăng ký dịch vụ";
        } else if (responseCode === "10") {
            errorMessage = "Xác thực thông tin thất bại";
        } else if (responseCode === "11") {
            errorMessage = "Tài khoản không đủ số dư";
        }

        // 🗑️ XÓA ĐƠN HÀNG TẠM (vì chưa thanh toán)
        // Xóa theo thứ tự: Payments -> OrderItems -> Orders
        await pool.request()
            .input("orderId", sql.Int, orderId)
            .query(`
                DELETE FROM Payments WHERE OrderID = @orderId;
                DELETE FROM OrderItems WHERE OrderID = @orderId;
                DELETE FROM Orders WHERE OrderID = @orderId;
            `);

        console.log("❌ Payment FAILED - Đơn hàng đã bị xóa:", orderId, "Code:", responseCode);

        res.render("order-failed", {
            user: req.session.user,
            orderId,
            message: errorMessage
        });

    } catch (err) {
        console.error("VNPay Return Error:", err);
        res.render("order-failed", {
            user: req.session.user,
            message: "Lỗi hệ thống: " + err.message
        });
    }
});

// Trang hóa đơn
router.get("/bill/:orderId", async (req, res) => {
    try {
        if (!req.session.user) return res.redirect("/login");

        const orderId = req.params.orderId;
        let pool = await sql.connect(config);

        const orderResult = await pool.request()
            .input("orderId", sql.Int, orderId)
            .query(`
                SELECT o.*, p.Status as PaymentStatus 
                FROM Orders o 
                LEFT JOIN Payments p ON o.OrderID = p.OrderID 
                WHERE o.OrderID = @orderId
            `);

        if (orderResult.recordset.length === 0) {
            return res.render("order-failed", {
                user: req.session.user,
                message: "Đơn hàng không tồn tại"
            });
        }

        res.render("bill", {
            user: req.session.user,
            order: orderResult.recordset[0]
        });

    } catch (err) {
        console.error("Bill error:", err);
        res.render("order-failed", {
            user: req.session.user,
            message: "Lỗi hệ thống"
        });
    }
});

module.exports = router;