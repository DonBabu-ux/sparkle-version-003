'use strict';

const pool = require('../config/database');
const redisService = require('./redis.service');
const logger = require('../utils/logger');
const { STORY_AUDIENCES } = require('./story-audience.service');

const CACHE_TTL_SEC = 120;

const DEFAULT_NOTIFICATION_PREFS = {
    followed_new_story: true,
    close_friends_story: true,
    story_replies: true,
    story_reactions: true,
    story_mentions: true,
    story_interactions: true,
};

const DEFAULT_CREATION_PREFS = {
    save_original_media: false,
    save_edited_media: false,
    camera_facing: 'front',
    video_quality: 'high',
    upload_wifi_only: false,
    mobile_data_quality: 'standard',
    default_text_style: 'classic',
    remember_last_used: true,
};

const DEFAULT_SETTINGS = {
    default_audience: 'public',
    reply_policy: 'everyone',
    allow_reactions: true,
    allow_likes: true,
    allow_sharing: true,
    allow_resharing: true,
    allow_message_sharing: true,
    allow_external_sharing: true,
    allow_mentions: true,
    allow_mention_resharing: true,
    save_to_archive: true,
    auto_save_device: false,
    hide_view_status: false,
    notification_preferences: DEFAULT_NOTIFICATION_PREFS,
    creation_preferences: DEFAULT_CREATION_PREFS,
};

function safeJson(raw, fallback) {
    if (!raw) return { ...fallback };
    if (typeof raw === 'object') return { ...fallback, ...raw };
    try {
        return { ...fallback, ...JSON.parse(raw) };
    } catch {
        return { ...fallback };
    }
}

class StorySettingsService {
    async getSettings(userId) {
        if (!userId) return { ...DEFAULT_SETTINGS };
        const cacheKey = `story:settings:${userId}`;
        try {
            const cached = await redisService.get(cacheKey);
            if (cached && typeof cached === 'object') return cached;
        } catch {
            // fail open
        }

        const [[settingsRows], [userRows], [cfCount], [customCount], [onlyCount], [hiddenCount], [mutedCount]] =
            await Promise.all([
                pool.query('SELECT * FROM user_story_settings WHERE user_id = ? LIMIT 1', [userId]),
                pool.query(
                    `SELECT is_private, profile_visibility, notifications_stories,
                            notifications_story_likes, notifications_story_shares, notifications_story_replies
                     FROM users WHERE user_id = ? LIMIT 1`,
                    [userId]
                ),
                pool.query('SELECT COUNT(*) AS cnt FROM close_friends WHERE user_id = ?', [userId]),
                pool.query(
                    "SELECT COUNT(*) AS cnt FROM story_audience_members WHERE owner_user_id = ? AND audience_type = 'custom'",
                    [userId]
                ),
                pool.query(
                    "SELECT COUNT(*) AS cnt FROM story_audience_members WHERE owner_user_id = ? AND audience_type = 'only_share_with'",
                    [userId]
                ),
                pool.query('SELECT COUNT(*) AS cnt FROM story_privacy_blocks WHERE user_id = ?', [userId]),
                pool.query('SELECT COUNT(*) AS cnt FROM muted_story_accounts WHERE user_id = ?', [userId]),
            ]);

        const row = settingsRows[0] || {};
        const u = userRows[0] || {};

        const mergedNotifPrefs = safeJson(row.notification_preferences_json, {
            ...DEFAULT_NOTIFICATION_PREFS,
            followed_new_story: u.notifications_stories !== 0,
            story_replies: u.notifications_story_replies !== 0,
            story_reactions: u.notifications_story_likes !== 0,
            story_interactions: u.notifications_story_shares !== 0,
        });

        const result = {
            user_id: userId,
            account_is_private: Number(u.is_private) === 1 || u.profile_visibility === 'private',
            default_audience: STORY_AUDIENCES.has(row.default_audience) ? row.default_audience : 'public',
            reply_policy: ['everyone', 'followers', 'close_friends', 'off'].includes(row.reply_policy)
                ? row.reply_policy
                : 'everyone',
            allow_reactions: row.allow_reactions === undefined ? true : Boolean(row.allow_reactions),
            allow_likes: row.allow_likes === undefined ? true : Boolean(row.allow_likes),
            allow_sharing: row.allow_sharing === undefined ? true : Boolean(row.allow_sharing),
            allow_resharing: row.allow_resharing === undefined ? true : Boolean(row.allow_resharing),
            allow_message_sharing: row.allow_message_sharing === undefined ? true : Boolean(row.allow_message_sharing),
            allow_external_sharing: row.allow_external_sharing === undefined ? true : Boolean(row.allow_external_sharing),
            allow_mentions: row.allow_mentions === undefined ? true : Boolean(row.allow_mentions),
            allow_mention_resharing: row.allow_mention_resharing === undefined ? true : Boolean(row.allow_mention_resharing),
            save_to_archive: row.save_to_archive === undefined ? true : Boolean(row.save_to_archive),
            auto_save_device: row.auto_save_device === undefined ? false : Boolean(row.auto_save_device),
            hide_view_status: row.hide_view_status === undefined ? false : Boolean(row.hide_view_status),
            notification_preferences: mergedNotifPrefs,
            creation_preferences: safeJson(row.creation_preferences_json, DEFAULT_CREATION_PREFS),
            counts: {
                close_friends: Number(cfCount[0]?.cnt) || 0,
                custom_audience: Number(customCount[0]?.cnt) || 0,
                only_share_with: Number(onlyCount[0]?.cnt) || 0,
                hidden_from: Number(hiddenCount[0]?.cnt) || 0,
                muted_accounts: Number(mutedCount[0]?.cnt) || 0,
            },
        };

        try {
            await redisService.set(cacheKey, result, CACHE_TTL_SEC);
        } catch {
            // ignore
        }

        return result;
    }

