'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    STORY_AUDIENCES,
    resolveStoryAudience,
    canViewStory,
} = require('../backend/services/story-audience.service');

function makeMockPool({ blocks = [], hidden = [], owner = { is_private: 0, profile_visibility: 'public' }, override = null, follows = false, closeFriend = false, customMember = false } = {}) {
    return {
        async query(sql) {
            if (sql.includes('FROM user_blocks')) return [blocks];
            if (sql.includes('FROM story_privacy_blocks')) return [hidden];
            if (sql.includes('FROM users WHERE user_id')) return [[owner]];
            if (sql.includes('FROM story_settings_overrides')) return [override ? [override] : []];
            if (sql.includes('FROM follows')) return [follows ? [{ 1: 1 }] : []];
            if (sql.includes('FROM close_friends')) return [closeFriend ? [{ 1: 1 }] : []];
            if (sql.includes('FROM story_audience_members')) return [customMember ? [{ 1: 1 }] : []];
            return [[]];
        },
    };
}

test('STORY_AUDIENCES & resolveStoryAudience support all 6 audiences', () => {
    assert.equal(STORY_AUDIENCES.size, 6);
    for (const a of ['public', 'followers', 'close_friends', 'custom', 'only_share_with', 'only_me']) {
        assert.equal(resolveStoryAudience(a), a);
    }
    assert.equal(resolveStoryAudience('invalid_val'), 'public');
});

test('canViewStory enforces blocking, hidden lists, private accounts, and custom audiences', async () => {
    const story = { story_id: 's1', user_id: 'owner1', audience: 'public' };

    // 1. Blocked user cannot view even public story
    assert.equal(
        await canViewStory(makeMockPool({ blocks: [{ 1: 1 }] }), story, 'viewer1'),
        false
    );

    // 2. Hidden-from user cannot view even public story via direct link
    assert.equal(
        await canViewStory(makeMockPool({ hidden: [{ 1: 1 }] }), story, 'viewer1'),
        false
    );

    // 3. Per-story excluded_user_ids_json blocks direct URL access
    assert.equal(
        await canViewStory(
            makeMockPool({ override: { audience_type: 'public', excluded_user_ids_json: JSON.stringify(['viewer1']) } }),
            story,
            'viewer1'
        ),
        false
    );

    // 4. Private account restricts public story to followers
    assert.equal(
        await canViewStory(makeMockPool({ owner: { is_private: 1 }, follows: false }), story, 'viewer1'),
        false
    );
    assert.equal(
        await canViewStory(makeMockPool({ owner: { is_private: 1 }, follows: true }), story, 'viewer1'),
        true
    );

    // 5. Custom audience snapshot grants listed member and denies unlisted viewer
    const customStory = { story_id: 's2', user_id: 'owner1', audience: 'custom' };
    assert.equal(
        await canViewStory(
            makeMockPool({ override: { audience_type: 'custom', custom_member_ids_json: JSON.stringify(['friend-a']) } }),
            customStory,
            'friend-a'
        ),
        true
    );
    assert.equal(
        await canViewStory(
            makeMockPool({ override: { audience_type: 'custom', custom_member_ids_json: JSON.stringify(['friend-a']) } }),
            customStory,
            'stranger'
        ),
        false
    );

    // 6. Owner can always view own story
    assert.equal(await canViewStory(makeMockPool(), { story_id: 's3', user_id: 'owner1', audience: 'only_me' }, 'owner1'), true);
});
