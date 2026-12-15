'use strict';

/**
 * Integration suite for the two things that shipped together and had to be
 * verified by hand: the deleted-author contract across every post and moment
 * read path, and the engagement counters the cards render.
 *
 * Both were fixed without tests, and the gap showed immediately — two of the
 * edits shipped with an undefined constant (Group.getPendingPosts answered 500,
 * moment suggestions failed silently) that only an actual call caught, because
 * a ReferenceError on a missing destructured constant is invisible to a module
 * load check. So the first block here is a guard for exactly that bug class,
 * and every other block calls the real function rather than the SQL.
 *
 * Run: BACKEND_TEST_SCOPE=all npm test
 * Needs the database (alwaysdata) — the runner classifies this as integration
 * because it touches config/database.
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', 'backend', '.env') });

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const crypto = require('crypto');

const RUN_ID = `${Date.now()}${crypto.randomBytes(3).toString('hex')}`;

const pool = require('../backend/config/database');
const Post = require('../backend/models/Post');
const Group = require('../backend/models/Group');
const searchController = require('../backend/controllers/search.controller');
const momentsController = require('../backend/controllers/moments.controller');
const userController = require('../backend/controllers/user.controller');
const feedController = require('../backend/controllers/feed.controller');

const { MASKED_AUTHOR_SELECT, AUTHOR_DELETED_FLAG, AUTHOR_VISIBLE_COND } = Post;

// ── fixtures ─────────────────────────────────────────────────────────────────
const DELETED_USER = `del_${RUN_ID}`;
const LIVE_USER = `live_${RUN_ID}`;
const VIEWER = `viewer_${RUN_ID}`;

const userIds = [];
const postIds = [];
const momentIds = [];
const groupIds = [];

// Named fixtures, so a test never has to guess which index is which — the
// home-feed positive control must not accidentally pick a group post.
let viewerId;
let deletedHomePostId;
let liveHomePostId;
let deletedGroupPostId;
let liveGroupPostId;

async function insertUser(username, accountStatus = 'active', deletedAt = null) {
  const userId = crypto.randomUUID();
  await pool.query(
    `INSERT INTO users (user_id, name, username, email, password_hash, email_verified, account_status, onboarding_step, deleted_at)
     VALUES (?, ?, ?, ?, 'integration-test-hash', 1, ?, 0, ?)`,
    [userId, `Fixture ${username}`, username, `${username}@sparkle.test`, accountStatus, deletedAt]
  );
  userIds.push(userId);
  return userId;
}

async function insertPost(userId, content, extra = {}) {
  const postId = crypto.randomUUID();
  await pool.query(
    `INSERT INTO posts (post_id, user_id, content, media_url, post_type, campus, category, spark_count, comment_count, share_count, reshare_count)
     VALUES (?, ?, ?, ?, 'public', NULL, 'General', ?, 0, 0, 0)`,
    [postId, userId, content, extra.media_url || null, extra.sparks || 0]
  );
  postIds.push(postId);
  return postId;
}

async function insertGroupPost(groupId, userId, content) {
  const postId = crypto.randomUUID();
  await pool.query(
    `INSERT INTO posts (post_id, user_id, content, group_id, post_type, category, approval_status, spark_count)
     VALUES (?, ?, ?, ?, 'group', 'General', 'pending', 0)`,
    [postId, userId, content, groupId]
  );
  postIds.push(postId);
  return postId;
}

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    setHeader(k, v) { this.headers[k] = v; return this; },
  };
}

function mockReq(overrides = {}) {
  return {
    params: {},
    query: {},
    body: {},
    user: { userId: viewerId, user_id: viewerId },
    ...overrides,
  };
}

const VIEWER_REQ = () => mockReq();

// A masked row is CORRECT: the mask rewrites the username to DeletedUser and
// sets author_deleted=1. What must never happen is the anonymized id
// (deleted_user_<uuid>) reaching the client, so that is the only leak signal.
const ANONYMIZED_USERNAME = /^deleted(_user)?_/i;
const leakedIdentity = (row) => ANONYMIZED_USERNAME.test(row?.username || '') || ANONYMIZED_USERNAME.test(row?.user_name || '');
const isMasked = (row) => row?.username === 'DeletedUser' || row?.username === 'Anonymous';

test.before(async () => {
  const deletedId = await insertUser(DELETED_USER, 'deleted', new Date());
  const liveId = await insertUser(LIVE_USER);
  viewerId = await insertUser(VIEWER);

  // Two home-feed posts (one per author) and two group posts (one per author).
  deletedHomePostId = await insertPost(deletedId, 'DELETED author post', { sparks: 7 });
  liveHomePostId = await insertPost(liveId, 'LIVE author post', { sparks: 0 });

  // tagged_users is the structured path the tag feed matches first. It is
  // written by the composer, and only 2 of 1226 posts carry it — so without
  // this the tag feed has nothing to match and the positive control below
  // would fail on an empty feed rather than on a bug.
  const tagJson = (id, username) => JSON.stringify([{ user_id: id, username, name: `Fixture ${username}` }]);
  await pool.query('UPDATE posts SET tagged_users = ? WHERE post_id = ?', [tagJson(deletedId, DELETED_USER), deletedHomePostId]);
  await pool.query('UPDATE posts SET tagged_users = ? WHERE post_id = ?', [tagJson(liveId, LIVE_USER), liveHomePostId]);

  // Hashtag: one post each, same tag.
  await pool.query('INSERT IGNORE INTO post_hashtags (post_id, tag) VALUES (?, ?)', [deletedHomePostId, `fitag${RUN_ID}`]);
  await pool.query('INSERT IGNORE INTO post_hashtags (post_id, tag) VALUES (?, ?)', [liveHomePostId, `fitag${RUN_ID}`]);

  // Saved + liked: viewer bookmarks and sparks both authors' posts.
  await pool.query('INSERT IGNORE INTO bookmarks (bookmark_id, user_id, post_id) VALUES (UUID(), ?, ?)', [viewerId, deletedHomePostId]);
  await pool.query('INSERT IGNORE INTO bookmarks (bookmark_id, user_id, post_id) VALUES (UUID(), ?, ?)', [viewerId, liveHomePostId]);
  await pool.query('INSERT IGNORE INTO sparks (spark_id, user_id, post_id) VALUES (?, ?, ?)', [crypto.randomUUID(), viewerId, deletedHomePostId]);
  await pool.query('INSERT IGNORE INTO sparks (spark_id, user_id, post_id) VALUES (?, ?, ?)', [crypto.randomUUID(), viewerId, liveHomePostId]);

  // Group pending posts, for the function that shipped the ReferenceError.
  const groupId = crypto.randomUUID();
  await pool.query('INSERT INTO `groups` (group_id, name, is_public) VALUES (?, ?, 1)', [groupId, `figroup ${RUN_ID}`]);
  groupIds.push(groupId);
  deletedGroupPostId = await insertGroupPost(groupId, deletedId, 'DELETED author pending group post');
  liveGroupPostId = await insertGroupPost(groupId, liveId, 'LIVE author pending group post');

  // A moment + comment, to exercise the moment read paths.
  const momentId = crypto.randomUUID();
  await pool.query(
    `INSERT INTO moments (moment_id, user_id, media_url, caption, media_type, audience) VALUES (?, ?, ?, ?, 'image', 'public')`,
    [momentId, deletedId, 'https://example.invalid/moment.jpg', 'DELETED author moment']
  );
  momentIds.push(momentId);

  const liveMomentId = crypto.randomUUID();
  await pool.query(
    `INSERT INTO moments (moment_id, user_id, media_url, caption, media_type, audience) VALUES (?, ?, ?, ?, 'image', 'public')`,
    [liveMomentId, liveId, 'https://example.invalid/moment2.jpg', 'LIVE author moment']
  );
  momentIds.push(liveMomentId);

  // The candidate pool is served from an in-process/Redis cache, so a fixture
  // inserted before the last rebuild is invisible to getFeed. Rebuild LAST so
  // the positive control in the feed tests is actually a control.
  const { buildCandidatePool } = require('../backend/jobs/candidatePool');
  await buildCandidatePool();
});

test.after(async () => {
  const q = (sql, params) => pool.query(sql, params).catch(() => {});
  if (postIds.length) {
    await q('DELETE FROM post_media WHERE post_id IN (?)', [postIds]);
    await q('DELETE FROM post_hashtags WHERE post_id IN (?)', [postIds]);
    await q('DELETE FROM bookmarks WHERE post_id IN (?)', [postIds]);
    await q('DELETE FROM sparks WHERE post_id IN (?)', [postIds]);
    await q('DELETE FROM comments WHERE post_id IN (?)', [postIds]);
  }
  if (momentIds.length) {
    await q('DELETE FROM moment_comments WHERE moment_id IN (?)', [momentIds]);
    await q('DELETE FROM moment_views WHERE moment_id IN (?)', [momentIds]);
    await q('DELETE FROM moment_likes WHERE moment_id IN (?)', [momentIds]);
    await q('DELETE FROM saved_moments WHERE moment_id IN (?)', [momentIds]);
    await q('DELETE FROM moment_hashtags WHERE moment_id IN (?)', [momentIds]);
    await q('DELETE FROM moments WHERE moment_id IN (?)', [momentIds]);
  }
  if (groupIds.length) await q('DELETE FROM posts WHERE group_id IN (?)', [groupIds]);
  if (groupIds.length) await q('DELETE FROM `groups` WHERE group_id IN (?)', [groupIds]);
  if (postIds.length) await q('DELETE FROM posts WHERE post_id IN (?)', [postIds]);
  if (userIds.length) await q('DELETE FROM notifications WHERE user_id IN (?)', [userIds]);
  if (userIds.length) await q('DELETE FROM users WHERE user_id IN (?)', [userIds]);
});

// ── 1. The guard for the bug class that actually shipped ─────────────────────

test('deleted-author constants are defined and render usable SQL', () => {
  for (const [name, value] of [
    ['MASKED_AUTHOR_SELECT', MASKED_AUTHOR_SELECT],
    ['AUTHOR_DELETED_FLAG', AUTHOR_DELETED_FLAG],
    ['AUTHOR_VISIBLE_COND', AUTHOR_VISIBLE_COND],
  ]) {
    assert.ok(typeof value === 'string' && value.trim().length > 0, `${name} is not a usable SQL fragment`);
    assert.ok(!/undefined/.test(value), `${name} interpolated an undefined value`);
  }
  // The visibility predicate must be a negation of the flag's condition, or
  // "filter deleted authors" and "flag deleted authors" can disagree.
  assert.ok(AUTHOR_VISIBLE_COND.trim().startsWith('NOT ('), 'AUTHOR_VISIBLE_COND is not a NOT(...) predicate');
});

test('every file that uses a constant destructures it', () => {
  // The two shipped bugs were a file that referenced AUTHOR_VISIBLE_COND
  // without destructuring it from Post. A module load cannot see that; this
  // source scan can.
  const CONSTANTS = ['MASKED_AUTHOR_SELECT', 'AUTHOR_DELETED_FLAG', 'AUTHOR_VISIBLE_COND'];
  const files = [
    'controllers/search.controller.js',
    'controllers/moments.controller.js',
    'controllers/user.controller.js',
    'models/Group.js',
    'models/Post.js',
    'jobs/candidatePool.js',
  ];
  const BACKEND_ROOT = path.join(__dirname, '..', 'backend');
  const offenders = [];
  for (const rel of files) {
    const full = path.join(BACKEND_ROOT, rel);
    const src = fs.readFileSync(full, 'utf8');
    for (const name of CONSTANTS) {
      // Uses it, but never declares it — either as `const { X } = Post`, a
      // local `const X = ...`, or a qualified `Post.X` member access.
      const bare = new RegExp(`\\$\\{${name}\\}|(?<!\\.)\\b${name}\\b`);
      const used = bare.test(src);
      const declared = new RegExp(
        `const\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*=\\s*Post`
      ).test(src) || new RegExp(`const\\s+${name}\\s*=`).test(src);
      // Referenced through the Post object (Post.MASKED_AUTHOR_SELECT) is a
      // legitimate use that needs no destructuring.
      const qualified = new RegExp(`\\bPost\\.${name}\\b`).test(src);
      if (used && !declared && !qualified) {
        offenders.push(`${rel} uses ${name} without importing it`);
      }
    }
  }
  assert.deepStrictEqual(offenders, [], offenders.join('\n'));
});

// ── 2. Deleted authors are masked, not leaked ───────────────────────────────

test('Group.getPendingPosts returns live posts and excludes the deleted author', async () => {
  // This is the call that answered 500 when AUTHOR_VISIBLE_COND was undefined.
  const rows = await Group.getPendingPosts(groupIds[0]);
  assert.ok(Array.isArray(rows), 'getPendingPosts did not return an array');
  const contents = rows.map(r => String(r.content));
  assert.ok(contents.includes('LIVE author pending group post'),
    `the live fixture is missing from the moderation queue: ${contents.join(' | ')}`);
  assert.ok(!contents.includes('DELETED author pending group post'),
    'the deleted author\'s post was not excluded from the moderation queue');
  for (const row of rows) {
    assert.ok(!leakedIdentity(row), `leaked anonymized author: ${JSON.stringify(row.username)}`);
    assert.ok(row.author_deleted !== undefined, 'row is missing the author_deleted flag');
  }
});

test('getUserTaggedPosts returns the live author\'s tagged post and hides the deleted one', async () => {
  const res = mockRes();
  await userController.getUserTaggedPosts(mockReq({ params: { id: LIVE_USER } }), res);
  assert.strictEqual(res.statusCode, 200);
  assert.ok(Array.isArray(res.body), 'response body is not an array');
  const ids = res.body.map(p => String(p.post_id));
  assert.ok(ids.includes(String(liveHomePostId)),
    `the live fixture's tagged post is missing from the tag feed (got ${ids.length} rows); ` +
    'without this positive control the masking assertion above could pass on an empty feed');
  assert.ok(!ids.includes(String(deletedHomePostId)),
    'the deleted author\'s tagged post was not excluded');
  for (const row of res.body) {
    assert.ok(!leakedIdentity(row), `leaked anonymized author: ${JSON.stringify(row.username)}`);
    assert.ok(row.author_deleted !== undefined, 'tag feed row is missing the author_deleted flag');
  }
});

test('getUserTaggedPosts masks authors', async () => {
  const res = mockRes();
  await userController.getUserTaggedPosts(mockReq({ params: { id: DELETED_USER } }), res);
  assert.strictEqual(res.statusCode, 200);
  assert.ok(Array.isArray(res.body), 'response body is not an array');
  for (const row of res.body) {
    assert.ok(!leakedIdentity(row), `leaked anonymized author: ${JSON.stringify(row.username)}`);
  }
});

test('hashtag, saved and liked lists mask authors and keep canonical counters', async () => {
  const tag = `fitag${RUN_ID}`;

  const hashtag = await Post.getPostsByHashtag(tag, viewerId);
  // The deleted author's post is filtered out, so only the live one remains.
  assert.ok(hashtag.length === 1, `expected only the live hashtag post, got ${hashtag.length}`);
  assert.strictEqual(String(hashtag[0].post_id), String(liveHomePostId));
  for (const row of hashtag) {
    assert.ok(!leakedIdentity(row), 'hashtag leaked a deleted author');
    assert.ok(row.author_deleted !== undefined, 'hashtag row is missing the author_deleted flag');
    assert.ok(typeof row.spark_count === 'number' || typeof row.sparks === 'number',
      'hashtag row carries neither spark_count nor sparks');
  }

  const saved = await Post.getSavedPosts(viewerId, 20);
  const liked = await Post.getLikedPosts(viewerId, 20);
  for (const [label, rows] of [['saved', saved], ['liked', liked]]) {
    assert.ok(rows.length === 1, `${label} expected only the live post, got ${rows.length}`);
    assert.strictEqual(String(rows[0].post_id), String(liveHomePostId), `${label} kept the deleted author's post`);
    for (const row of rows) {
      assert.ok(!leakedIdentity(row), `${label} leaked a deleted author`);
    }
  }
});

test('getDeltaPosts masks authors and stays filterable', async () => {
  const since = new Date(Date.now() - 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const rows = await Post.getDeltaPosts('all', viewerId, since);
  assert.ok(Array.isArray(rows));
  for (const row of rows) {
    assert.ok(!leakedIdentity(row), 'delta leaked a deleted author');
  }
});

test('getFeed excludes deleted authors and keeps live posts visible', async () => {
  // Positive control first: the live fixture must be found, otherwise the
  // negative assertion below passes vacuously.
  const posts = await Post.getFeed('all', viewerId, 50, 0, 12345, [], 'for_you', null);
  assert.ok(Array.isArray(posts));

  const leaked = posts.filter(p => leakedIdentity(p));
  assert.deepStrictEqual(leaked.map(p => p.post_id), [], 'getFeed surfaced a deleted author');
  // And the deleted author's own post must be absent entirely.
  const deletedRow = posts.find(p => String(p.post_id) === String(postIds[0]));
  assert.ok(!deletedRow, 'getFeed returned the deleted author\'s post instead of excluding it');

  const liveInFeed = posts.filter(p => String(p.post_id) === String(liveHomePostId));
  assert.ok(liveInFeed.length === 1,
    `positive control failed — the live home-feed fixture is not in the pool, so the exclusion assertion is vacuous (feed had ${posts.length} rows)`);
});

test('getFeed keeps the canonical counters alongside the aliases', async () => {
  const posts = await Post.getFeed('all', viewerId, 50, 0, 12345, [], 'for_you', null);
  const live = posts.find(p => String(p.post_id) === String(liveHomePostId));
  assert.ok(live, 'live fixture missing');
  for (const field of ['spark_count', 'comment_count', 'reshare_count', 'share_count']) {
    assert.ok(live[field] !== undefined, `feed row is missing ${field} — cards render 0`);
  }
  // sparks=7 was written for the deleted author's post; the live one has 0, so
  // assert the live row's spark_count is a number rather than a specific value.
  assert.strictEqual(typeof live.spark_count, 'number');
});

// ── 3. Moment read paths ────────────────────────────────────────────────────

test('getMomentById masks a deleted creator and carries the flag', async () => {
  const res = mockRes();
  await momentsController.getMomentById(
    mockReq({ params: { id: momentIds[0] } }),
    res
  );
  assert.strictEqual(res.statusCode, 200);
  const moment = res.body?.moment;
  assert.ok(moment, 'moment detail returned no moment');
  assert.ok(!leakedIdentity(moment), `leaked anonymized creator: ${JSON.stringify(moment.username)}`);
  assert.ok('author_deleted' in moment, 'moment detail is missing the author_deleted flag');
});

test('getMomentById for a live creator is unaffected', async () => {
  const res = mockRes();
  await momentsController.getMomentById(mockReq({ params: { id: momentIds[1] } }), res);
  assert.strictEqual(res.statusCode, 200);
  const moment = res.body?.moment;
  assert.ok(moment?.username && !leakedIdentity(moment), 'live creator was masked');
});

test('getMomentSuggestions does not throw on a missing constant', async () => {
  // The other function that shipped the ReferenceError.
  const res = mockRes();
  await momentsController.getMomentSuggestions(VIEWER_REQ(), res);
  assert.strictEqual(res.statusCode, 200, `suggestions answered ${res.statusCode}`);
  // The handler catches its own errors and answers {suggestions: []}, so an
  // empty response is indistinguishable from a broken query. Assert the array
  // exists AND that the live fixture creator actually surfaces — a query with
  // a wrong column name returns [] here and would otherwise pass.
  const suggestions = res.body?.suggestions;
  assert.ok(Array.isArray(suggestions), 'suggestions returned no list');
  const usernames = suggestions.map(s => s.username);
  assert.ok(usernames.includes(LIVE_USER),
    `the live fixture creator is not in the suggestions (got: ${usernames.slice(0, 5).join(', ') || 'empty'}); ` +
    'a query referencing a column that does not exist would also return []');
});

// ── 4. Search typeahead: the wrong-column bug ───────────────────────────────

test('search suggestions return a group id, not a missing column', async () => {
  const res = mockRes();
  await searchController.getSuggestions(mockReq({ query: { q: 'figroup' } }), res);
  assert.strictEqual(res.statusCode, 200, `suggestions answered ${res.statusCode}`);
  const items = res.body?.data || [];
  const groups = items.filter(i => i.type === 'group');
  assert.ok(groups.length >= 1, `no group suggestions returned (items: ${JSON.stringify(items).slice(0, 200)})`);
  for (const g of groups) {
    assert.ok(g.value && /^[0-9a-f-]{36}$/i.test(String(g.value)),
      `group suggestion value is not a group id: ${JSON.stringify(g.value)}`);
  }
});

test('search suggestions still work for a user-only term', async () => {
  const res = mockRes();
  await searchController.getSuggestions(mockReq({ query: { q: LIVE_USER } }), res);
  assert.strictEqual(res.statusCode, 200);
  const items = res.body?.data || [];
  assert.ok(items.some(i => i.type === 'user'), 'no user suggestion for a known username');
});

// ── 5. Pagination does not repeat a page ────────────────────────────────────

test('the page cache advances instead of repeating', async () => {
  const device = `fit_${RUN_ID}`;
  const redisService = require('../backend/services/redis.service');
  const seen = [];
  const feedReq = () => mockReq({
    query: { limit: '10', offset: '0', seed: '999', device_id: device, mode: 'for_you' },
  });
  try {
    for (let i = 0; i < 3; i++) {
      const res = mockRes();
      await feedController.getFeedPosts(feedReq(), res);
      assert.strictEqual(res.statusCode, 200, `feed answered ${res.statusCode}`);
      const posts = res.body?.posts || [];
      assert.ok(posts.length > 0, 'feed returned no posts');
      seen.push(...posts.map(p => p.post_id));
    }
    const dupes = seen.filter((v, i) => seen.indexOf(v) !== i);
    assert.deepStrictEqual(dupes, [], `page cache repeated: ${dupes.join(',')}`);
    assert.ok(seen.length >= 10, `expected at least one full page, got ${seen.length}`);
  } finally {
    for (const key of [
      `feed_cache:${viewerId}:${device}:for_you`,
      `feed_cache_pos:${viewerId}:${device}:for_you`,
      `seen:${viewerId}:${device}`,
      `batch_offset:${viewerId}:${device}:for_you`,
      `refresh_count:${viewerId}:${device}`,
    ]) {
      await redisService.del(key).catch(() => {});
    }
  }
});