const { Worker } = require('bullmq');
const { connection } = require('../utils/queue');
const { deliverNotificationToUser } = require('../services/notificationDelivery');
const logger = require('../utils/logger');

// A batch is delivered sequentially at ~0.8s per recipient, so a 50-recipient
// batch runs ~42s. BullMQ declares a job stalled if it outlives its lock, and a
// stalled job is re-queued while the original worker may still be running —
// that double-sends the notification. The lock has to comfortably outlive the
// slowest honest batch rather than trip on a busy host.
const LOCK_DURATION_MS = parseInt(process.env.NOTIFICATION_WORKER_LOCK_MS || '300000', 10);

let worker = null;

if (connection) {
    worker = new Worker('notifications', async (job) => {
        const { userIds, type, priority, data, eventId } = job.data;
        
        const { notificationQueue } = require('../utils/queue');
        if (notificationQueue) {
            const queueLength = await notificationQueue.getWaitingCount();
            if (queueLength > 5000 && priority === 'LOW') {
                logger.warn(`Dropping LOW priority notification due to load: ${type}`);
                return;
            }
        }

        for (const userId of userIds) {
            try {
                // Shared with the service's degraded direct path (the
                // path when Redis is down) so both deliver identically,
                // including the full event payload for deep links + avatars.
                await deliverNotificationToUser(userId, { type, priority, data, eventId });
            } catch (error) {
                logger.error(`Failed to deliver notification to ${userId}:`, error);
            }
        }
    }, { 
        connection,
        concurrency: 5,
        // Upstash-friendly intervals to prevent burning daily/second Redis command quotas
        drainDelay: 30,
        stalledInterval: parseInt(process.env.NOTIFICATION_STALLED_INTERVAL_MS || '120000', 10),
        // Default raised from 60s: see LOCK_DURATION_MS above.
        lockDuration: LOCK_DURATION_MS,
    });

    let rateLimitPauseTimer = null;
    worker.on('error', (err) => {
        const msg = err?.message || String(err);
        if (/rate.?limit|max requests/i.test(msg)) {
            if (!rateLimitPauseTimer) {
                logger.warn('[NotificationWorker] Upstash rate-limit detected — pausing BullMQ worker for 5 minutes (direct delivery fallback active).');
                worker.pause(true).catch(() => {});
                rateLimitPauseTimer = setTimeout(() => {
                    rateLimitPauseTimer = null;
                    worker.resume();
                }, 5 * 60 * 1000);
                rateLimitPauseTimer.unref?.();
            }
            return;
        }
        logger.error('[NotificationWorker] Worker error:', msg);
    });

    worker.on('completed', (job) => {
        logger.info(`Notification batch ${job.id} completed`);
    });

    worker.on('failed', (job, err) => {
        logger.error(`Notification batch ${job.id} failed:`, err);
    });
} else {
    logger.warn('Notification Worker: Skipping initialization due to missing Redis connection');
}

module.exports = worker;

