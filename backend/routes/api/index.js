const express = require('express');
const router = express.Router();

const logger = require('../../utils/logger');
const authRoutes = require('./auth.routes');

const userRoutes = require('./user.routes');
const messagesRoutes = require('./messages.routes');
const postsRoutes = require('./posts.routes');
const storiesRoutes = require('./stories.routes');
const momentsRoutes = require('./moments.routes');
const campusRoutes = require('./campus.routes');
const groupsRoutes = require('./groups.routes');
const marketplaceRoutes = require('./marketplace.routes');
const confessionRoutes = require('./confession.routes');
const skillMarketRoutes = require('./skill-market.routes');
const highlightsRoutes = require('./highlights.routes');
const aiRoutes = require('./ai.routes');

const uploadRoutes = require('./upload.routes');
const shareRoutes = require('./share.routes');
const groupChatRoutes = require('./groupChat.routes');
const notificationsRoutes = require('./notifications.routes');
const linkPreviewRoutes = require('./link-preview.routes');
const onboardingRoutes = require('./onboarding.routes');
const discoverRoutes = require('./discover.routes');
const roomsRoutes = require('./rooms.routes');

const pool = require('../../config/database');

const { csrfTokenProtection } = require('../../middleware/security.middleware');

router.use('/auth', authRoutes);

// CSRF Token Provider for SPA — raw csurf instance so req.csrfToken() is
// installed on this GET (the scoped csrfProtection wrapper skips safe methods).
router.get('/csrf-token', csrfTokenProtection, (req, res) => {
    res.json({ csrfToken: req.csrfToken() });
});

// Health endpoints (liveness / readiness split)
//
// A single /health that probed the pool made a 20-second DDL or cold-start
// window read as an outage: monitors that restart on a slow probe would have
// killed a healthy process mid-migration. Liveness (/health/live) answers from
// the process alone — no DB touch, so it returns in well under a second — while
// readiness (/health/ready) is the check that means "traffic is safe to send".
// /health remains and delegates to ready so existing monitors, the frontend
// failover manager and the device runbook keep working unchanged.
router.get('/health/live', (req, res) => {
    res.json({
        status: 'ok',
        service: 'sparkle-api',
        uptime_s: Math.round(process.uptime()),
        timestamp: new Date().toISOString()
    });
});

const healthReady = async (req, res) => {
    const { getPoolStatus } = require('../../config/database');
    const poolStatus = getPoolStatus();
    try {
        await pool.query('SELECT 1');
        res.json({ status: 'success', database: 'connected', pool: poolStatus, timestamp: new Date() });
    } catch (error) {
        // Same as the health probe in server.js: the driver message carries the
        // database username and host, and neither an uptime monitor nor the
        // failover manager reads this field - both key off the status code.
        logger.error('[health] database probe failed:', error);
        res.status(503).json({ status: 'error', database: 'disconnected', pool: poolStatus, error: 'Database query failed' });
    }
};
router.get('/health/ready', healthReady);
router.get('/health', healthReady);
router.use('/users', userRoutes);
router.use('/messages', messagesRoutes);
router.use('/calls', require('./calls.routes'));
router.use('/groupChat', groupChatRoutes);
router.use('/posts', postsRoutes);
router.use('/stories', storiesRoutes);
router.use('/moments', momentsRoutes);
router.use('/reels', require('./reels.routes'));
router.use('/upload', uploadRoutes);
router.use('/share', shareRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/onboarding', onboardingRoutes);
router.use('/discover', discoverRoutes);
router.use('/rooms', roomsRoutes);
router.use('/location', require('./location.routes'));
router.use('/ai', aiRoutes);

// Direct comment access for DashboardAPI compatibility
const postController = require('../../controllers/post.controller');
const { authMiddleware } = require('../../middleware/auth.middleware');
router.post('/comments/:id/like', authMiddleware, postController.likeComment);

// Mount feature routes directly at the root of /api to match dashboardAPI.js hardcoded paths
router.use('/', campusRoutes);
router.use('/universities', require('./universities.routes'));
router.use('/', marketplaceRoutes);
router.use('/marketplace', require('./marketplaceChatRoutes'));
router.use('/groups', groupsRoutes);
router.use('/confessions', confessionRoutes);
router.use('/skill-market', skillMarketRoutes);
router.use('/search', require('./search.routes'));
router.use('/realtime', require('./realtime.routes'));
router.use('/recovery', require('./recovery.routes'));
router.use('/support', require('./support.routes'));
router.use('/link-preview', linkPreviewRoutes);
router.use('/clubs', require('./clubs.routes'));
router.use('/lost-found', require('./lost-found.routes'));
router.use('/analytics', require('./analytics.routes'));
router.use('/highlights', highlightsRoutes);
router.use('/stickers', require('./stickers.routes'));
router.use('/giphy', require('./giphy.routes'));
router.use('/music', require('./music.routes'));
router.use('/moderation', require('./moderation.routes'));
router.use('/admin/media', require('./media-admin.routes'));
router.use('/admin', require('./admin.routes'));
router.use('/ota', require('./ota.routes'));
router.use('/wallet', require('./wallet.routes'));
router.use('/boost', require('./boost.routes'));
router.use('/media', require('./media.routes'));
router.use('/security', require('./security.routes'));
router.use('/referral', require('./referral.routes'));
router.use('/referrals', require('./referral.routes'));
router.use('/legal', require('./legal.routes'));
router.use('/telegram', require('./telegram.routes'));
router.use('/admin/backup', require('./backup.routes'));
router.use('/intelligence', require('./intelligence.routes'));
router.use('/admin/intelligence', require('./adminIntelligence.routes'));

module.exports = router;
