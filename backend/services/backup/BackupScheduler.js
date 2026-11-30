/**
 * BackupScheduler — Cron-based automatic backup scheduling
 *
 * Schedules:
 * - Every 5 min:  process pending backup queue
 * - Daily 2am:    full database backup
 * - Daily 6am:    integrity check on recent backups
 * - Weekly Mon 9am: storage usage report
 */

const cron = require('node-cron');
const pool = require('../../config/database');
const MediaBackupQueue = require('./MediaBackupQueue');
const DatabaseBackupService = require('./DatabaseBackupService');
const storageManager = require('../storage/StorageManager');
const logger = require('../../utils/logger');

const CRON_OPTS = { timezone: 'UTC' };

let _telegramBot = null;
function getTelegramBot() {
    if (!_telegramBot) {
        try { _telegramBot = require('../telegramBot.service'); } catch {}
    }
    return _telegramBot;
}

async function notifyAdmin(msg) {
    const bot = getTelegramBot();
    if (!bot) return;
    try {
        if (typeof bot.sendAdminMessage === 'function') await bot.sendAdminMessage(msg);
    } catch (err) {
        logger.warn('[BackupScheduler] Telegram notify failed:', err.message);
    }
}

/**
 * Process pending backup queue — enqueue assets with backup_status='pending'
 */
async function processPendingBackups() {
    try {
        const [rows] = await pool.query(
            `SELECT media_id, storage_provider, object_key, mime_type
             FROM media_registry
             WHERE backup_status = 'pending' OR backup_status IS NULL
             LIMIT 50`
        );

        if (rows.length === 0) return;

        logger.info(`[BackupScheduler] Enqueueing ${rows.length} pending backup jobs`);

        for (const row of rows) {
            await MediaBackupQueue.enqueueBackup(
                row.media_id,
                row.storage_provider,
                row.object_key,
                row.mime_type
            ).catch((err) => logger.error('[BackupScheduler] Enqueue error:', err.message));
        }
    } catch (err) {
        logger.error('[BackupScheduler] processPendingBackups error:', err.message);
    }
}

/**
 * Run daily database backup
 */
async function runDailyDatabaseBackup() {
    logger.info('[BackupScheduler] Starting scheduled daily DB backup');
    try {
        const result = await DatabaseBackupService.runBackup();
        await notifyAdmin(
            `✅ *Daily Database Backup Complete*\n` +
            `📅 ${new Date().toISOString().split('T')[0]}\n` +
            `📁 \`${result.b2Key}\`\n` +
            `📊 ${result.tables} tables, ${result.totalRows.toLocaleString()} rows\n` +
            `💾 ${result.sizeHuman} in ${result.elapsed}s`
        );
    } catch (err) {
        logger.error('[BackupScheduler] Daily DB backup failed:', err.message);
        await notifyAdmin(`❌ *Daily Database Backup FAILED*\n\`${err.message}\``, true);
    }
}

/**
 * Integrity check: verify a sample of recent backups still exist on B2
 */
async function runIntegrityCheck() {
    logger.info('[BackupScheduler] Running backup integrity check');
    try {
        const [rows] = await pool.query(
            `SELECT media_id, backup_provider, backup_object_key, backup_checksum
             FROM media_registry
             WHERE backup_status = 'completed' AND backup_object_key IS NOT NULL
             ORDER BY updated_at DESC
             LIMIT 20`
        );

        if (rows.length === 0) {
            logger.info('[BackupScheduler] No completed backups to check');
            return;
        }

        const b2Adapter = storageManager.getAdapter('b2');
        let passed = 0;
        let failed = 0;

        for (const row of rows) {
            try {
                const head = await b2Adapter.headObject({ key: row.backup_object_key });
                if (head?.exists) {
                    passed++;
                } else {
                    failed++;
                    logger.warn(`[BackupScheduler] Integrity FAIL: ${row.media_id} → ${row.backup_object_key}`);
                    await pool.query(
                        `UPDATE media_registry SET backup_status = 'failed', updated_at = NOW() WHERE media_id = ?`,
                        [row.media_id]
                    );
                }
            } catch (err) {
                failed++;
                logger.warn(`[BackupScheduler] Integrity check error for ${row.media_id}:`, err.message);
            }
        }

        logger.info(`[BackupScheduler] Integrity check: ${passed} passed, ${failed} failed`);

        if (failed > 0) {
            await notifyAdmin(
                `⚠️ *Backup Integrity Check*\n` +
                `✅ Passed: ${passed}\n❌ Failed: ${failed}\n` +
                `Run \`/backup_failures\` to review.`
            );
        }
    } catch (err) {
        logger.error('[BackupScheduler] Integrity check error:', err.message);
    }
}

