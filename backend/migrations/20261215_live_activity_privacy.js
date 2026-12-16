require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const pool = require('../config/database');

async function migrateLiveActivityPrivacy() {
    console.log('🚀 Running LIVE Activity Privacy migration...');
    try {
        const [userCols] = await pool.query(`
            SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
        `);
        const userColSet = new Set(userCols.map(c => c.COLUMN_NAME.toLowerCase()));

        if (!userColSet.has('live_activity_visibility')) {
            await pool.query(`ALTER TABLE users ADD COLUMN live_activity_visibility VARCHAR(20) NOT NULL DEFAULT 'everyone'`);
            console.log('✅ Added users.live_activity_visibility');
        }
        if (!userColSet.has('live_visibility_apply_future')) {
            await pool.query(`ALTER TABLE users ADD COLUMN live_visibility_apply_future TINYINT(1) NOT NULL DEFAULT 1`);
            console.log('✅ Added users.live_visibility_apply_future');
        }

        const [streamCols] = await pool.query(`
            SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'live_streams'
        `);
        const streamColSet = new Set(streamCols.map(c => c.COLUMN_NAME.toLowerCase()));

        if (!streamColSet.has('visibility')) {
            await pool.query(`ALTER TABLE live_streams ADD COLUMN visibility VARCHAR(20) NOT NULL DEFAULT 'everyone'`);
            console.log('✅ Added live_streams.visibility');
        }

        console.log('✅ LIVE Activity Privacy migration completed!');
        return true;
    } catch (err) {
        console.error('❌ Migration error:', err);
        throw err;
    }
}

if (require.main === module) {
    migrateLiveActivityPrivacy()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
}

module.exports = migrateLiveActivityPrivacy;
