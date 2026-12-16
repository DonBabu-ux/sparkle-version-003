require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const pool = require('../config/database');

async function migrateLiveLifecycleAndIndicator() {
    console.log('🚀 Running LIVE Lifecycle & Story Indicator Expiry migration...');
    try {
        const [cols] = await pool.query(`
            SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'live_streams'
        `);
        const colSet = new Set(cols.map(c => c.COLUMN_NAME.toLowerCase()));

        if (!colSet.has('last_heartbeat_at')) {
            await pool.query(`ALTER TABLE live_streams ADD COLUMN last_heartbeat_at DATETIME NULL DEFAULT CURRENT_TIMESTAMP`);
            console.log('✅ Added live_streams.last_heartbeat_at');
        }
        if (!colSet.has('indicator_expires_at')) {
            await pool.query(`ALTER TABLE live_streams ADD COLUMN indicator_expires_at DATETIME NULL`);
            console.log('✅ Added live_streams.indicator_expires_at');
        }
        if (!colSet.has('peak_viewers')) {
            await pool.query(`ALTER TABLE live_streams ADD COLUMN peak_viewers INT UNSIGNED NOT NULL DEFAULT 0`);
            console.log('✅ Added live_streams.peak_viewers');
        }

        console.log('✅ LIVE Lifecycle & Story Indicator Expiry migration completed!');
        return true;
    } catch (err) {
        console.error('❌ Migration error:', err);
        throw err;
    }
}

if (require.main === module) {
    migrateLiveLifecycleAndIndicator()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
}

module.exports = migrateLiveLifecycleAndIndicator;
