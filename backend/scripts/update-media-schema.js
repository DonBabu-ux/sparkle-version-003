'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

async function updateSchema() {
  try {
    await pool.query(`
      ALTER TABLE media_registry 
      MODIFY COLUMN category ENUM('story','post','reel','confession','profile','message','temporary','system','marketplace') NOT NULL DEFAULT 'post'
    `);
    console.log('✅ media_registry category enum updated with marketplace');
  } catch (e) {
    console.error('Schema update notice:', e.message);
  }

  // Also add b2_backup_synced column if not exists to track dual-storage backup
  try {
    await pool.query(`
      ALTER TABLE media_registry 
      ADD COLUMN b2_backup_synced TINYINT(1) DEFAULT 0 AFTER migration_error
    `);
    console.log('✅ Added b2_backup_synced column to media_registry');
  } catch (e) {
    // Column might already exist
    if (!e.message.includes('Duplicate column')) {
      console.log('b2_backup_synced column notice:', e.message);
    }
  }

  // Make cloudinary_public_id NULLable so non-Cloudinary or legacy rows don't collide on empty string
  try {
    await pool.query(`
      ALTER TABLE media_registry 
      MODIFY COLUMN cloudinary_public_id VARCHAR(255) NULL DEFAULT NULL
    `);
    console.log('✅ media_registry cloudinary_public_id made NULLable');
  } catch (e) {
    console.log('cloudinary_public_id notice:', e.message);
  }

  process.exit(0);
}

updateSchema();
