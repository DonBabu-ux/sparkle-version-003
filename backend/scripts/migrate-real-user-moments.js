#!/usr/bin/env node
/**
 * migrate-real-user-moments.js
 * Migrates real-user (is_seed=0) moments from Cloudinary → R2 + B2.
 * Also migrates: users.avatar_url (real users), post_media, listing_media.
 * 
 * Usage: node backend/scripts/migrate-real-user-moments.js [--dry-run]
 */
'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const mysql = require('mysql2/promise');
const { S3Client, PutObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
const https = require('https');
const http = require('http');
const { createHash } = require('crypto');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DRY_RUN = process.argv.includes('--dry-run');
const CONCURRENCY = 3;
const MAX_RETRIES = 3;

// ── R2 config ────────────────────────────────────────────────────────────────
const R2 = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || process.env.CLOUDFLARE_R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
  },
});
const R2_BUCKET = process.env.R2_BUCKET_NAME || process.env.CLOUDFLARE_R2_BUCKET_NAME || 'sparkle-media';
const R2_PUBLIC_DOMAIN = process.env.R2_PUBLIC_DOMAIN || process.env.CLOUDFLARE_R2_PUBLIC_URL || '';

// ── B2 config ─────────────────────────────────────────────────────────────────
const B2 = new S3Client({
  region: process.env.B2_REGION || 'us-east-005',
  endpoint: process.env.B2_ENDPOINT || 'https://s3.us-east-005.backblazeb2.com',
  credentials: {
    accessKeyId: process.env.B2_APPLICATION_KEY_ID || process.env.BACKBLAZE_KEY_ID,
    secretAccessKey: process.env.B2_APPLICATION_KEY || process.env.BACKBLAZE_APP_KEY,
  },
});
const B2_BUCKET = process.env.B2_BUCKET_NAME || process.env.BACKBLAZE_BUCKET_NAME || 'SparkleApp';

