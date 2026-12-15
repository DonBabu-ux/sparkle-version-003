'use strict';

const crypto = require('crypto');
const pool = require('../config/database');
const logger = require('../utils/logger');

const ALLOWED_DISAPPEARING_SECONDS = new Set([0, 30, 300, 3600, 86400, 604800, 2592000]);

function formatDisappearingDuration(seconds) {
    const s = Number(seconds || 0);
    if (!s || s <= 0) return 'Off';
    if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
    if (s < 3600) {
        const m = Math.round(s / 60);
        return `${m} minute${m === 1 ? '' : 's'}`;
    }
    if (s < 86400) {
        const h = Math.round(s / 3600);
        return `${h} hour${h === 1 ? '' : 's'}`;
    }
    const d = Math.round(s / 86400);
    return `${d} day${d === 1 ? '' : 's'}`;
}

function getIO() {
    try {
        return require('../socket').getIO();
    } catch {
        return null;
    }
}

/**
 * SecurityControlService
 *
 * Authoritative shared security & message-control engine for conversations.
 * Ensures every shared setting change:
 *   1. Validates participant permission.
 *   2. Persists authoritative state in chat_security_controls (+ personal_chats/group_chats & chat_content_protection).
 *   3. Records an idempotent chat_security_events entry.
 *   4. Persists a centered WhatsApp-style 'system' message in `messages`.
 *   5. Synchronises both participants in real time over Socket.IO.
 */
class SecurityControlService {
    async assertChatParticipant(chatId, userId) {
        if (!chatId || !userId) {
            const err = new Error('chatId and userId are required');
            err.status = 400;
            throw err;
        }

        const [personalRows] = await pool.query(
            `SELECT chat_id, participant1_id, participant2_id, disappearing_duration, disappearing_version
             FROM personal_chats WHERE chat_id = ? LIMIT 1`,
            [chatId]
        );
        if (personalRows.length > 0) {
            const chat = personalRows[0];
            const isP1 = String(chat.participant1_id) === String(userId);
            const isP2 = String(chat.participant2_id) === String(userId);
            if (!isP1 && !isP2) {
                const err = new Error('Access denied: not a participant of this conversation');
                err.status = 403;
                throw err;
            }
            return {
                isGroup: false,
                participantIds: [chat.participant1_id, chat.participant2_id].filter(Boolean),
                partnerId: isP1 ? chat.participant2_id : chat.participant1_id,
                disappearingDuration: Number(chat.disappearing_duration || 0),
                disappearingVersion: Number(chat.disappearing_version || 1)
            };
        }

        const [groupRows] = await pool.query(
            `SELECT chat_id, disappearing_duration, disappearing_version
             FROM group_chats WHERE chat_id = ? LIMIT 1`,
            [chatId]
        );
        if (groupRows.length > 0) {
            const [memberRows] = await pool.query(
                'SELECT user_id FROM group_chat_members WHERE chat_id = ?',
                [chatId]
            );
            const memberIds = (memberRows || []).map((r) => r.user_id);
            if (!memberIds.some((id) => String(id) === String(userId))) {
                const err = new Error('Access denied: not a member of this group conversation');
                err.status = 403;
                throw err;
            }
            return {
                isGroup: true,
                participantIds: memberIds,
                partnerId: null,
                disappearingDuration: Number(groupRows[0].disappearing_duration || 0),
                disappearingVersion: Number(groupRows[0].disappearing_version || 1)
            };
        }

        const err = new Error('Conversation not found');
        err.status = 404;
        throw err;
    }

    async _getActorDisplayName(userId) {
        try {
            const [rows] = await pool.query(
                'SELECT COALESCE(NULLIF(TRIM(name), ""), NULLIF(TRIM(username), ""), "A participant") AS display_name FROM users WHERE user_id = ? LIMIT 1',
                [userId]
            );
            return rows[0]?.display_name || 'A participant';
        } catch {
            return 'A participant';
        }
    }