    async updateSettings(userId, patch = {}) {
        const current = await this.getSettings(userId);
        const next = {
            default_audience: STORY_AUDIENCES.has(patch.default_audience)
                ? patch.default_audience
                : current.default_audience,
            reply_policy: ['everyone', 'followers', 'close_friends', 'off'].includes(patch.reply_policy)
                ? patch.reply_policy
                : current.reply_policy,
            allow_reactions: patch.allow_reactions !== undefined ? Boolean(patch.allow_reactions) : current.allow_reactions,
            allow_likes: patch.allow_likes !== undefined ? Boolean(patch.allow_likes) : current.allow_likes,
            allow_sharing: patch.allow_sharing !== undefined ? Boolean(patch.allow_sharing) : current.allow_sharing,
            allow_resharing: patch.allow_resharing !== undefined ? Boolean(patch.allow_resharing) : current.allow_resharing,
            allow_message_sharing:
                patch.allow_message_sharing !== undefined
                    ? Boolean(patch.allow_message_sharing)
                    : current.allow_message_sharing,
            allow_external_sharing:
                patch.allow_external_sharing !== undefined
                    ? Boolean(patch.allow_external_sharing)
                    : current.allow_external_sharing,
            allow_mentions: patch.allow_mentions !== undefined ? Boolean(patch.allow_mentions) : current.allow_mentions,
            allow_mention_resharing:
                patch.allow_mention_resharing !== undefined
                    ? Boolean(patch.allow_mention_resharing)
                    : current.allow_mention_resharing,
            save_to_archive: patch.save_to_archive !== undefined ? Boolean(patch.save_to_archive) : current.save_to_archive,
            auto_save_device: patch.auto_save_device !== undefined ? Boolean(patch.auto_save_device) : current.auto_save_device,
            hide_view_status: patch.hide_view_status !== undefined ? Boolean(patch.hide_view_status) : current.hide_view_status,
            notification_preferences: {
                ...current.notification_preferences,
                ...(patch.notification_preferences && typeof patch.notification_preferences === 'object'
                    ? patch.notification_preferences
                    : {}),
            },
            creation_preferences: {
                ...current.creation_preferences,
                ...(patch.creation_preferences && typeof patch.creation_preferences === 'object'
                    ? patch.creation_preferences
                    : {}),
            },
        };

        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();
            await conn.query(
                `INSERT INTO user_story_settings (
                    user_id, default_audience, reply_policy, allow_reactions, allow_likes,
                    allow_sharing, allow_resharing, allow_message_sharing, allow_external_sharing,
                    allow_mentions, allow_mention_resharing, save_to_archive, auto_save_device,
                    hide_view_status, notification_preferences_json, creation_preferences_json
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    default_audience = VALUES(default_audience),
                    reply_policy = VALUES(reply_policy),
                    allow_reactions = VALUES(allow_reactions),
                    allow_likes = VALUES(allow_likes),
                    allow_sharing = VALUES(allow_sharing),
                    allow_resharing = VALUES(allow_resharing),
                    allow_message_sharing = VALUES(allow_message_sharing),
                    allow_external_sharing = VALUES(allow_external_sharing),
                    allow_mentions = VALUES(allow_mentions),
                    allow_mention_resharing = VALUES(allow_mention_resharing),
                    save_to_archive = VALUES(save_to_archive),
                    auto_save_device = VALUES(auto_save_device),
                    hide_view_status = VALUES(hide_view_status),
                    notification_preferences_json = VALUES(notification_preferences_json),
                    creation_preferences_json = VALUES(creation_preferences_json)`,
                [
                    userId,
                    next.default_audience,
                    next.reply_policy,
                    next.allow_reactions ? 1 : 0,
                    next.allow_likes ? 1 : 0,
                    next.allow_sharing ? 1 : 0,
                    next.allow_resharing ? 1 : 0,
                    next.allow_message_sharing ? 1 : 0,
                    next.allow_external_sharing ? 1 : 0,
                    next.allow_mentions ? 1 : 0,
                    next.allow_mention_resharing ? 1 : 0,
                    next.save_to_archive ? 1 : 0,
                    next.auto_save_device ? 1 : 0,
                    next.hide_view_status ? 1 : 0,
                    JSON.stringify(next.notification_preferences),
                    JSON.stringify(next.creation_preferences),
                ]
            );

            // Sync granular notification flags with users table so existing NotificationService honors them
            await conn.query(
                `UPDATE users SET
                    notifications_stories = ?,
                    notifications_story_replies = ?,
                    notifications_story_likes = ?,
                    notifications_story_shares = ?
                 WHERE user_id = ?`,
                [
                    next.notification_preferences.followed_new_story ? 1 : 0,
                    next.notification_preferences.story_replies ? 1 : 0,
                    next.notification_preferences.story_reactions ? 1 : 0,
                    next.notification_preferences.story_interactions ? 1 : 0,
                    userId,
                ]
            );

            await conn.commit();
        } catch (err) {
            await conn.rollback();
            throw err;
        } finally {
            conn.release();
        }

