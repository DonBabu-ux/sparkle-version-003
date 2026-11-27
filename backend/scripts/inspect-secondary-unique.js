require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

async function inspectSecondary() {
  const sources = [
    { table: 'clubs', col: 'logo_url' },
    { table: 'clubs', col: 'banner_url' },
    { table: 'confessions', col: 'image_url' },
    { table: 'groups', col: 'icon_url' },
    { table: 'groups', col: 'cover_image' },
    { table: 'group_chats', col: 'photo_url' },
    { table: 'post_media', col: 'media_url' },
    { table: 'highlights', col: 'cover_url' },
    { table: 'marketplace_messages', col: 'media_url' },
    { table: 'stories', col: 'thumbnail_url' },
    { table: 'moments', col: 'thumbnail_url' },
    { table: 'moments', col: 'streaming_url' }
  ];

  const urlMap = new Map();

  for (const s of sources) {
    const [rows] = await pool.query(`
      SELECT \`${s.col}\` as url FROM \`${s.table}\`
      WHERE \`${s.col}\` LIKE '%res.cloudinary.com%'
    `);
    for (const r of rows) {
      if (!r.url) continue;
      if (!urlMap.has(r.url)) {
        urlMap.set(r.url, [{ table: s.table, col: s.col }]);
      } else {
        urlMap.get(r.url).push({ table: s.table, col: s.col });
      }
    }
  }

  console.log(`Total unique Cloudinary URLs across all secondary tables: ${urlMap.size}`);
  
  // Also check how many of these unique URLs are ALREADY in media_registry (migrated to R2)!
  let alreadyMigrated = 0;
  for (const url of urlMap.keys()) {
    const [found] = await pool.query(
      'SELECT secure_url FROM media_registry WHERE storage_provider = "r2" AND (secure_url = ? OR cloudinary_public_id = ?)',
      [url, url]
    );
    if (found.length > 0) alreadyMigrated++;
  }

  console.log(`Of these ${urlMap.size} URLs, already registered in R2: ${alreadyMigrated}`);
  process.exit(0);
}

inspectSecondary();