/**
 * Weekly storage usage report
 */
async function runStorageReport() {
    logger.info('[BackupScheduler] Generating weekly storage report');
    try {
        const [stats] = await pool.query(`
            SELECT
                storage_provider,
                category,
                backup_status,
                COUNT(*) as count,
                SUM(file_size_bytes) as total_bytes
            FROM media_registry
            GROUP BY storage_provider, category, backup_status
            ORDER BY storage_provider, category
        `);

        const r2Count   = stats.filter(s => s.storage_provider === 'r2').reduce((a, b) => a + b.count, 0);
        const cldCount  = stats.filter(s => s.storage_provider === 'cloudinary').reduce((a, b) => a + b.count, 0);
        const backedUp  = stats.filter(s => s.backup_status === 'completed').reduce((a, b) => a + b.count, 0);
        const pending   = stats.filter(s => s.backup_status === 'pending' || !s.backup_status).reduce((a, b) => a + b.count, 0);
        const failed    = stats.filter(s => s.backup_status === 'failed').reduce((a, b) => a + b.count, 0);
        const total     = r2Count + cldCount;

        await notifyAdmin(
            `📊 *Weekly Storage Report*\n` +
            `📅 Week of ${new Date().toISOString().split('T')[0]}\n\n` +
            `☁️ Cloudinary assets: ${cldCount.toLocaleString()}\n` +
            `⚡ R2 assets: ${r2Count.toLocaleString()}\n` +
            `📦 Total: ${total.toLocaleString()}\n\n` +
            `✅ Backed up to B2: ${backedUp.toLocaleString()}\n` +
            `⏳ Pending backup: ${pending.toLocaleString()}\n` +
            `❌ Failed backup: ${failed.toLocaleString()}\n\n` +
            `Coverage: ${total > 0 ? ((backedUp / total) * 100).toFixed(1) : 0}%`
        );
    } catch (err) {
        logger.error('[BackupScheduler] Storage report error:', err.message);
    }
}

class BackupScheduler {
    constructor() {
        this.tasks = [];
        this.started = false;
    }

    start() {
        if (this.started) return;
        this.started = true;

        // Every 5 min: process pending backups
        this.tasks.push(
            cron.schedule('*/5 * * * *', processPendingBackups, { ...CRON_OPTS, name: 'pending-backups' })
        );

        // Daily at 2am UTC: database backup
        this.tasks.push(
            cron.schedule('0 2 * * *', runDailyDatabaseBackup, { ...CRON_OPTS, name: 'db-backup' })
        );

        // Daily at 6am UTC: integrity check
        this.tasks.push(
            cron.schedule('0 6 * * *', runIntegrityCheck, { ...CRON_OPTS, name: 'integrity-check' })
        );

        // Weekly Monday 9am UTC: storage report
        this.tasks.push(
            cron.schedule('0 9 * * 1', runStorageReport, { ...CRON_OPTS, name: 'storage-report' })
        );

        logger.info('[BackupScheduler] ✅ Started 4 cron jobs');
    }

    stop() {
        this.tasks.forEach((t) => t.stop());
        this.tasks = [];
        this.started = false;
        logger.info('[BackupScheduler] Stopped all cron jobs');
    }

    // Manual triggers for Telegram commands
    async triggerDatabaseBackup() { return await runDailyDatabaseBackup(); }
    async triggerIntegrityCheck() { return await runIntegrityCheck(); }
    async triggerStorageReport()  { return await runStorageReport(); }
    async triggerPendingBackups() { return await processPendingBackups(); }
}

module.exports = new BackupScheduler();
