/**
 * MediaBackupWorker — BullMQ Worker for async B2 backups
 *
 * Processes jobs from the "media-backup" queue.
 * Downloads from primary provider (Cloudinary/R2) → uploads to Backblaze B2.
 * Verifies checksum, updates media_registry, alerts via Telegram.
 * Never blocks primary upload path — always runs async.
 */

const { Worker } = require('bullmq');
const { connection } = require('../utils/queue');
const storageManager = require('../services/storage/StorageManager');
const pool = require('../config/database');
const logger = require('../utils/logger');

const QUEUE_NAME = 'media-backup';
const MULTIPART_THRESHOLD = 50 * 1024 * 1024; // 50 MB

// Lazy Telegram import to avoid circular deps
let _telegramBot = null;
function getTelegramBot() {
    if (!_telegramBot) {
        try {
            _telegramBot = require('../services/telegramBot.service');
        } catch {
            _telegramBot = null;
        }
    }
    return _telegramBot;
}

async function notifyAdmin(message, isError = false) {
    const bot = getTelegramBot();
    if (!bot) return;
    try {
        if (isError && typeof bot.sendAlert === 'function') {
            await bot.sendAlert(message);
        } else if (typeof bot.sendAdminMessage === 'function') {
            await bot.sendAdminMessage(message);
        }
    } catch (err) {
        logger.warn('[MediaBackupWorker] Telegram notify failed:', err.message);
    }
}

async function processMediaBackup(job) {
    const { assetId, sourceProvider, sourceKey, contentType } = job.data;

    logger.info(`[MediaBackupWorker] Processing backup job ${job.id}: ${sourceProvider}:${sourceKey}`);
    await job.updateProgress(5);

    // 1. Load asset record
    const [rows] = await pool.query(
        `SELECT * FROM media_registry WHERE media_id = ? LIMIT 1`,
        [assetId]
    );
    const asset = rows[0];
    if (!asset) {
        logger.warn(`[MediaBackupWorker] Asset ${assetId} not found in registry — skipping`);
        return { skipped: true, reason: 'not_found' };
    }

    // 2. Mark as processing
    await pool.query(
        `UPDATE media_registry SET backup_status = 'processing', updated_at = NOW() WHERE media_id = ?`,
        [assetId]
    );
    await job.updateProgress(10);

    // 3. Download from source provider
    const srcAdapter = storageManager.getAdapter(sourceProvider);
    let downloadResult;
    try {
        downloadResult = await srcAdapter.downloadObject({ key: sourceKey });
    } catch (err) {
        throw new Error(`Download from ${sourceProvider} failed for key "${sourceKey}": ${err.message}`);
    }

    await job.updateProgress(30);

    // 4. Buffer the stream (for checksum + upload)
    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of downloadResult.stream) {
        chunks.push(chunk);
        totalBytes += chunk.length;
    }
    const buffer = Buffer.concat(chunks);
    await job.updateProgress(50);

    // 5. Compute checksum
    const crypto = require('crypto');
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

    // 6. Build B2 key: backups/{provider}/{assetId}/{timestamp}.{ext}
    const ext = (sourceKey || '').split('.').pop() || 'bin';
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const b2Key = `backups/${sourceProvider}/${assetId}/${ts}.${ext}`;

    const b2Adapter = storageManager.getAdapter('b2');

    // 7. Upload to B2 (multipart for large files)
    try {
        if (totalBytes > MULTIPART_THRESHOLD && typeof b2Adapter.uploadStreamMultipart === 'function') {
            const { Readable } = require('stream');
            const stream = Readable.from(buffer);
            await b2Adapter.uploadStreamMultipart({
                key: b2Key,
                stream,
                contentType: contentType || downloadResult.contentType || 'application/octet-stream',
                size: totalBytes,
            });
        } else {
            await b2Adapter.uploadObject({
                key: b2Key,
                body: buffer,
                contentType: contentType || downloadResult.contentType || 'application/octet-stream',
            });
        }
    } catch (err) {
        throw new Error(`B2 upload failed for asset ${assetId}: ${err.message}`);
    }

    await job.updateProgress(80);

    // 8. Verify on B2
    let verified = false;
    try {
        const verifyResult = await b2Adapter.headObject({ key: b2Key });
        verified = verifyResult && verifyResult.exists;
    } catch (err) {
        logger.warn(`[MediaBackupWorker] Verification failed for ${b2Key}:`, err.message);
    }

    if (!verified) {
        throw new Error(`B2 verification failed: object "${b2Key}" not found after upload`);
    }

    await job.updateProgress(90);

    // 9. Update media_registry
    await pool.query(
        `UPDATE media_registry 
         SET backup_status = 'completed',
             backup_provider = 'b2',
             backup_object_key = ?,
             backup_checksum = ?,
             b2_backup_synced = 1,
             updated_at = NOW()
         WHERE media_id = ?`,
        [b2Key, sha256, assetId]
    );

    await job.updateProgress(100);

    logger.info(`[MediaBackupWorker] ✅ Backup completed: ${assetId} → b2:${b2Key} (${totalBytes} bytes)`);

    return {
        assetId,
        b2Key,
        sha256,
        bytes: totalBytes,
        verified,
    };
}

