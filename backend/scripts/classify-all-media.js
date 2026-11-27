'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

async function classifyAllMedia() {
  console.log('=== COMPLETE SPARKLE MEDIA CLASSIFICATION & INVENTORY ===\n');

  // Load all users into memory for fast lookup
  const [users] = await pool.query(`
    SELECT user_id, name, username, email, is_seed, is_system_account, account_type 
    FROM users
  `);
  const userMap = new Map();
  for (const u of users) {
    let cat = 'GENUINE';
    if (u.is_system_account === 1 || u.account_type === 'system') cat = 'SYSTEM';
    else if (u.is_seed === 1 || (u.email && u.email.endsWith('@example.com'))) cat = 'SEEDED';
    userMap.set(u.user_id, { ...u, category: cat });
  }

  console.log(`Loaded ${userMap.size} users:`);
  const userStats = { GENUINE: 0, SEEDED: 0, SYSTEM: 0 };
  for (const u of userMap.values()) userStats[u.category]++;
  console.log(`- Genuine users: ${userStats.GENUINE}`);
  console.log(`- Seeded users : ${userStats.SEEDED}`);
  console.log(`- System users : ${userStats.SYSTEM}\n`);

  // Table queries
  const sources = [
    { table: 'posts', col: 'media_url', userCol: 'user_id', feature: 'post' },
    { table: 'stories', col: 'media_url', userCol: 'user_id', feature: 'story' },
    { table: 'moments', col: 'media_url', userCol: 'user_id', feature: 'moment' },
    { table: 'users', col: 'avatar_url', userCol: 'user_id', feature: 'avatar' },
    { table: 'messages', col: 'media_url', userCol: 'sender_id', feature: 'message' },
    { 
      table: 'listing_media', 
      col: 'media_url', 
      userCol: 'l.seller_id', 
      feature: 'marketplace',
      join: 'LEFT JOIN marketplace_listings l ON listing_media.listing_id = l.listing_id'
    }
  ];

  const allMedia = new Map(); // url -> { url, ownerId, ownerCategory, features: Set, tables: Set }

  for (const s of sources) {
    const joinClause = s.join || '';
    const sql = `SELECT ${s.table}.${s.col} as url, ${s.userCol} as owner_id FROM ${s.table} ${joinClause} WHERE ${s.table}.${s.col} LIKE '%res.cloudinary.com%'`;
    const [rows] = await pool.query(sql);

    for (const r of rows) {
      if (!r.url) continue;
      if (!allMedia.has(r.url)) {
        const u = userMap.get(r.owner_id);
        const ownerCategory = u ? u.category : (r.owner_id ? 'UNRESOLVED_UNKNOWN_USER' : 'NO_OWNER_SPECIFIED');
        allMedia.set(r.url, {
          url: r.url,
          ownerId: r.owner_id || null,
          ownerCategory,
          features: new Set([s.feature]),
          tables: new Set([s.table])
        });
      } else {
        const item = allMedia.get(r.url);
        item.features.add(s.feature);
        item.tables.add(s.table);
      }
    }
  }

  // Also include anything already in media_registry that might not be in content tables
  const [regRows] = await pool.query('SELECT secure_url, owner_id, category, storage_provider, migration_status FROM media_registry');
  for (const r of regRows) {
    if (!r.secure_url) continue;
    if (!allMedia.has(r.secure_url)) {
      const u = userMap.get(r.owner_id);
      const ownerCategory = u ? u.category : (r.owner_id ? 'UNRESOLVED_UNKNOWN_USER' : 'NO_OWNER_SPECIFIED');
      allMedia.set(r.secure_url, {
        url: r.secure_url,
        ownerId: r.owner_id || null,
        ownerCategory,
        features: new Set([r.category || 'media_registry']),
        tables: new Set(['media_registry'])
      });
    }
  }

  // Aggregate statistics
  const categoryCounts = {
    GENUINE: 0,
    SEEDED: 0,
    SYSTEM: 0,
    UNRESOLVED_UNKNOWN_USER: 0,
    NO_OWNER_SPECIFIED: 0
  };

  const unresolvedList = [];

  for (const [url, item] of allMedia.entries()) {
    categoryCounts[item.ownerCategory] = (categoryCounts[item.ownerCategory] || 0) + 1;
    if (item.ownerCategory.startsWith('UNRESOLVED') || item.ownerCategory.startsWith('NO_OWNER')) {
      unresolvedList.push({
        url,
        ownerId: item.ownerId,
        category: item.ownerCategory,
        features: Array.from(item.features).join(', ')
      });
    }
  }

  console.log('=== MEDIA ASSET OWNERSHIP BREAKDOWN ===');
  console.log(`Total unique Cloudinary / application assets discovered: ${allMedia.size}`);
  console.log(`- Genuine user media assets : ${categoryCounts.GENUINE}`);
  console.log(`- Seeded/API-generated media: ${categoryCounts.SEEDED}`);
  console.log(`- System assets             : ${categoryCounts.SYSTEM}`);
  console.log(`- Unresolved/Missing owner  : ${categoryCounts.UNRESOLVED_UNKNOWN_USER + categoryCounts.NO_OWNER_SPECIFIED}`);

  console.log('\n=== UNRESOLVED ASSETS LIST ===');
  if (unresolvedList.length > 0) {
    console.table(unresolvedList.slice(0, 25));
    if (unresolvedList.length > 25) {
      console.log(`... and ${unresolvedList.length - 25} more`);
    }
  } else {
    console.log('None! All assets resolve cleanly to valid user accounts.');
  }

  process.exit(0);
}

classifyAllMedia().catch(e => {
  console.error(e);
  process.exit(1);
});
