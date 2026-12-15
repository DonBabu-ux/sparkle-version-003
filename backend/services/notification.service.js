const { notificationQueue, connection } = require('../utils/queue');
const logger = require('../utils/logger');
const crypto = require('crypto');

// One recipient costs ~0.8s on the shared DB host (a dedupe read, an INSERT
// and a device-token read, measured), and the worker delivers a batch
// sequentially. A batch therefore has to stay well inside the worker's job
// lock or BullMQ declares it stalled and re-queues it — which double-sends.
// 50 recipients x 0.8s = ~42s, leaving headroom under the 5-minute lock.
const BATCH_SIZE = parseInt(process.env.NOTIFICATION_BATCH_SIZE || '50', 10);

class NotificationService {
    /**
     * Enqueue a notification for a user or multiple users
     * Implementation of Section 1 Requirements:
     * - Asynchronous queuing
     * - Deduplication
     * - Rate limiting (per user cooldown)
     * - Batch processing (fan-out)
     */
    static async send(event) {
        const { type, priority, recipients, data, eventId } = event;

        if (!notificationQueue) {
            // F2: Redis/BullMQ unavailable. Previously this returned early and
            // the event vanished — no bell row AND no push, silently. Deliver
            // in-process instead; the DB circuit breaker keeps it fast, and
            // canSendToUser fails open so dedupe never blocks delivery here.
            logger.warn('NotificationService: Queue unavailable — delivering directly (degraded mode).');
            await this.sendDirect(event);
            return;
        }

        const userIds = Array.isArray(recipients) ? recipients : [recipients];
        const MAX_FANOUT = 50000;
        const targetUsers = userIds.slice(0, MAX_FANOUT);

        // A network flap can stall add() for minutes (queue connection uses
        // maxRetriesPerRequest: null). Time-box awaited enqueues; once the queue
        // lags, enqueue remaining batches WITHOUT awaiting — ioredis' offline
        // queue still holds them for delivery on reconnect, so the request path
        // never blocks on a dead link and no batch is lost.
        let queueLagging = false;
        for (let i = 0; i < targetUsers.length; i += BATCH_SIZE) {
            const batch = targetUsers.slice(i, i + BATCH_SIZE);

            const addPromise = notificationQueue.add('send-notification', {
                userIds: batch,
                type,
                priority,
                data,
                eventId: eventId || crypto.randomUUID()
            }, {
                priority: this.getPriorityValue(priority),
                delay: i > 0 ? (i / BATCH_SIZE) * 100 : 0
            });

            if (queueLagging) {
                addPromise.catch((e) => logger.warn(`NotificationService: buffered batch enqueue failed: ${e.message}`));
                continue;
            }
            try {
                let timer;
                await Promise.race([
                    addPromise,
                    new Promise((_, reject) => {
                        timer = setTimeout(() => reject(new Error('queue add timed out')), 5000);
                        timer.unref();
                    }),
                ]);
                clearTimeout(timer);
            } catch (e) {
                queueLagging = true;
                logger.warn(`NotificationService: queue add lagging (${e.message}); remaining batches enqueue without awaiting.`);
                addPromise.catch(() => { }); // race already subscribed; keep explicit consumer
            }
        }
    }

    /**
     * Degraded-mode delivery: run the same per-user pipeline (bell row +
     * FCM) in-process when no queue is available. Shared logic lives in
     * notificationDelivery so this and the worker cannot drift apart.
     */
    static async sendDirect(event) {
        const { type, priority, recipients, data, eventId } = event;
        const userIds = Array.isArray(recipients) ? recipients : [recipients];
        const MAX_FANOUT = 50000;
        const resolvedEventId = eventId || crypto.randomUUID();

        for (const userId of userIds.slice(0, MAX_FANOUT)) {
            try {
                await require('./notificationDelivery').deliverNotificationToUser(userId, {
                    type, priority, data, eventId: resolvedEventId
                });
            } catch (e) {
                logger.error(`NotificationService: direct delivery failed for ${userId}:`, e.message);
            }
        }
    }

    /**
     * Direct FCM push to a single device token. Used by the delivery-queue
     * worker as the offline-DM fallback when the recipient's socket is
     * unreachable (was called but never implemented — every offline push
     * threw "sendPush is not a function").
     */
    static async sendPush({ token, title, body, data = {} }) {
        if (!token) return null;
        const { sendFcmNotification } = require('../utils/fcm');
        return sendFcmNotification([token], title, body, data);
    }

    static getPriorityValue(priority) {
        switch (priority) {
            case 'HIGH': return 1;
            case 'MEDIUM': return 5;
            case 'LOW': return 10;
            default: return 5;
        }
    }

    static async canSendToUser(userId, eventId, type = null) {
        if (!connection) return true; // Fail-open if no connection

        const dedupeKey = `notif:dedupe:${userId}:${eventId}`;
        // Per-user cooldown MUST be scoped per type: a single per-user key
        // silently dropped the second notification of ANY kind within 5s
        // (e.g. a message + a like in the same window — the like vanished).
        const cooldownKey = `notif:cooldown:${userId}:${type || 'any'}`;

        const isDuplicate = await connection.get(dedupeKey);
        if (isDuplicate) return false;

        const inCooldown = await connection.get(cooldownKey);
        if (inCooldown) return false;

        await connection.setex(dedupeKey, 60, '1');
        await connection.setex(cooldownKey, 5, '1');

        return true;
    }

}

module.exports = NotificationService;
