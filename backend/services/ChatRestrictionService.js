'use strict';

const crypto = require('crypto');
const pool = require('../config/database');
const logger = require('../utils/logger');

const MIN_DURATION_SEC = 60;         // 1 minute minimum
const MAX_DURATION_SEC = 7 * 86400;  // 7 days maximum

function formatDurationLabel(seconds) {
    if (seconds < 3600) {
        const mins = Math.max(1, Math.round(seconds / 60));
        return `${mins} minute${mins === 1 ? '' : 's'}`;
    }
    const hrs = Math.round(seconds / 3600);
    return `${hrs} hour${hrs === 1 ? '' : 's'}`;
}

/**
 * ChatRestrictionService
 *
 * Server-authoritative engine for:
 *  1. Content Protection (overrides Allow Forward across all forward/export APIs)
 *  2. Timed Messaging Restrictions (per-conversation, directional, UTC authoritative expiry)
 *  3. Durable expiry reconciliation & notification dispatch
 */
class ChatRestrictionService {
    async assertParticipant(conversationId, userId) {
        if (!conversationId || !userId) {
            const err = new Error('conversationId and userId are required');
            err.status = 400;
            throw err;
        }
        const [rows] = await pool.query(
            `SELECT chat_id, participant1_id, participant2_id
             FROM personal_chats
             WHERE chat_id = ? LIMIT 1`,
            [conversationId]
        );
        if (!rows.length) {
            const err = new Error('Conversation not found');
            err.status = 404;
            throw err;
        }
        const chat = rows[0];
        const isP1 = String(chat.participant1_id) === String(userId);
        const isP2 = String(chat.participant2_id) === String(userId);
        if (!isP1 && !isP2) {
            const err = new Error('Not authorised for this conversation');
            err.status = 403;
            throw err;
        }
        const otherUserId = isP1 ? chat.participant2_id : chat.participant1_id;
        return { chat, otherUserId };
    }

    async isContentProtected(conversationId) {
        if (!conversationId) return false;
        try {
            const [rows] = await pool.query(
                'SELECT enabled FROM chat_content_protection WHERE conversation_id = ? LIMIT 1',
                [conversationId]
            );
            return rows.length > 0 && Number(rows[0].enabled) === 1;
        } catch {
            return false;
        }
    }

    async setContentProtection({ conversationId, actorUserId, enabled }) {
        await this.assertParticipant(conversationId, actorUserId);
        const val = enabled ? 1 : 0;
        await pool.query(
            `INSERT INTO chat_content_protection (conversation_id, enabled, updated_by)
             VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), updated_by = VALUES(updated_by)`,
            [conversationId, val, actorUserId]
        );
        return { conversationId, contentProtectionEnabled: Boolean(val) };
    }

    /**
     * Gets authoritative restriction status for a conversation + viewer.
     * Independently treats expired rows (`expires_at <= UTC_TIMESTAMP()`) as EXPIRED
     * even before background sweep runs.
     */
    async getRestrictionStatus({ conversationId, userId }) {
        const { otherUserId } = await this.assertParticipant(conversationId, userId);
        const contentProtectionEnabled = await this.isContentProtected(conversationId);

        const [activeRows] = await pool.query(
            `SELECT * FROM chat_restrictions
             WHERE conversation_id = ?
               AND status = 'ACTIVE'
             ORDER BY created_at DESC`,
            [conversationId]
        );

        const nowMs = Date.now();
        let myRestriction = null;
        let partnerRestriction = null;

        for (const r of activeRows) {
            const expiresMs = new Date(r.expires_at).getTime();
            if (expiresMs <= nowMs) {
                // Lazily expire immediately on read
                await this.expireRestriction(r.restriction_id).catch(() => {});
                continue;
            }
            const dto = this._toDto(r, nowMs);
            if (String(r.restricted_user_id) === String(userId)) {
                myRestriction = dto;
            } else if (String(r.restricted_user_id) === String(otherUserId)) {
                partnerRestriction = dto;
            }
        }

        return {
            conversationId,
            serverTimeUtc: new Date(nowMs).toISOString(),
            contentProtectionEnabled,
            isRestrictedForMe: Boolean(myRestriction),
            myRestriction,
            partnerRestriction,
        };
    }

