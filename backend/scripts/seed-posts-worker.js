#!/usr/bin/env node
/**
 * seed-posts-worker.js
 * 
 * Adds 500 new seeded posts (images from Pexels Photos API) assigned to seeded users.
 * 
 * Requirements: Valid PEXELS_API_KEY in backend/.env
 * 
 * Usage:
 *   node backend/scripts/seed-posts-worker.js              ← full run
 *   node backend/scripts/seed-posts-worker.js --dry-run    ← test without DB/upload
 *   node backend/scripts/seed-posts-worker.js --resume     ← continue from checkpoint
 */
'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const mysql = require('mysql2/promise');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const https = require('https');
const http = require('http');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');

const DRY_RUN = process.argv.includes('--dry-run');
const RESUME = process.argv.includes('--resume');
const TARGET = 500;
const BATCH_SIZE = 25;
const CONCURRENCY = 3;
const MAX_RETRIES = 3;
const PROGRESS_FILE = path.join(__dirname, 'seed-posts-progress.json');

// ── Categories with post templates ───────────────────────────────────────────
const POST_CATEGORIES = [
  {
    query: 'kenya africa lifestyle culture', type: 'lifestyle', captions: [
      "Kenya's beauty is unparalleled 🇰🇪 #Kenya #Africa #Culture",
      "African culture is the richest 🌍 #AfricanVibes #Heritage #Proud",
      "Home is where the heart is 🌺 #Nairobi #Kenya #Lifestyle",
      "The warmth of Africa 🦒 #Safari #Kenya #Africa",
    ]
  },
  {
    query: 'food delicious meal recipe', type: 'food', captions: [
      "Made this from scratch and it's 🔥 #Foodie #Cooking #Delicious",
      "Eating good is not a luxury, it's a lifestyle 🍽️ #Food #FoodLover",
      "Every meal is a story 🍳 #FoodVibes #Cooking #Recipe",
      "The flavors today were insane 😍 #Foodie #Eats #Yummy",
    ]
  },
  {
    query: 'fashion style outfit clothes', type: 'fashion', captions: [
      "Today's vibe ✨ #OOTD #Fashion #Style",
      "Dressed and ready to conquer 💅 #FashionLover #Outfit #Slay",
      "Style speaks louder than words 👗 #Fashion #OOTD #Trendy",
      "New fit, new energy 🔥 #Outfit #FashionVibes #Style",
    ]
  },
  {
    query: 'travel nature landscape beautiful', type: 'travel', captions: [
      "Somewhere new, something beautiful 🌍 #Travel #Wanderlust #Adventure",
      "Every view is a painting 🎨 #Nature #Travel #Landscape",
      "Pack light, travel far ✈️ #TravelVibes #Wanderer #Explore",
      "The world is too big to stay in one place 🗺️ #Travel #Adventure",
    ]
  },
  {
    query: 'fitness gym workout health', type: 'fitness', captions: [
      "No excuses. Just results 💪 #Fitness #Gym #Workout",
      "Working on the best version of me 🏋️ #FitLife #Health #Gains",
      "Sweat is just fat crying 😤 #Workout #FitnessGoals #Gym",
      "Progress not perfection 📈 #Fitness #Motivated #Health",
    ]
  },
  {
    query: 'city urban architecture street', type: 'city', captions: [
      "City lights, city life 🏙️ #CityVibes #Urban #Lifestyle",
      "Every city tells a story 🌆 #CityLife #Architecture #Urban",
      "Streets have a soul of their own 🛣️ #StreetVibes #City #Urban",
    ]
  },
  {
    query: 'music art creative photography', type: 'creative', captions: [
      "Art is everywhere if you look 🎨 #Art #Creative #Photography",
      "Capturing magic, one frame at a time 📸 #Photography #Creative",
      "Music is the soundtrack of my life 🎵 #Music #Vibes #Art",
    ]
  },
  {
    query: 'business success entrepreneur work', type: 'business', captions: [
      "Building something bigger than myself 📈 #Entrepreneur #Business",
      "Every day closer to the goal 🎯 #Success #Hustle #Business",
      "Opportunities don't wait, neither do I ⚡ #Entrepreneur #Grind",
    ]
  },
  {
    query: 'nature flower garden outdoor', type: 'nature', captions: [
      "Find me where the flowers grow 🌸 #Nature #Garden #Peaceful",
      "Breathe it all in 🌿 #NatureLovers #Outdoors #Beautiful",
      "In nature, nothing is broken 🌺 #Nature #Garden #Escape",
    ]
  },
  {
    query: 'ocean beach sunset water', type: 'beach', captions: [
      "Saltwater fixes everything 🌊 #Beach #Ocean #Summer",
      "Golden hour at the beach is undefeated 🌅 #Sunset #Beach #Vibes",
      "Find your peace by the water 🏖️ #Ocean #Beach #Relax",
    ]
  },
  {
    query: 'coffee cafe morning routine', type: 'lifestyle', captions: [
      "Morning routines that set the tone ☕ #Coffee #Morning #Lifestyle",
      "Good coffee, good mood ✨ #Cafe #CoffeeLovers #Morning",
      "Starting the day right ☀️ #MorningVibes #Coffee #Routine",
    ]
  },
];

