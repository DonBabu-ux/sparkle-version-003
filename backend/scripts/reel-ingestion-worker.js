#!/usr/bin/env node
/**
 * reel-ingestion-worker.js
 * 
 * Downloads ~1,000 Reels from Pexels (portrait videos), uploads to R2+B2,
 * inserts into moments table assigned to seeded users.
 * 
 * Requirements: Valid PEXELS_API_KEY in backend/.env
 * 
 * Usage:
 *   node backend/scripts/reel-ingestion-worker.js              ← full run
 *   node backend/scripts/reel-ingestion-worker.js --dry-run    ← test without DB/upload
 *   node backend/scripts/reel-ingestion-worker.js --resume     ← skip already-ingested
 * 
 * Progress is tracked in backend/scripts/reel-ingestion-progress.json
 */
'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const mysql = require('mysql2/promise');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const https = require('https');
const http = require('http');
const { createHash } = require('crypto');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');

const DRY_RUN = process.argv.includes('--dry-run');
const RESUME = process.argv.includes('--resume');
const TARGET = 1000;
const BATCH_SIZE = 25;
const CONCURRENCY = 3;
const MAX_RETRIES = 2;
const MAX_FILE_SIZE = 60 * 1024 * 1024; // 60MB (ideal for mobile HD reels)
const PROGRESS_FILE = path.join(__dirname, 'reel-ingestion-progress.json');

