const express = require("express");
const router = express.Router();
const { sql, config } = require("../config/db");
const VNPayUtil = require("../config/vnpay.util");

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

        // Tính tổng tiền
        let subtotal = 0;
        items.forEach(item => {
            subtotal += item.price * item.quantity;
        });

        const shippingFee = 30000;
        const totalAmount = subtotal + shippingFee;

        // Tạo ORDER
        const orderResult = await pool.request()
            .input("UserID", sql.Int, userId)
            .input("TotalAmount", sql.Money, totalAmount)
            .input("ShippingFee", sql.Money, shippingFee)
            .input("PaymentMethod", sql.NVarChar, paymentMethod)
            .input("Status", sql.NVarChar, "Pending")
            .query(`
                INSERT INTO Orders (UserID, TotalAmount, ShippingFee, PaymentMethod, Status, CreatedAt)
                OUTPUT INSERTED.OrderID
                VALUES (@UserID, @TotalAmount, @ShippingFee, @PaymentMethod, @Status, GETDATE())
            `);

        const orderId = orderResult.recordset[0].OrderID;

        // Insert OrderItems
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

        }

        // Tạo PAYMENT
        await pool.request()
            .input("OrderID", sql.Int, orderId)
            .input("Amount", sql.Money, totalAmount)
            .input("Method", sql.NVarChar, paymentMethod)
            .input("Status", sql.NVarChar, "Pending")
            .query(`
                INSERT INTO Payments (OrderID, Amount, Method, Status, CreatedAt)
                VALUES (@OrderID, @Amount, @Method, @Status, GETDATE())
            `);

    return res.json({
    success: true,
    redirectUrl: `/profile?tab=orders`
});



    } catch (err) {
        console.error("CREATE ORDER ERROR:", err);
        return res.json({ success: false, message: "Lỗi server khi tạo đơn hàng!" });
    }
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
            await pool.request()
                .input("orderId", sql.Int, orderId)
                .query(`
                    UPDATE Orders SET Status = 'Completed' WHERE OrderID = @orderId;
                    UPDATE Payments SET Status = 'Paid' WHERE OrderID = @orderId;
                `);

            console.log("Payment SUCCESS for order:", orderId);
            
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

        await pool.request()
            .input("orderId", sql.Int, orderId)
            .query(`
                UPDATE Orders SET Status = 'Failed' WHERE OrderID = @orderId;
                UPDATE Payments SET Status = 'Failed' WHERE OrderID = @orderId;
            `);

        console.log("Payment FAILED for order:", orderId, "Code:", responseCode);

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