    async _ensureControlsRow(chatId) {
        const [rows] = await pool.query(
            'SELECT * FROM chat_security_controls WHERE conversation_id = ? LIMIT 1',
            [chatId]
        );
        if (rows.length > 0) return rows[0];

        // Seed from existing chat_content_protection if present
        let cpEnabled = 0;
        try {
            const [cp] = await pool.query(
                'SELECT enabled FROM chat_content_protection WHERE conversation_id = ? LIMIT 1',
                [chatId]
            );
            if (cp.length > 0 && Number(cp[0].enabled) === 1) cpEnabled = 1;
        } catch {
            // table optional in isolated tests
        }

        await pool.query(
            `INSERT IGNORE INTO chat_security_controls (
                conversation_id, allow_forward, export_protection, allow_media_saving, allow_media_sharing,
                screenshot_protection, screen_recording_protection, content_protection, protected_media_viewing, version
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            [chatId, cpEnabled ? 0 : 1, cpEnabled ? 1 : 0, cpEnabled ? 0 : 1, cpEnabled ? 0 : 1, cpEnabled ? 1 : 0, cpEnabled ? 1 : 0, cpEnabled, cpEnabled]
        );

        const [created] = await pool.query(
            'SELECT * FROM chat_security_controls WHERE conversation_id = ? LIMIT 1',
            [chatId]
        );
        return created[0] || {
            conversation_id: chatId,
            allow_forward: 1,
            export_protection: 0,
            allow_media_saving: 1,
            allow_media_sharing: 1,
            screenshot_protection: 0,
            screen_recording_protection: 0,
            content_protection: 0,
            protected_media_viewing: 0,
            version: 1,
            updated_by: null,
            updated_at: new Date().toISOString()
        };
    }

    _formatControlsDto(row, disappearingDuration, disappearingVersion) {
        const contentProtection = Number(row.content_protection) === 1;
        const allowForwardRaw = Number(row.allow_forward) !== 0;
        const exportProtectionRaw = Number(row.export_protection) === 1;
        const allowMediaSavingRaw = Number(row.allow_media_saving) !== 0;
        const allowMediaSharingRaw = Number(row.allow_media_sharing) !== 0;
        const screenshotProtectionRaw = Number(row.screenshot_protection) === 1;
        const screenRecordingProtectionRaw = Number(row.screen_recording_protection) === 1;
        const protectedMediaViewingRaw = Number(row.protected_media_viewing) === 1;

        return {
            conversationId: row.conversation_id,
            disappearingDuration: Number(disappearingDuration || 0),
            disappearingVersion: Number(disappearingVersion || 1),
            allowForward: allowForwardRaw,
            exportProtection: exportProtectionRaw,
            allowMediaSaving: allowMediaSavingRaw,
            allowMediaSharing: allowMediaSharingRaw,
            screenshotProtection: screenshotProtectionRaw,
            screenRecordingProtection: screenRecordingProtectionRaw,
            contentProtection,
            protectedMediaViewing: protectedMediaViewingRaw,
            // Independent effective values — each toggle is controlled directly by the user
            effective: {
                canForward: allowForwardRaw,
                canExport: !exportProtectionRaw,
                canSaveMedia: allowMediaSavingRaw,
                canShareMedia: allowMediaSharingRaw,
                screenshotProtection: screenshotProtectionRaw,
                screenRecordingProtection: screenRecordingProtectionRaw,
                protectedMediaViewing: protectedMediaViewingRaw
            },
            version: Number(row.version || 1),
            updatedBy: row.updated_by || null,
            updatedAt: row.updated_at || null
        };
    }

    async getSecurityState(chatId, userId) {
        const ctx = await this.assertChatParticipant(chatId, userId);
        const row = await this._ensureControlsRow(chatId);
        const controls = this._formatControlsDto(row, ctx.disappearingDuration, ctx.disappearingVersion);

        const [eventRows] = await pool.query(
            `SELECT event_id, conversation_id, event_type, setting_key, actor_user_id, actor_name,
                    previous_value, new_value, title, description, learn_more_topic, system_message_id, created_at
             FROM chat_security_events
             WHERE conversation_id = ?
             ORDER BY created_at DESC
             LIMIT 50`,
            [chatId]
        );

        return {
            controls,
            activity: eventRows || [],
            serverTimeUtc: new Date().toISOString()
        };
    }

    async getSecurityActivity(chatId, userId, limit = 50) {
        await this.assertChatParticipant(chatId, userId);
        const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 100);
        const [rows] = await pool.query(
            `SELECT event_id, conversation_id, event_type, setting_key, actor_user_id, actor_name,
                    previous_value, new_value, title, description, learn_more_topic, system_message_id, created_at
             FROM chat_security_events
             WHERE conversation_id = ?
             ORDER BY created_at DESC
             LIMIT ?`,
            [chatId, safeLimit]
        );
        return rows || [];
    }

    async _syncPrivacySettingsForParticipants(chatId, participantIds, controls) {
        const allowForward = controls.effective.canForward ? 1 : 0;
        const blockScreenshot = controls.effective.screenshotProtection ? 1 : 0;
        const blurRecording = controls.effective.screenRecordingProtection ? 1 : 0;

        for (const uid of participantIds) {
            try {
                const [existing] = await pool.query(
                    'SELECT id FROM chat_privacy_settings WHERE chat_id = ? AND user_id = ? LIMIT 1',
                    [chatId, uid]
                );
                if (existing.length > 0) {
                    await pool.query(
                        `UPDATE chat_privacy_settings
                         SET allow_forward = ?, block_screenshot = ?, blur_screen_recording = ?, privacy_version = privacy_version + 1
                         WHERE chat_id = ? AND user_id = ?`,
                        [allowForward, blockScreenshot, blurRecording, chatId, uid]
                    );
                } else {
                    await pool.query(
                        `INSERT INTO chat_privacy_settings (id, chat_id, user_id, allow_forward, block_screenshot, blur_screen_recording, privacy_version)
                         VALUES (?, ?, ?, ?, ?, ?, 1)`,
                        [crypto.randomUUID(), chatId, uid, allowForward, blockScreenshot, blurRecording]
                    );
                }
            } catch (e) {
                logger.warn(`[SecurityControlService] Sync chat_privacy_settings skipped for ${uid}:`, e.message);
            }
        }
    }

    async _createAndBroadcastSystemEvent({
        chatId,
        isGroup,
        participantIds,
        actorUserId,
        actorName,
        eventType,
        settingKey,
        previousValue,
        newValue,
        title,
        description,
        learnMoreTopic,
        idempotencyKey,
        controls
    }) {
        if (idempotencyKey) {
            const [dup] = await pool.query(
                'SELECT * FROM chat_security_events WHERE idempotency_key = ? LIMIT 1',
                [idempotencyKey]
            );
            if (dup.length > 0) {
                return { event: dup[0], systemMessage: null, deduplicated: true };
            }
        }

        const eventId = crypto.randomUUID();
        const systemMsgId = crypto.randomUUID();
        const nowIso = new Date().toISOString();

        const metadata = {
            system_type: 'security_control_event',
            event_id: eventId,
            event_type: eventType,
            setting_key: settingKey,
            title,
            description,
            learn_more_topic: learnMoreTopic,
            actor_user_id: actorUserId,
            actor_name: actorName,
            previous_value: previousValue != null ? String(previousValue) : null,
            new_value: newValue != null ? String(newValue) : null,
            updated_at: nowIso
        };

        await pool.query(
            `INSERT INTO chat_security_events (
                event_id, conversation_id, event_type, setting_key, actor_user_id, actor_name,
                previous_value, new_value, title, description, learn_more_topic, idempotency_key, system_message_id
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                eventId,
                chatId,
                eventType,
                settingKey,
                actorUserId,
                actorName,
                metadata.previous_value,
                metadata.new_value,
                title,
                description,
                learnMoreTopic,
                idempotencyKey || null,
                systemMsgId
            ]
        );

        await pool.query(
            `INSERT INTO messages (
                message_id, chat_id, personal_chat_id, conversation_id, sender_id,
                type, message_category, content, metadata, sent_at, status, is_read, idempotency_key
             ) VALUES (?, ?, ?, ?, ?, 'system', 'security', ?, ?, NOW(), 'sent', 1, ?)`,
            [
                systemMsgId,
                isGroup ? chatId : null,
                isGroup ? null : chatId,
                chatId,
                actorUserId,
                description,
                JSON.stringify(metadata),
                idempotencyKey || `sec_${eventId}`
            ]
        );

        const systemMessage = {
            message_id: systemMsgId,
            id: systemMsgId,
            chat_id: chatId,
            chatId,
            conversation_id: chatId,
            sender_id: actorUserId,
            senderId: actorUserId,
            type: 'system',
            message_category: 'security',
            content: description,
            metadata,
            sent_at: nowIso,
            status: 'sent'
        };

        const eventRecord = {
            event_id: eventId,
            conversation_id: chatId,
            event_type: eventType,
            setting_key: settingKey,
            actor_user_id: actorUserId,
            actor_name: actorName,
            previous_value: metadata.previous_value,
            new_value: metadata.new_value,
            title,
            description,
            learn_more_topic: learnMoreTopic,
            system_message_id: systemMsgId,
            created_at: nowIso
        };

        const io = getIO();
        if (io) {
            io.to(`chat:${chatId}`).emit('chat:security-event', {
                chatId,
                controls,
                event: eventRecord,
                systemMessage
            });
            io.to(`chat:${chatId}`).emit('new-message', systemMessage);
            for (const uid of participantIds) {
                io.to(`user:${uid}`).emit('chat:security-event', {
                    chatId,
                    controls,
                    event: eventRecord,
                    systemMessage
                });
            }
        }

        return { event: eventRecord, systemMessage, deduplicated: false };
    }

