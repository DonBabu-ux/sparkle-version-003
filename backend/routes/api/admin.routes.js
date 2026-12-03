const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const pool = require('../../config/database');
const logger = require('../../utils/logger');
const { authMiddleware } = require('../../middleware/auth.middleware');
const { adminMiddleware } = require('../../middleware/admin.middleware');
const adminController = require('../../controllers/admin.controller');
const { requireAdminStepUp } = require('../../middleware/adminStepUp.middleware');
const { requireAdminSession } = require('../../middleware/adminSession.middleware');

// All admin API routes require authentication + admin/moderator role
router.use(authMiddleware, adminMiddleware);

const adminRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 90,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
        res.status(429).json({ error: 'Too many admin requests. Please slow down.' });
    }
});

router.use(adminRateLimiter);

// Audit every admin API access, including reads.
router.use((req, res, next) => {
    const adminId = req.user.userId || req.user.user_id;
    res.on('finish', () => {
        pool.query(
            `INSERT INTO admin_logs (log_id, admin_id, action, target_type, target_id, details, created_at)
             VALUES (?, ?, 'admin_access', 'route', NULL, ?, NOW())`,
            [crypto.randomUUID(), adminId, JSON.stringify({
                method: req.method,
                path: req.originalUrl,
                status: res.statusCode
            })]
        ).catch((e) => logger.warn('Failed to audit admin access:', e.message));
    });
    next();
});

// ── Routes that must work WITHOUT an elevation session ──────────────────────
// Registered BEFORE the gate below: Express applies router.use() only to
// routes declared after it. An admin with no admin password (or an expired
// session) must still be able to check status, set/rotate the credential and
// unlock — otherwise the bootstrap is a chicken-and-egg deadlock. These stay
// protected by authMiddleware + adminMiddleware (a valid login session with
// the admin role) and never expose dashboard data.
router.post('/session', adminController.unlockAdminSession);
router.delete('/session', adminController.lockAdminSession);
router.get('/credentials/status', adminController.getAdminCredentialStatus);
router.post('/credentials', adminController.setAdminPassword);

// Everything below — reads AND mutations — requires a live admin session,
// i.e. the second (admin) password, not just the login password's role.
router.use(requireAdminSession);

router.get('/stats', adminController.getDashboardStats);
router.get('/analytics', adminController.getAnalytics);
router.get('/users', adminController.getUsers);
router.get('/reports', adminController.getReportedContent);
router.get('/logs', adminController.getLogs);
router.get('/logs/export', adminController.exportLogs);
router.get('/verifications', adminController.getVerificationRequests);
router.post('/verifications/:request_id', adminController.handleVerificationRequest);
router.post('/actions', requireAdminStepUp, adminController.handleAction);
router.post('/announcements', requireAdminStepUp, adminController.broadcastAnnouncement);

// Email diagnostics — admin only
router.post('/email-test', requireAdminStepUp, async (req, res) => {
  const { testEmail } = req.body;
  if (!testEmail || !testEmail.includes('@')) {
    return res.status(400).json({ error: 'Valid testEmail required in request body' });
  }
  try {
    const emailService = require('../../services/email.service');
    const results = await emailService.testProviders(testEmail);
    return res.json({ success: true, results });
  } catch (err) {
    // SMTP/provider failures carry hostnames, ports and credentials context in
    // their messages — log it, answer generically.
    logger.error('[AdminRoute] email-test error:', err.message);
    return res.status(500).json({ error: 'Email test failed. Check server logs for details.' });
  }
});

// OTP & Messaging Providers (Infobip SMS + Reawap WhatsApp) — admin only
router.get('/otp/providers', async (req, res) => {
  try {
    const otpRouter = require('../../services/otp/OtpProviderRouter');
    const overview = await otpRouter.getAdminOverview();
    return res.json({ success: true, ...overview });
  } catch (err) {
    logger.error('[AdminRoute] otp/providers error:', err.message);
    return res.status(500).json({ error: 'Failed to load OTP provider overview' });
  }
});

router.put('/otp/providers', requireAdminStepUp, async (req, res) => {
  try {
    const otpRouter = require('../../services/otp/OtpProviderRouter');
    const actorId = req.user.userId || req.user.user_id;
    const config = await otpRouter.updateConfig(req.body || {}, actorId);
    return res.json({ success: true, config });
  } catch (err) {
    logger.error('[AdminRoute] update otp/providers error:', err.message);
    return res.status(500).json({ error: 'Failed to update OTP provider config' });
  }
});

router.post('/otp/test-send', requireAdminStepUp, async (req, res) => {
  const { phone, provider } = req.body || {};
  if (!phone || String(phone).trim().length < 7) {
    return res.status(400).json({ error: 'Valid test phone number is required' });
  }
  try {
    const crypto = require('crypto');
    const otpRouter = require('../../services/otp/OtpProviderRouter');
    const testCode = String(crypto.randomInt(100000, 999999));
    const result = await otpRouter.sendOtp({
      to: String(phone).trim(),
      code: testCode,
      forceProvider: provider === 'reawap' || provider === 'infobip' ? provider : null,
    });
    return res.json({
      success: true,
      provider: result.provider,
      channel: result.channel,
      senderUsed: result.senderUsed || null,
      status: result.status || 'ACCEPTED',
      otpTransactionId: result.otpTransactionId,
    });
  } catch (err) {
    logger.error('[AdminRoutes] Test OTP dispatch failed:', err.message);
    return res.status(502).json({ error: 'Test OTP dispatch failed' });
  }
});

module.exports = router;
