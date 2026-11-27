require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

async function inspect() {
  try {
    const [rows] = await pool.query(`
      SELECT m.moment_id, m.user_id, m.media_url, m.video_url, m.thumbnail_url, u.username, u.email
      FROM moments m
      LEFT JOIN users u ON m.user_id = u.user_id
      ORDER BY m.created_at ASC
    `);

    console.log(`Total moments: ${rows.length}`);
    const cloudinaryMoments = rows.filter(r => r.media_url && r.media_url.includes('res.cloudinary.com'));
    const r2Moments = rows.filter(r => r.media_url && r.media_url.includes('r2.dev'));
    console.log(`Cloudinary media_url moments remaining: ${cloudinaryMoments.length}`);
    console.log(`R2 media_url moments: ${r2Moments.length}`);

    // Check unique URLs in Cloudinary
    const uniqueUrls = new Set(cloudinaryMoments.map(r => r.media_url));
    console.log(`Unique Cloudinary media_url: ${uniqueUrls.size}`);

    // Also check video_url and thumbnail_url
    const cloudinaryVideoUrls = rows.filter(r => r.video_url && r.video_url.includes('res.cloudinary.com'));
    const cloudinaryThumbs = rows.filter(r => r.thumbnail_url && r.thumbnail_url.includes('res.cloudinary.com'));
    console.log(`Cloudinary video_url: ${cloudinaryVideoUrls.length}`);
    console.log(`Cloudinary thumbnail_url: ${cloudinaryThumbs.length}`);

    // Also check how many belong to real vs seeded users
    const [seeded] = await pool.query(`
      SELECT user_id FROM users
      WHERE email LIKE '%@example.com' 
         OR email LIKE '%@test.com'
         OR email LIKE '%@demo.com'
         OR username LIKE 'seed_%'
         OR username LIKE 'demo_%'
         OR username LIKE 'test_%'
         OR username LIKE 'user_%'
    `);
    const seededIds = new Set(seeded.map(s => s.user_id));

    let realCount = 0;
    let seededCount = 0;
    for (const m of cloudinaryMoments) {
      if (seededIds.has(m.user_id)) {
        seededCount++;
      } else {
        realCount++;
      }
    }
    console.log(`Cloudinary moments: ${realCount} from genuine users, ${seededCount} from seeded users`);
  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    process.exit(0);
  }
}

inspect();
