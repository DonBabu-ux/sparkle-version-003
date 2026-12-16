require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const pool = require('../config/database');

async function migrateLiveStarComments() {
    console.log('🚀 Running LIVE Star Comments & Gift Idempotency migration...');
    try {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS live_star_comments (
                id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                comment_id VARCHAR(64) NOT NULL UNIQUE,
                stream_id VARCHAR(36) NOT NULL,
                sender_id VARCHAR(36) NOT NULL,
                recipient_id VARCHAR(36) NOT NULL,
                tier ENUM('standard', 'premium') NOT NULL DEFAULT 'standard',
                coins INT UNSIGNED NOT NULL,
                duration_seconds INT UNSIGNED NOT NULL,
                content VARCHAR(200) NOT NULL,
                client_request_id VARCHAR(64) NULL,
                expires_at DATETIME NOT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_lsc_idempotency (stream_id, sender_id, client_request_id),
                INDEX idx_lsc_stream_exp (stream_id, expires_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `);
        console.log('✅ live_star_comments table ready');

        // Ensure live_stream_gifts has client_request_id for idempotency
        const [giftCols] = await pool.query(`
            SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'live_stream_gifts'
        `);
        const giftColSet = new Set(giftCols.map(c => c.COLUMN_NAME.toLowerCase()));
        if (!giftColSet.has('gift_id')) {
            await pool.query(`ALTER TABLE live_stream_gifts ADD COLUMN gift_id VARCHAR(50) NULL`);
        }
        if (!giftColSet.has('client_request_id')) {
            await pool.query(`ALTER TABLE live_stream_gifts ADD COLUMN client_request_id VARCHAR(64) NULL`);
            await pool.query(`ALTER TABLE live_stream_gifts ADD UNIQUE KEY uq_lsg_idempotency (stream_id, sender_id, client_request_id)`);
            console.log('✅ Added idempotency column to live_stream_gifts');
        }

        console.log('✅ LIVE Star Comments & Gift Idempotency migration completed!');
        return true;
    } catch (err) {
        console.error('❌ Migration error:', err);
        throw err;
    }
}

if (require.main === module) {
    migrateLiveStarComments()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
}

module.exports = migrateLiveStarComments;
