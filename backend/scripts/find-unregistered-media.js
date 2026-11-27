'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

async function findUnregisteredCloudinary() {
  const [reg] = await pool.query('SELECT secure_url, cloudinary_public_id, object_key FROM media_registry');
  const registeredUrls = new Set(reg.map(r => r.secure_url).filter(Boolean));
  const registeredKeys = new Set(reg.map(r => r.object_key).filter(Boolean));
  const registeredPids = new Set(reg.map(r => r.cloudinary_public_id).filter(Boolean));

  console.log(`media_registry has ${reg.length} registered rows.`);

  const tables = [
    { name: 'posts', col: 'media_url', userCol: 'user_id' },
    { name: 'post_media', col: 'media_url', userCol: null },
    { name: 'stories', col: 'media_url', userCol: 'user_id' },
    { name: 'moments', col: 'media_url', userCol: 'user_id' },
    { name: 'users', col: 'avatar_url', userCol: 'user_id' },
    { name: 'messages', col: 'media_url', userCol: 'sender_id' },
    { name: 'listing_media', col: 'media_url', userCol: 'listing_id' }
  ];

  const uniqueUrls = new Map(); // url -> { table, owner, isSeed }

  for (const t of tables) {
    const ownerField = t.userCol ? t.userCol : "''";
    const [rows] = await pool.query(
      `SELECT ${t.col} as url, ${ownerField} as owner FROM ${t.name} WHERE ${t.col} LIKE '%res.cloudinary.com%'`
    );
    
    let unregCount = 0;
    for (const r of rows) {
      if (!registeredUrls.has(r.url)) {
        unregCount++;
        if (!uniqueUrls.has(r.url)) {
          uniqueUrls.set(r.url, { table: t.name, owner: r.owner });
        }
      }
    }
    console.log(`Table ${t.name}.${t.col}: ${rows.length} Cloudinary URLs, ${unregCount} not in media_registry`);
  }

  console.log(`\nTotal UNIQUE unregistered Cloudinary URLs found: ${uniqueUrls.size}`);

  // Sample check of what these unregistered URLs look like
  const samples = Array.from(uniqueUrls.entries()).slice(0, 10);
  console.log('\nSample unregistered URLs:');
  for (const [url, meta] of samples) {
    console.log(`- [${meta.table}] owner=${meta.owner}: ${url.slice(0, 85)}...`);
  }

  process.exit(0);
}

findUnregisteredCloudinary().catch(e => {
  console.error(e);
  process.exit(1);
});
