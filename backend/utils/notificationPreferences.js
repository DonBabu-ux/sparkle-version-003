const logger = require('./logger');

const CRITICAL_SECURITY_TYPES = new Set([
    'security',
    'security_alert',
    'password_changed',
    'login_alert',
    'verification',
    'incoming_call',
    'call',
]);

function isDndActive(userPrefs) {
    if (!userPrefs || userPrefs.dnd_enabled !== 1) return false;
    const now = new Date();
    const currentTime =
        now.getHours().toString().padStart(2, '0') +
        ':' +
        now.getMinutes().toString().padStart(2, '0');
    const startRaw = (userPrefs.dnd_start_time || userPrefs.dnd_start || '22:00').toString();
    const endRaw = (userPrefs.dnd_end_time || userPrefs.dnd_end || '07:00').toString();
    const start = startRaw.length > 5 ? startRaw.substring(0, 5) : startRaw;
    const end = endRaw.length > 5 ? endRaw.substring(0, 5) : endRaw;

    if (start <= end) {
        return currentTime >= start && currentTime <= end;
    }
    return currentTime >= start || currentTime <= end;
}

function isTypeEnabled(userPrefs, type) {
    if (!userPrefs || !type) return true;
    const t = String(type).toLowerCase();
    if ((t === 'spark' || t === 'like' || t === 'spark_post' || t === 'moment_like') && userPrefs.notifications_likes === 0) {
        return false;
    }
    if ((t === 'comment' || t === 'reply' || t === 'moment_comment') && userPrefs.notifications_comments === 0) {
        return false;
    }
    if ((t === 'follow' || t === 'follower' || t === 'follow_request') && userPrefs.notifications_follows === 0) {
        return false;
    }
    if ((t === 'message' || t === 'new_message' || t === 'chat' || t === 'chat_message' || t === 'group_message') && userPrefs.notifications_messages === 0) {
        return false;
    }
    if (t === 'story' && userPrefs.notifications_stories === 0) {
        return false;
    }
    if (t === 'story_like' && userPrefs.notifications_story_likes === 0) {
        return false;
    }
    if (t === 'story_share' && userPrefs.notifications_story_shares === 0) {
        return false;
    }
    if ((t === 'story_reply' || t === 'story_reaction') && userPrefs.notifications_story_replies === 0) {
        return false;
    }
    return true;
}

function isPushEnabled(userPrefs) {
    if (!userPrefs) return true;
    if (userPrefs.push_notifications_enabled === 0 || userPrefs.push_notifications_enabled === false) {
        return false;
    }
    if (userPrefs.push_notifications === 0 || userPrefs.push_notifications === false) {
        return false;
    }
    return true;
}

async function fetchUserNotificationPrefs(pool, userId) {
    try {
        const [[row]] = await pool.query(
            `SELECT dnd_enabled, dnd_start_time, dnd_end_time,
                    push_notifications, push_notifications_enabled,
                    auto_suppress_notifications, priority_mention_bypass,
                    notifications_likes, notifications_comments, notifications_follows,
                    notifications_messages, notifications_stories,
                    notifications_story_likes, notifications_story_shares, notifications_story_replies
             FROM users WHERE user_id = ? LIMIT 1`,
            [userId]
        );
        return row || null;
    } catch (err) {
        // Fallback if some columns are not yet migrated on an environment
        try {
            const [[row]] = await pool.query(
                `SELECT dnd_enabled, dnd_start_time, dnd_end_time,
                        push_notifications, push_notifications_enabled,
                        auto_suppress_notifications,
                        notifications_likes, notifications_comments, notifications_follows, notifications_messages
                 FROM users WHERE user_id = ? LIMIT 1`,
                [userId]
            );
            return row || null;
        } catch (err2) {
            logger.debug(`[NotifPrefs] Failed to fetch prefs for ${userId}: ${err2.message}`);
            return null;
        }
    }
}

async function isActorMutedOrBlocked(pool, recipientId, actorId) {
    if (!recipientId || !actorId || String(recipientId) === String(actorId)) return false;
    try {
        const [[blocked]] = await pool.query(
            `SELECT 1 FROM user_blocks
             WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
             LIMIT 1`,
            [recipientId, actorId, actorId, recipientId]
        );
        if (blocked) return true;
    } catch (_) { /* table may not exist in minimal env */ }

    try {
        const [[muted]] = await pool.query(
            `SELECT 1 FROM user_mutes WHERE muter_id = ? AND muted_id = ? LIMIT 1`,
            [recipientId, actorId]
        );
        if (muted) return true;
    } catch (_) { /* table may not exist in minimal env */ }

    return false;
}

async function isConversationMuted(pool, recipientId, chatId) {
    if (!recipientId || !chatId) return false;
    try {
        const [[pc]] = await pool.query(
            `SELECT participant1_id, participant2_id, is_muted_p1, is_muted_p2
             FROM personal_chats WHERE chat_id = ? LIMIT 1`,
            [chatId]
        );
        if (pc) {
            if (String(pc.participant1_id) === String(recipientId)) return Boolean(pc.is_muted_p1);
            if (String(pc.participant2_id) === String(recipientId)) return Boolean(pc.is_muted_p2);
        }
    } catch (_) { /* ignore */ }

    try {
        const [[gc]] = await pool.query(
            `SELECT status, muted FROM group_chat_members
             WHERE (chat_id = ? OR group_id = ?) AND user_id = ? LIMIT 1`,
            [chatId, chatId, recipientId]
        );
        if (gc && (gc.status === 'muted' || gc.muted === 1)) return true;
    } catch (_) { /* ignore */ }

    return false;
}

module.exports = {
    CRITICAL_SECURITY_TYPES,
    isDndActive,
    isTypeEnabled,
    isPushEnabled,
    fetchUserNotificationPrefs,
    isActorMutedOrBlocked,
    isConversationMuted,
};
