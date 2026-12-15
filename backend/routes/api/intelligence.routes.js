'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { authMiddleware } = require('../../middleware/auth.middleware');
const ingestionService = require('../../services/intelligence/AdminAnalyticsIngestionService');

const ingestRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Intelligence sync rate limit exceeded. Retrying later.' },
});

// Public active encryption key metadata (PUBLIC KEY ONLY — never private keys)
router.get('/public-key', async (req, res) => {
    try {
        const key = await ingestionService.getActivePublicKey();
        if (!key) return res.status(404).json({ error: 'No active public encryption key registered' });
        res.json(key);
    } catch (err) {
        res.status(500).json({ error: 'Failed to load encryption public key' });
    }
});

// Authenticated user/device registration & encrypted batch ingestion
router.use(authMiddleware);

router.post('/identity/register', async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const { proposedUserIntelligenceId, deviceIntelligenceId, platform, deviceLabel } = req.body || {};
        const result = await ingestionService.registerIdentity({
            userId,
            proposedUserIntelligenceId,
            deviceIntelligenceId,
            platform,
            deviceLabel,
        });
        res.json(result);
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

router.post('/ingest', ingestRateLimiter, async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const ack = await ingestionService.ingestEncryptedBatch({ userId, envelope: req.body });
        res.status(202).json(ack);
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

// Privacy-aware SIC Notification Interaction Telemetry
router.post('/notification-events', ingestRateLimiter, async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const telemetryService = require('../../services/sic/NotificationTelemetryService');
        const events = Array.isArray(req.body?.events) ? req.body.events : [];
        const result = await telemetryService.ingestBatch(userId, events);
        res.status(202).json(result);
    } catch (err) {
        res.status(500).json({ error: 'Failed to ingest notification telemetry' });
    }
});

// User Privacy & Consent Controls
router.get('/privacy', async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const settings = await ingestionService.getPrivacySettings(userId);
        res.json(settings);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch privacy settings' });
    }
});

router.put('/privacy', async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const settings = await ingestionService.updatePrivacySettings(userId, req.body || {});
        res.json(settings);
    } catch (err) {
        res.status(500).json({ error: 'Failed to update privacy settings' });
    }
});

router.delete('/erase', async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const result = await ingestionService.eraseUserIntelligenceData({ userId, actorId: userId });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: 'Failed to erase user intelligence records' });
    }
});

// ── Sparkle Intelligence Core (SIC) Runtime Endpoints (fail-open) ─────────────

router.post('/sic/session-plan', async (req, res) => {
    try {
        const sicCore = require('../../services/sic/SparkleIntelligenceCore');
        const userId = req.user.userId || req.user.user_id;
        const { sessionContext = {}, deviceContext = {} } = req.body || {};
        const plan = await sicCore.predictNextLikelyAction(userId, sessionContext, deviceContext);
        res.json(plan);
    } catch (err) {
        res.json({ nextLikelyAction: 'scroll_feed', nextLikelyFeature: 'feed', probability: 0.45, prefetchPlan: { allowPrefetch: false, targets: [] } });
    }
});

router.post('/sic/outcome', async (req, res) => {
    try {
        const sicCore = require('../../services/sic/SparkleIntelligenceCore');
        const userId = req.user.userId || req.user.user_id;
        const result = await sicCore.reportPredictionOutcome(userId, req.body || {});
        res.json(result);
    } catch (err) {
        res.status(200).json({ updated: false });
    }
});

router.get('/sic/experiment/:experimentKey', async (req, res) => {
    try {
        const sicCore = require('../../services/sic/SparkleIntelligenceCore');
        const userId = req.user.userId || req.user.user_id;
        const profile = await sicCore.constructor
            ? await require('../../services/sic/UserBehaviourEngine').resolveIntelligenceProfile(userId)
            : { userIntelligenceId: null, personalizationAllowed: false };
        const assignment = await require('../../services/sic/ExperimentationEngine').getAssignment(
            req.params.experimentKey,
            profile.userIntelligenceId,
            { personalizationAllowed: profile.personalizationAllowed }
        );
        res.json(assignment);
    } catch {
        res.json({ experimentKey: req.params.experimentKey, variantKey: 'control', params: {}, active: false });
    }
});

router.post('/sic/experiment/:experimentKey/metric', async (req, res) => {
    try {
        const { variantKey = 'control', converted = false, guardrailBreach = false } = req.body || {};
        const result = await require('../../services/sic/ExperimentationEngine').recordMetricEvent({
            experimentKey: req.params.experimentKey,
            variantKey,
            converted: Boolean(converted),
            guardrailBreach: Boolean(guardrailBreach),
        });
        res.json(result);
    } catch {
        res.json({ recorded: false });
    }
});

router.post('/sic/notification-suitability', async (req, res) => {
    try {
        const sicCore = require('../../services/sic/SparkleIntelligenceCore');
        const userId = req.user.userId || req.user.user_id;
        const result = await sicCore.predictNotificationEngagement(userId, req.body || {});
        res.json(result);
    } catch {
        res.json({ openProb: 0.35, shouldSuppressForFatigue: false });
    }
});

router.post('/sic/message-meta-predict', async (req, res) => {
    try {
        const sicCore = require('../../services/sic/SparkleIntelligenceCore');
        const userId = req.user.userId || req.user.user_id;
        const result = await sicCore.predictMessageResponse(userId, req.body || {});
        res.json(result);
    } catch {
        res.json({ replyProb: 0.65, shouldPrepareMetadataPrefetch: false });
    }
});

router.get('/sic/seasonal-campaigns', async (req, res) => {
    try {
        const seasonal = require('../../services/sic/SeasonalCampaignService');
        const region = String(req.query.region || 'KE').toUpperCase();
        const language = String(req.query.lang || 'en').toLowerCase();
        const campaigns = await seasonal.listActiveCampaigns({ region, language });
        res.json({ success: true, campaigns });
    } catch {
        res.json({ success: true, campaigns: [] });
    }
});

module.exports = router;
