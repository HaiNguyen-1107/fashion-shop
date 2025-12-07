const crypto = require("crypto");
const qs = require("qs");
const config = require("./vnpay.config");

function sortObject(obj) {
    let sorted = {};
    let keys = Object.keys(obj).sort();
    keys.forEach(key => {
        sorted[key] = obj[key];
    });
    return sorted;
}

function formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    
    return `${year}${month}${day}${hours}${minutes}${seconds}`;
}

module.exports.createPaymentUrl = function(orderId, amount, orderInfo, ipAddr) {
    const date = new Date();
    
    const createDate = formatDate(date);
    const expireDate = formatDate(new Date(date.getTime() + 15 * 60000));

    let vnp_Params = {
        vnp_Version: config.vnp_Version,
        vnp_Command: "pay",
        vnp_Command: config.vnp_Command,
        vnp_TmnCode: config.vnp_TmnCode,
        vnp_Locale: config.vnp_Locale,
        vnp_CurrCode: config.vnp_CurrCode,
        vnp_TxnRef: orderId.toString(),
        vnp_OrderInfo: orderInfo,
        vnp_OrderType: "other",
        vnp_OrderType: config.vnp_OrderType,
        vnp_Amount: Math.round(amount) * 100,
        vnp_ReturnUrl: config.vnp_ReturnUrl,
        vnp_IpAddr: ipAddr,
        vnp_CreateDate: createDate,
        vnp_ExpireDate: expireDate
    };

    vnp_Params = sortObject(vnp_Params);

    const signData = qs.stringify(vnp_Params, { encode: false });
    const hmac = crypto.createHmac("sha512", config.vnp_HashSecret);
    const secureHash = hmac.update(Buffer.from(signData, 'utf8')).digest("hex");

    vnp_Params.vnp_SecureHash = secureHash;

    const paymentUrl = config.vnp_Url + "?" + qs.stringify(vnp_Params, { encode: true });
    
    console.log("=== VNPay Payment URL Created ===");
    console.log("Order ID:", orderId);
    console.log("Amount:", amount);
    console.log("IP:", ipAddr);
    console.log("Return URL:", config.vnp_ReturnUrl);
    
    return paymentUrl;
};

module.exports.verifyReturn = function(params) {
    try {
        const secureHash = params.vnp_SecureHash;
        const sortedParams = sortObject(params);
        
        delete sortedParams.vnp_SecureHash;
        delete sortedParams.vnp_SecureHashType;

        const signData = qs.stringify(sortedParams, { encode: false });
        const hmac = crypto.createHmac("sha512", config.vnp_HashSecret);
        const signed = hmac.update(Buffer.from(signData, 'utf8')).digest("hex");

        return secureHash === signed;
    } catch (error) {
        console.error("VNPay verify error:", error);
        return false;
    }
};