    async updateSecurityControls({ chatId, actorUserId, patch = {}, idempotencyKey = null }) {
        const ctx = await this.assertChatParticipant(chatId, actorUserId);
        const actorName = await this._getActorDisplayName(actorUserId);
        const currentRow = await this._ensureControlsRow(chatId);

        let nextDisappearing = ctx.disappearingDuration;
        let nextDisappearingVer = ctx.disappearingVersion;

        if (patch.disappearingDuration !== undefined || patch.disappearing_duration !== undefined) {
            const rawDur = Number(patch.disappearingDuration ?? patch.disappearing_duration ?? 0);
            if (!ALLOWED_DISAPPEARING_SECONDS.has(rawDur)) {
                const err = new Error('Invalid disappearing duration. Allowed: Off, 30s, 5m, 1h, 24h, 7d, 30d.');
                err.status = 400;
                throw err;
            }
            nextDisappearing = rawDur;
        }

        const nextRow = {
            allow_forward: patch.allowForward !== undefined ? (patch.allowForward ? 1 : 0) : Number(currentRow.allow_forward),
            export_protection: patch.exportProtection !== undefined ? (patch.exportProtection ? 1 : 0) : Number(currentRow.export_protection),
            allow_media_saving: patch.allowMediaSaving !== undefined ? (patch.allowMediaSaving ? 1 : 0) : Number(currentRow.allow_media_saving),
            allow_media_sharing: patch.allowMediaSharing !== undefined ? (patch.allowMediaSharing ? 1 : 0) : Number(currentRow.allow_media_sharing),
            screenshot_protection: patch.screenshotProtection !== undefined ? (patch.screenshotProtection ? 1 : 0) : Number(currentRow.screenshot_protection),
            screen_recording_protection: patch.screenRecordingProtection !== undefined ? (patch.screenRecordingProtection ? 1 : 0) : Number(currentRow.screen_recording_protection),
            content_protection: patch.contentProtection !== undefined ? (patch.contentProtection ? 1 : 0) : Number(currentRow.content_protection),
            protected_media_viewing: patch.protectedMediaViewing !== undefined ? (patch.protectedMediaViewing ? 1 : 0) : Number(currentRow.protected_media_viewing)
        };

        const changes = [];

        if (nextDisappearing !== ctx.disappearingDuration) {
            nextDisappearingVer = ctx.disappearingVersion + 1;
            const table = ctx.isGroup ? 'group_chats' : 'personal_chats';
            await pool.query(
                `UPDATE ${table}
                 SET disappearing_duration = ?, disappearing_version = ?, disappearing_updated_at = NOW(), disappearing_updated_by = ?
                 WHERE chat_id = ?`,
                [nextDisappearing, nextDisappearingVer, actorUserId, chatId]
            );

            const prevLabel = formatDisappearingDuration(ctx.disappearingDuration);
            const newLabel = formatDisappearingDuration(nextDisappearing);
            if (nextDisappearing === 0) {
                changes.push({
                    eventType: 'disappearing_disabled',
                    settingKey: 'disappearing_duration',
                    previousValue: prevLabel,
                    newValue: 'Off',
                    title: 'Disappearing Messages',
                    description: `${actorName} turned off disappearing messages. New messages will no longer disappear automatically.`,
                    learnMoreTopic: 'disappearing-messages'
                });
            } else if (ctx.disappearingDuration === 0) {
                changes.push({
                    eventType: 'disappearing_enabled',
                    settingKey: 'disappearing_duration',
                    previousValue: 'Off',
                    newValue: newLabel,
                    title: 'Disappearing Messages',
                    description: `${actorName} enabled disappearing messages. New messages in this conversation will disappear after ${newLabel}.`,
                    learnMoreTopic: 'disappearing-messages'
                });
            } else {
                changes.push({
                    eventType: 'disappearing_changed',
                    settingKey: 'disappearing_duration',
                    previousValue: prevLabel,
                    newValue: newLabel,
                    title: 'Disappearing Messages',
                    description: `${actorName} changed the disappearing message duration to ${newLabel}.`,
                    learnMoreTopic: 'disappearing-messages'
                });
            }
        }

        if (nextRow.allow_forward !== Number(currentRow.allow_forward)) {
            changes.push({
                eventType: nextRow.allow_forward ? 'forwarding_enabled' : 'forwarding_disabled',
                settingKey: 'allow_forward',
                previousValue: Number(currentRow.allow_forward) ? 'On' : 'Off',
                newValue: nextRow.allow_forward ? 'On' : 'Off',
                title: 'Security Features & Message Control',
                description: nextRow.allow_forward
                    ? `${actorName} enabled message forwarding in this conversation.`
                    : `${actorName} turned off message forwarding in this conversation.`,
                learnMoreTopic: 'allow-forwarding'
            });
        }

        if (nextRow.export_protection !== Number(currentRow.export_protection)) {
            changes.push({
                eventType: nextRow.export_protection ? 'export_protection_enabled' : 'export_protection_disabled',
                settingKey: 'export_protection',
                previousValue: Number(currentRow.export_protection) ? 'On' : 'Off',
                newValue: nextRow.export_protection ? 'On' : 'Off',
                title: 'Security Features & Message Control',
                description: nextRow.export_protection
                    ? `${actorName} enabled Message Export Protection. Conversation history export is now restricted.`
                    : `${actorName} turned off Message Export Protection in this conversation.`,
                learnMoreTopic: 'message-export-protection'
            });
        }

        if (nextRow.allow_media_saving !== Number(currentRow.allow_media_saving)) {
            changes.push({
                eventType: nextRow.allow_media_saving ? 'media_saving_enabled' : 'media_saving_disabled',
                settingKey: 'allow_media_saving',
                previousValue: Number(currentRow.allow_media_saving) ? 'Allowed' : 'Restricted',
                newValue: nextRow.allow_media_saving ? 'Allowed' : 'Restricted',
                title: 'Security Features & Message Control',
                description: nextRow.allow_media_saving
                    ? `${actorName} allowed saving shared media to devices in this conversation.`
                    : `${actorName} restricted saving media from this conversation.`,
                learnMoreTopic: 'media-saving'
            });
        }

        if (nextRow.allow_media_sharing !== Number(currentRow.allow_media_sharing)) {
            changes.push({
                eventType: nextRow.allow_media_sharing ? 'media_sharing_enabled' : 'media_sharing_disabled',
                settingKey: 'allow_media_sharing',
                previousValue: Number(currentRow.allow_media_sharing) ? 'Allowed' : 'Restricted',
                newValue: nextRow.allow_media_sharing ? 'Allowed' : 'Restricted',
                title: 'Security Features & Message Control',
                description: nextRow.allow_media_sharing
                    ? `${actorName} allowed sharing media from this conversation.`
                    : `${actorName} restricted sharing media from this conversation.`,
                learnMoreTopic: 'media-sharing'
            });
        }

        if (nextRow.screenshot_protection !== Number(currentRow.screenshot_protection)) {
            changes.push({
                eventType: nextRow.screenshot_protection ? 'screenshot_protection_enabled' : 'screenshot_protection_disabled',
                settingKey: 'screenshot_protection',
                previousValue: Number(currentRow.screenshot_protection) ? 'On' : 'Off',
                newValue: nextRow.screenshot_protection ? 'On' : 'Off',
                title: 'Security Features & Message Control',
                description: nextRow.screenshot_protection
                    ? `${actorName} enabled Screenshot Protection in this conversation.`
                    : `${actorName} turned off Screenshot Protection in this conversation.`,
                learnMoreTopic: 'screenshot-protection'
            });
        }

        if (nextRow.screen_recording_protection !== Number(currentRow.screen_recording_protection)) {
            changes.push({
                eventType: nextRow.screen_recording_protection ? 'screen_recording_protection_enabled' : 'screen_recording_protection_disabled',
                settingKey: 'screen_recording_protection',
                previousValue: Number(currentRow.screen_recording_protection) ? 'On' : 'Off',
                newValue: nextRow.screen_recording_protection ? 'On' : 'Off',
                title: 'Security Features & Message Control',
                description: nextRow.screen_recording_protection
                    ? `${actorName} enabled Screen Recording Protection in this conversation.`
                    : `${actorName} turned off Screen Recording Protection in this conversation.`,
                learnMoreTopic: 'screen-recording-protection'
            });
        }

        if (nextRow.content_protection !== Number(currentRow.content_protection)) {
            // Keep existing chat_content_protection table in sync
            await pool.query(
                `INSERT INTO chat_content_protection (conversation_id, enabled, updated_by)
                 VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), updated_by = VALUES(updated_by)`,
                [chatId, nextRow.content_protection, actorUserId]
            ).catch(() => {});

            changes.push({
                eventType: nextRow.content_protection ? 'content_protection_enabled' : 'content_protection_disabled',
                settingKey: 'content_protection',
                previousValue: Number(currentRow.content_protection) ? 'On' : 'Off',
                newValue: nextRow.content_protection ? 'On' : 'Off',
                title: 'Security Features & Message Control',
                description: nextRow.content_protection
                    ? `Conversation Content Protection has been enabled by ${actorName}. Supported forwarding, exporting and media-saving actions are now restricted in this conversation.`
                    : `Conversation Content Protection has been disabled by ${actorName}. Individual message-control settings may still apply.`,
                learnMoreTopic: 'content-protection'
            });
        }

        if (nextRow.protected_media_viewing !== Number(currentRow.protected_media_viewing)) {
            changes.push({
                eventType: nextRow.protected_media_viewing ? 'protected_media_viewing_enabled' : 'protected_media_viewing_disabled',
                settingKey: 'protected_media_viewing',
                previousValue: Number(currentRow.protected_media_viewing) ? 'On' : 'Off',
                newValue: nextRow.protected_media_viewing ? 'On' : 'Off',
                title: 'Security Features & Message Control',
                description: nextRow.protected_media_viewing
                    ? `${actorName} enabled Protected Media Viewing for this conversation.`
                    : `${actorName} turned off Protected Media Viewing for this conversation.`,
                learnMoreTopic: 'screenshot-protection'
            });
        }

        await pool.query(
            `UPDATE chat_security_controls
             SET allow_forward = ?, export_protection = ?, allow_media_saving = ?, allow_media_sharing = ?,
                 screenshot_protection = ?, screen_recording_protection = ?, content_protection = ?,
                 protected_media_viewing = ?, version = version + 1, updated_by = ?
             WHERE conversation_id = ?`,
            [
                nextRow.allow_forward,
                nextRow.export_protection,
                nextRow.allow_media_saving,
                nextRow.allow_media_sharing,
                nextRow.screenshot_protection,
                nextRow.screen_recording_protection,
                nextRow.content_protection,
                nextRow.protected_media_viewing,
                actorUserId,
                chatId
            ]
        );

        const updatedRow = await this._ensureControlsRow(chatId);
        const controls = this._formatControlsDto(updatedRow, nextDisappearing, nextDisappearingVer);

        await this._syncPrivacySettingsForParticipants(chatId, ctx.participantIds, controls);

        const emittedEvents = [];
        for (let i = 0; i < changes.length; i++) {
            const ch = changes[i];
            const key = idempotencyKey ? `${idempotencyKey}:${ch.settingKey}` : null;
            const res = await this._createAndBroadcastSystemEvent({
                chatId,
                isGroup: ctx.isGroup,
                participantIds: ctx.participantIds,
                actorUserId,
                actorName,
                eventType: ch.eventType,
                settingKey: ch.settingKey,
                previousValue: ch.previousValue,
                newValue: ch.newValue,
                title: ch.title,
                description: ch.description,
                learnMoreTopic: ch.learnMoreTopic,
                idempotencyKey: key,
                controls
            });
            emittedEvents.push(res);
        }

        // Backward-compat disappearing_messages_update emit
        if (nextDisappearing !== ctx.disappearingDuration) {
            const io = getIO();
            if (io) {
                io.to(`chat:${chatId}`).emit('disappearing_messages_update', {
                    chatId,
                    duration: nextDisappearing,
                    version: nextDisappearingVer,
                    updatedAt: new Date().toISOString(),
                    updatedBy: actorUserId,
                    systemMessage: emittedEvents[0]?.systemMessage || null
                });
            }
        }

        return { controls, events: emittedEvents };
    }

