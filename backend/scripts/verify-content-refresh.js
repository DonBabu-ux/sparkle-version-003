#!/usr/bin/env node
/**
 * verify-content-refresh.js
 * 
 * Full verification report:
 * - Real user content preservation
 * - Seeded content counts
 * - R2 URL accessibility (sample check)
 * - Cloudinary remnants
 * - Engagement integrity
 * 
 * Usage: node backend/scripts/verify-content-refresh.js
 */
'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const mysql = require('mysql2/promise');
const https = require('https');
const http = require('http');

function headCheck(url) {
  return new Promise((resolve) => {
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) return resolve({ ok: false, status: 0, url });
    const client = url.startsWith('https') ? https : http;
    const req = client.request(url, { method: 'HEAD', timeout: 10000 }, (res) => {
      resolve({ ok: res.statusCode === 200, status: res.statusCode, url });
      res.resume();
    });
    req.on('error', () => resolve({ ok: false, status: 0, url }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 408, url }); });
    req.end();
  });
}

async function sampleCheck(urls, label, sampleSize = 5) {
  const sample = urls.sort(() => Math.random() - 0.5).slice(0, sampleSize);
  const results = await Promise.all(sample.map(headCheck));
  const ok = results.filter(r => r.ok).length;
  console.log(`  ${label}: ${ok}/${sample.length} responding (sample of ${urls.length} total)`);
  results.filter(r => !r.ok).forEach(r => console.log(`    ❌ ${r.status} ${r.url.substring(0, 80)}`));
  return { ok, total: sample.length };
}