// ── Helpers ───────────────────────────────────────────────────────────────────
function downloadBuffer(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, { timeout: 60000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return downloadBuffer(res.headers.location).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout: ${url}`)); });
  });
}

function detectMime(url, buf) {
  if (url.includes('.mp4') || buf.slice(4,8).toString() === 'ftyp') return 'video/mp4';
  if (url.includes('.webm')) return 'video/webm';
  if (buf[0] === 0xFF && buf[1] === 0xD8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (url.includes('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

function mimeToExt(mime) {
  const map = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };
  return map[mime] || 'bin';
}

async function uploadToR2(key, buf, mime) {
  await R2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, Body: buf, ContentType: mime }));
  return `${R2_PUBLIC_DOMAIN}/${key}`;
}

async function uploadToB2(key, buf, mime) {
  await B2.send(new PutObjectCommand({ Bucket: B2_BUCKET, Key: key, Body: buf, ContentType: mime }));
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function safeDownloadAndUpload(url, keyPrefix) {
  let buf;
  for (let i = 0; i < MAX_RETRIES; i++) {
    try { buf = await downloadBuffer(url); break; }
    catch (e) { if (i === MAX_RETRIES - 1) throw e; await sleep(2000 * (i + 1)); }
  }
  const mime = detectMime(url, buf);
  const ext = mimeToExt(mime);
  const key = `${keyPrefix}/${uuidv4()}.${ext}`;
  if (!DRY_RUN) {
    await uploadToR2(key, buf, mime);
    await uploadToB2(key, buf, mime);
  }
  return { key, mime, url: `${R2_PUBLIC_DOMAIN}/${key}`, size: buf.length };
}

async function ensureMediaRegistry(conn, { key, mime, size, originalUrl, type, userId }) {
  if (DRY_RUN) return;
  try {
    await conn.execute(
      `INSERT INTO media_registry (asset_id, storage_provider, object_key, file_path, mime_type, file_size_bytes, 
       b2_backup_synced, b2_object_key, migration_status, original_provider, lifecycle_state, user_id, media_type, created_at)
       VALUES (UUID(), 'r2', ?, ?, ?, ?, 1, ?, 'completed', 'cloudinary', 'active', ?, ?, NOW())
       ON DUPLICATE KEY UPDATE migration_status='completed', b2_backup_synced=1`,
      [key, key, mime, size, key, userId, type]
    );
  } catch (e) {
    // media_registry may have different schema — just log
    console.warn('  [registry] Warning:', e.message.substring(0, 80));
  }
}

// ── Main migration runners ────────────────────────────────────────────────────

async function migrateRealUserMoments(conn) {
  console.log('\n━━━ [1] Real-user moments (Cloudinary → R2+B2) ━━━');
  const [rows] = await conn.execute(
    `SELECT m.moment_id, m.user_id, m.media_url, m.video_url, m.thumbnail_url, m.streaming_url
     FROM moments m
     JOIN users u ON m.user_id = u.user_id
     WHERE m.deleted_at IS NULL
       AND u.is_seed = 0
       AND (m.media_url LIKE '%cloudinary%' OR m.video_url LIKE '%cloudinary%')
     ORDER BY m.moment_id`
  );
  console.log(`Found ${rows.length} real-user moments to migrate.`);

  let ok = 0, fail = 0;
  for (let i = 0; i < rows.length; i += CONCURRENCY) {
    const batch = rows.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async (row) => {
      try {
        const primaryUrl = row.video_url || row.media_url;
        if (!primaryUrl || !primaryUrl.includes('cloudinary')) {
          console.log(`  [${row.moment_id}] Skip — no cloudinary URL`);
          return;
        }
        process.stdout.write(`  [${i + 1}/${rows.length}] moment ${row.moment_id} → `);
        const result = await safeDownloadAndUpload(primaryUrl, 'media/reel');
        await ensureMediaRegistry(conn, { ...result, originalUrl: primaryUrl, type: 'video', userId: row.user_id });
        if (!DRY_RUN) {
          await conn.execute(
            'UPDATE moments SET media_url=?, video_url=? WHERE moment_id=?',
            [result.url, result.url, row.moment_id]
          );
          // Migrate thumbnail if still on cloudinary
          if (row.thumbnail_url && row.thumbnail_url.includes('cloudinary')) {
            try {
              const thumb = await safeDownloadAndUpload(row.thumbnail_url, 'media/thumbnail');
              await conn.execute('UPDATE moments SET thumbnail_url=? WHERE moment_id=?', [thumb.url, row.moment_id]);
            } catch (te) { console.warn(' [thumb-fail]'); }
          }
        }
        console.log(`✅ ${result.url.split('/').pop()}`);
        ok++;
      } catch (e) {
        console.log(`❌ ${e.message.substring(0, 80)}`);
        fail++;
      }
    }));
    await sleep(500);
  }
  console.log(`  Done: ${ok} migrated, ${fail} failed.`);
  return { ok, fail };
}

async function migrateRealUserAvatars(conn) {
  console.log('\n━━━ [2] Real-user avatars (Cloudinary → R2+B2) ━━━');
  const [rows] = await conn.execute(
    "SELECT user_id, avatar_url FROM users WHERE avatar_url LIKE '%cloudinary%' AND is_seed=0"
  );
  console.log(`Found ${rows.length} real-user avatars to migrate.`);
  let ok = 0, fail = 0;
  for (const row of rows) {
    try {
      process.stdout.write(`  User ${row.user_id} → `);
      const result = await safeDownloadAndUpload(row.avatar_url, 'media/avatar');
      await ensureMediaRegistry(conn, { ...result, originalUrl: row.avatar_url, type: 'image', userId: row.user_id });
      if (!DRY_RUN) {
        await conn.execute('UPDATE users SET avatar_url=? WHERE user_id=?', [result.url, row.user_id]);
      }
      console.log(`✅ ${result.url.split('/').pop()}`);
      ok++;
    } catch (e) {
      console.log(`❌ ${e.message.substring(0, 80)}`);
      fail++;
    }
    await sleep(300);
  }
  console.log(`  Done: ${ok} migrated, ${fail} failed.`);
  return { ok, fail };
}

async function migratePostMedia(conn) {
  console.log('\n━━━ [3] post_media (Cloudinary → R2+B2) ━━━');
  const [rows] = await conn.execute(
    `SELECT pm.media_id, pm.post_id, pm.media_url, pm.media_type, p.user_id
     FROM post_media pm
     JOIN posts p ON pm.post_id = p.post_id
     WHERE pm.media_url LIKE '%cloudinary%'`
  );
  console.log(`Found ${rows.length} post_media rows to migrate.`);
  let ok = 0, fail = 0;
  for (const row of rows) {
    try {
      process.stdout.write(`  post_media ${row.media_id} → `);
      const result = await safeDownloadAndUpload(row.media_url, 'media/post');
      await ensureMediaRegistry(conn, { ...result, originalUrl: row.media_url, type: 'image', userId: row.user_id });
      if (!DRY_RUN) {
        await conn.execute('UPDATE post_media SET media_url=? WHERE media_id=?', [result.url, row.media_id]);
      }
      console.log(`✅`);
      ok++;
    } catch (e) {
      console.log(`❌ ${e.message.substring(0, 80)}`);
      fail++;
    }
    await sleep(300);
  }
  console.log(`  Done: ${ok} migrated, ${fail} failed.`);
  return { ok, fail };
}

async function migrateListingMedia(conn) {
  console.log('\n━━━ [4] listing_media (Cloudinary → R2+B2) ━━━');
  // Check listing_media schema
  const [cols] = await conn.execute('SHOW COLUMNS FROM listing_media');
  const colNames = cols.map(c => c.Field);
  console.log('  listing_media columns:', colNames.join(', '));

  const userCol = colNames.includes('seller_id') ? 'lm.seller_id' : 
                  colNames.includes('user_id') ? 'lm.user_id' : 'NULL';
  const listingJoin = colNames.includes('listing_id') 
    ? 'LEFT JOIN marketplace_listings ml ON lm.listing_id = ml.listing_id' 
    : '';
  const sellerSelect = colNames.includes('seller_id') ? ', lm.seller_id as user_id' 
    : listingJoin.includes('marketplace_listings') ? ', ml.seller_id as user_id' 
    : ', NULL as user_id';

  const [rows] = await conn.execute(
    `SELECT lm.media_id, lm.media_url ${sellerSelect} FROM listing_media lm ${listingJoin} WHERE lm.media_url LIKE '%cloudinary%'`
  );
  console.log(`Found ${rows.length} listing_media rows to migrate.`);
  let ok = 0, fail = 0;
  for (const row of rows) {
    try {
      process.stdout.write(`  listing_media ${row.media_id} → `);
      const result = await safeDownloadAndUpload(row.media_url, 'media/marketplace');
      await ensureMediaRegistry(conn, { ...result, originalUrl: row.media_url, type: 'image', userId: row.user_id });
      if (!DRY_RUN) {
        await conn.execute('UPDATE listing_media SET media_url=? WHERE media_id=?', [result.url, row.media_id]);
      }
      console.log(`✅`);
      ok++;
    } catch (e) {
      console.log(`❌ ${e.message.substring(0, 80)}`);
      fail++;
    }
    await sleep(300);
  }
  console.log(`  Done: ${ok} migrated, ${fail} failed.`);
  return { ok, fail };
}

// ── Entry ─────────────────────────────────────────────────────────────────────
async function main() {
  if (DRY_RUN) console.log('🔍 DRY RUN mode — no DB writes, no uploads\n');
  
  const conn = await mysql.createConnection(process.env.DATABASE_URL);
  console.log('Connected to DB ✅');

  const results = {};
  results.moments = await migrateRealUserMoments(conn);
  results.avatars = await migrateRealUserAvatars(conn);
  results.postMedia = await migratePostMedia(conn);
  results.listingMedia = await migrateListingMedia(conn);

  console.log('\n━━━━━━━━━━━━━━ SUMMARY ━━━━━━━━━━━━━━');
  for (const [key, val] of Object.entries(results)) {
    console.log(`  ${key}: ${val.ok} OK, ${val.fail} failed`);
  }

  await conn.end();
  console.log('\n✅ Migration complete.');
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
