require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

(async () => {
  const alters = [
    `ALTER TABLE media_registry ADD COLUMN source_feature VARCHAR(64) DEFAULT NULL AFTER category`,
    `ALTER TABLE media_registry ADD COLUMN backup_status ENUM('pending','processing','completed','failed','skipped') DEFAULT 'pending' AFTER b2_backup_synced`,
    `ALTER TABLE media_registry ADD COLUMN backup_provider VARCHAR(32) DEFAULT NULL`,
    `ALTER TABLE media_registry ADD COLUMN backup_object_key VARCHAR(512) DEFAULT NULL`,
    `ALTER TABLE media_registry ADD COLUMN backup_checksum VARCHAR(64) DEFAULT NULL`,
  ];

  for (const sql of alters) {
    try {
      await pool.query(sql);
      console.log('✅ Added column:', sql.substring(37, 80));
    } catch (e) {
      console.log('⏭  Skip (already exists):', e.message.substring(0, 80));
    }
  }

  // Backfill backup_status from legacy b2_backup_synced
  try {
    const [r1] = await pool.query(
      "UPDATE media_registry SET backup_status = 'completed' WHERE b2_backup_synced = 1 AND backup_status = 'pending'"
    );
    console.log('✅ Backfilled completed rows:', r1.affectedRows);
  } catch (e) {
    console.warn('⚠️  Backfill error:', e.message.substring(0, 80));
  }

  // Extend category enum
  try {
    await pool.query(
      "ALTER TABLE media_registry MODIFY COLUMN category ENUM('story','post','reel','confession','profile','message','temporary','system','marketplace','moment','voice','highlight') DEFAULT 'temporary'"
    );
    console.log('✅ Category enum updated');
  } catch (e) {
    console.warn('⚠️  Enum alter:', e.message.substring(0, 80));
  }

  // Indexes
  for (const idx of [
    'CREATE INDEX idx_media_backup_status ON media_registry (backup_status, storage_provider)',
    'CREATE INDEX idx_media_source_feature ON media_registry (source_feature(32))',
  ]) {
    try {
      await pool.query(idx);
      console.log('✅ Index created');
    } catch (e) {
      console.log('⏭  Index skip:', e.message.substring(0, 60));
    }
  }

  // Show result
  const [cols] = await pool.query(
    "SELECT COLUMN_NAME, COLUMN_TYPE, COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = 'media_registry' AND TABLE_SCHEMA = DATABASE() ORDER BY ORDINAL_POSITION"
  );
  const backupCols = cols.filter(c => c.COLUMN_NAME.startsWith('backup') || c.COLUMN_NAME === 'source_feature');
  console.log('\n🗂  Backup-related columns now in media_registry:');
  backupCols.forEach(c => console.log(`   ${c.COLUMN_NAME}: ${c.COLUMN_TYPE} DEFAULT ${c.COLUMN_DEFAULT}`));

  console.log('\n✅ Migration complete!');
  process.exit(0);
})();
