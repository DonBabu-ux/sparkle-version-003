#!/usr/bin/env node
/**
 * seed-engagement.js
 * 
 * Adds synthetic engagement (sparks/likes + comments) to seeded posts and moments.
 * Only touches is_seed=1 content. Never modifies real user content.
 * 
 * Usage:
 *   node backend/scripts/seed-engagement.js              ← apply engagement
 *   node backend/scripts/seed-engagement.js --dry-run    ← count only
 */
'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const mysql = require('mysql2/promise');

const DRY_RUN = process.argv.includes('--dry-run');

// Comment templates by category
const COMMENT_TEMPLATES = [
  'This is 🔥🔥🔥',
  'Absolutely love this ❤️',
  'You always serve the best content!',
  'Can\'t stop watching this 👀',
  'This made my day ✨',
  'Incredible! Keep it up 💪',
  'So beautiful 😍',
  'Living for this vibe 🙌',
  'Goals!! 🎯',
  'This hits different 🎵',
  'You\'re too good at this!',
  'Obsessed with this content 🫶',
  'The energy here is unmatched 🌟',
  'Perfection 👌',
  'Always delivering the best 🏆',
  'This is everything 💯',
  'Wow, just wow 🤩',
  'Already shared this with everyone I know 📲',
  'You need more followers fr 🚀',
  'Legend! Absolutely legend 👑',
];

function randomInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function randomItem(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function randomDateInPast(daysBack = 90) {
  const d = new Date();
  d.setDate(d.getDate() - Math.floor(Math.random() * daysBack));
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

async function getConnectionWithRetry(retries = 10, delay = 5000) {
  for (let i = 0; i < retries; i++) {
    try {
      return await mysql.createConnection(process.env.DATABASE_URL);
    } catch (e) {
      if (i === retries - 1) throw e;
      console.log(`Connection slot busy (${e.message.slice(0, 50)}), retrying in ${delay / 1000}s...`);
      await sleep(delay);
    }
  }
}

async function main() {
  const conn = await getConnectionWithRetry();
  console.log('Connected to DB ✅');
  if (DRY_RUN) console.log('🔍 DRY RUN mode\n');

  // Load seeded users (commenters/likers)
  const [seededUsers] = await conn.execute(
    'SELECT user_id FROM users WHERE is_seed=1 AND account_status="active"'
  );
  const seededUserIds = seededUsers.map(u => u.user_id);
  console.log(`Seeded user pool: ${seededUserIds.length}`);

  // ── Check columns exist ───────────────────────────────────────────────────
  // Check sparks table schema
  let sparksTable = 'sparks';
  let sparksCols = [];
  try {
    const [sc] = await conn.execute('SHOW COLUMNS FROM sparks');
    sparksCols = sc.map(c => c.Field);
    console.log('sparks columns:', sparksCols.join(', '));
  } catch (e) {
    // sparks table might not exist
    const [lt] = await conn.execute(
      "SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('likes','post_likes','moment_likes')"
    );
    console.log('Available like-type tables:', lt.map(t => t.table_name || t.TABLE_NAME).join(', '));
    sparksTable = null;
  }

  // Check moment_likes schema
  let momentLikesCols = [];
  try {
    const [mc] = await conn.execute('SHOW COLUMNS FROM moment_likes');
    momentLikesCols = mc.map(c => c.Field);
    console.log('moment_likes columns:', momentLikesCols.join(', '));
  } catch (e) {
    console.log('moment_likes table not found');
  }

  // Check comments schema
  const [cc] = await conn.execute('SHOW COLUMNS FROM comments');
  const commentCols = cc.map(c => c.Field);
  console.log('comments columns:', commentCols.join(', '));

  // ── Seeded POSTS engagement ───────────────────────────────────────────────
  const [seededPosts] = await conn.execute(
    'SELECT post_id, user_id FROM posts WHERE is_seed=1 AND media_url IS NOT NULL AND media_url != "" ORDER BY RAND() LIMIT 600'
  );
  console.log(`\nSeeded posts with media to engage: ${seededPosts.length}`);

  let sparkCount = 0, commentCount = 0;
  const allSparks = [];
  const allComments = [];
  const postCounters = [];

  for (const post of seededPosts) {
    const numSparks = randomInt(5, 20);
    const numComments = randomInt(2, 8);
    const engagers = seededUserIds.filter(id => id !== post.user_id);

    let postSparksAdded = 0;
    for (let i = 0; i < Math.min(numSparks, engagers.length); i++) {
      const userId = engagers[i % engagers.length];
      allSparks.push([userId, post.post_id, 'like', 1, randomDateInPast(90)]);
      sparkCount++;
      postSparksAdded++;
    }

    let postCommentsAdded = 0;
    for (let i = 0; i < numComments && i < engagers.length; i++) {
      const userId = engagers[(i * 7) % engagers.length];
      const content = randomItem(COMMENT_TEMPLATES);
      allComments.push([post.post_id, userId, content, 1, randomDateInPast(90)]);
      commentCount++;
      postCommentsAdded++;
    }

    postCounters.push({ postId: post.post_id, sparks: postSparksAdded, comments: postCommentsAdded });
  }

  // Insert sparks in batches
  if (!DRY_RUN && allSparks.length > 0) {
    console.log(`Inserting ${allSparks.length} sparks in chunks...`);
    const chunkSize = 100;
    for (let i = 0; i < allSparks.length; i += chunkSize) {
      const chunk = allSparks.slice(i, i + chunkSize);
      const valuesSql = chunk.map(() => '(UUID(), ?, ?, ?, ?, ?)').join(',');
      const flat = chunk.flat();
      try {
        await conn.execute(
          `INSERT IGNORE INTO sparks (spark_id, user_id, post_id, reaction_type, is_seed, created_at) VALUES ${valuesSql}`,
          flat
        );
      } catch (e) {
        console.warn('  [sparks batch warn]:', e.message);
      }
    }
  }

  // Insert comments in batches
  if (!DRY_RUN && allComments.length > 0) {
    console.log(`Inserting ${allComments.length} comments in chunks...`);
    const chunkSize = 100;
    for (let i = 0; i < allComments.length; i += chunkSize) {
      const chunk = allComments.slice(i, i + chunkSize);
      const valuesSql = chunk.map(() => '(UUID(), ?, ?, ?, ?, ?)').join(',');
      const flat = chunk.flat();
      try {
        await conn.execute(
          `INSERT INTO comments (comment_id, post_id, user_id, content, is_seed, created_at) VALUES ${valuesSql}`,
          flat
        );
      } catch (e) {
        console.warn('  [comments batch warn]:', e.message);
      }
    }
  }

  // Update post counters in batches
  if (!DRY_RUN) {
    console.log('Updating post counters...');
    for (const pc of postCounters) {
      try {
        await conn.execute(
          'UPDATE posts SET spark_count = ?, comment_count = ? WHERE post_id = ?',
          [pc.sparks, pc.comments, pc.postId]
        );
      } catch {}
    }
  }

  console.log(`Post engagement complete: ${sparkCount} sparks, ${commentCount} comments`);

  // ── Seeded MOMENTS engagement ─────────────────────────────────────────────
  const [seededMoments] = await conn.execute(
    'SELECT m.moment_id, m.user_id FROM moments m JOIN users u ON m.user_id=u.user_id WHERE u.is_seed=1 AND m.deleted_at IS NULL AND m.media_url IS NOT NULL ORDER BY RAND() LIMIT 1100'
  );
  console.log(`\nSeeded moments to engage: ${seededMoments.length}`);

  let momentLikeCount = 0;
  const allMomentLikes = [];
  const momentCounters = [];

  for (const moment of seededMoments) {
    const numLikes = randomInt(10, 50);
    const engagers = seededUserIds.filter(id => id !== moment.user_id);
    let momentLikesAdded = 0;

    for (let i = 0; i < Math.min(numLikes, engagers.length); i++) {
      const userId = engagers[i % engagers.length];
      allMomentLikes.push([moment.moment_id, userId, randomDateInPast(90)]);
      momentLikeCount++;
      momentLikesAdded++;
    }

    momentCounters.push({ momentId: moment.moment_id, likes: momentLikesAdded });
  }

  if (!DRY_RUN && allMomentLikes.length > 0) {
    console.log(`Inserting ${allMomentLikes.length} moment_likes in chunks...`);
    const chunkSize = 100;
    for (let i = 0; i < allMomentLikes.length; i += chunkSize) {
      const chunk = allMomentLikes.slice(i, i + chunkSize);
      const valuesSql = chunk.map(() => '(?, ?, ?)').join(',');
      const flat = chunk.flat();
      try {
        await conn.execute(
          `INSERT IGNORE INTO moment_likes (moment_id, user_id, created_at) VALUES ${valuesSql}`,
          flat
        );
      } catch (e) {
        console.warn('  [moment_likes batch warn]:', e.message);
      }
    }

    console.log('Updating moment like counters...');
    for (const mc of momentCounters) {
      try {
        await conn.execute(
          'UPDATE moments SET like_count = ? WHERE moment_id = ?',
          [mc.likes, mc.momentId]
        );
      } catch {}
    }
  }
  console.log(`Moment engagement: ${momentLikeCount} likes`);

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log('\n━━━━━━━━ ENGAGEMENT SUMMARY ━━━━━━━━');
  console.log(`  Post sparks:    ${sparkCount}`);
  console.log(`  Post comments:  ${commentCount}`);
  console.log(`  Moment likes:   ${momentLikeCount}`);
  if (DRY_RUN) console.log('\n  (DRY RUN — nothing was written)');

  await conn.end();
  console.log('✅ Done.');
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