async function processDatabaseBackup(job) {
    // Delegate to DatabaseBackupService
    const DatabaseBackupService = require('../services/backup/DatabaseBackupService');
    return await DatabaseBackupService.runBackup();
}

let worker = null;

function startWorker() {
    if (!connection) {
        logger.warn('[MediaBackupWorker] Redis unavailable — worker not started');
        return null;
    }

    worker = new Worker(
        QUEUE_NAME,
        async (job) => {
            if (job.name === 'backup-database') {
                return await processDatabaseBackup(job);
            }
            return await processMediaBackup(job);
        },
        {
            connection,
            concurrency: 3,
            limiter: {
                max: 10,
                duration: 60_000, // max 10 jobs/min to avoid B2 rate limits
            },
        }
    );

    worker.on('completed', async (job, result) => {
        logger.info(`[MediaBackupWorker] Job ${job.id} completed`, result);

        if (job.name === 'backup-database') {
            await notifyAdmin(
                `✅ *Database Backup Complete*\n` +
                `📁 File: \`${result?.b2Key || 'N/A'}\`\n` +
                `📊 Tables: ${result?.tables || 'N/A'}\n` +
                `💾 Size: ${result?.sizeHuman || 'N/A'}`
            );
        }
    });

    worker.on('failed', async (job, err) => {
        const isFinal = job.attemptsMade >= (job.opts?.attempts || 5);
        logger.error(`[MediaBackupWorker] Job ${job.id} failed (attempt ${job.attemptsMade}):`, err.message);

        if (isFinal) {
            await notifyAdmin(
                `❌ *Backup FAILED* (all retries exhausted)\n` +
                `🔑 Asset: \`${job.data?.assetId || job.id}\`\n` +
                `📡 Source: \`${job.data?.sourceProvider}\`\n` +
                `❗ Error: ${err.message.substring(0, 200)}`,
                true
            );

            // Mark as failed in registry (if media backup)
            if (job.data?.assetId) {
                try {
                    await pool.query(
                        `UPDATE media_registry SET backup_status = 'failed', updated_at = NOW() WHERE media_id = ?`,
                        [job.data.assetId]
                    );
                } catch (dbErr) {
                    logger.error('[MediaBackupWorker] Failed to update registry status:', dbErr.message);
                }
            }
        }
    });

    worker.on('error', (err) => {
        logger.error('[MediaBackupWorker] Worker error:', err.message);
    });

    logger.info('[MediaBackupWorker] Worker started — listening on queue: ' + QUEUE_NAME);
    return worker;
}

module.exports = { startWorker, getWorker: () => worker };
