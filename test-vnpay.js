const VNPayUtil = require('./config/vnpay.util');

// Test tạo payment URL
const orderId = 'TEST_' + Date.now();
const amount = 250000; // 250,000đ
const orderInfo = 'Thanh toan don hang TEST';
const clientIp = '127.0.0.1';

try {
    const paymentUrl = VNPayUtil.createPaymentUrl(orderId, amount, orderInfo, clientIp);
    console.log('✅ VNPay Config thành công!');
    console.log('📝 Payment URL:', paymentUrl);
    console.log('\n🎯 Copy URL này vào trình duyệt để test!');
} catch (error) {
    console.error('❌ Lỗi config VNPay:', error.message);
}