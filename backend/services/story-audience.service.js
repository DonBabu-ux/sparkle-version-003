'use strict';

// Shared AfterGlow story privacy vocabulary + unified visibility enforcement.
const STORY_AUDIENCES = new Set([
    'public',
    'followers',
    'close_friends',
    'custom',
    'only_share_with',
    'only_me',
]);

const STORY_AUDIENCE_LABELS = {
    public: 'Everyone',
    followers: 'Followers',
    close_friends: 'Close Friends',
    custom: 'Custom Audience',
    only_share_with: 'Only Share With',
    only_me: 'Only Me',
};

function resolveStoryAudience(input) {
    return STORY_AUDIENCES.has(input) ? input : 'public';
}

function safeParseArray(raw) {
    if (Array.isArray(raw)) return raw;
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

/**
 * Single source of truth for "can viewerId see this story row".
 * Enforces:
 *  - Blocking (user_blocks in either direction always overrides)
 *  - Hidden-from lists (story_privacy_blocks + per-story excluded_user_ids_json)
 *  - Account privacy (private account restricts even 'public' stories to followers)
 *  - Story audience (public, followers, close_friends, custom, only_share_with, only_me)
 */
async function canViewStory(pool, story, viewerId) {
    if (!story) return false;
    if (!viewerId) return story.audience === 'public';
    if (String(story.user_id) === String(viewerId)) return true;

    // 1. Check mutual blocking & hidden-from exclusions
    const [[blockRows], [hiddenRows], [ownerRows], [overrideRows]] = await Promise.all([
        pool.query(
            'SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1',
            [story.user_id, viewerId, viewerId, story.user_id]
        ),
        pool.query(
            'SELECT 1 FROM story_privacy_blocks WHERE user_id = ? AND blocked_user_id = ? LIMIT 1',
            [story.user_id, viewerId]
        ),
        pool.query(
            'SELECT is_private, profile_visibility FROM users WHERE user_id = ? LIMIT 1',
            [story.user_id]
        ),
        pool.query(
            'SELECT audience_type, custom_member_ids_json, excluded_user_ids_json FROM story_settings_overrides WHERE story_id = ? LIMIT 1',
            [story.story_id || '']
        ).catch(() => [[]]),
    ]);

    if (blockRows.length > 0 || hiddenRows.length > 0) return false;

    const override = overrideRows[0] || null;
    if (override) {
        const excluded = safeParseArray(override.excluded_user_ids_json);
        if (excluded.some((id) => String(id) === String(viewerId))) return false;
    }

    const effectiveAudience = resolveStoryAudience(override?.audience_type || story.audience);
    const owner = ownerRows[0] || {};
    const ownerIsPrivate = Number(owner.is_private) === 1 || owner.profile_visibility === 'private';

    if (effectiveAudience === 'only_me') return false;

    if (effectiveAudience === 'close_friends') {
        const [rows] = await pool.query(
            'SELECT 1 FROM close_friends WHERE user_id = ? AND (friend_id = ? OR friend_user_id = ?) LIMIT 1',
            [story.user_id, viewerId, viewerId]
        );
        return rows.length > 0;
    }

    if (effectiveAudience === 'custom' || effectiveAudience === 'only_share_with') {
        const snapshotIds = safeParseArray(override?.custom_member_ids_json);
        if (snapshotIds.length > 0) {
            return snapshotIds.some((id) => String(id) === String(viewerId));
        }
        const [rows] = await pool.query(
            'SELECT 1 FROM story_audience_members WHERE owner_user_id = ? AND audience_type = ? AND member_user_id = ? LIMIT 1',
            [story.user_id, effectiveAudience, viewerId]
        );
        return rows.length > 0;
    }

    if (effectiveAudience === 'followers' || ownerIsPrivate) {
        const [rows] = await pool.query(
            'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ? LIMIT 1',
            [viewerId, story.user_id]
        );
        return rows.length > 0;
    }

    return true;
}

module.exports = { STORY_AUDIENCES, STORY_AUDIENCE_LABELS, resolveStoryAudience, canViewStory };