    async recordCaptureEvent({ chatId, actorUserId, attemptType, source = 'unknown' }) {
        const ctx = await this.assertChatParticipant(chatId, actorUserId);
        const actorName = await this._getActorDisplayName(actorUserId);
        const row = await this._ensureControlsRow(chatId);
        const controls = this._formatControlsDto(row, ctx.disappearingDuration, ctx.disappearingVersion);

        const isRecording = String(attemptType).toUpperCase().includes('RECORDING');
        const eventType = isRecording ? 'screen_recording_detected' : 'screenshot_detected';
        const title = 'Security Activity';
        const description = isRecording
            ? `Screen recording activity was detected (${actorName}).`
            : `${actorName} took a screenshot of this conversation.`;

        return this._createAndBroadcastSystemEvent({
            chatId,
            isGroup: ctx.isGroup,
            participantIds: ctx.participantIds,
            actorUserId,
            actorName,
            eventType,
            settingKey: isRecording ? 'screen_recording_protection' : 'screenshot_protection',
            previousValue: null,
            newValue: source,
            title,
            description,
            learnMoreTopic: isRecording ? 'screen-recording-protection' : 'screenshot-protection',
            idempotencyKey: null,
            controls
        });
    }

    async canForwardFromChat(chatId) {
        if (!chatId) return { allowed: true };
        const row = await this._ensureControlsRow(chatId);
        const [cp] = await pool.query(
            'SELECT enabled FROM chat_content_protection WHERE conversation_id = ? LIMIT 1',
            [chatId]
        ).catch(() => [[]]);
        const cpEnabled = Number(row.content_protection) === 1 || (cp.length > 0 && Number(cp[0].enabled) === 1);
        if (cpEnabled) {
            return { allowed: false, reason: 'Content Protection is enabled in this conversation.' };
        }
        if (Number(row.allow_forward) === 0) {
            return { allowed: false, reason: 'Message forwarding is turned off in this conversation.' };
        }
        return { allowed: true };
    }

