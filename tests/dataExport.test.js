'use strict';

/**
 * Every category query in the data-export manifest must run against the live
 * schema. collectData() catches per-category failures and writes {rows: []},
 * so a bad query produced an empty section in the emailed export rather than
 * an error — five of the eight categories were broken exactly this way. A test
 * that only reads the SQL cannot catch it, so this one runs them.
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', 'backend', '.env') });

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');

const pool = require('../backend/config/database');
const service = require('../backend/services/dataExport.service');

// The manifest is private to the module, so drive it through collectData with
// every category — a category with a broken query must not come back empty.
const ALL_CATEGORIES = [
    'profile', 'posts', 'comments', 'messages', 'moments', 'groups', 'marketplace',
];

test('every data-export category returns rows, not empty sections', async () => {
    const userId = crypto.randomUUID();
    const tag = `dexp_${Date.now()}`;
    const groupId = crypto.randomUUID();
    const postId = crypto.randomUUID();
    const commentId = crypto.randomUUID();
    const listingId = crypto.randomUUID();

    await pool.query(
        `INSERT INTO users (user_id, name, username, email, password_hash, email_verified, account_status, onboarding_step)
         VALUES (?, ?, ?, ?, 'test-hash', 1, 'active', 0)`,
        [userId, 'Export Fixture', tag, `${tag}@export.test`]
    );
    // One row in each category the manifest reads, so "0 rows" means the query
    // is broken rather than the fixture having no data.
    await pool.query('INSERT INTO user_interests (user_id, interest_slug) VALUES (?, ?)', [userId, 'technology']);
    await pool.query('INSERT INTO follows (follower_id, following_id) VALUES (?, ?)', [userId, userId]);
    await pool.query(
        `INSERT INTO posts (post_id, user_id, content, post_type, campus, category, spark_count, comment_count, location)
         VALUES (?, ?, ?, 'public', NULL, 'General', 3, 1, ?)`,
        [postId, userId, 'export fixture post', 'Nairobi']
    );
    await pool.query(
        `INSERT INTO comments (comment_id, post_id, user_id, content) VALUES (?, ?, ?, ?)`,
        [commentId, postId, userId, 'export fixture comment']
    );
    await pool.query(
        `INSERT INTO messages (message_id, sender_id, content, sent_at) VALUES (?, ?, ?, NOW())`,
        [crypto.randomUUID(), userId, 'export fixture message']
    );
    await pool.query(
        `INSERT INTO moments (moment_id, user_id, media_url, caption, media_type, audience, view_count)
         VALUES (?, ?, ?, ?, 'image', 'public', 12)`,
        [crypto.randomUUID(), userId, 'https://example.invalid/m.jpg', 'export fixture moment']
    );
    await pool.query('INSERT INTO `groups` (group_id, name, is_public) VALUES (?, ?, 1)', [groupId, `${tag} group`]);
    await pool.query('INSERT INTO group_members (group_id, user_id, role, status) VALUES (?, ?, ?, ?)', [groupId, userId, 'member', 'active']);
    await pool.query(
        `INSERT INTO marketplace_listings (listing_id, seller_id, title, description, price, campus, category, \`condition\`, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [listingId, userId, 'Export fixture listing', 'A fixture listing for the export test',
            1500, 'Main Campus', 'General', 'good', 'active']
    );

    try {
        const dataset = await service.collectData(userId, ALL_CATEGORIES);
        for (const cat of ALL_CATEGORIES) {
            const section = dataset[cat];
            assert.ok(section, `${cat} produced no section at all`);
            assert.ok(section.title, `${cat} is missing its title`);
            assert.ok(section.rows.length > 0,
                `${cat} returned 0 rows — its query selected a column that does not exist, and collectData hides that as an empty section`);
        }
        // Spot-check that the derived profile fields really came back.
        const profile = dataset.profile.rows[0];
        assert.ok(profile && typeof profile === 'object', 'profile did not format to a row');
        assert.equal(profile['Username'], tag);
        assert.ok(Number(profile['Followers Count']) >= 1, 'derived followers_count was not computed');
        assert.ok(profile['Account Created'], 'joined_at was not mapped');
    } finally {
        for (const [sql, params] of [
            ['DELETE FROM comments WHERE user_id = ?', [userId]],
            ['DELETE FROM messages WHERE sender_id = ?', [userId]],
            ['DELETE FROM posts WHERE user_id = ?', [userId]],
            ['DELETE FROM moments WHERE user_id = ?', [userId]],
            ['DELETE FROM group_members WHERE user_id = ?', [userId]],
            ['DELETE FROM `groups` WHERE group_id = ?', [groupId]],
            ['DELETE FROM marketplace_listings WHERE seller_id = ?', [userId]],
            ['DELETE FROM user_interests WHERE user_id = ?', [userId]],
            ['DELETE FROM follows WHERE follower_id = ?', [userId]],
            ['DELETE FROM users WHERE user_id = ?', [userId]],
        ]) {
            await pool.query(sql, params).catch(() => {});
        }
    }
});