    async createRestriction({ conversationId, restrictedByUserId, restrictedUserId = null, durationSeconds }) {
        const { otherUserId } = await this.assertParticipant(conversationId, restrictedByUserId);
        const targetId = restrictedUserId || otherUserId;

        if (String(targetId) !== String(otherUserId) || String(targetId) === String(restrictedByUserId)) {
            const err = new Error('You can only restrict the other participant in this conversation');
            err.status = 403;
            throw err;
        }

        const safeDuration = Math.floor(Number(durationSeconds) || 0);
        if (safeDuration < MIN_DURATION_SEC || safeDuration > MAX_DURATION_SEC) {
            const err = new Error(`Duration must be between ${MIN_DURATION_SEC}s and ${MAX_DURATION_SEC}s`);
            err.status = 400;
            throw err;
        }

        const conn = await pool.getConnection();
        let created;
        try {
            await conn.beginTransaction();

            // Check if an active non-expired restriction already exists in this direction
            const [existing] = await conn.query(
                `SELECT * FROM chat_restrictions
                 WHERE conversation_id = ? AND restricted_user_id = ? AND status = 'ACTIVE'
                   AND expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE`,
                [conversationId, targetId]
            );
            if (existing.length > 0) {
                const err = new Error('An active messaging restriction is already running for this participant');
                err.status = 409;
                err.existingRestriction = this._toDto(existing[0]);
                throw err;
            }

            const restrictionId = crypto.randomUUID();
            const now = new Date();
            const expires = new Date(now.getTime() + safeDuration * 1000);

            await conn.query(
                `INSERT INTO chat_restrictions (
                    restriction_id, conversation_id, restricted_user_id, restricted_by_user_id,
                    restriction_type, duration_seconds, started_at, expires_at, status, start_notified
                 ) VALUES (?, ?, ?, ?, 'messaging_timed', ?, ?, ?, 'ACTIVE', 1)`,
                [restrictionId, conversationId, targetId, restrictedByUserId, safeDuration, now, expires]
            );

            await conn.commit();
            created = this._toDto({
                restriction_id: restrictionId,
                conversation_id: conversationId,
                restricted_user_id: targetId,
                restricted_by_user_id: restrictedByUserId,
                restriction_type: 'messaging_timed',
                duration_seconds: safeDuration,
                started_at: now,
                expires_at: expires,
                status: 'ACTIVE',
            });
        } catch (err) {
            await conn.rollback();
            throw err;
        } finally {
            conn.release();
        }

        // Notify restricted participant cleanly (never exposing private message content)
        this._dispatchRestrictionNotification({
            userId: targetId,
            conversationId,
            title: 'Messaging temporarily restricted',
            content: `You cannot send messages in this conversation for the next ${formatDurationLabel(safeDuration)}.`,
            eventType: 'restriction_started',
        }).catch(() => {});

        return created;
    }

    async cancelRestriction({ conversationId, actorUserId }) {
        const { otherUserId } = await this.assertParticipant(conversationId, actorUserId);

        const [rows] = await pool.query(
            `SELECT * FROM chat_restrictions
             WHERE conversation_id = ? AND restricted_user_id = ? AND restricted_by_user_id = ? AND status = 'ACTIVE'
             LIMIT 1`,
            [conversationId, otherUserId, actorUserId]
        );
        if (!rows.length) {
            const err = new Error('No active restriction initiated by you was found');
            err.status = 404;
            throw err;
        }

        const r = rows[0];
        await pool.query(
            `UPDATE chat_restrictions
             SET status = 'CANCELLED', ended_at = UTC_TIMESTAMP(), end_notified = 1
             WHERE restriction_id = ? AND status = 'ACTIVE'`,
            [r.restriction_id]
        );

        return {
            restrictionId: r.restriction_id,
            conversationId,
            restrictedUserId: r.restricted_user_id,
            restrictedByUserId: r.restricted_by_user_id,
            status: 'CANCELLED',
        };
    }

