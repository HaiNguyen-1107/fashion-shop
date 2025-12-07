require('dotenv').config();

module.exports = {
    vnp_TmnCode: "2B7KQ9T0",
    vnp_HashSecret: "KARBZVRZJCDIMGYZPFHZJWPiBHTOUWWE",
    vnp_Url: "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html",
    vnp_ReturnUrl: "http://1.55.21.3:3000/checkout/vnpay_return",
    vnp_Version: "2.1.0",
    vnp_Locale: "vn",
    vnp_CurrCode: "VND",
    vnp_Command: "pay", // ← THÊM DÒNG NÀY
    vnp_OrderType: "other" // ← VÀ DÒNG NÀY
};