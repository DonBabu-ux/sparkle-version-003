require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

async function inspectExtra() {
  const tables = [
    { table: 'clubs', cols: ['logo_url', 'banner_url'] },
    { table: 'confessions', cols: ['image_url'] },
    { table: 'groups', cols: ['icon_url', 'cover_image'] },
    { table: 'group_chats', cols: ['photo_url'] },
    { table: 'post_media', cols: ['media_url'] },
    { table: 'story_stickers', cols: ['config'] },
    { table: 'highlights', cols: ['cover_url'] },
    { table: 'marketplace_messages', cols: ['media_url', 'message_text'] },
    { table: 'stories', cols: ['thumbnail_url'] },
    { table: 'moments', cols: ['thumbnail_url', 'streaming_url'] },
    { table: 'messages', cols: ['content', 'metadata'] }
  ];

  for (const t of tables) {
    for (const c of t.cols) {
      const [rows] = await pool.query(`
        SELECT * FROM \`${t.table}\` WHERE \`${c}\` LIKE '%res.cloudinary.com%' LIMIT 3
      `);
      console.log(`\n=== Table ${t.table}.${c} (${rows.length} sample) ===`);
      for (const r of rows) {
        const val = typeof r[c] === 'object' ? JSON.stringify(r[c]) : String(r[c] || '');
        console.log(`  Sample value:`, val.slice(0, 100));
      }
    }
  }
  process.exit(0);
}

inspectExtra();
