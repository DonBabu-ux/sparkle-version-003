#!/usr/bin/env node
/**
 * classify-and-cleanup-seeded-moments.js
 * 
 * Classifies all moments as REAL_USER or SEEDED_DEMO, then removes seeded moments.
 * 
 * Phase 1 (always): DRY RUN report — classify and print, no changes.
 * Phase 2 (--execute): Actually delete seeded moments and their engagement.
 * 
 * Usage:
 *   node backend/scripts/classify-and-cleanup-seeded-moments.js           ← DRY RUN
 *   node backend/scripts/classify-and-cleanup-seeded-moments.js --execute ← LIVE
 */
'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const mysql = require('mysql2/promise');
const EXECUTE = process.argv.includes('--execute');

async function main() {
  const conn = await mysql.createConnection(process.env.DATABASE_URL);
  console.log('Connected to DB ✅');

  if (!EXECUTE) {
    console.log('\n🔍 DRY RUN — Classification report only. Use --execute to apply changes.\n');
  } else {
    console.log('\n⚠️  EXECUTE MODE — Will delete seeded moments and engagement.\n');
  }

  // ── Classify all moments ──────────────────────────────────────────────────
  const [all] = await conn.execute(
    `SELECT m.moment_id, m.user_id, m.media_url, m.caption, m.created_at,
            u.username, u.is_seed as user_is_seed, u.is_system_account
     FROM moments m
     JOIN users u ON m.user_id = u.user_id
     WHERE m.deleted_at IS NULL
     ORDER BY u.is_seed DESC, m.moment_id`
  );

  const classified = all.map(row => {
    let type;
    if (row.user_is_seed === 1 || row.user_is_seed === '1') {
      type = 'SEEDED_DEMO_REEL';
    } else {
      type = 'REAL_USER_REEL';
    }
    return { ...row, type };
  });

  const real = classified.filter(r => r.type === 'REAL_USER_REEL');
  const seeded = classified.filter(r => r.type === 'SEEDED_DEMO_REEL');

  console.log(`Total moments: ${classified.length}`);
  console.log(`  REAL_USER_REEL:   ${real.length}`);
  console.log(`  SEEDED_DEMO_REEL: ${seeded.length}`);

  // Print seeded breakdown
  if (seeded.length > 0) {
    console.log('\nSeeded moments to be removed:');
    seeded.forEach(r => {
      const provider = r.media_url ? (r.media_url.includes('cloudinary') ? 'cloudinary' : r.media_url.includes('r2.dev') ? 'r2' : 'other') : 'NO-MEDIA';
      console.log(`  [${r.moment_id}] user=${r.username} provider=${provider} created=${String(r.created_at).substring(0,10)}`);
    });
  }

  if (!EXECUTE) {
    console.log('\n✅ DRY RUN complete. Run with --execute to apply cleanup.');
    await conn.end();
    return;
  }

  // ── Execute: delete seeded moments ───────────────────────────────────────
  console.log(`\nDeleting ${seeded.length} seeded moments and their engagement...`);
  const seededIds = seeded.map(r => r.moment_id);

  if (seededIds.length === 0) {
    console.log('Nothing to delete.');
    await conn.end();
    return;
  }

  // Build placeholders for IN clause
  const placeholders = seededIds.map(() => '?').join(',');

  // Check engagement tables
  let momentLikesCount = 0, sparksCount = 0;
  try {
    const [ml] = await conn.execute(`SELECT COUNT(*) as cnt FROM moment_likes WHERE moment_id IN (${placeholders})`, seededIds);
    momentLikesCount = ml[0].cnt;
    await conn.execute(`DELETE FROM moment_likes WHERE moment_id IN (${placeholders})`, seededIds);
    console.log(`  Deleted ${momentLikesCount} moment_likes`);
  } catch (e) { console.warn('  moment_likes:', e.message.substring(0, 60)); }

  // Check for moment-related comments
  try {
    // moments might have comment records if there's a moment_comments table
    const [mct] = await conn.execute(
      "SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('moment_comments','reel_comments')"
    );
    for (const t of mct) {
      const tbl = t.table_name || t.TABLE_NAME;
      const [dc] = await conn.execute(`SELECT COUNT(*) as cnt FROM ${tbl} WHERE moment_id IN (${placeholders})`, seededIds);
      await conn.execute(`DELETE FROM ${tbl} WHERE moment_id IN (${placeholders})`, seededIds);
      console.log(`  Deleted ${dc[0].cnt} rows from ${tbl}`);
    }
  } catch (e) { console.warn('  moment comments check:', e.message.substring(0, 60)); }

  // Check moment_views
  try {
    const [mv] = await conn.execute(
      "SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='moment_views'"
    );
    if (mv.length > 0) {
      const [dc] = await conn.execute(`SELECT COUNT(*) as cnt FROM moment_views WHERE moment_id IN (${placeholders})`, seededIds);
      await conn.execute(`DELETE FROM moment_views WHERE moment_id IN (${placeholders})`, seededIds);
      console.log(`  Deleted ${dc[0].cnt} moment_views`);
    }
  } catch (e) { console.warn('  moment_views:', e.message.substring(0, 60)); }

  // Mark media_registry entries as 'deleted' (do NOT remove actual R2/B2 objects yet)
  try {
    const mediaUrls = seeded.map(r => r.media_url).filter(Boolean);
    if (mediaUrls.length > 0) {
      for (const url of mediaUrls) {
        try {
          await conn.execute(
            "UPDATE media_registry SET lifecycle_state='deleted_seeded' WHERE file_path LIKE ? OR object_key LIKE ?",
            [`%${url.split('/').pop().split('?')[0]}%`, `%${url.split('/').pop().split('?')[0]}%`]
          );
        } catch {}
      }
      console.log(`  Marked ${mediaUrls.length} media_registry entries as deleted_seeded`);
    }
  } catch (e) { console.warn('  media_registry update:', e.message.substring(0, 60)); }

  // Soft-delete first (set deleted_at), then hard-delete
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  await conn.execute(`UPDATE moments SET deleted_at=? WHERE moment_id IN (${placeholders})`, [now, ...seededIds]);
  console.log(`  Soft-deleted ${seededIds.length} seeded moments (deleted_at set)`);

  // Hard delete seeded moments
  const [delResult] = await conn.execute(`DELETE FROM moments WHERE moment_id IN (${placeholders}) AND deleted_at IS NOT NULL`, seededIds);
  console.log(`  Hard-deleted ${delResult.affectedRows} seeded moments`);

  // Verify real user moments are intact
  const [remaining] = await conn.execute(
    'SELECT COUNT(*) as cnt FROM moments m JOIN users u ON m.user_id=u.user_id WHERE m.deleted_at IS NULL AND u.is_seed=0'
  );
  console.log(`\n✅ Real-user moments remaining: ${remaining[0].cnt} (should be ${real.length})`);

  await conn.end();
  console.log('✅ Seeded moment cleanup complete.');
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
