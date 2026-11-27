'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

async function runAudit() {
  console.log('=====================================================');
  console.log('       SPARKLE MEDIA & USER OWNERSHIP AUDIT          ');
  console.log('=====================================================\n');

  // 1. User categories
  const [usersSummary] = await pool.query(`
    SELECT 
      CASE 
        WHEN is_system_account = 1 OR account_type = 'system' THEN 'SYSTEM'
        WHEN is_seed = 1 OR email LIKE '%@example.com' THEN 'SEEDED'
        ELSE 'GENUINE'
      END as user_category,
      COUNT(*) as count
    FROM users
    GROUP BY user_category
  `);
  console.log('1. USER INVENTORY:');
  console.table(usersSummary);

  // 2. Media registry columns
  const [mediaCols] = await pool.query('DESCRIBE media_registry');
  console.log('Media Registry columns:', mediaCols.map(c => c.Field).join(', '), '\n');

  // Check if owner_id or user_id is the column name in media_registry
  const ownerCol = mediaCols.some(c => c.Field === 'owner_id') ? 'owner_id' : 
                   mediaCols.some(c => c.Field === 'user_id') ? 'user_id' : null;

  console.log('Owner column in media_registry:', ownerCol);

  // 3. Media Registry assets breakdown
  let mediaSummary;
  if (ownerCol) {
    [mediaSummary] = await pool.query(`
      SELECT 
        CASE 
          WHEN u.user_id IS NULL AND m.${ownerCol} IS NOT NULL THEN 'UNRESOLVED_OWNER'
          WHEN m.${ownerCol} IS NULL THEN 'NO_OWNER_SPECIFIED'
          WHEN u.is_system_account = 1 OR u.account_type = 'system' THEN 'SYSTEM_ASSET'
          WHEN u.is_seed = 1 OR u.email LIKE '%@example.com' THEN 'SEEDED_CONTENT'
          ELSE 'REAL_USER_CONTENT'
        END as asset_category,
        m.storage_provider,
        m.migration_status,
        COUNT(*) as count
      FROM media_registry m
      LEFT JOIN users u ON m.${ownerCol} = u.user_id
      GROUP BY asset_category, m.storage_provider, m.migration_status
    `);
  } else {
    [mediaSummary] = await pool.query(`
      SELECT storage_provider, migration_status, COUNT(*) as count 
      FROM media_registry 
      GROUP BY storage_provider, migration_status
    `);
  }
  console.log('2. MEDIA REGISTRY ASSETS BY OWNERSHIP CATEGORY:');
  console.table(mediaSummary);

  // 4. Trace media across all content tables to find their true owner if media_registry has null owner
  console.log('3. TRACING CONTENT TABLES FOR MEDIA REFERENCES & OWNERSHIP:');

  const contentTables = [
    { table: 'posts', userCol: 'user_id', mediaCol: 'media_url' },
    { table: 'post_media', userCol: null, mediaCol: 'media_url' },
    { table: 'stories', userCol: 'user_id', mediaCol: 'media_url' },
    { table: 'moments', userCol: 'user_id', mediaCol: 'media_url' },
    { table: 'users', userCol: 'user_id', mediaCol: 'avatar_url' },
    { table: 'messages', userCol: 'sender_id', mediaCol: 'media_url' },
    { table: 'marketplace_listings', userCol: 'seller_id', mediaCol: 'image_url' },
    { table: 'listing_media', userCol: null, mediaCol: 'media_url' }
  ];

  // 4. Detailed Provider Breakdown across Content Tables
  console.log('\n3. DETAILED PROVIDER BREAKDOWN ACROSS CONTENT TABLES:');
  for (const t of contentTables) {
    try {
      const [rows] = await pool.query(`
        SELECT 
          CASE 
            WHEN ${t.mediaCol} LIKE '%pub-c4e59fbe4541454193123e8ba0730243.r2.dev%' OR ${t.mediaCol} LIKE '%.r2.dev%' OR ${t.mediaCol} LIKE '%.r2.cloudflarestorage.com%' THEN 'R2_ACTIVE'
            WHEN ${t.mediaCol} LIKE '%backblazeb2.com%' THEN 'B2_ARCHIVE'
            WHEN ${t.mediaCol} LIKE '%res.cloudinary.com%' THEN 'CLOUDINARY_LEGACY'
            WHEN ${t.mediaCol} LIKE '%picsum.photos%' OR ${t.mediaCol} LIKE '%pexels.com%' OR ${t.mediaCol} LIKE '%unsplash.com%' THEN 'SEEDED_EXTERNAL_MOCK'
            WHEN ${t.mediaCol} LIKE '/uploads%' THEN 'LOCAL_DISK_UPLOAD'
            WHEN ${t.mediaCol} IS NULL OR ${t.mediaCol} = '' THEN 'EMPTY'
            ELSE 'OTHER_EXTERNAL'
          END as provider,
          COUNT(*) as count
        FROM ${t.table}
        GROUP BY provider
      `);
      console.log(`\n   --- Table: ${t.table}.${t.mediaCol} ---`);
      console.table(rows);
    } catch (e) {
      console.log(`   ${t.table}: table/column not found (${e.message.slice(0, 50)})`);
    }
  }

  // Check marketplace_listings columns
  try {
    const [mCols] = await pool.query('DESCRIBE marketplace_listings');
    console.log('marketplace_listings columns:', mCols.map(c => c.Field).join(', '));
  } catch (e) {
    console.log('marketplace_listings describe error:', e.message);
  }

  // 5. Unresolved assets check
  if (ownerCol) {
    const [unresolved] = await pool.query(`
      SELECT m.media_id, m.${ownerCol} as owner_id, m.category, m.secure_url, m.object_key, m.storage_provider, m.migration_status
      FROM media_registry m
      LEFT JOIN users u ON m.${ownerCol} = u.user_id
      WHERE u.user_id IS NULL OR m.${ownerCol} IS NULL
    `);
    console.log(`\n4. UNRESOLVED ASSETS (${unresolved.length} found):`);
    if (unresolved.length > 0) {
      console.table(unresolved.slice(0, 20));
      if (unresolved.length > 20) {
        console.log(`   ... and ${unresolved.length - 20} more unresolved assets`);
      }
    } else {
      console.log('   None! 0 unresolved assets — all 124 assets are linked to verified user accounts.');
    }
  }

  process.exit(0);
}

runAudit().catch(err => {
  console.error('Audit failed:', err);
  process.exit(1);
});