        await this.invalidateCache(userId);
        return this.getSettings(userId);
    }

    async listAudienceMembers(userId, listType) {
        if (listType === 'close_friends') {
            const [rows] = await pool.query(
                `SELECT u.user_id, u.username, u.name, u.avatar_url, cf.created_at
                 FROM close_friends cf
                 JOIN users u ON u.user_id = COALESCE(cf.friend_id, cf.friend_user_id)
                 WHERE cf.user_id = ?
                 ORDER BY u.username ASC`,
                [userId]
            );
            return rows;
        }
        if (listType === 'hidden') {
            const [rows] = await pool.query(
                `SELECT u.user_id, u.username, u.name, u.avatar_url, spb.created_at
                 FROM story_privacy_blocks spb
                 JOIN users u ON u.user_id = spb.blocked_user_id
                 WHERE spb.user_id = ?
                 ORDER BY u.username ASC`,
                [userId]
            );
            return rows;
        }
        if (listType === 'muted') {
            const [rows] = await pool.query(
                `SELECT u.user_id, u.username, u.name, u.avatar_url, m.created_at
                 FROM muted_story_accounts m
                 JOIN users u ON u.user_id = m.muted_user_id
                 WHERE m.user_id = ?
                 ORDER BY m.created_at DESC`,
                [userId]
            );
            return rows;
        }
        if (listType === 'custom' || listType === 'only_share_with') {
            const [rows] = await pool.query(
                `SELECT u.user_id, u.username, u.name, u.avatar_url, sam.created_at
                 FROM story_audience_members sam
                 JOIN users u ON u.user_id = sam.member_user_id
                 WHERE sam.owner_user_id = ? AND sam.audience_type = ?
                 ORDER BY u.username ASC`,
                [userId, listType]
            );
            return rows;
        }
        const err = new Error('Invalid audience list type');
        err.status = 400;
        throw err;
    }

    async addAudienceMember(userId, listType, targetUserId) {
        if (!targetUserId || String(targetUserId) === String(userId)) {
            const err = new Error('Invalid target user');
            err.status = 400;
            throw err;
        }

        if (listType === 'close_friends') {
            const crypto = require('crypto');
            const [existing] = await pool.query(
                'SELECT 1 FROM close_friends WHERE user_id = ? AND (friend_id = ? OR friend_user_id = ?) LIMIT 1',
                [userId, targetUserId, targetUserId]
            );
            if (!existing.length) {
                await pool.query(
                    'INSERT INTO close_friends (id, user_id, friend_id, friend_user_id) VALUES (?, ?, ?, ?)',
                    [crypto.randomUUID(), userId, targetUserId, targetUserId]
                );
            }
        } else if (listType === 'hidden') {
            const crypto = require('crypto');
            await pool.query(
                `INSERT IGNORE INTO story_privacy_blocks (block_id, user_id, blocked_user_id)
                 VALUES (?, ?, ?)`,
                [crypto.randomUUID(), userId, targetUserId]
            );
        } else if (listType === 'muted') {
            await pool.query(
                'INSERT IGNORE INTO muted_story_accounts (user_id, muted_user_id) VALUES (?, ?)',
                [userId, targetUserId]
            );
        } else if (listType === 'custom' || listType === 'only_share_with') {
            await pool.query(
                'INSERT IGNORE INTO story_audience_members (owner_user_id, audience_type, member_user_id) VALUES (?, ?, ?)',
                [userId, listType, targetUserId]
            );
        } else {
            const err = new Error('Invalid audience list type');
            err.status = 400;
            throw err;
        }

        await this.invalidateCache(userId);
        return { success: true, listType, targetUserId };
    }

    async removeAudienceMember(userId, listType, targetUserId) {
        if (listType === 'close_friends') {
            await pool.query(
                'DELETE FROM close_friends WHERE user_id = ? AND (friend_id = ? OR friend_user_id = ?)',
                [userId, targetUserId, targetUserId]
            );
        } else if (listType === 'hidden') {
            await pool.query(
                'DELETE FROM story_privacy_blocks WHERE user_id = ? AND blocked_user_id = ?',
                [userId, targetUserId]
            );
        } else if (listType === 'muted') {
            await pool.query(
                'DELETE FROM muted_story_accounts WHERE user_id = ? AND muted_user_id = ?',
                [userId, targetUserId]
            );
        } else if (listType === 'custom' || listType === 'only_share_with') {
            await pool.query(
                'DELETE FROM story_audience_members WHERE owner_user_id = ? AND audience_type = ? AND member_user_id = ?',
                [userId, listType, targetUserId]
            );
        } else {
            const err = new Error('Invalid audience list type');
            err.status = 400;
            throw err;
        }

        await this.invalidateCache(userId);
        return { success: true, listType, targetUserId };
    }

    async searchUsers(userId, query = '') {
        const q = `%${String(query || '').trim()}%`;
        const [rows] = await pool.query(
            `SELECT u.user_id, u.username, u.name, u.avatar_url
             FROM users u
             WHERE u.user_id != ?
               AND u.account_status = 'active'
               AND u.deleted_at IS NULL
               AND (u.username LIKE ? OR u.name LIKE ?)
               AND u.user_id NOT IN (
                 SELECT blocked_id FROM user_blocks WHERE blocker_id = ?
               )
             ORDER BY u.username ASC
             LIMIT 25`,
            [userId, q, q, userId]
        );
        return rows;
    }

    async updatePerStorySettings(storyId, userId, patch = {}) {
        const [[story]] = await pool.query('SELECT story_id, user_id FROM stories WHERE story_id = ? LIMIT 1', [storyId]);
        if (!story) {
            const err = new Error('Story not found');
            err.status = 404;
            throw err;
        }
        if (String(story.user_id) !== String(userId)) {
            const err = new Error('Only the story owner can edit these settings');
            err.status = 403;
            throw err;
        }

        const storyCols = [];
        const storyVals = [];

        if (patch.audience && STORY_AUDIENCES.has(patch.audience)) {
            storyCols.push('audience = ?');
            storyVals.push(patch.audience);
        }
        if (['everyone', 'followers', 'off'].includes(patch.reply_privacy)) {
            storyCols.push('reply_privacy = ?');
            storyVals.push(patch.reply_privacy);
        } else if (patch.reply_policy === 'close_friends') {
            storyCols.push('reply_privacy = ?');
            storyVals.push('followers');
        }
        for (const boolKey of ['allow_sharing', 'allow_message_sharing', 'auto_share_fb', 'auto_share_wa', 'save_to_gallery', 'save_to_archive', 'comments_enabled']) {
            if (patch[boolKey] !== undefined) {
                storyCols.push(`${boolKey} = ?`);
                storyVals.push(patch[boolKey] ? 1 : 0);
            }
        }

        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();
            if (storyCols.length > 0) {
                storyVals.push(storyId, userId);
                await conn.query(
                    `UPDATE stories SET ${storyCols.join(', ')} WHERE story_id = ? AND user_id = ?`,
                    storyVals
                );
            }

            // Snapshot extended overrides (custom audience, reply_policy='close_friends', allow_resharing, etc.)
            await conn.query(
                `INSERT INTO story_settings_overrides (
                    story_id, audience_type, reply_policy, allow_reactions, allow_likes,
                    allow_sharing, allow_resharing, allow_message_sharing, allow_external_sharing, allow_mentions
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    audience_type = COALESCE(VALUES(audience_type), audience_type),
                    reply_policy = COALESCE(VALUES(reply_policy), reply_policy),
                    allow_reactions = COALESCE(VALUES(allow_reactions), allow_reactions),
                    allow_likes = COALESCE(VALUES(allow_likes), allow_likes),
                    allow_sharing = COALESCE(VALUES(allow_sharing), allow_sharing),
                    allow_resharing = COALESCE(VALUES(allow_resharing), allow_resharing),
                    allow_message_sharing = COALESCE(VALUES(allow_message_sharing), allow_message_sharing),
                    allow_external_sharing = COALESCE(VALUES(allow_external_sharing), allow_external_sharing),
                    allow_mentions = COALESCE(VALUES(allow_mentions), allow_mentions)`,
                [
                    storyId,
                    patch.audience && STORY_AUDIENCES.has(patch.audience) ? patch.audience : null,
                    ['everyone', 'followers', 'close_friends', 'off'].includes(patch.reply_policy || patch.reply_privacy)
                        ? (patch.reply_policy || patch.reply_privacy)
                        : null,
                    patch.allow_reactions !== undefined ? (patch.allow_reactions ? 1 : 0) : null,
                    patch.allow_likes !== undefined ? (patch.allow_likes ? 1 : 0) : null,
                    patch.allow_sharing !== undefined ? (patch.allow_sharing ? 1 : 0) : null,
                    patch.allow_resharing !== undefined ? (patch.allow_resharing ? 1 : 0) : null,
                    patch.allow_message_sharing !== undefined ? (patch.allow_message_sharing ? 1 : 0) : null,
                    patch.allow_external_sharing !== undefined ? (patch.allow_external_sharing ? 1 : 0) : null,
                    patch.allow_mentions !== undefined ? (patch.allow_mentions ? 1 : 0) : null,
                ]
            );

            await conn.commit();
        } catch (err) {
            await conn.rollback();
            throw err;
        } finally {
            conn.release();
        }

        try {
            await redisService.del(`stories:active:${userId}`);
        } catch {
            // ignore
        }
        return { success: true, storyId };
    }

    async invalidateCache(userId) {
        try {
            await Promise.all([
                redisService.del(`story:settings:${userId}`),
                redisService.del(`stories:active:${userId}`),
            ]);
        } catch {
            // ignore
        }
    }
}

module.exports = new StorySettingsService();
module.exports.StorySettingsService = StorySettingsService;
module.exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
