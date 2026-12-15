const express = require('express');
const router = express.Router();
const authController = require('../../controllers/auth.controller');
const supabaseController = require('../../controllers/supabase.controller');
const { authMiddleware, optionalAuthMiddleware } = require('../../middleware/auth.middleware');

// Check if validation middleware exists
let validate;
try {
    const validationMiddleware = require('../../middleware/validation.middleware');
    validate = validationMiddleware.validate;
} catch (error) {
    // Fallback validation if middleware doesn't exist
    validate = (schema, source) => (req, res, next) => next();
}

// Check if auth.validator exists
let signupSchema, loginSchema;
try {
    const authValidator = require('../../validators/auth.validator');
    signupSchema = authValidator.signupSchema;
    loginSchema = authValidator.loginSchema;
} catch (error) {
    // Create dummy schemas if validator doesn't exist
    signupSchema = {};
    loginSchema = {};
}

const { loginLimiter } = require('../../middleware/rateLimiter.middleware');
const { authRateLimiter } = require('../../middleware/security.middleware');

// Standard Auth Routes
router.post('/signup', authRateLimiter, authController.signup);
router.post('/login', loginLimiter, validate(loginSchema), authController.login);
router.post('/refresh', authController.refreshToken);
router.post('/verify-2fa', authRateLimiter, authController.verify2FA);
router.post('/resend-2fa', authRateLimiter, authController.resend2FA);
router.post('/request-2fa-recovery', authRateLimiter, authController.request2FARecovery);
router.post('/logout', authMiddleware, authController.logout);
router.get('/check-username', authController.checkUsername);
router.get('/check-email', authController.checkEmail);

// Verification & Password Flow
router.get('/verification-status', authMiddleware, authController.getVerificationStatus);
router.post('/verify-email', optionalAuthMiddleware, authRateLimiter, authController.verifyEmail);
router.post('/verify-sms', authRateLimiter, authController.verifySMS);
router.post('/forgot-password', authRateLimiter, authController.forgotPassword);
router.post('/reset-password', authRateLimiter, authController.resetPassword);
router.post('/reset-password-backup-code', authRateLimiter, authController.resetPasswordWithBackupCode);
router.post('/resend-verification', optionalAuthMiddleware, authRateLimiter, authController.resendVerification);
router.post('/change-pending-email', authMiddleware, authRateLimiter, authController.changePendingEmail);
router.post('/reactivate', authRateLimiter, authController.reactivateAccount);
router.post('/cancel-deletion', authRateLimiter, authController.cancelDeletion);

// Unified Supabase Auth Routes
router.post('/otp/verify/sync', supabaseController.syncVerifiedOTP);

// Token Validation
router.get('/validate', authMiddleware, authController.validateToken);
router.post('/switch-account', authController.switchAccount);

// Email diagnostics (admin/debug only — controller enforces role check)
router.post('/email-test', authMiddleware, authController.emailDiagnostic);

// Reawap WhatsApp delivery & test webhook. Reawap calls this server-to-server
// with an HMAC-SHA256 signature; verifyWebhook fails closed (401) when
// REAWAP_WEBHOOK_SECRET or the signature is absent — see otpProviders.test.js.
router.post('/webhooks/reawap', async (req, res) => {
    try {
        const reawapService = require('../../services/otp/reawap.service');
        const otpRouter = require('../../services/otp/OtpProviderRouter');
        if (!reawapService.verifyWebhook(req)) {
            return res.status(401).json({ error: 'Invalid webhook signature or payload' });
        }
        const out = await otpRouter.recordWebhookEvent(req.body || {});
        return res.status(200).json(out);
    } catch (err) {
        return res.status(500).json({ error: 'Webhook processing failed' });
    }
});

module.exports = router;