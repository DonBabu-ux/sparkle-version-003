'use strict';

const cron = require('node-cron');
const logger = require('../utils/logger');
const decryptionService = require('../services/intelligence/AuthorisedAnalyticsDecryptionService');
const insightGenerator = require('../services/sic/InsightGeneratorService');

let scheduledTask = null;
let insightTask = null;

function start() {
    if (scheduledTask) return scheduledTask;

    // Run every 3 minutes inside the authorised backend process to decrypt queued batches
    scheduledTask = cron.schedule('*/3 * * * *', async () => {
        const serviceSecret = process.env.ANALYTICS_DECRYPT_SERVICE_SECRET;
        if (!serviceSecret || !process.env.ANALYTICS_ADMIN_KEYRING_B64) {
            return;
        }
        try {
            const res = await decryptionService.processPendingBatches({
                serviceSecret,
                actorId: 'worker:cron-decrypt',
                actorRole: 'decrypt_service',
                limit: 25,
            });
            if (res.scanned > 0) {
                logger.info(`[IntelligenceDecryptWorker] Processed ${res.decrypted}/${res.scanned} batches (${res.failed} failed)`);
            }
        } catch (err) {
            logger.warn('[IntelligenceDecryptWorker] Batch decrypt sweep error:', err.message);
        }
    });

    // Run every 6 hours to surface pending reviewable SIC insights (never auto-mutates production)
    insightTask = cron.schedule('0 */6 * * *', async () => {
        try {
            const out = await insightGenerator.generateInsights({ days: 14 });
            if (out.generated > 0) {
                logger.info(`[SIC:InsightWorker] Generated ${out.generated} pending actionable insights.`);
            }
            const notificationTelemetry = require('../services/sic/NotificationTelemetryService');
            const purged = await notificationTelemetry.purgeExpiredTelemetry();
            if (purged.deletedRawEvents > 0) {
                logger.info(`[SIC:Retention] Purged ${purged.deletedRawEvents} expired raw notification telemetry events.`);
            }
        } catch (err) {
            logger.warn('[SIC:InsightWorker] Sweep error:', err.message);
        }
    });

    logger.info('[IntelligenceDecryptWorker] Cron decrypt worker scheduled (every 3 minutes) + SIC insight sweep (every 6 hours)');

    // Durable Chat Restriction expiry reconciliation every 30s
    const restrictionSweep = setInterval(() => {
        require('../services/ChatRestrictionService')
            .reconcileExpiredRestrictions()
            .catch(() => {});
    }, 30 * 1000);
    restrictionSweep.unref?.();

    return scheduledTask;
}

module.exports = { start };
