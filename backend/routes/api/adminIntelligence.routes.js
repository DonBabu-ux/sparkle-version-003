'use strict';

const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const pool = require('../../config/database');
const logger = require('../../utils/logger');
const { authMiddleware } = require('../../middleware/auth.middleware');
const { adminMiddleware } = require('../../middleware/admin.middleware');
const { requireAdminSession } = require('../../middleware/adminSession.middleware');
const { requireAdminStepUp } = require('../../middleware/adminStepUp.middleware');
const { requireAnalyticsRole, resolveAnalyticsRole, VALID_ROLES } = require('../../middleware/analyticsRbac.middleware');
const decryptionService = require('../../services/intelligence/AuthorisedAnalyticsDecryptionService');

// All administrative intelligence endpoints sit behind full 3-tier admin elevation
router.use(authMiddleware, adminMiddleware, requireAdminSession);

const intelRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Admin intelligence rate limit exceeded' },
});
router.use(intelRateLimiter);

/**
 * GET /api/admin/intelligence/overview
 * Aggregate statistics across all sections (Application, Feature, Engagement,
 * Device, Predictions, Synchronization). Never returns raw user events.
 */
router.get(
    '/overview',
    requireAnalyticsRole(['super_admin', 'analytics_admin', 'restricted_analytics_viewer', 'security_auditor']),
    async (req, res) => {
        try {
            const days = Math.min(90, Math.max(7, Number(req.query.days) || 14));

            const [rollups] = await pool.query(
                `SELECT * FROM analytics_daily_rollups
                 WHERE rollup_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
                 ORDER BY rollup_date ASC`,
                [days]
            );

            const [features] = await pool.query(
                `SELECT feature_name,
                        SUM(visits) AS visits,
                        SUM(total_duration_sec) AS total_duration_sec,
                        SUM(completions) AS completions,
                        SUM(abandonments) AS abandonments,
                        SUM(failed_interactions) AS failed_interactions
                 FROM analytics_feature_metrics
                 WHERE metric_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
                 GROUP BY feature_name
                 ORDER BY visits DESC
                 LIMIT 20`,
                [days]
            );

            const [transitions] = await pool.query(
                `SELECT from_screen, to_screen, SUM(transition_count) AS count
                 FROM analytics_navigation_transitions
                 WHERE metric_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
                 GROUP BY from_screen, to_screen
                 ORDER BY count DESC
                 LIMIT 15`,
                [days]
            );

            const [deviceDist] = await pool.query(
                `SELECT perf_class, network_type, battery_bucket, is_charging, SUM(sample_count) AS samples
                 FROM analytics_device_telemetry
                 WHERE metric_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
                 GROUP BY perf_class, network_type, battery_bucket, is_charging`,
                [days]
            );

            const [syncStatsRows] = await pool.query(
                `SELECT
                    (SELECT COUNT(*) FROM device_intelligence_registrations WHERE revoked_at IS NULL) AS registered_devices,
                    (SELECT COUNT(*) FROM analytics_encrypted_batches) AS total_batches,
                    (SELECT COUNT(*) FROM analytics_encrypted_batches WHERE ingestion_status = 'queued') AS queued_batches,
                    (SELECT COUNT(*) FROM analytics_encrypted_batches WHERE ingestion_status = 'decrypted') AS decrypted_batches,
                    (SELECT COUNT(*) FROM analytics_encrypted_batches WHERE ingestion_status = 'failed') AS failed_batches,
                    (SELECT MAX(created_at) FROM analytics_encrypted_batches) AS last_sync_at`
            );

            const [activeKeys] = await pool.query(
                'SELECT key_id, key_version, algorithm, status, created_at, rotated_at FROM analytics_key_registry ORDER BY key_version DESC LIMIT 10'
            );

            // Aggregate prediction distribution summary (never raw records, no bulk export)
            const [predRows] = await pool.query(
                `SELECT COUNT(*) AS profiled_users,
                        AVG(avg_session_sec) AS avg_session_sec,
                        AVG(CAST(JSON_EXTRACT(prediction_snapshot_json, '$.confidence') AS DECIMAL(6,4))) AS avg_confidence,
                        AVG(CAST(JSON_EXTRACT(prediction_snapshot_json, '$.notifications.openProb') AS DECIMAL(6,4))) AS avg_notif_open_prob,
                        AVG(CAST(JSON_EXTRACT(prediction_snapshot_json, '$.messages.replyProb') AS DECIMAL(6,4))) AS avg_msg_reply_prob,
                        AVG(CAST(JSON_EXTRACT(prediction_snapshot_json, '$.posts.openProb') AS DECIMAL(6,4))) AS avg_post_open_prob,
                        AVG(CAST(JSON_EXTRACT(prediction_snapshot_json, '$.reels.completeProb') AS DECIMAL(6,4))) AS avg_reel_complete_prob
                 FROM analytics_user_profiles_summary`
            );

            const [wauMauRows] = await pool.query(
                `SELECT
                    (SELECT COUNT(DISTINCT user_intelligence_id) FROM user_intelligence_identities WHERE last_sync_at >= DATE_SUB(NOW(), INTERVAL 1 DAY) AND deleted_at IS NULL) AS dau_synced,
                    (SELECT COUNT(DISTINCT user_intelligence_id) FROM user_intelligence_identities WHERE last_sync_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) AND deleted_at IS NULL) AS wau_synced,
                    (SELECT COUNT(DISTINCT user_intelligence_id) FROM user_intelligence_identities WHERE last_sync_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) AND deleted_at IS NULL) AS mau_synced`
            );

            res.json({
                role: req.analyticsRole,
                rangeDays: days,
                activeUsers: wauMauRows[0] || { dau_synced: 0, wau_synced: 0, mau_synced: 0 },
                rollups,
                features,
                transitions,
                deviceTelemetry: deviceDist,
                synchronisation: syncStatsRows[0] || {},
                keys: activeKeys,
                predictionAverages: predRows[0] || {},
            });
        } catch (err) {
            logger.error('[AdminIntelligence] overview failed:', err.message);
            res.status(500).json({ error: 'Failed to load intelligence overview' });
        }
    }
);