    /**
     * Authoritative message submission guard called on ALL REST & Socket send/forward routes.
     */
    async validateMessagePermission({ conversationId, senderId }) {
        if (!conversationId || !senderId) return { allowed: true };

        const [rows] = await pool.query(
            `SELECT restriction_id, expires_at, duration_seconds
             FROM chat_restrictions
             WHERE conversation_id = ?
               AND restricted_user_id = ?
               AND status = 'ACTIVE'
             ORDER BY created_at DESC LIMIT 1`,
            [conversationId, senderId]
        );

        if (!rows.length) return { allowed: true };

        const row = rows[0];
        const expiresMs = new Date(row.expires_at).getTime();
        const nowMs = Date.now();
        if (expiresMs <= nowMs) {
            await this.expireRestriction(row.restriction_id).catch(() => {});
            return { allowed: true };
        }

        const remainingSeconds = Math.max(1, Math.ceil((expiresMs - nowMs) / 1000));
        return {
            allowed: false,
            restrictionId: row.restriction_id,
            expiresAt: new Date(expiresMs).toISOString(),
            remainingSeconds,
        };
    }

    /**
     * Authoritative forward guard:
     * Checks BOTH source Content Protection precedence AND destination Timed Messaging Restriction.
     */
    async validateForwardPermission({ sourceConversationId, targetConversationId, senderId, allowForwardFlag = true }) {
        if (sourceConversationId) {
            const protectedSrc = await this.isContentProtected(sourceConversationId);
            if (protectedSrc) {
                return {
                    allowed: false,
                    reasonCode: 'CONTENT_PROTECTED',
                    error: 'Content Protection is enabled on this conversation. Forwarding and exporting are disabled.',
                };
            }
        }
        if (!allowForwardFlag) {
            return {
                allowed: false,
                reasonCode: 'FORWARD_DISABLED',
                error: 'Forwarding is disabled by message owner privacy settings',
            };
        }
        if (targetConversationId && senderId) {
            const destCheck = await this.validateMessagePermission({
                conversationId: targetConversationId,
                senderId,
            });
            if (!destCheck.allowed) {
                return {
                    allowed: false,
                    reasonCode: 'MESSAGING_RESTRICTED',
                    error: 'Messaging is temporarily restricted in the destination conversation.',
                    expiresAt: destCheck.expiresAt,
                    remainingSeconds: destCheck.remainingSeconds,
                };
            }
        }
        return { allowed: true };
    }

