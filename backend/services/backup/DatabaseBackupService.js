/**
 * DatabaseBackupService — MySQL backup to Backblaze B2
 *
 * Uses mysql2 streaming queries (no mysqldump required).
 * Output: JSON per table → gzip → AES-256-GCM encrypt → upload to B2.
 * Key stored in BACKUP_ENCRYPTION_KEY env var (never on B2).
 */

const crypto = require('crypto');
const zlib = require('zlib');
const { Readable, pipeline: streamPipeline } = require('stream');
const { promisify } = require('util');
const pool = require('../../config/database');
const storageManager = require('../storage/StorageManager');
const logger = require('../../utils/logger');

const pipelineAsync = promisify(streamPipeline);

// Tables to back up (in dependency order)
const BACKUP_TABLES = [
    'users',
    'user_settings',
    'posts',
    'moments',
    'stories',
    'story_views',
    'messages',
    'message_reactions',
    'marketplace_listings',
    'comments',
    'likes',
    'follows',
    'notifications',
    'media_registry',
    'channels',
    'rooms',
];

// Sensitive columns to redact (not full rows — the data is encrypted at rest)
const REDACT_COLUMNS = {
    users: ['password_hash'],
};

const ALGO = 'aes-256-gcm';
const SALT_BYTES = 32;
const IV_BYTES = 16;
const TAG_BYTES = 16;
const KEY_ITERATIONS = 100_000;

function deriveKey(encryptionKey, salt) {
    return crypto.pbkdf2Sync(encryptionKey, salt, KEY_ITERATIONS, 32, 'sha256');
}

/**
 * Encrypt a Buffer with AES-256-GCM.
 * Output format: [salt(32)][iv(16)][tag(16)][ciphertext]
 */
function encryptBuffer(plainBuffer, encryptionKey) {
    const salt = crypto.randomBytes(SALT_BYTES);
    const iv = crypto.randomBytes(IV_BYTES);
    const key = deriveKey(encryptionKey, salt);

    const cipher = crypto.createCipheriv(ALGO, key, iv);
    const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
    const tag = cipher.getAuthTag();

    return Buffer.concat([salt, iv, tag, encrypted]);
}

/**
 * Dump a single table to a JSON Buffer.
 */
async function dumpTable(tableName) {
    const redactCols = REDACT_COLUMNS[tableName] || [];
    let rows;
    try {
        const [result] = await pool.query(`SELECT * FROM \`${tableName}\``);
        rows = result;
    } catch (err) {
        logger.warn(`[DatabaseBackupService] Skipping table "${tableName}": ${err.message}`);
        return { table: tableName, rows: [], error: err.message };
    }

    // Redact sensitive columns
    if (redactCols.length > 0) {
        rows = rows.map((row) => {
            const sanitized = { ...row };
            redactCols.forEach((col) => {
                if (sanitized[col] !== undefined) sanitized[col] = '[REDACTED]';
            });
            return sanitized;
        });
    }

    return { table: tableName, count: rows.length, rows };
}

class DatabaseBackupService {
    /**
     * Run a full database backup → encrypt → upload to B2.
     * Returns a summary object.
     */
    static async runBackup() {
        const encryptionKey = process.env.BACKUP_ENCRYPTION_KEY;
        if (!encryptionKey || encryptionKey.length < 16) {
            throw new Error('[DatabaseBackupService] BACKUP_ENCRYPTION_KEY missing or too short (min 16 chars)');
        }

        const startTime = Date.now();
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupDate = new Date().toISOString().split('T')[0];

        logger.info('[DatabaseBackupService] Starting database backup...');

        // 1. Dump all tables
        const tableData = {};
        let totalRows = 0;
        for (const table of BACKUP_TABLES) {
            const dump = await dumpTable(table);
            tableData[table] = dump;
            totalRows += dump.rows?.length || 0;
        }

        // 2. Serialize to JSON
        const jsonPayload = JSON.stringify({
            sparkle_backup: true,
            version: '1.0',
            created_at: new Date().toISOString(),
            tables: BACKUP_TABLES,
            data: tableData,
        });

        const jsonBuffer = Buffer.from(jsonPayload, 'utf8');
        logger.info(`[DatabaseBackupService] JSON payload: ${(jsonBuffer.length / 1024 / 1024).toFixed(2)} MB, ${totalRows} total rows`);

        // 3. Compress
        const compressed = await new Promise((resolve, reject) => {
            zlib.gzip(jsonBuffer, { level: 9 }, (err, result) => {
                if (err) reject(err);
                else resolve(result);
            });
        });
        logger.info(`[DatabaseBackupService] Compressed: ${(compressed.length / 1024 / 1024).toFixed(2)} MB`);

        // 4. Encrypt
        const encrypted = encryptBuffer(compressed, encryptionKey);
        const sha256 = crypto.createHash('sha256').update(encrypted).digest('hex');
        logger.info(`[DatabaseBackupService] Encrypted: ${(encrypted.length / 1024 / 1024).toFixed(2)} MB, SHA-256: ${sha256}`);

        // 5. Upload to B2
        const b2Key = `backups/database/${backupDate}/sparkle_db_${timestamp}.enc`;
        const b2Adapter = storageManager.getAdapter('b2');

        await b2Adapter.uploadObject({
            key: b2Key,
            body: encrypted,
            contentType: 'application/octet-stream',
        });

        // 6. Verify on B2
        const head = await b2Adapter.headObject({ key: b2Key });
        if (!head?.exists) {
            throw new Error(`[DatabaseBackupService] B2 verification failed for "${b2Key}"`);
        }

        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        const sizeHuman = `${(encrypted.length / 1024 / 1024).toFixed(2)} MB`;

        logger.info(`[DatabaseBackupService] ✅ Database backup complete: b2:${b2Key} (${sizeHuman}) in ${elapsed}s`);

        return {
            b2Key,
            sha256,
            tables: BACKUP_TABLES.length,
            totalRows,
            sizeHuman,
            elapsed,
            timestamp,
        };
    }

    /**
     * List recent database backups from B2 (prefix scan).
     */
    static async listRecentBackups(limit = 10) {
        const b2Adapter = storageManager.getAdapter('b2');
        try {
            if (typeof b2Adapter.listObjects === 'function') {
                const objects = await b2Adapter.listObjects({ prefix: 'backups/database/', limit });
                return objects;
            }
            return [];
        } catch (err) {
            logger.error('[DatabaseBackupService] listRecentBackups error:', err.message);
            return [];
        }
    }
}

module.exports = DatabaseBackupService;
