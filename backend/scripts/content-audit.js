require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');
const https = require('https');

async function fullAudit() {
  console.log('=== SPARKLE CONTENT AUDIT ===\n');

  // Posts breakdown
  const [postTotal] = await pool.query("SELECT COUNT(*) as cnt FROM posts");
  const [postR2] = await pool.query("SELECT COUNT(*) as cnt FROM posts WHERE media_url LIKE '%r2.dev%'");
  const [postCloud] = await pool.query("SELECT COUNT(*) as cnt FROM posts WHERE media_url LIKE '%cloudinary%'");
  const [postNullMedia] = await pool.query("SELECT COUNT(*) as cnt FROM posts WHERE media_url IS NULL OR media_url = ''");
  const [postSeeded] = await pool.query("SELECT COUNT(*) as cnt FROM posts WHERE is_seed = 1");
  const [postReal] = await pool.query("SELECT COUNT(*) as cnt FROM posts WHERE (is_seed = 0 OR is_seed IS NULL)");
  
  console.log('--- POSTS ---');
  console.log(`Total: ${postTotal[0].cnt}, R2: ${postR2[0].cnt}, Cloudinary: ${postCloud[0].cnt}, No media: ${postNullMedia[0].cnt}`);
  console.log(`Seeded posts: ${postSeeded[0].cnt}, Real posts: ${postReal[0].cnt}`);

  // Sample R2 migrated posts
  const [sampleR2] = await pool.query("SELECT post_id, user_id, media_url, is_seed FROM posts WHERE media_url LIKE '%r2.dev%' LIMIT 3");
  for (const p of sampleR2) {
    console.log(`\nR2 post ${p.post_id.slice(0,8)} (seed=${p.is_seed}): ${p.media_url}`);
    // Test the actual URL
    await new Promise(resolve => {
      const req = https.request(p.media_url, { method: 'HEAD' }, res => {
        console.log(`  -> HTTP ${res.statusCode} Content-Length=${res.headers['content-length']} Type=${res.headers['content-type']}`);
        resolve();
      });
      req.on('error', e => { console.log(`  -> ERROR: ${e.message}`); resolve(); });
      req.setTimeout(5000, () => { req.destroy(); console.log('  -> TIMEOUT'); resolve(); });
      req.end();
    });
  }

  // Check post_media table
  const [pmCols] = await pool.query('DESCRIBE post_media');
  console.log('\npost_media columns:', pmCols.map(c => c.Field).join(', '));
  const [pmSamples] = await pool.query("SELECT * FROM post_media WHERE media_url LIKE '%cloudinary%' LIMIT 2");
  if (pmSamples.length > 0) {
    console.log('Sample post_media Cloudinary records:', JSON.stringify(pmSamples[0]));
  }

  // Moments breakdown
  console.log('\n--- MOMENTS (REELS) ---');
  const [momTotal] = await pool.query("SELECT COUNT(*) as cnt FROM moments WHERE deleted_at IS NULL");
  const [momR2] = await pool.query("SELECT COUNT(*) as cnt FROM moments WHERE media_url LIKE '%r2.dev%' AND deleted_at IS NULL");
  const [momCloud] = await pool.query("SELECT COUNT(*) as cnt FROM moments WHERE media_url LIKE '%cloudinary%' AND deleted_at IS NULL");
  const [momReal] = await pool.query("SELECT COUNT(*) as cnt FROM moments m LEFT JOIN users u ON m.user_id = u.user_id WHERE m.deleted_at IS NULL AND (u.is_seed = 0 OR u.is_seed IS NULL) AND u.user_id IS NOT NULL");
  const [momSeed] = await pool.query("SELECT COUNT(*) as cnt FROM moments m LEFT JOIN users u ON m.user_id = u.user_id WHERE m.deleted_at IS NULL AND u.is_seed = 1");
  const [momSeedCloud] = await pool.query("SELECT COUNT(*) as cnt FROM moments m LEFT JOIN users u ON m.user_id = u.user_id WHERE m.deleted_at IS NULL AND u.is_seed = 1 AND m.media_url LIKE '%cloudinary%'");
  const [momSeedR2] = await pool.query("SELECT COUNT(*) as cnt FROM moments m LEFT JOIN users u ON m.user_id = u.user_id WHERE m.deleted_at IS NULL AND u.is_seed = 1 AND m.media_url LIKE '%r2.dev%'");
  
  console.log(`Total moments: ${momTotal[0].cnt}`);
  console.log(`  R2: ${momR2[0].cnt}, Cloudinary: ${momCloud[0].cnt}`);
  console.log(`  Real-user moments: ${momReal[0].cnt}`);
  console.log(`  Seeded moments: ${momSeed[0].cnt} (cloudinary: ${momSeedCloud[0].cnt}, r2: ${momSeedR2[0].cnt})`);

  // Users
  console.log('\n--- USERS ---');
  const [seedUsers] = await pool.query("SELECT COUNT(*) as cnt FROM users WHERE is_seed = 1");
  const [realUsers] = await pool.query("SELECT COUNT(*) as cnt FROM users WHERE (is_seed = 0 OR is_seed IS NULL) AND is_system_account = 0 AND account_status != 'deleted'");
  const [sysUsers] = await pool.query("SELECT COUNT(*) as cnt FROM users WHERE is_system_account = 1");
  console.log(`Seeded: ${seedUsers[0].cnt}, Real: ${realUsers[0].cnt}, System: ${sysUsers[0].cnt}`);

  // Media registry
  console.log('\n--- MEDIA REGISTRY ---');
  const [regStats] = await pool.query(`
    SELECT storage_provider, COUNT(*) as cnt, 
           ROUND(SUM(file_size_bytes)/1024/1024,1) as mb,
           SUM(b2_backup_synced) as b2_synced
    FROM media_registry
    GROUP BY storage_provider
  `);
  console.table(regStats);

  // Pexels API test
  console.log('\n--- PEXELS API ---');
  const pexelsKey = process.env.PEXELS_API_KEY;
  if (pexelsKey) {
    await new Promise(resolve => {
      const req = https.request({
        hostname: 'api.pexels.com',
        path: '/videos/search?query=lifestyle&per_page=1&orientation=portrait',
        method: 'GET',
        headers: { 'Authorization': pexelsKey }
      }, res => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          const json = JSON.parse(data);
          console.log(`Pexels API: HTTP ${res.statusCode}, total_results=${json.total_results || 'N/A'}, quota remaining=${res.headers['x-ratelimit-remaining'] || 'N/A'}`);
          resolve();
        });
      });
      req.on('error', e => { console.log('Pexels API error:', e.message); resolve(); });
      req.end();
    });
  } else {
    console.log('No PEXELS_API_KEY found!');
  }

  process.exit(0);
}

fullAudit().catch(err => {
  console.error('Audit error:', err.message);
  process.exit(1);
});