// ── Categories with caption templates ────────────────────────────────────────
const CATEGORIES = [
  {
    query: 'lifestyle kenya africa', captions: [
      'Living life on my own terms 🌍 #Kenya #AfricanVibes #Lifestyle',
      'This is what freedom looks like 🦁 #Nairobi #AfricanSunset #Lifestyle',
      'African energy hits different 🔥 #Africa #Culture #Vibes',
    ]
  },
  {
    query: 'technology gadgets', captions: [
      'Tech that changes everything 💻 #TechLife #Innovation #Gadgets',
      'The future is now 🚀 #Tech #Digital #Innovation',
      'Obsessed with this setup 🖥️ #TechVibes #Workspace #Productivity',
    ]
  },
  {
    query: 'travel adventure nature', captions: [
      'The world is too beautiful not to explore 🌍 #Travel #Adventure #Wanderlust',
      'Every journey starts with one step ✈️ #Travel #Explore #Wanderer',
      'Nature never disappoints 🌿 #Nature #Outdoors #Adventure',
    ]
  },
  {
    query: 'food cooking recipe', captions: [
      'Eating good is a lifestyle 🍽️ #FoodLover #Foodie #Cooking',
      'Made this from scratch 🍳 #HomeCooking #Recipe #FoodVibes',
      'The flavors were unbelievable 😍 #Foodie #Delicious #Eats',
    ]
  },
  {
    query: 'fashion style outfit', captions: [
      'Style is a way of saying who you are 👗 #Fashion #OOTD #Style',
      'Dressed up and ready to slay 💅 #FashionVibes #Outfit #Looks',
      'Outfit of the day 🔥 #OOTD #Fashion #Trendy',
    ]
  },
  {
    query: 'fitness workout gym', captions: [
      'No days off 💪 #Fitness #Gym #Workout',
      'Sweat now, shine later 🏋️ #FitLife #Gym #Gains',
      'Consistency is everything 🔥 #Fitness #Workout #Motivated',
    ]
  },
  {
    query: 'nature landscape beautiful', captions: [
      'The earth has music for those who listen 🌿 #Nature #Landscape #Beautiful',
      'Heaven on earth 🏔️ #Outdoors #NatureLovers #Scenery',
      'Find peace in nature 🌊 #Nature #Peaceful #Escape',
    ]
  },
  {
    query: 'business entrepreneur success', captions: [
      'Building something bigger than myself 💼 #Entrepreneur #Business #Hustle',
      'The grind never stops 🔥 #Success #Business #Motivated',
      'Working on my dreams every single day 📈 #Entrepreneur #Goals #Success',
    ]
  },
  {
    query: 'music dance entertainment', captions: [
      'Music feeds the soul 🎵 #Music #Dance #Entertainment',
      'Moving to my own rhythm 🕺 #Dance #Vibes #Entertainment',
      'This song has me feeling everything 🎶 #Music #Mood #Vibes',
    ]
  },
  {
    query: 'photography creative art', captions: [
      'Capturing moments that matter 📸 #Photography #Creative #Art',
      'Every picture tells a story 🎨 #Photography #Artist #Creative',
      'The art of seeing beauty everywhere 📷 #Photography #Aesthetic #Creative',
    ]
  },
  {
    query: 'sports football basketball', captions: [
      'The game never lies ⚽ #Sports #Football #Game',
      'Passion drives performance 🏀 #Sports #Athlete #Basketball',
      'Champions are made in training ⚽ #Sports #Motivation #Football',
    ]
  },
  {
    query: 'city urban street nairobi', captions: [
      'City energy is unmatched ✨ #CityLife #Urban #Nairobi',
      'Streets of beauty everywhere 🏙️ #CityVibes #Urban #Street',
      'Every city has its own heartbeat 🌆 #CityLife #Urban #Architecture',
    ]
  },
  {
    query: 'education learning skills', captions: [
      'Never stop learning 📚 #Education #Learning #Growth',
      'Knowledge is power ✨ #Learn #Education #Skills',
      'Invest in yourself first 💡 #Growth #Education #Mindset',
    ]
  },
  {
    query: 'cars automobile drive', captions: [
      'The open road calling my name 🚗 #Cars #Drive #AutoLife',
      'Machines of beauty 🏎️ #Cars #Auto #DrivingVibes',
      'Life is a journey, enjoy the ride 🚀 #Cars #Drive #Lifestyle',
    ]
  },
  {
    query: 'ocean beach water sunset', captions: [
      'The ocean is my therapy 🌊 #Beach #Ocean #Sunset',
      'Golden hour hits different at the beach 🌅 #Sunset #Beach #Vibes',
      'Saltwater heals everything 🌊 #Ocean #Beach #Summer',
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

// ── Progress tracking ─────────────────────────────────────────────────────────
function loadProgress() {
  try {
    if (fs.existsSync(PROGRESS_FILE)) return JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8'));
  } catch {}
  return { ingested: 0, failed: 0, ingestedPexelsIds: [], lastCategory: 0, lastPage: 1 };
}

function saveProgress(p) {
  fs.writeFileSync(PROGRESS_FILE, JSON.stringify(p, null, 2));
}

// ── HTTP helpers ──────────────────────────────────────────────────────────────
function downloadBuffer(url, maxBytes = MAX_FILE_SIZE) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    let timer = setTimeout(() => {
      req.destroy();
      reject(new Error('Download timeout (90s)'));
    }, 90000);

    const req = client.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        clearTimeout(timer);
        return downloadBuffer(res.headers.location, maxBytes).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        clearTimeout(timer);
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const contentLength = parseInt(res.headers['content-length'] || '0', 10);
      if (contentLength > maxBytes) {
        clearTimeout(timer);
        return reject(new Error(`File too large: ${contentLength} bytes`));
      }
      const chunks = [];
      let total = 0;
      res.on('data', c => {
        total += c.length;
        if (total > maxBytes) {
          clearTimeout(timer);
          req.destroy();
          reject(new Error('File exceeded max size'));
        } else {
          chunks.push(c);
        }
      });
      res.on('end', () => {
        clearTimeout(timer);
        resolve(Buffer.concat(chunks));
      });
      res.on('error', err => {
        clearTimeout(timer);
        reject(err);
      });
    });
    req.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function pexelsVideoSearch(query, page, perPage = BATCH_SIZE) {
  return new Promise((resolve, reject) => {
    const key = process.env.PEXELS_API_KEY;
    const qs = `query=${encodeURIComponent(query)}&per_page=${perPage}&page=${page}&orientation=portrait&size=medium`;
    const req = https.get(
      { hostname: 'api.pexels.com', path: `/videos/search?${qs}`, headers: { Authorization: key }, timeout: 15000 },
      (res) => {
        if (res.statusCode !== 200) return reject(new Error(`Pexels API ${res.statusCode}`));
        let raw = '';
        res.on('data', d => raw += d);
        res.on('end', () => { try { resolve(JSON.parse(raw)); } catch (e) { reject(e); } });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Pexels API timeout')); });
  });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Upload helpers ────────────────────────────────────────────────────────────
async function uploadToR2AndB2(key, buf, mime) {
  if (DRY_RUN) return `${R2_PUBLIC_DOMAIN}/${key}`;
  
  // Upload to R2 (primary) and B2 (backup mirror) in parallel with timeouts
  const r2Upload = Promise.race([
    R2.send(new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, Body: buf, ContentType: mime })),
    new Promise((_, reject) => setTimeout(() => reject(new Error('R2 timeout (45s)')), 45000))
  ]);
  
  const b2Upload = Promise.race([
    B2.send(new PutObjectCommand({ Bucket: B2_BUCKET, Key: key, Body: buf, ContentType: mime })),
    new Promise((_, reject) => setTimeout(() => reject(new Error('B2 timeout (45s)')), 45000))
  ]).catch(err => {
    // Non-fatal warning: R2 is primary engine
  });

  await Promise.all([r2Upload, b2Upload]);
  return `${R2_PUBLIC_DOMAIN}/${key}`;
}

function pickBestVideoFile(files) {
  if (!files || files.length === 0) return null;
  // Score candidate files: prefer portrait, prefer 720p-1080p, avoid 4K (>1920)
  const scored = files.map(f => {
    let score = 0;
    const isPortrait = f.height > f.width;
    if (isPortrait) score += 100;
    // 720p - 1080p is optimal for mobile reels (fast buffering, low data)
    if (f.height >= 960 && f.height <= 1920) score += 50;
    else if (f.height < 960 && f.height >= 540) score += 30;
    else if (f.height > 1920) score += 10; // 4K/2K gets lower priority
    if (f.quality === 'hd') score += 10;
    return { file: f, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.file;
}

function randomCaption(category) {
  const c = category.captions;
  return c[Math.floor(Math.random() * c.length)];
}

function randomDateInPast(daysBack = 180) {
  const d = new Date();
  d.setDate(d.getDate() - Math.floor(Math.random() * daysBack));
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

// ── Main ingestion ────────────────────────────────────────────────────────────
async function main() {
  console.log('🎬 Reel Ingestion Worker');
  if (DRY_RUN) console.log('  MODE: DRY RUN\n');
  if (RESUME) console.log('  MODE: RESUME from last checkpoint\n');

  const pexelsKey = process.env.PEXELS_API_KEY;
  if (!pexelsKey) { console.error('❌ PEXELS_API_KEY not set'); process.exit(1); }

  // Quick API check
  console.log('Testing Pexels API key...');
  try {
    const test = await pexelsVideoSearch('nature', 1, 1);
    if (!test.videos) throw new Error('Unexpected response');
    console.log('✅ Pexels API key valid. Quota remaining:', test.total_results, 'results available.\n');
  } catch (e) {
    console.error('❌ Pexels API key invalid or quota exhausted:', e.message);
    process.exit(1);
  }

  const conn = DRY_RUN ? null : mysql.createPool({
    uri: process.env.DATABASE_URL,
    waitForConnections: true,
    connectionLimit: 2,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000
  });

  // Load seeded user pool
  let seededUsers = [];
  if (!DRY_RUN) {
    const [users] = await conn.execute('SELECT user_id FROM users WHERE is_seed=1 AND account_status="active" ORDER BY RAND()');
    seededUsers = users.map(u => u.user_id);
    console.log(`Seeded user pool: ${seededUsers.length} users`);
    if (seededUsers.length === 0) { console.error('❌ No seeded users found'); process.exit(1); }
  }



  const progress = RESUME ? loadProgress() : { ingested: 0, failed: 0, ingestedPexelsIds: [], lastCategory: 0, lastPage: 1 };
  const ingestedSet = new Set(progress.ingestedPexelsIds);

  console.log(`Starting ingestion. Target: ${TARGET} Reels | Already ingested: ${progress.ingested}\n`);

  let consecutiveFails = 0;
  let categoryIdx = RESUME ? progress.lastCategory : 0;

  outer:
  for (; categoryIdx < CATEGORIES.length && progress.ingested < TARGET; categoryIdx++) {
    const cat = CATEGORIES[categoryIdx];
    let page = (RESUME && categoryIdx === progress.lastCategory) ? progress.lastPage : 1;
    console.log(`\n📂 Category: "${cat.query}" (page ${page})`);

    for (; progress.ingested < TARGET; page++) {
      let data = null;
      for (let searchRetry = 0; searchRetry < 5; searchRetry++) {
        try {
          data = await pexelsVideoSearch(cat.query, page, BATCH_SIZE);
          await sleep(500); // Respect rate limits
          break;
        } catch (e) {
          console.error(`  Pexels error (attempt ${searchRetry + 1}/5): ${e.message}`);
          await sleep(10000);
        }
      }

      if (!data) {
        console.warn(`  Skipping page ${page} after 5 failed search attempts`);
        continue;
      }

      consecutiveFails = 0; // Reset search failure count on successful response

      if (!data.videos || data.videos.length === 0) {
        console.log(`  No more results for "${cat.query}"`);
        break;
      }

      // Process batch
      const videosToProcess = data.videos.filter(v => !ingestedSet.has(String(v.id)));
      if (videosToProcess.length === 0) { page++; continue; }

      // Process CONCURRENCY at a time
      for (let i = 0; i < videosToProcess.length && progress.ingested < TARGET; i += CONCURRENCY) {
        const chunk = videosToProcess.slice(i, i + CONCURRENCY);
        await Promise.all(chunk.map(async (video) => {
          if (progress.ingested >= TARGET) return;
          const videoId = String(video.id);
          if (ingestedSet.has(videoId)) return;

          const processOne = async () => {
            const file = pickBestVideoFile(video.video_files || []);
            if (!file) throw new Error('No suitable video file');

            // Check idempotency in DB
            if (!DRY_RUN) {
              const [existing] = await conn.execute(
                "SELECT moment_id FROM moments WHERE idempotency_key=?", [`pexels_${videoId}`]
              );
              if (existing.length > 0) { ingestedSet.add(videoId); return; }
            }

            process.stdout.write(`  [${progress.ingested + 1}/${TARGET}] pexels:${videoId} → `);

            // Download
            let buf;
            for (let r = 0; r < MAX_RETRIES; r++) {
              try { buf = await downloadBuffer(file.link); break; }
              catch (e) { if (r === MAX_RETRIES - 1) throw e; await sleep(1500 * (r + 1)); }
            }

            const key = `media/reel/${new Date().getFullYear()}/${String(new Date().getMonth() + 1).padStart(2, '0')}/${uuidv4()}.mp4`;
            const r2Url = await uploadToR2AndB2(key, buf, 'video/mp4');

            if (!DRY_RUN) {
              // Pick random seeded user
              const userId = seededUsers[Math.floor(Math.random() * seededUsers.length)];
              const caption = randomCaption(cat);
              const createdAt = randomDateInPast(180);
              const momentId = uuidv4();
              const sha256 = require('crypto').createHash('sha256').update(buf).digest('hex');

              // Insert media_registry
              try {
                const regMediaId = uuidv4();
                await conn.execute(
                  `INSERT INTO media_registry (media_id, owner_id, storage_provider, bucket_name, object_key, mime_type, category, secure_url, lifecycle_state, lifecycle_tier, migration_status, migrated_at, b2_backup_synced, checksum_sha256, file_size_bytes, created_at, updated_at)
                   VALUES (?, ?, 'r2', ?, ?, 'video/mp4', 'reel', ?, 'active', 'active', 'completed', NOW(), 1, ?, ?, NOW(), NOW())`,
                  [regMediaId, userId, R2_BUCKET, key, r2Url, sha256, buf.length]
                );
              } catch (e) {
                console.warn('  [registry warn]:', e.message);
              }

              // Insert moment
              const thumbUrl = video.image || null;
              await conn.execute(
                `INSERT INTO moments (moment_id, user_id, media_url, video_url, thumbnail_url, media_type, caption, category, idempotency_key, created_at)
                 VALUES (?, ?, ?, ?, ?, 'video', ?, 'general', ?, ?)`,
                [momentId, userId, r2Url, r2Url, thumbUrl, caption, `pexels_${videoId}`, createdAt]
              );
            }

            ingestedSet.add(videoId);
            progress.ingested++;
            progress.ingestedPexelsIds.push(videoId);
            console.log(`✅`);
          };

          try {
            await Promise.race([
              processOne(),
              new Promise((_, reject) => setTimeout(() => reject(new Error('Total video processing timeout (120s)')), 120000))
            ]);
          } catch (e) {
            console.log(`❌ ${e.message.substring(0, 60)}`);
            progress.failed++;
          }
        }));

        // Save progress every batch
        progress.lastCategory = categoryIdx;
        progress.lastPage = page;
        saveProgress(progress);
        await sleep(300);
      }

      if (!data.next_page) break;
    }
  }

  console.log('\n━━━━━━━━━━━━━━ INGESTION COMPLETE ━━━━━━━━━━━━━━');
  console.log(`  Ingested: ${progress.ingested} Reels`);
  console.log(`  Failed:   ${progress.failed}`);
  saveProgress(progress);

  if (!DRY_RUN && conn) await conn.end();
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