async function main() {
  const conn = await mysql.createConnection(process.env.DATABASE_URL);
  console.log('Connected to DB ✅\n');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('        SPARKLE CONTENT VERIFICATION REPORT     ');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  // ── Users ─────────────────────────────────────────────────────────────────
  const [users] = await conn.execute(
    'SELECT COUNT(*) as total, SUM(is_seed=0) as real_cnt, SUM(is_seed=1) as seeded FROM users WHERE account_status="active"'
  );
  console.log('USERS');
  console.log(`  Total active: ${users[0].total} | Real: ${users[0].real_cnt} | Seeded: ${users[0].seeded}`);

  // ── Posts ─────────────────────────────────────────────────────────────────
  const [posts] = await conn.execute(
    'SELECT COUNT(*) as total, SUM(p.is_seed=0) as real_cnt, SUM(p.is_seed=1) as seeded FROM posts p'
  );
  const [postsWithMedia] = await conn.execute(
    'SELECT SUM(p.is_seed=0) as real_with_media, SUM(p.is_seed=1) as seeded_with_media FROM posts p WHERE media_url IS NOT NULL AND media_url != ""'
  );
  const [postsCloudinary] = await conn.execute(
    "SELECT COUNT(*) as cnt FROM posts WHERE media_url LIKE '%cloudinary%'"
  );
  const [postsR2] = await conn.execute(
    "SELECT media_url FROM posts WHERE (media_url LIKE '%r2.dev%' OR media_url LIKE '%r2.cloudflarestorage%') AND is_seed=0"
  );
  const [seedPostsR2] = await conn.execute(
    "SELECT media_url FROM posts WHERE (media_url LIKE '%r2.dev%' OR media_url LIKE '%r2.cloudflarestorage%') AND is_seed=1"
  );
  console.log('\nPOSTS');
  console.log(`  Total: ${posts[0].total} | Real: ${posts[0].real_cnt} | Seeded: ${posts[0].seeded}`);
  console.log(`  With media — Real: ${postsWithMedia[0].real_with_media} | Seeded: ${postsWithMedia[0].seeded_with_media}`);
  console.log(`  Cloudinary remnants: ${postsCloudinary[0].cnt} ⚠️`);
  console.log(`  R2 posts — Real: ${postsR2.length} | Seeded: ${seedPostsR2.length}`);
  if (postsR2.length > 0) {
    await sampleCheck(postsR2.map(r => r.media_url), 'Real post R2 URLs');
  }
  if (seedPostsR2.length > 0) {
    await sampleCheck(seedPostsR2.map(r => r.media_url), 'Seeded post R2 URLs');
  }

  // ── Moments ───────────────────────────────────────────────────────────────
  const [moments] = await conn.execute(
    'SELECT COUNT(*) as total FROM moments WHERE deleted_at IS NULL'
  );
  const [momentsByOwner] = await conn.execute(
    'SELECT u.is_seed, COUNT(*) as cnt FROM moments m JOIN users u ON m.user_id=u.user_id WHERE m.deleted_at IS NULL GROUP BY u.is_seed'
  );
  const [momentsCloud] = await conn.execute(
    "SELECT COUNT(*) as cnt FROM moments WHERE media_url LIKE '%cloudinary%' AND deleted_at IS NULL"
  );
  const [realMomentsR2] = await conn.execute(
    "SELECT m.media_url FROM moments m JOIN users u ON m.user_id=u.user_id WHERE u.is_seed=0 AND m.deleted_at IS NULL AND m.media_url LIKE '%r2.dev%'"
  );
  const [seededMomentsR2] = await conn.execute(
    "SELECT m.media_url FROM moments m JOIN users u ON m.user_id=u.user_id WHERE u.is_seed=1 AND m.deleted_at IS NULL AND m.media_url LIKE '%r2.dev%'"
  );
  const ownerBreakdown = {};
  momentsByOwner.forEach(r => { ownerBreakdown[r.is_seed === 1 ? 'seeded' : 'real'] = r.cnt; });
  console.log('\nMOMENTS (REELS)');
  console.log(`  Total: ${moments[0].total} | Real: ${ownerBreakdown.real || 0} | Seeded: ${ownerBreakdown.seeded || 0}`);
  console.log(`  Cloudinary remnants: ${momentsCloud[0].cnt} ⚠️`);
  console.log(`  R2 moments — Real: ${realMomentsR2.length} | Seeded: ${seededMomentsR2.length}`);
  if (realMomentsR2.length > 0) {
    await sampleCheck(realMomentsR2.map(r => r.media_url), 'Real moment R2 URLs');
  }

  // ── Avatars ───────────────────────────────────────────────────────────────
  const [avatarCloud] = await conn.execute(
    "SELECT COUNT(*) as cnt FROM users WHERE avatar_url LIKE '%cloudinary%'"
  );
  console.log('\nAVATARS');
  console.log(`  Cloudinary remnants: ${avatarCloud[0].cnt}`);

  // ── Marketplace ───────────────────────────────────────────────────────────
  const [listCloud] = await conn.execute(
    "SELECT COUNT(*) as cnt FROM listing_media WHERE media_url LIKE '%cloudinary%'"
  );
  console.log('\nMARKETPLACE');
  console.log(`  listing_media Cloudinary remnants: ${listCloud[0].cnt}`);

  // ── Media registry ────────────────────────────────────────────────────────
  const [registry] = await conn.execute(
    'SELECT storage_provider, COUNT(*) as count, SUM(file_size_bytes)/1024/1024 as mb FROM media_registry GROUP BY storage_provider'
  );
  console.log('\nMEDIA REGISTRY');
  registry.forEach(r => console.log(`  ${r.storage_provider}: ${r.count} assets, ${Math.round(r.mb || 0)} MB`));

  // ── Engagement ────────────────────────────────────────────────────────────
  try {
    const [sparks] = await conn.execute('SELECT COUNT(*) as cnt FROM sparks');
    const [seedSparks] = await conn.execute(
      "SELECT COUNT(*) as cnt FROM sparks s JOIN posts p ON s.post_id=p.post_id WHERE p.is_seed=1"
    );
    console.log('\nENGAGEMENT (SPARKS)');
    console.log(`  Total sparks: ${sparks[0].cnt} | On seeded posts: ${seedSparks[0].cnt}`);
  } catch {}

  try {
    const [comments] = await conn.execute('SELECT COUNT(*) as total, SUM(is_seed=1) as seeded FROM comments');
    console.log('\nENGAGEMENT (COMMENTS)');
    console.log(`  Total: ${comments[0].total} | Seeded: ${comments[0].seeded}`);
  } catch {}

  // ── Cross-contamination check ─────────────────────────────────────────────
  console.log('\nCROSS-CONTAMINATION CHECKS');
  
  // Real user accounts should not have seeded posts
  const [contamCheck] = await conn.execute(
    'SELECT COUNT(*) as cnt FROM posts p JOIN users u ON p.user_id=u.user_id WHERE u.is_seed=0 AND p.is_seed=1'
  );
  const contamOk = contamCheck[0].cnt === 0;
  console.log(`  Seeded posts on real accounts: ${contamCheck[0].cnt} ${contamOk ? '✅' : '⚠️ CONTAMINATION DETECTED'}`);

  const [contamMoments] = await conn.execute(
    'SELECT COUNT(*) as cnt FROM moments m JOIN users u ON m.user_id=u.user_id WHERE u.is_seed=0 AND m.is_seed=1 AND m.deleted_at IS NULL'
  ).catch(() => [[{ cnt: 'N/A (is_seed column missing on moments)' }]]);
  console.log(`  Seeded moments on real accounts: ${contamMoments[0].cnt} ${contamMoments[0].cnt === 0 ? '✅' : '⚠️'}`);

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  await conn.end();
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
