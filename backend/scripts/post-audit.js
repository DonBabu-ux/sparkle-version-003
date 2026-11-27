require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

async function run() {
  // Posts with media  
  const [withMedia] = await pool.query("SELECT COUNT(*) as cnt FROM posts WHERE media_url IS NOT NULL AND media_url != ''");
  const [textOnly] = await pool.query("SELECT COUNT(*) as cnt FROM posts WHERE (media_url IS NULL OR media_url = '') AND post_type = 'text'");
  const [noMediaOther] = await pool.query("SELECT COUNT(*) as cnt FROM posts WHERE (media_url IS NULL OR media_url = '') AND post_type != 'text'");
  console.log('Posts with media_url:', withMedia[0].cnt, 'Text only:', textOnly[0].cnt, 'No media non-text:', noMediaOther[0].cnt);

  // Sample posts with media
  const [posts] = await pool.query(`
    SELECT p.post_id, p.user_id, p.content, p.media_url, p.media_type, p.is_seed, p.post_type, u.username
    FROM posts p JOIN users u ON p.user_id = u.user_id
    WHERE p.media_url IS NOT NULL AND p.media_url != ''
    ORDER BY p.created_at DESC LIMIT 5
  `);
  for (const p of posts) {
    console.log(JSON.stringify({ id: p.post_id.slice(0,8), user: p.username, seed: p.is_seed, type: p.post_type, mediaUrl: (p.media_url||'').slice(0,80) }));
  }

  // Check feed - what does the feed endpoint query return for posts with media?
  // Also check: how many seeded posts have actual image media
  const [seededWithMedia] = await pool.query("SELECT COUNT(*) as cnt FROM posts WHERE is_seed = 1 AND media_url IS NOT NULL AND media_url != ''");
  const [realWithMedia] = await pool.query("SELECT COUNT(*) as cnt FROM posts WHERE (is_seed = 0 OR is_seed IS NULL) AND media_url IS NOT NULL AND media_url != ''");
  console.log('\nSeeded posts WITH media:', seededWithMedia[0].cnt, 'Real posts WITH media:', realWithMedia[0].cnt);

  // Post type distribution
  const [byType] = await pool.query('SELECT post_type, COUNT(*) as cnt FROM posts GROUP BY post_type ORDER BY cnt DESC');
  console.log('\nPost types:');
  for (const t of byType) console.log(' ', t.post_type, ':', t.cnt);

  process.exit(0);
}
run().catch(e => { console.error(e.message); process.exit(1); });
