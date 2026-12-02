const otpProviderRouter = require('../services/otp/OtpProviderRouter');
const logger = require('./logger');

/**
 * Universal OTP Messaging Dispatcher for Sparkle
 * Routes through OtpProviderRouter (Infobip SMS + Reawap WhatsApp + fallback).
 */
const sendSMS = async (phoneNumber, code, options = {}) => {
    try {
        if (!phoneNumber) {
            throw new Error('Phone number is required for OTP delivery');
        }
        return await otpProviderRouter.sendOtp({
            to: phoneNumber,
            code,
            expiryMinutes: options.expiryMinutes || 5,
            otpTransactionId: options.otpTransactionId || null,
            forceProvider: options.forceProvider || null,
        });
    } catch (error) {
        const errorMsg = error?.message || String(error).slice(0, 200);
        logger.error('Send OTP message error: ' + errorMsg);
        throw error;
    }
};

module.exports = {
    sendSMS
};
