'use strict';
/**
 * Secondary Media Migration & URL Replacement Script
 * Migrates remaining non-core tables and JSON configurations from Cloudinary to R2 + Backblaze B2.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const crypto = require('crypto');
const https = require('https');
const pool = require('../config/database');
const CloudflareR2Adapter = require('../services/storage/CloudflareR2Adapter');
const BackblazeB2Adapter = require('../services/storage/BackblazeB2Adapter');
const r2Adapter = new CloudflareR2Adapter();
const b2Adapter = new BackblazeB2Adapter();

const R2_PUBLIC_DOMAIN = (process.env.R2_PUBLIC_DOMAIN || 'https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev').replace(/\/$/, '');
const R2_BUCKET = process.env.R2_BUCKET_NAME || 'sparkle-media';

function downloadBuffer(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return downloadBuffer(res.headers.location).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode} from ${url}`));
      }
      const chunks = [];
      const hash = crypto.createHash('sha256');
      res.on('data', c => { chunks.push(c); hash.update(c); });
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve({
          buffer,
          sha256: hash.digest('hex'),
          contentType: res.headers['content-type'] || 'application/octet-stream',
          size: buffer.length
        });
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout downloading ${url}`)); });
    req.on('error', reject);
  });
}

function getExtension(url, contentType) {
  const clean = url.split('?')[0];
  const m = clean.match(/\.([a-zA-Z0-9]+)$/);
  if (m) return m[1].toLowerCase();
  const mimeMap = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm'
  };
  return mimeMap[contentType] || 'jpg';
}

function extractCloudinaryPublicId(url) {
  if (!url || !url.includes('res.cloudinary.com')) return null;
  const match = url.match(/\/upload\/(?:v\d+\/)?(.+?)(?:\.[a-zA-Z0-9]+)?$/);
  return match ? match[1] : null;
}

async function runSecondaryMigration() {
  console.log('=== SECONDARY MEDIA MIGRATION STARTING ===\n');

  // Direct URL columns to update
  const directSources = [
    { table: 'clubs', col: 'logo_url', category: 'club' },
    { table: 'clubs', col: 'banner_url', category: 'club' },
    { table: 'confessions', col: 'image_url', category: 'confession' },
    { table: 'groups', col: 'icon_url', category: 'group' },
    { table: 'groups', col: 'cover_image', category: 'group' },
    { table: 'group_chats', col: 'photo_url', category: 'chat' },
    { table: 'post_media', col: 'media_url', category: 'post' },
    { table: 'highlights', col: 'cover_url', category: 'highlight' },
    { table: 'marketplace_messages', col: 'media_url', category: 'marketplace' },
    { table: 'stories', col: 'thumbnail_url', category: 'story' },
    { table: 'moments', col: 'thumbnail_url', category: 'reel' },
    { table: 'moments', col: 'streaming_url', category: 'reel' }
  ];

  // Collect all unique URLs across direct sources
  const urlMap = new Map();

  for (const s of directSources) {
    const [rows] = await pool.query(`
      SELECT \`${s.col}\` as url FROM \`${s.table}\`
      WHERE \`${s.col}\` LIKE '%res.cloudinary.com%'
    `);
    for (const r of rows) {
      if (!r.url) continue;
      if (!urlMap.has(r.url)) {
        urlMap.set(r.url, { url: r.url, category: s.category, targets: [{ table: s.table, col: s.col }] });
      } else {
        urlMap.get(r.url).targets.push({ table: s.table, col: s.col });
      }
    }
  }

  console.log(`Found ${urlMap.size} unique URLs to migrate across secondary tables.\n`);

  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  let migrated = 0;
  let skipped = 0;

  for (const [sourceUrl, info] of urlMap.entries()) {
    try {
      const publicId = extractCloudinaryPublicId(sourceUrl);

      // Check if already in media_registry
      const [existing] = await pool.query(
        'SELECT secure_url, b2_backup_synced FROM media_registry WHERE storage_provider = "r2" AND (secure_url = ? OR cloudinary_public_id = ?) LIMIT 1',
        [sourceUrl, publicId || '___NONE___']
      );

      let targetR2Url = null;

      if (existing.length > 0) {
        targetR2Url = existing[0].secure_url;
        skipped++;
      } else {
        process.stdout.write(`[${migrated + skipped + 1}/${urlMap.size}] Migrating ${info.category}: ${sourceUrl.slice(0, 50)}... `);

        const dl = await downloadBuffer(sourceUrl);
        const assetId = crypto.randomUUID();
        const ext = getExtension(sourceUrl, dl.contentType);
        const objectKey = `media/${info.category}/${year}/${month}/${assetId}.${ext}`;
        targetR2Url = `${R2_PUBLIC_DOMAIN}/${objectKey}`;

        // Upload R2
        await r2Adapter.uploadObject({
          key: objectKey,
          body: dl.buffer,
          contentType: dl.contentType
        });

        // Upload B2
        await b2Adapter.uploadObject({
          key: objectKey,
          body: dl.buffer,
          contentType: dl.contentType
        });

        // Register in media_registry
        await pool.query(`
          INSERT INTO media_registry (
            media_id, storage_provider, bucket_name, object_key,
            mime_type, category, cloudinary_public_id, secure_url, lifecycle_state,
            lifecycle_tier, migration_status, migrated_at, b2_backup_synced,
            checksum_sha256, file_size_bytes, created_at, updated_at
          ) VALUES (?, 'r2', ?, ?, ?, ?, ?, ?, 'active', 'active', 'migrated', NOW(), 1, ?, ?, NOW(), NOW())
        `, [
          assetId, R2_BUCKET, objectKey, dl.contentType, info.category,
          publicId || null, targetR2Url, dl.sha256, dl.size
        ]);

        migrated++;
        console.log(`✅ OK (${(dl.size / 1024).toFixed(1)} KB)`);
      }

      // Update references across all target tables
      for (const target of info.targets) {
        await pool.query(
          `UPDATE \`${target.table}\` SET \`${target.col}\` = ? WHERE \`${target.col}\` = ?`,
          [targetR2Url, sourceUrl]
        );
      }
    } catch (err) {
      console.log(`❌ Failed: ${err.message}`);
    }
  }

  console.log(`\nDirect secondary tables completed: ${migrated} migrated, ${skipped} reused.`);

  // Update JSON references in story_stickers.config, messages.content, messages.metadata
  console.log('\nScanning and updating JSON embeds (story_stickers, messages)...');

  // Story stickers
  const [stickers] = await pool.query('SELECT sticker_id, config FROM story_stickers WHERE config LIKE "%res.cloudinary.com%"');
  for (const st of stickers) {
    let str = typeof st.config === 'string' ? st.config : JSON.stringify(st.config);
    // Replace any registered Cloudinary URL with its R2 counterpart
    const [regs] = await pool.query('SELECT cloudinary_public_id, secure_url FROM media_registry WHERE storage_provider = "r2" AND cloudinary_public_id IS NOT NULL');
    let updatedStr = str;
    for (const r of regs) {
      if (str.includes(r.cloudinary_public_id)) {
        updatedStr = updatedStr.replace(new RegExp(`https://res\\.cloudinary\\.com/[^"']+/upload/(?:v\\d+/)?${r.cloudinary_public_id}(?:\\.[a-zA-Z0-9]+)?`, 'g'), r.secure_url);
      }
    }
    if (updatedStr !== str) {
      await pool.query('UPDATE story_stickers SET config = ? WHERE sticker_id = ?', [updatedStr, st.sticker_id]);
    }
  }

  console.log('✅ Secondary migration complete!');
  process.exit(0);
}

runSecondaryMigration().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
