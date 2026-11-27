'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

async function check() {
  const [p] = await pool.query("SELECT COUNT(post_id) as c FROM posts WHERE media_url LIKE '%pub-c4e59fbe%' OR media_url LIKE '%.r2.dev%'");
  const [s] = await pool.query("SELECT COUNT(story_id) as c FROM stories WHERE media_url LIKE '%pub-c4e59fbe%' OR media_url LIKE '%.r2.dev%'");
  const [m] = await pool.query("SELECT COUNT(moment_id) as c FROM moments WHERE media_url LIKE '%pub-c4e59fbe%' OR media_url LIKE '%.r2.dev%'");
  const [u] = await pool.query("SELECT COUNT(user_id) as c FROM users WHERE avatar_url LIKE '%pub-c4e59fbe%' OR avatar_url LIKE '%.r2.dev%'");
  const [msg] = await pool.query("SELECT COUNT(message_id) as c FROM messages WHERE media_url LIKE '%pub-c4e59fbe%' OR media_url LIKE '%.r2.dev%'");
  const [lm] = await pool.query("SELECT COUNT(media_id) as c FROM listing_media WHERE media_url LIKE '%pub-c4e59fbe%' OR media_url LIKE '%.r2.dev%'");

  console.log('--- R2 URLs in Content Tables ---');
  console.log('Posts          :', p[0].c);
  console.log('Stories        :', s[0].c);
  console.log('Moments/Reels  :', m[0].c);
  console.log('User Avatars   :', u[0].c);
  console.log('Messages       :', msg[0].c);
  console.log('Listing Media  :', lm[0].c);

  // Cloudinary remaining
  const [cp] = await pool.query("SELECT COUNT(post_id) as c FROM posts WHERE media_url LIKE '%res.cloudinary.com%'");
  const [cs] = await pool.query("SELECT COUNT(story_id) as c FROM stories WHERE media_url LIKE '%res.cloudinary.com%'");
  const [cm] = await pool.query("SELECT COUNT(moment_id) as c FROM moments WHERE media_url LIKE '%res.cloudinary.com%'");
  const [cu] = await pool.query("SELECT COUNT(user_id) as c FROM users WHERE avatar_url LIKE '%res.cloudinary.com%'");
  const [cmsg] = await pool.query("SELECT COUNT(message_id) as c FROM messages WHERE media_url LIKE '%res.cloudinary.com%'");
  const [clm] = await pool.query("SELECT COUNT(media_id) as c FROM listing_media WHERE media_url LIKE '%res.cloudinary.com%'");

  console.log('\n--- Cloudinary URLs Remaining in Content Tables ---');
  console.log('Posts          :', cp[0].c);
  console.log('Stories        :', cs[0].c);
  console.log('Moments/Reels  :', cm[0].c);
  console.log('User Avatars   :', cu[0].c);
  console.log('Messages       :', cmsg[0].c);
  console.log('Listing Media  :', clm[0].c);

  const [[totalReg]] = await pool.query("SELECT COUNT(*) as c FROM media_registry");
  console.log('\nTotal rows in media_registry:', totalReg.c);

  process.exit(0);
}

check().catch(e => { console.error(e); process.exit(1); });