// ── Storage setup ─────────────────────────────────────────────────────────────
const R2 = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || process.env.CLOUDFLARE_R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
  },
});
const R2_BUCKET = process.env.R2_BUCKET_NAME || 'sparkle-media';
const R2_PUBLIC_DOMAIN = process.env.R2_PUBLIC_DOMAIN || '';

const B2 = new S3Client({
  region: process.env.B2_REGION || 'us-east-005',
  endpoint: process.env.B2_ENDPOINT || 'https://s3.us-east-005.backblazeb2.com',
  credentials: {
    accessKeyId: process.env.B2_APPLICATION_KEY_ID || process.env.BACKBLAZE_KEY_ID,
    secretAccessKey: process.env.B2_APPLICATION_KEY || process.env.BACKBLAZE_APP_KEY,
  },
});
const B2_BUCKET = process.env.B2_BUCKET_NAME || 'SparkleApp';

// ── Helpers ───────────────────────────────────────────────────────────────────
function downloadBuffer(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, { timeout: 60000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location)
        return downloadBuffer(res.headers.location).then(resolve).catch(reject);
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

function pexelsPhotoSearch(query, page, perPage = BATCH_SIZE) {
  return new Promise((resolve, reject) => {
    const key = process.env.PEXELS_API_KEY;
    const qs = `query=${encodeURIComponent(query)}&per_page=${perPage}&page=${page}&orientation=portrait`;
    const req = https.get(
      { hostname: 'api.pexels.com', path: `/v1/search?${qs}`, headers: { Authorization: key }, timeout: 15000 },
      (res) => {
        if (res.statusCode !== 200) return reject(new Error(`Pexels ${res.statusCode}`));
        let raw = '';
        res.on('data', d => raw += d);
        res.on('end', () => { try { resolve(JSON.parse(raw)); } catch (e) { reject(e); } });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function randomCaption(cat) {
  const c = cat.captions;
  return c[Math.floor(Math.random() * c.length)];
}

function randomDateInPast(daysBack = 365) {
  const d = new Date();
  d.setDate(d.getDate() - Math.floor(Math.random() * daysBack));
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function loadProgress() {
  try {
    if (fs.existsSync(PROGRESS_FILE)) return JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8'));
  } catch {}
  return { seeded: 0, failed: 0, ingestedPexelsIds: [] };
}

function saveProgress(p) {
  fs.writeFileSync(PROGRESS_FILE, JSON.stringify(p, null, 2));
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  console.log('📸 Seed Posts Worker');
  if (DRY_RUN) console.log('  MODE: DRY RUN\n');

  const pexelsKey = process.env.PEXELS_API_KEY;
  if (!pexelsKey) { console.error('❌ PEXELS_API_KEY not set'); process.exit(1); }

  // Test API
  try {
    const test = await pexelsPhotoSearch('nature', 1, 1);
    if (!test.photos) throw new Error('Invalid response');
    console.log('✅ Pexels API key valid\n');
  } catch (e) {
    console.error('❌ Pexels API error:', e.message);
    process.exit(1);
  }

  const conn = DRY_RUN ? null : await mysql.createConnection(process.env.DATABASE_URL);

  // Load seeded user pool
  let seededUsers = [];
  if (!DRY_RUN) {
    const [users] = await conn.execute('SELECT user_id FROM users WHERE is_seed=1 AND account_status="active"');
    seededUsers = users.map(u => u.user_id);
    console.log(`Seeded user pool: ${seededUsers.length} users`);
    if (seededUsers.length === 0) { console.error('❌ No seeded users'); process.exit(1); }

    // Check post_media columns
    const [pmCols] = await conn.execute('SHOW COLUMNS FROM post_media');
    const pmColNames = pmCols.map(c => c.Field);
    console.log('post_media columns:', pmColNames.join(', '));
  }

  const progress = RESUME ? loadProgress() : { seeded: 0, failed: 0, ingestedPexelsIds: [] };
  const ingestedSet = new Set(progress.ingestedPexelsIds);

  console.log(`Target: ${TARGET} posts | Already seeded: ${progress.seeded}\n`);

  let catIdx = 0;
  while (progress.seeded < TARGET && catIdx < POST_CATEGORIES.length * 10) {
    const cat = POST_CATEGORIES[catIdx % POST_CATEGORIES.length];
    const page = Math.floor(catIdx / POST_CATEGORIES.length) + 1;
    catIdx++;

    console.log(`\n📂 Query: "${cat.query}" page ${page}`);

    let data;
    try {
      data = await pexelsPhotoSearch(cat.query, page, BATCH_SIZE);
      await sleep(500);
    } catch (e) {
      console.error(`  Pexels error: ${e.message}`);
      await sleep(5000);
      continue;
    }

    if (!data.photos || data.photos.length === 0) {
      console.log('  No results, moving on');
      continue;
    }

    const photos = data.photos.filter(p => !ingestedSet.has(String(p.id)));

    for (let i = 0; i < photos.length && progress.seeded < TARGET; i += CONCURRENCY) {
      const chunk = photos.slice(i, i + CONCURRENCY);
      await Promise.all(chunk.map(async (photo) => {
        if (progress.seeded >= TARGET) return;
        const photoId = String(photo.id);
        if (ingestedSet.has(photoId)) return;

        try {
          process.stdout.write(`  [${progress.seeded + 1}/${TARGET}] pexels:${photoId} → `);

          // Best image URL: large2x > large > original
          const imgUrl = photo.src.large2x || photo.src.large || photo.src.original;

          let buf;
          for (let r = 0; r < MAX_RETRIES; r++) {
            try { buf = await downloadBuffer(imgUrl); break; }
            catch (e) { if (r === MAX_RETRIES - 1) throw e; await sleep(2000 * (r + 1)); }
          }

          // Detect mime
          let mime = 'image/jpeg';
          if (buf[0] === 0x89 && buf[1] === 0x50) mime = 'image/png';
          const ext = mime === 'image/png' ? 'png' : 'jpg';

          const year = new Date().getFullYear();
          const month = String(new Date().getMonth() + 1).padStart(2, '0');
          const key = `media/post/${year}/${month}/${uuidv4()}.${ext}`;
          let r2Url = `${R2_PUBLIC_DOMAIN}/${key}`;

          if (!DRY_RUN) {
            await R2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, Body: buf, ContentType: mime }));
            await B2.send(new PutObjectCommand({ Bucket: B2_BUCKET, Key: key, Body: buf, ContentType: mime }));
          }

          if (!DRY_RUN) {
            const userId = seededUsers[Math.floor(Math.random() * seededUsers.length)];
            const caption = randomCaption(cat);
            const createdAt = randomDateInPast(365);
            const postId = uuidv4();

            // Insert post
            await conn.execute(
              `INSERT INTO posts (post_id, user_id, content, media_url, media_type, post_type, is_seed, category, created_at, updated_at)
               VALUES (?, ?, ?, ?, 'image', 'public', 1, ?, ?, NOW())`,
              [postId, userId, caption, r2Url, cat.type, createdAt]
            );

            // Insert into post_media
            try {
              const mediaId = uuidv4();
              await conn.execute(
                `INSERT INTO post_media (media_id, post_id, media_url, media_type, upload_order, created_at)
                 VALUES (?, ?, ?, 'image', 1, NOW())`,
                [mediaId, postId, r2Url]
              );
            } catch (e) {
              console.warn(' [post_media warn]:', e.message);
            }

            // Insert media_registry
            try {
              const mediaId = uuidv4();
              const sha256 = require('crypto').createHash('sha256').update(buf).digest('hex');
              await conn.execute(
                `INSERT INTO media_registry (media_id, owner_id, storage_provider, bucket_name, object_key, mime_type, category, secure_url, lifecycle_state, lifecycle_tier, migration_status, migrated_at, b2_backup_synced, checksum_sha256, file_size_bytes, created_at, updated_at)
                 VALUES (?, ?, 'r2', ?, ?, ?, 'post', ?, 'active', 'active', 'completed', NOW(), 1, ?, ?, NOW(), NOW())`,
                [mediaId, userId, R2_BUCKET, key, mime, r2Url, sha256, buf.length]
              );
            } catch (e) {
              console.warn(' [media_registry warn]:', e.message);
            }
          }

          ingestedSet.add(photoId);
          progress.seeded++;
          progress.ingestedPexelsIds.push(photoId);
          console.log('✅');

        } catch (e) {
          console.log(`❌ ${e.message.substring(0, 60)}`);
          progress.failed++;
        }
      }));

      saveProgress(progress);
      await sleep(300);
    }
  }

  console.log('\n━━━━━━━━━━━━━━ SEED POSTS COMPLETE ━━━━━━━━━━━━━━');
  console.log(`  Seeded: ${progress.seeded} posts`);
  console.log(`  Failed: ${progress.failed}`);
  saveProgress(progress);

  if (!DRY_RUN && conn) await conn.end();
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