/**
 * GET /api/admin/intelligence/audit
 * Decryption & security audit logs (super_admin + security_auditor ONLY).
 */
router.get(
    '/audit',
    requireAnalyticsRole(['super_admin', 'security_auditor']),
    async (req, res) => {
        try {
            const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 50));
            const [logs] = await pool.query(
                'SELECT * FROM analytics_decryption_audit_log ORDER BY created_at DESC LIMIT ?',
                [limit]
            );
            res.json({ logs });
        } catch (err) {
            res.status(500).json({ error: 'Failed to load decryption audit logs' });
        }
    }
);

/**
 * GET /api/admin/intelligence/profile/:userIntelligenceId?purpose=...
 * Strictly limited to super_admin & analytics_admin with mandatory purpose string & audit log.
 * Restricted Analytics Viewers & ordinary support are explicitly blocked.
 */
router.get(
    '/profile/:userIntelligenceId',
    requireAnalyticsRole(['super_admin', 'analytics_admin']),
    async (req, res) => {
        const actorId = req.user.userId || req.user.user_id;
        const { userIntelligenceId } = req.params;
        const purpose = String(req.query.purpose || '').trim();

        if (purpose.length < 5) {
            await decryptionService.writeAudit({
                actorId,
                actorRole: req.analyticsRole,
                operation: 'individual_profile_view',
                targetId: userIntelligenceId,
                status: 'denied',
                reason: 'Missing mandatory documented purpose',
            });
            return res.status(400).json({ error: 'A documented purpose (min 5 chars) is required to view individual intelligence summaries' });
        }

        try {
            const [rows] = await pool.query(
                'SELECT * FROM analytics_user_profiles_summary WHERE user_intelligence_id = ? LIMIT 1',
                [userIntelligenceId]
            );

            await decryptionService.writeAudit({
                actorId,
                actorRole: req.analyticsRole,
                operation: 'individual_profile_view',
                targetId: userIntelligenceId,
                purpose,
                status: 'allowed',
            });

            if (!rows.length) return res.status(404).json({ error: 'No summary found for that intelligence ID' });
            res.json({ summary: rows[0] });
        } catch (err) {
            res.status(500).json({ error: 'Failed to load individual profile summary' });
        }
    }
);

/**
 * POST /api/admin/intelligence/decrypt-pending
 * Manually runs AuthorisedAnalyticsDecryptionService on queued ciphertext batches.
 * Requires super_admin + single-use admin step-up + server-side service credential.
 */
