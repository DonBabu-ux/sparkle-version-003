/**
 * MediaBackupQueue — Durable BullMQ backup job queue
 *
 * Enqueues async backup jobs from primary providers (Cloudinary/R2) → B2.
 * Jobs survive server restarts (Redis-backed). Never blocks primary uploads.
 */

const { Queue } = require('bullmq');
const { connection } = require('../../utils/queue');
const logger = require('../../utils/logger');

const QUEUE_NAME = 'media-backup';

const BACKUP_JOB_OPTIONS = {
    attempts: 5,
    backoff: {
        type: 'exponential',
        delay: 2000,  // 2s, 4s, 8s, 16s, 32s
    },
    removeOnComplete: false,   // keep for audit trail
    removeOnFail: false,       // keep for investigation
};

let backupQueue = null;

if (connection) {
    try {
        backupQueue = new Queue(QUEUE_NAME, {
            connection,
            defaultJobOptions: BACKUP_JOB_OPTIONS,
        });
        logger.info(`[MediaBackupQueue] Queue "${QUEUE_NAME}" initialized`);
    } catch (err) {
        logger.error('[MediaBackupQueue] Failed to create queue:', err.message);
    }
} else {
    logger.warn('[MediaBackupQueue] Redis unavailable — backup queue disabled');
}

class MediaBackupQueue {
    /**
     * Enqueue a backup job for a media asset.
     * Non-blocking: caller should not await the result.
     *
     * @param {string} assetId        - media_registry.media_id
     * @param {string} sourceProvider - 'r2' or 'cloudinary'
     * @param {string} sourceKey      - object key / public_id
     * @param {string} contentType    - MIME type
     * @param {object} opts           - optional overrides
     */
    static async enqueueBackup(assetId, sourceProvider, sourceKey, contentType, opts = {}) {
        if (!backupQueue) {
            logger.warn('[MediaBackupQueue] Queue unavailable — backup skipped for', assetId);
            return null;
        }

        const jobId = `backup-${assetId}-${Date.now()}`;
        const jobData = {
            assetId,
            sourceProvider,
            sourceKey,
            contentType: contentType || 'application/octet-stream',
            destProvider: 'b2',
            enqueuedAt: new Date().toISOString(),
            ...opts,
        };

        try {
            const job = await backupQueue.add('backup-asset', jobData, {
                ...BACKUP_JOB_OPTIONS,
                jobId,
            });
            logger.info(`[MediaBackupQueue] Enqueued backup job ${job.id} for asset ${assetId} (${sourceProvider})`);
            return job.id;
        } catch (err) {
            logger.error(`[MediaBackupQueue] Failed to enqueue backup for ${assetId}:`, err.message);
            return null;
        }
    }

    /**
     * Enqueue a database backup job.
     */
    static async enqueueDatabaseBackup(opts = {}) {
        if (!backupQueue) {
            logger.warn('[MediaBackupQueue] Queue unavailable — DB backup skipped');
            return null;
        }

        const jobId = `db-backup-${Date.now()}`;
        try {
            const job = await backupQueue.add('backup-database', {
                type: 'database',
                enqueuedAt: new Date().toISOString(),
                ...opts,
            }, {
                attempts: 3,
                backoff: { type: 'exponential', delay: 5000 },
                removeOnComplete: false,
                removeOnFail: false,
                jobId,
            });
            logger.info(`[MediaBackupQueue] Enqueued DB backup job ${job.id}`);
            return job.id;
        } catch (err) {
            logger.error('[MediaBackupQueue] Failed to enqueue DB backup:', err.message);
            return null;
        }
    }

    /**
     * Get the status of a specific job.
     */
    static async getJobStatus(jobId) {
        if (!backupQueue) return { error: 'queue_disabled' };
        try {
            const job = await backupQueue.getJob(jobId);
            if (!job) return { error: 'not_found' };
            const state = await job.getState();
            return {
                id: job.id,
                state,
                data: job.data,
                progress: job.progress,
                attemptsMade: job.attemptsMade,
                failedReason: job.failedReason,
                finishedOn: job.finishedOn,
                processedOn: job.processedOn,
            };
        } catch (err) {
            return { error: err.message };
        }
    }

    /**
     * Get queue metrics for Telegram reports.
     */
    static async getQueueMetrics() {
        if (!backupQueue) return { disabled: true };
        try {
            const [waiting, active, completed, failed, delayed] = await Promise.all([
                backupQueue.getWaitingCount(),
                backupQueue.getActiveCount(),
                backupQueue.getCompletedCount(),
                backupQueue.getFailedCount(),
                backupQueue.getDelayedCount(),
            ]);
            return { waiting, active, completed, failed, delayed };
        } catch (err) {
            return { error: err.message };
        }
    }

    /**
     * Get recent failed jobs for admin review.
     */
    static async getFailedJobs(limit = 10) {
        if (!backupQueue) return [];
        try {
            return await backupQueue.getFailed(0, limit - 1);
        } catch (err) {
            logger.error('[MediaBackupQueue] Failed to fetch failed jobs:', err.message);
            return [];
        }
    }

    /**
     * Get recent completed jobs for admin review.
     */
    static async getCompletedJobs(limit = 10) {
        if (!backupQueue) return [];
        try {
            return await backupQueue.getCompleted(0, limit - 1);
        } catch (err) {
            logger.error('[MediaBackupQueue] Failed to fetch completed jobs:', err.message);
            return [];
        }
    }

    /**
     * Trigger an immediate retry of all failed jobs.
     */
    static async retryAllFailed() {
        if (!backupQueue) return 0;
        try {
            const failed = await backupQueue.getFailed(0, 99);
            await Promise.all(failed.map((j) => j.retry()));
            return failed.length;
        } catch (err) {
            logger.error('[MediaBackupQueue] retryAllFailed error:', err.message);
            return 0;
        }
    }

    static getQueue() {
        return backupQueue;
    }
}

module.exports = MediaBackupQueue;
