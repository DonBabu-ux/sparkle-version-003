/**
 * Backup Admin API Routes
 * Base: /api/admin/backup
 * Protected: requires admin auth (X-Admin-Session or super-admin JWT)
 */

const router = require('express').Router();
const { authMiddleware } = require('../../middleware/auth.middleware');
const pool = require('../../config/database');
const logger = require('../../utils/logger');

const MediaBackupQueue  = require('../../services/backup/MediaBackupQueue');
const DatabaseBackupService = require('../../services/backup/DatabaseBackupService');
const RestoreService    = require('../../services/backup/RestoreService');
const BackupScheduler   = require('../../services/backup/BackupScheduler');

// All backup routes require auth
router.use(authMiddleware);

// Admin guard
function requireAdmin(req, res, next) {
    if (!req.user?.isAdmin && !req.user?.role?.includes('admin')) {
        return res.status(403).json({ error: 'Admin access required' });
    }
    next();
}
router.use(requireAdmin);

// A driver message can carry internal paths, SQL fragments or credentials — it
// goes to the server log, never to the client.
function backupFailure(res, err, context) {
    logger.error(`[Backup] ${context}:`, err.message);
    return res.status(500).json({ error: 'Backup operation failed. Check server logs for details.' });
}

// ─── Queue metrics ────────────────────────────────────────────────────────────
router.get('/status', async (req, res) => {
    try {
        const metrics = await MediaBackupQueue.getQueueMetrics();
        const [regStats] = await pool.query(`
            SELECT storage_provider, backup_status, COUNT(*) as count
            FROM media_registry GROUP BY storage_provider, backup_status
        `);
        res.json({ queue: metrics, registry: regStats });
    } catch (err) {
        backupFailure(res, err, 'queue status');
    }
});

// Failed jobs
router.get('/failures', async (req, res) => {
    try {
        const jobs = await MediaBackupQueue.getFailedJobs(20);
        res.json({ count: jobs.length, jobs: jobs.map(j => ({
            id: j.id,
            assetId: j.data?.assetId,
            sourceProvider: j.data?.sourceProvider,
            sourceKey: j.data?.sourceKey,
            reason: j.failedReason,
            attemptsMade: j.attemptsMade,
        }))});
    } catch (err) {
        backupFailure(res, err, 'failed jobs');
    }
});

// Recent completed
router.get('/history', async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 10, 50);
        const jobs = await MediaBackupQueue.getCompletedJobs(limit);
        res.json({ count: jobs.length, jobs });
    } catch (err) {
        backupFailure(res, err, 'job history');
    }
});

// Retry all failed
router.post('/retry-failed', async (req, res) => {
    try {
        const retried = await MediaBackupQueue.retryAllFailed();
        res.json({ retried, message: `Retrying ${retried} failed jobs` });
    } catch (err) {
        backupFailure(res, err, 'retry failed jobs');
    }
});

// Trigger pending media backup
router.post('/trigger', async (req, res) => {
    try {
        await BackupScheduler.triggerPendingBackups();
        res.json({ triggered: true, message: 'Pending backup jobs enqueued' });
    } catch (err) {
        backupFailure(res, err, 'trigger pending backups');
    }
});

// Trigger database backup
router.post('/database', async (req, res) => {
    try {
        const jobId = await MediaBackupQueue.enqueueDatabaseBackup();
        res.json({ jobId, message: 'Database backup job queued' });
    } catch (err) {
        backupFailure(res, err, 'database backup');
    }
});

// Trigger integrity check
router.post('/integrity', async (req, res) => {
    try {
        await BackupScheduler.triggerIntegrityCheck();
        res.json({ triggered: true });
    } catch (err) {
        backupFailure(res, err, 'integrity check');
    }
});

// Restore a single asset
router.post('/restore/:assetId', async (req, res) => {
    try {
        const { assetId } = req.params;
        const { overwrite = false } = req.body;
        const result = await RestoreService.restoreMediaAsset(assetId, { overwrite });
        res.json(result);
    } catch (err) {
        backupFailure(res, err, 'restore asset');
    }
});

// Inspect a database backup (decrypt + list tables)
router.post('/db-inspect', async (req, res) => {
    try {
        const { b2Key } = req.body;
        if (!b2Key) return res.status(400).json({ error: 'b2Key required' });
        const result = await RestoreService.inspectDatabaseBackup(b2Key);
        res.json(result);
    } catch (err) {
        backupFailure(res, err, 'db inspect');
    }
});

// Recovery instructions
router.get('/restore-help', (req, res) => {
    res.json({ instructions: RestoreService.getRecoveryInstructions() });
});

// Storage provider health
router.get('/provider-health', async (req, res) => {
    try {
        const storageManager = require('../../services/storage/StorageManager');
        const health = await storageManager.healthCheckAll();
        res.json(health);
    } catch (err) {
        backupFailure(res, err, 'provider health');
    }
});

module.exports = router;