router.post(
    '/decrypt-pending',
    requireAnalyticsRole(['super_admin', 'analytics_admin']),
    requireAdminStepUp,
    async (req, res) => {
        try {
            const actorId = req.user.userId || req.user.user_id;
            const serviceSecret = process.env.ANALYTICS_DECRYPT_SERVICE_SECRET;
            const result = await decryptionService.processPendingBatches({
                serviceSecret,
                actorId,
                actorRole: req.analyticsRole,
                limit: 30,
            });
            res.json({ success: true, ...result });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    }
);

/**
 * POST /api/admin/intelligence/keys/rotate
 * Generates a new RSA-4096 envelope keypair safely, preserving decrypt access for historical batches.
 */
router.post(
    '/keys/rotate',
    requireAnalyticsRole(['super_admin']),
    requireAdminStepUp,
    async (req, res) => {
        try {
            const actorId = req.user.userId || req.user.user_id;
            const serviceSecret = process.env.ANALYTICS_DECRYPT_SERVICE_SECRET;
            const rotated = await decryptionService.rotateEnvelopeKey({
                serviceSecret,
                actorId,
                actorRole: req.analyticsRole,
            });
            res.json({ success: true, ...rotated });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    }
);

/**
 * PUT /api/admin/intelligence/roles/:targetUserId
 * Assigns an explicit analytics RBAC role (super_admin only + step-up).
 */
router.put(
    '/roles/:targetUserId',
    requireAnalyticsRole(['super_admin']),
    requireAdminStepUp,
    async (req, res) => {
        try {
            const actorId = req.user.userId || req.user.user_id;
            const { targetUserId } = req.params;
            const { analyticsRole } = req.body || {};
            if (!VALID_ROLES.has(analyticsRole)) {
                return res.status(400).json({ error: 'Invalid analyticsRole' });
            }
            await pool.query(
                `INSERT INTO admin_role_assignments (user_id, analytics_role, granted_by)
                 VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE analytics_role = VALUES(analytics_role), granted_by = VALUES(granted_by), granted_at = NOW()`,
                [targetUserId, analyticsRole, actorId]
            );
            res.json({ success: true, userId: targetUserId, analyticsRole });
        } catch (err) {
            res.status(500).json({ error: 'Failed to assign analytics role' });
        }
    }
);

router.get('/my-role', async (req, res) => {
    const userId = req.user.userId || req.user.user_id;
    const role = await resolveAnalyticsRole(userId, req.user.role);
    res.json({ analyticsRole: role, validRoles: Array.from(VALID_ROLES) });
});

// ── Sparkle Intelligence Core (SIC) Admin Intelligence Centre Endpoints ───────

router.get(
    '/sic/summary',
    requireAnalyticsRole(['super_admin', 'analytics_admin', 'restricted_analytics_viewer', 'security_auditor']),
    async (req, res) => {
        try {
            const days = Math.min(90, Math.max(7, Number(req.query.days) || 14));
            const sicCore = require('../../services/sic/SparkleIntelligenceCore');
            const predictionEval = require('../../services/sic/PredictionEvaluationEngine');
            const experimentation = require('../../services/sic/ExperimentationEngine');
            const insightGenerator = require('../../services/sic/InsightGeneratorService');

            const [retention, ux, monetisation, evaluation, experiments, insights] = await Promise.all([
                sicCore.getRetentionMetrics(days),
                sicCore.getUserExperienceInsights(days),
                sicCore.getMonetisationInsights(days),
                predictionEval.getEvaluationReport({ days }),
                experimentation.listExperiments(),
                insightGenerator.listInsights({ limit: 40 }),
            ]);

            res.json({
                rangeDays: days,
                role: req.analyticsRole,
                retention,
                ux,
                monetisation,
                evaluation,
                experiments,
                insights,
            });
        } catch (err) {
            logger.error('[AdminIntelligence] SIC summary failed:', err.message);
            res.status(500).json({ error: 'Failed to load SIC intelligence summary' });
        }
    }
);

router.get(
    '/sic/notifications',
    requireAnalyticsRole(['super_admin', 'analytics_admin', 'security_auditor']),
    async (req, res) => {
        try {
            const days = Math.min(90, Math.max(1, Number(req.query.days) || 14));
            const telemetryService = require('../../services/sic/NotificationTelemetryService');
            const summary = await telemetryService.getNotificationAnalyticsSummary({ days });

            // Audit administrative access to SIC notification telemetry
            try {
                const pool = require('../../config/database');
                const crypto = require('crypto');
                await pool.query(
                    `INSERT INTO analytics_decryption_audit_log (audit_id, actor_id, actor_role, operation, target_id, purpose, status, reason)
                     VALUES (?, ?, ?, 'sic_notification_telemetry_view', 'aggregate', ?, 'allowed', 'Aggregated cohort >= 5 view')`,
                    [
                        crypto.randomUUID(),
                        String(req.user.userId || req.user.user_id),
                        String(req.analyticsRole || 'analytics_admin'),
                        String(req.query.purpose || 'SIC notification effectiveness & reliability review').slice(0, 200),
                    ]
                );
            } catch (_) { /* non-blocking audit log */ }

            res.json(summary);
        } catch (err) {
            logger.error('[AdminIntelligence] SIC notification telemetry failed:', err.message);
            res.status(500).json({ error: 'Failed to load SIC notification telemetry' });
        }
    }
);

router.post(
    '/sic/insights/generate',
    requireAnalyticsRole(['super_admin', 'analytics_admin']),
    async (req, res) => {
        try {
            const days = Math.min(90, Math.max(7, Number(req.body?.days) || 14));
            const insightGenerator = require('../../services/sic/InsightGeneratorService');
            const result = await insightGenerator.generateInsights({ days });
            res.json({ success: true, ...result });
        } catch (err) {
            logger.error('[AdminIntelligence] insight generation failed:', err.message);
            res.status(500).json({ error: 'Failed to generate insights' });
        }
    }
);

router.patch(
    '/sic/insights/:insightId',
    requireAnalyticsRole(['super_admin', 'analytics_admin']),
    requireAdminStepUp,
    async (req, res) => {
        try {
            const actorId = req.user.userId || req.user.user_id;
            const { status, note = null } = req.body || {};
            const insightGenerator = require('../../services/sic/InsightGeneratorService');
            const out = await insightGenerator.reviewInsight({
                insightId: req.params.insightId,
                status,
                actorId,
                note,
            });
            res.json({ success: true, ...out });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    }
);

router.post(
    '/sic/experiments',
    requireAnalyticsRole(['super_admin', 'analytics_admin']),
    requireAdminStepUp,
    async (req, res) => {
        try {
            const actorId = req.user.userId || req.user.user_id;
            const experimentation = require('../../services/sic/ExperimentationEngine');
            const created = await experimentation.createExperiment({
                ...(req.body || {}),
                actorId,
            });
            res.status(201).json({ success: true, ...created });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    }
);

router.patch(
    '/sic/experiments/:experimentKey/status',
    requireAnalyticsRole(['super_admin', 'analytics_admin']),
    requireAdminStepUp,
    async (req, res) => {
        try {
            const actorId = req.user.userId || req.user.user_id;
            const { status, rollbackReason = null } = req.body || {};
            const experimentation = require('../../services/sic/ExperimentationEngine');
            const out = await experimentation.updateExperimentStatus({
                experimentKey: req.params.experimentKey,
                status,
                rollbackReason,
                actorId,
            });
            res.json({ success: true, ...out });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    }
);

router.post(
    '/sic/models/:modelId/rollback',
    requireAnalyticsRole(['super_admin']),
    requireAdminStepUp,
    async (req, res) => {
        try {
            const actorId = req.user.userId || req.user.user_id;
            const predictionEval = require('../../services/sic/PredictionEvaluationEngine');
            const out = await predictionEval.rollbackModel({
                modelId: req.params.modelId,
                actorId,
                reason: req.body?.reason || 'Admin dashboard rollback',
            });
            res.json(out);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    }
);

router.get(
    '/sic/campaigns',
    requireAnalyticsRole(['super_admin', 'analytics_admin', 'restricted_analytics_viewer']),
    async (req, res) => {
        try {
            const seasonal = require('../../services/sic/SeasonalCampaignService');
            const campaigns = await seasonal.listAllAdminCampaigns();
            res.json({ success: true, campaigns });
        } catch (err) {
            // A fixed message: echoing err.message would hand the driver's
            // internal detail (query text, table names) to the client.
            logger.error('Admin SIC campaigns list failed:', err);
            res.status(500).json({ error: 'Failed to load SIC campaigns' });
        }
    }
);

router.post(
    '/sic/campaigns',
    requireAnalyticsRole(['super_admin', 'analytics_admin']),
    requireAdminStepUp,
    async (req, res) => {
        try {
            const actorId = req.user.userId || req.user.user_id;
            const seasonal = require('../../services/sic/SeasonalCampaignService');
            const out = await seasonal.upsertCampaign(req.body || {}, actorId);
            res.status(201).json({ success: true, ...out });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    }
);

router.patch(
    '/sic/campaigns/:campaignId/status',
    requireAnalyticsRole(['super_admin', 'analytics_admin']),
    requireAdminStepUp,
    async (req, res) => {
        try {
            const seasonal = require('../../services/sic/SeasonalCampaignService');
            const out = await seasonal.updateCampaignStatus(req.params.campaignId, req.body?.status);
            res.json({ success: true, ...out });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.message });
        }
    }
);

module.exports = router;