    /**
     * Idempotent expiry handler — marks ACTIVE -> EXPIRED, inserts system completion notice,
     * sends completion notification, and returns expired record for Socket.IO emission.
     */
    async expireRestriction(restrictionId) {
        const conn = await pool.getConnection();
        let expiredRow = null;
        try {
            await conn.beginTransaction();
            const [rows] = await conn.query(
                `SELECT * FROM chat_restrictions
                 WHERE restriction_id = ? AND status = 'ACTIVE'
                 LIMIT 1 FOR UPDATE`,
                [restrictionId]
            );
            if (!rows.length) {
                await conn.rollback();
                return null;
            }
            const r = rows[0];
            await conn.query(
                `UPDATE chat_restrictions
                 SET status = 'EXPIRED', ended_at = UTC_TIMESTAMP(), end_notified = 1
                 WHERE restriction_id = ? AND status = 'ACTIVE'`,
                [restrictionId]
            );
            await conn.commit();
            expiredRow = r;
        } catch (err) {
            await conn.rollback();
            throw err;
        } finally {
            conn.release();
        }

        if (expiredRow) {
            this._dispatchRestrictionNotification({
                userId: expiredRow.restricted_user_id,
                conversationId: expiredRow.conversation_id,
                title: 'Messaging restriction ended',
                content: 'You can now send messages in this conversation.',
                eventType: 'restriction_ended',
            }).catch(() => {});

            if (global.io) {
                const payload = {
                    restrictionId: expiredRow.restriction_id,
                    conversationId: expiredRow.conversation_id,
                    restrictedUserId: expiredRow.restricted_user_id,
                    restrictedByUserId: expiredRow.restricted_by_user_id,
                    status: 'EXPIRED',
                    endedAt: new Date().toISOString(),
                };
                global.io.to(`user:${expiredRow.restricted_user_id}`).emit('restriction:expired', payload);
                global.io.to(`user:${expiredRow.restricted_by_user_id}`).emit('restriction:expired', payload);
            }
        }

        return expiredRow;
    }

    async reconcileExpiredRestrictions() {
        try {
            const [due] = await pool.query(
                `SELECT restriction_id FROM chat_restrictions
                 WHERE status = 'ACTIVE' AND expires_at <= UTC_TIMESTAMP()
                 LIMIT 50`
            );
            let count = 0;
            for (const row of due) {
                const res = await this.expireRestriction(row.restriction_id);
                if (res) count++;
            }
            return { reconciled: count };
        } catch (err) {
            logger.warn(`[ChatRestrictionService] reconcileExpiredRestrictions failed: ${err.message}`);
            return { reconciled: 0 };
        }
    }

    async getRestrictionHistory({ conversationId, userId }) {
        await this.assertParticipant(conversationId, userId);
        const [rows] = await pool.query(
            `SELECT restriction_id, conversation_id, restricted_user_id, restricted_by_user_id,
                    duration_seconds, started_at, expires_at, ended_at, status
             FROM chat_restrictions
             WHERE conversation_id = ?
             ORDER BY created_at DESC
             LIMIT 20`,
            [conversationId]
        );
        return rows.map((r) => this._toDto(r));
    }

    async _dispatchRestrictionNotification({ userId, conversationId, title, content, eventType }) {
        try {
            const NotificationService = require('./notification.service');
            await NotificationService.send({
                type: 'message',
                priority: 'high',
                recipients: userId,
                data: {
                    title,
                    content,
                    url: `/messages?chatId=${encodeURIComponent(conversationId)}`,
                    chatId: conversationId,
                    restrictionEvent: eventType,
                },
            });
        } catch (err) {
            logger.warn(`[ChatRestrictionService] Notification dispatch skipped: ${err.message}`);
        }
    }

    _toDto(row, nowMs = Date.now()) {
        const expiresMs = new Date(row.expires_at).getTime();
        const remainingSeconds = row.status === 'ACTIVE' ? Math.max(0, Math.ceil((expiresMs - nowMs) / 1000)) : 0;
        return {
            restrictionId: row.restriction_id,
            conversationId: row.conversation_id,
            restrictedUserId: row.restricted_user_id,
            restrictedByUserId: row.restricted_by_user_id,
            restrictionType: row.restriction_type || 'messaging_timed',
            durationSeconds: Number(row.duration_seconds) || 0,
            startedAt: new Date(row.started_at).toISOString(),
            expiresAt: new Date(expiresMs).toISOString(),
            endedAt: row.ended_at ? new Date(row.ended_at).toISOString() : null,
            status: row.status,
            remainingSeconds,
        };
    }
}

module.exports = new ChatRestrictionService();
module.exports.ChatRestrictionService = ChatRestrictionService;
module.exports.MIN_DURATION_SEC = MIN_DURATION_SEC;
module.exports.MAX_DURATION_SEC = MAX_DURATION_SEC;