    async canExportChat(chatId) {
        if (!chatId) return { allowed: false, reason: 'Conversation ID required.' };
        const row = await this._ensureControlsRow(chatId);
        if (Number(row.content_protection) === 1) {
            return { allowed: false, reason: 'Content Protection is enabled in this conversation.' };
        }
        if (Number(row.export_protection) === 1) {
            return { allowed: false, reason: 'Message Export Protection is enabled in this conversation.' };
        }
        return { allowed: true };
    }

    async exportConversation({ chatId, userId }) {
        await this.assertChatParticipant(chatId, userId);
        const check = await this.canExportChat(chatId);
        if (!check.allowed) {
            const err = new Error(check.reason);
            err.status = 403;
            err.code = 'EXPORT_PROTECTED';
            throw err;
        }

        const [messages] = await pool.query(
            `SELECT message_id, sender_id, type, content, media_url, sent_at, expires_at
             FROM messages
             WHERE (chat_id = ? OR personal_chat_id = ? OR conversation_id = ?)
               AND is_deleted_for_everyone = 0
               AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())
             ORDER BY sent_at ASC`,
            [chatId, chatId, chatId]
        );

        return {
            conversationId: chatId,
            exportedAt: new Date().toISOString(),
            messageCount: (messages || []).length,
            messages: messages || []
        };
    }
}

module.exports = new SecurityControlService();
module.exports.SecurityControlService = SecurityControlService;
module.exports.ALLOWED_DISAPPEARING_SECONDS = ALLOWED_DISAPPEARING_SECONDS;
module.exports.formatDisappearingDuration = formatDisappearingDuration;
