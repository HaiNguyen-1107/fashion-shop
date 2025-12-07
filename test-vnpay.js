const VNPayUtil = require('./config/vnpay.util');

// Test tạo payment URL
const testOrder = {
    orderId: 'TEST_' + Date.now(),
    amount: 250000, // 250,000đ
    orderDescription: 'Thanh toan don hang TEST',
    clientIp: '127.0.0.1'
};

try {
    const paymentUrl = VNPayUtil.createPaymentUrl(testOrder);
    console.log('✅ VNPay Config thành công!');
    console.log('📝 Payment URL:', paymentUrl);
} catch (error) {
    console.error('❌ Lỗi config VNPay:', error.message);
}