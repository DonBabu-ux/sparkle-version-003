const { Message, GroupChat, GroupMember } = require('../models');
const pool = require('../config/database');
const crypto = require('crypto');
const logger = require('../utils/logger');
const PermissionEngine = require('../services/PermissionEngine');
const { getIO } = require('../socket');

/**
 * Answer a 500 in this controller's response shape without echoing internals.
 *
 * 47 handlers returned `{ status: 'error', error: error.message }`, so the raw
 * driver message — SQL fragments, table and column names, sometimes the DSN —
 * went back to the caller. That is a free schema description for anyone who can
 * provoke an error.
 *
 * Logs the error object rather than `.message` so the stack trace survives and
 * still pins the call site.
 */
const serverError = (res, err) => {
    logger.error('[messages] unhandled 500:', err);
    res.status(500).json({ status: 'error', error: 'Something went wrong. Please try again.' });
};

class MessageController {
    /**
     * Get mutual groups between user and a partner
     */
    async getMutualGroups(req, res) {
        try {
            const userId = req.user.user_id || req.user.userId;
            const { partnerId } = req.params;
            const groups = await GroupChat.getMutualGroups(userId, partnerId);
            res.json({ status: 'success', data: groups });
        } catch (error) {
            console.error('getMutualGroups Error:', error);
            serverError(res, error);
        }
    }

    /**
     * Get backend-driven JSON Welcome Cards for official onboarding
     */
    async getWelcomeCards(req, res) {
        try {
            const systemMessageService = require('../services/systemMessage.service');
            const cards = systemMessageService.getWelcomeCards();
            res.json({ status: 'success', data: cards });
        } catch (error) {
            console.error('getWelcomeCards Error:', error);
            serverError(res, error);
        }
    }

    /**
     * Get official chat onboarding status
     */
    async getOfficialChatStatus(req, res) {
        try {
            const userId = req.user.user_id || req.user.userId || req.user.id;
            const [users] = await pool.query(
                'SELECT official_onboarding_status, official_onboarding_completed_at FROM users WHERE user_id = ?',
                [userId]
            );
            const user = users[0] || {};
            const status = user.official_onboarding_status || 'NOT_STARTED';
            const showOnboarding = status !== 'COMPLETED';

            res.json({
                status: 'success',
                data: {
                    showOnboarding,
                    status,
                    completedAt: user.official_onboarding_completed_at || null
                }
            });
        } catch (error) {
            console.error('getOfficialChatStatus Error:', error);
            serverError(res, error);
        }
    }

    /**
     * Advance official chat onboarding state machine (NOT_STARTED -> VIEWED -> COMPLETED)
     */
    async updateOfficialOnboardingStatus(req, res) {
        try {
            const userId = req.user.user_id || req.user.userId || req.user.id;
            const { targetStatus } = req.body; // 'VIEWED' or 'COMPLETED'
            const newStatus = (targetStatus === 'COMPLETED') ? 'COMPLETED' : 'VIEWED';

            const completedAt = newStatus === 'COMPLETED' ? new Date() : null;

            if (newStatus === 'COMPLETED') {
                await pool.query(
                    "UPDATE users SET official_onboarding_status = 'COMPLETED', official_onboarding_completed_at = CURRENT_TIMESTAMP WHERE user_id = ?",
                    [userId]
                );

                // Archive onboarding messages cleanly instead of hard delete
                await pool.query(
                    "UPDATE messages SET is_hidden = 1, hidden_reason = 'onboarding_completed', archive_after_completion = 1 WHERE (sender_id = ? OR recipient_id = ?) AND (message_type = 'onboarding' OR message_type = 'system' OR type = 'system')",
                    [userId, userId]
                );
            } else {
                // Update to VIEWED only if currently NOT_STARTED
                await pool.query(
                    "UPDATE users SET official_onboarding_status = 'VIEWED' WHERE user_id = ? AND official_onboarding_status = 'NOT_STARTED'",
                    [userId]
                );
            }

            // Real-time Socket sync across all devices
            try {
                const { getIO } = require('../socket');
                const io = getIO();
                if (io) {
                    io.to(`user:${userId}`).to(`user_${userId}`).emit('official_onboarding_status_changed', {
                        status: newStatus,
                        showOnboarding: newStatus !== 'COMPLETED',
                        completedAt
                    });
                }
            } catch (err) {
                console.warn('Socket broadcast error in updateOfficialOnboardingStatus:', err.message);
            }

            res.json({
                status: 'success',
                data: {
                    status: newStatus,
                    showOnboarding: newStatus !== 'COMPLETED',
                    completedAt
                }
            });
        } catch (error) {
            console.error('updateOfficialOnboardingStatus Error:', error);
            serverError(res, error);
        }
    }

    /**
     * Replay official chat onboarding (Reset status to VIEWED for tour replaying)
     */
    async replayOfficialOnboarding(req, res) {
        try {
            const userId = req.user.user_id || req.user.userId || req.user.id;
            await pool.query(
                "UPDATE users SET official_onboarding_status = 'VIEWED' WHERE user_id = ?",
                [userId]
            );

            await pool.query(
                "UPDATE messages SET is_hidden = 0, hidden_reason = NULL WHERE (sender_id = ? OR recipient_id = ?) AND archive_after_completion = 1",
                [userId, userId]
            );

            try {
                const { getIO } = require('../socket');
                const io = getIO();
                if (io) {
                    io.to(`user:${userId}`).to(`user_${userId}`).emit('official_onboarding_status_changed', {
                        status: 'VIEWED',
                        showOnboarding: true,
                        completedAt: null
                    });
                }
            } catch (err) {
                console.warn('Socket broadcast error in replayOfficialOnboarding:', err.message);
            }

            res.json({
                status: 'success',
                data: {
                    status: 'VIEWED',
                    showOnboarding: true
                }
            });
        } catch (error) {
            console.error('replayOfficialOnboarding Error:', error);
            serverError(res, error);
        }
    }

    /**
     * Open or create a conversation (Supports DMs, Official accounts, and Self "Saved Messages")
     */
    async openConversation(req, res) {
        try {
            const userId = req.user.user_id || req.user.userId || req.user.id;
            const { partnerId, recipientId, recipient_id, username, listingId } = req.body;
            
            let targetPartnerId = partnerId || recipientId || recipient_id;
            
            if (!targetPartnerId && username) {
                const cleanUser = username.replace(/^@/, '');
                const [users] = await pool.query('SELECT user_id, id FROM users WHERE username = ? OR handle = ?', [cleanUser, cleanUser]);
                if (users && users.length > 0) {
                    targetPartnerId = users[0].user_id || users[0].id;
                }
            }

            if (!targetPartnerId) {
                return res.status(400).json({ status: 'error', error: 'Partner ID or username is required' });
            }

            const isSelf = targetPartnerId === userId;
            const conversationId = await Message.getOrCreateConversation(userId, targetPartnerId, listingId || null);

            res.json({
                status: 'success',
                data: {
                    conversationId,
                    chatId: conversationId,
                    partnerId: targetPartnerId,
                    isSelf,
                    chat_type: isSelf ? 'self' : 'direct'
                }
            });
        } catch (error) {
            // Was `error.message || 'Failed to open conversation'` — the fallback
            // never protected anything, because error.message is truthy whenever
            // there is a real failure. It also logged through console.error rather
            // than the shared logger, so this error was not reachable in the log
            // pipeline.
            serverError(res, error);
        }
    }
    /**
     * Get user's conversation list (Direct + Group)
     */
    async getInbox(req, res) {
        try {
            const userId = req.user.user_id || req.user.userId;
            
            // Auto-recreate or ensure system conversation exists
            const systemMessageService = require('../services/systemMessage.service');
            await systemMessageService.ensureSystemConversation(userId);

            const conversations = await Message.getUserConversations(userId);
            const { formatSystemUser, isSystemAccountId } = require('../helpers/systemAccount.helper');
            const mapped = conversations.map(c => {
                const isSys = isSystemAccountId(c.partner_id) || Boolean(c.is_system_account);
                return {
                    ...formatSystemUser(c),
                    is_system: isSys,
                    is_system_account: isSys
                };
            });

            res.json({ status: 'success', data: mapped });
        } catch (error) {
            console.error('getInbox Error:', error);
            serverError(res, error);
        }
    }

    /**
     * Get messages for a specific conversation
     */
    async getConversationMessages(req, res) {
        try {
            const chatId = req.params.chatId || req.params.conversationId || req.params.partnerId;
            const userId = req.user.user_id || req.user.userId;

            // Optional keyset pagination: limit / before / after / anchor (message_id).
            const { limit, before, after, anchor } = req.query;

            // If it's a partnerId (UUID format but not a chat_id), we might need to getOrCreate first
            // But usually the client will pass a chatId if they have one.
            // For starting a new chat, startConversation endpoint is used.

            const { chatId: resolvedChatId, messages, hasMore, nextCursor } =
                await Message.getMessages(chatId, userId, { limit, before, after, anchor });

            // Unread anchor (personal chats only): first unread sequence + total
            // unread so the client can open right at the unread marker / show a pill.
            let firstUnreadSeq = null;
            let firstUnreadId = null;
            let unreadCount = 0;
            const [pc] = await pool.query('SELECT chat_id FROM personal_chats WHERE chat_id = ?', [resolvedChatId]);
            if (pc.length > 0) {
                const [unreadRows] = await pool.query(`
                    SELECT COUNT(*) as unread, MIN(m.server_sequence) as first_seq
                    FROM messages m
                    WHERE (m.conversation_id = ? OR m.chat_id = ?)
                      AND m.sender_id != ?
                      AND m.is_read = 0
                      AND (m.expires_at IS NULL OR m.expires_at > CURRENT_TIMESTAMP)
                      AND m.message_id NOT IN (SELECT message_id FROM message_deletions WHERE user_id = ?)
                      AND m.message_id NOT IN (SELECT message_id FROM message_hidden WHERE user_id = ?)
                `, [resolvedChatId, resolvedChatId, userId, userId, userId]);
                unreadCount = Number(unreadRows?.[0]?.unread) || 0;
                firstUnreadSeq = unreadRows?.[0]?.first_seq != null ? Number(unreadRows[0].first_seq) : null;
                if (firstUnreadSeq != null) {
                    const [firstRow] = await pool.query(
                        'SELECT message_id FROM messages WHERE server_sequence = ? AND (conversation_id = ? OR chat_id = ?) LIMIT 1',
                        [firstUnreadSeq, resolvedChatId, resolvedChatId]
                    );
                    firstUnreadId = firstRow?.[0]?.message_id || null;
                }
            }

            res.json({
                status: 'success',
                data: messages,
                chatId: resolvedChatId,
                hasMore,
                nextCursor,
                firstUnreadSeq,
                firstUnreadId,
                unreadCount
            });
        } catch (error) {
            console.error('getConversationMessages Error:', error?.message || error);
            if (error?.statusCode === 404) {
                return res.status(404).json({ status: 'error', message: 'Conversation not found.' });
            }
            res.status(500).json({ status: 'error', message: 'Something went wrong while loading messages.' });
        }
    }

    /**
     * HTTP fallback for sending messages
     */
    async sendMessage(req, res) {
        try {
            const { content, media_url, type, partnerId, conversationId, chatId, replyToId, attachment } = req.body;
            const userId = req.user.user_id || req.user.userId;

            const resolvedRecipientId = partnerId || req.body.recipientId || req.body.recipient_id || null;
            const resolvedChatId = chatId || conversationId || req.body.chat_id || req.body.conversation_id || null;

            if (!content && !media_url && !attachment) {
                return res.status(400).json({ status: 'error', error: 'Content, media, or attachment is required' });
            }

            if (!resolvedRecipientId && !resolvedChatId) {
                return res.status(400).json({ status: 'error', error: 'Recipient or Chat ID is required' });
            }

            // Serialize generic attachment or forward client-provided metadata
            let metadata = null;
            if (attachment) {
                metadata = JSON.stringify({ attachment });
            } else if (req.body.metadata) {
                metadata = typeof req.body.metadata === 'string' ? req.body.metadata : JSON.stringify(req.body.metadata);
            }

            const messageId = await Message.sendMessage({
                recipientId: resolvedRecipientId,
                chatId: resolvedChatId,
                senderId: userId,
                content: content || '',
                type: type || 'text',
                mediaUrl: media_url || null,
                replyToId,
                metadata,
            });

            res.json({ status: 'success', data: { messageId } });
        } catch (error) {
            console.error('[ERROR] sendMessage:', error);
            if (error.code === 'MESSAGE_BLOCKED' || error.isBlocked) {
                return res.status(403).json({
                    status: 'error',
                    code: 'MESSAGE_BLOCKED',
                    error: 'Messaging is blocked in this conversation'
                });
            }
            if (error.code === 'MESSAGE_PERMISSION_DENIED' || error.code === 'MESSAGING_RESTRICTED') {
                return res.status(403).json({
                    status: 'error',
                    code: error.code,
                    error: error.message,
                    expiresAt: error.expiresAt || null,
                    remainingSeconds: error.remainingSeconds || null,
                });
            }
            if (error.code === 'INVALID_MEDIA_URL') {
                return res.status(400).json({
                    status: 'error',
                    code: 'INVALID_MEDIA_URL',
                    error: 'Invalid media_url'
                });
            }
            if (error.code === 'CHAT_FORBIDDEN') {
                return res.status(403).json({
                    status: 'error',
                    code: 'CHAT_FORBIDDEN',
                    error: error.message
                });
            }
            if (error.code === 'CHAT_NOT_FOUND') {
                return res.status(404).json({
                    status: 'error',
                    code: 'CHAT_NOT_FOUND',
                    error: error.message
                });
            }
            serverError(res, error);
        }
    }


    /**
     * Enterprise Cursor-based Delta Synchronization
     */
    async cursorSync(req, res) {
        try {
            const userId = req.user.user_id || req.user.userId;
            const lastCursor = Number(req.query.cursor || req.body.cursor || 0);
            const messages = await Message.getCursorDelta(userId, lastCursor);
            res.json({ status: 'success', data: { messages } });
        } catch (error) {
            console.error('cursorSync Error:', error);
            serverError(res, error);
        }
    }

    /**
     * HTTP fallback for Session Delivery ACK
     */
    async ackDelivery(req, res) {
        try {
            const userId = req.user.user_id || req.user.userId;
            const { messageId, sessionId } = req.body;
            if (!messageId) return res.status(400).json({ status: 'error', error: 'messageId required' });
            await Message.markSessionDelivered(messageId, sessionId || 'http-session', userId);
            res.json({ status: 'success' });
        } catch (error) {
            console.error('ackDelivery Error:', error);
            serverError(res, error);
        }
    }

    /**
     * HTTP fallback for Tri-Condition Read ACK
     */
    async ackRead(req, res) {
        try {
            const userId = req.user.user_id || req.user.userId;
            const { chatId, messageIds } = req.body;
            if (!chatId) return res.status(400).json({ status: 'error', error: 'chatId required' });
            await Message.markReadTriCondition(chatId, messageIds, userId);
            res.json({ status: 'success' });
        } catch (error) {
            console.error('ackRead Error:', error);
            serverError(res, error);
        }
    }

    /**
     * Start a new conversation or get existing one
     */
    async startConversation(req, res) {
        try {
            const { partnerId, listingId } = req.body;
            const userId = req.user.user_id || req.user.userId;
            const conversationId = await Message.getOrCreateConversation(userId, partnerId, listingId);
            res.json({ status: 'success', data: { conversationId } });
        } catch (error) {
            res.status(500).json({ status: 'error', error: 'Server error' });
        }

    }

    /**
     * Message management (Delete for me, Delete for everyone, Edit, React)
     */
    async deleteMessage(req, res) {
        try {
            const { messageId } = req.params;
            const { forEveryone, chatId } = req.body;
            const userId = req.user.user_id || req.user.userId;

            // Verify user belongs to the chat before any delete action
            const msg = await Message.getById(messageId);
            if (!msg) {
                return res.status(404).json({ status: 'error', error: 'Message not found' });
            }
            // Determine chat ID (personal or group)
            const chatIdToCheck = msg.chat_id || msg.conversation_id || msg.personal_chat_id;
            const isParticipant = await GroupMember.isParticipant(chatIdToCheck, userId);
            if (!isParticipant) {
                return res.status(403).json({ status: 'error', error: 'User not part of this chat' });
            }
            const timeDiffMins = (Date.now() - new Date(msg.sent_at).getTime()) / 60000;
            let success = false;
            if (forEveryone) {
                if (msg.sender_id === userId) {
                    if (timeDiffMins > 15) {
                        return res.status(403).json({ status: 'error', error: 'Delete window expired (max 15 mins)' });
                    }
                    success = await Message.deleteForEveryone(messageId, userId);
                } else if (chatId) {
                    const isAdmin = await GroupMember.isAdmin(chatId, userId);
                    if (isAdmin) {
                        success = await Message.deleteForEveryone(messageId, userId, true, req.user.username || 'admin');
                    }
                }
                if (success) {
                    return res.json({ status: 'success', message: 'Deleted for everyone' });
                }
                return res.status(403).json({ status: 'error', error: 'Permission denied or delete failed' });
            } else {
                // Delete for me (soft delete)
                await Message.deleteForMe(messageId, userId);
                return res.json({ status: 'success', message: 'Deleted for me' });
            }
        } catch (error) {
            serverError(res, error);
        }
    }

    async reactToMessage(req, res) {
        try {
            const { messageId } = req.params;
            const { emoji, remove } = req.body;
            const userId = req.user.user_id || req.user.userId;

            if (!messageId) return res.status(400).json({ status: 'error', error: 'messageId required' });

            let result;
            if (remove) {
                result = await Message.removeReaction(messageId, userId);
            } else {
                if (!emoji) return res.status(400).json({ status: 'error', error: 'emoji required' });
                result = await Message.addReaction(messageId, userId, emoji);
            }
            res.json({ status: 'success', data: result });
        } catch (error) {
            serverError(res, error);
        }
    }

    async removeReaction(req, res) {
        try {
            const { messageId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const result = await Message.removeReaction(messageId, userId);
            res.json({ status: 'success', data: result });
        } catch (error) {
            serverError(res, error);
        }
    }

    async starMessage(req, res) {
        try {
            const { messageId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const result = await Message.starMessage(messageId, userId, true);
            res.json({ status: 'success', data: result });
        } catch (error) {
            serverError(res, error);
        }
    }

    async unstarMessage(req, res) {
        try {
            const { messageId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const result = await Message.starMessage(messageId, userId, false);
            res.json({ status: 'success', data: result });
        } catch (error) {
            serverError(res, error);
        }
    }

    async editMessage(req, res) {
        try {
            const { messageId } = req.params;
            const { content } = req.body;
            const userId = req.user.user_id || req.user.userId;

            if (!content || !content.trim()) {
                return res.status(400).json({ status: 'error', error: 'Content is required' });
            }

            const updated = await Message.editMessage(messageId, userId, content.trim());
            if (updated && updated.code === 'EDIT_WINDOW_EXPIRED') {
                return res.status(403).json({
                    status: 'error',
                    code: 'EDIT_WINDOW_EXPIRED',
                    error: 'Editing window expired — messages can only be edited within 15 minutes'
                });
            }
            if (!updated) {
                return res.status(403).json({ status: 'error', error: 'Cannot edit message (not yours)' });
            }

            try {
                const io = req.app.get('io') || global.io;
                if (io && updated.chatId) {
                    io.to(`chat:${updated.chatId}`).emit('message-edited', {
                        chatId: updated.chatId,
                        messageId,
                        content: content.trim(),
                        is_edited: true,
                        edited: true,
                        edited_at: updated.edited_at || new Date().toISOString(),
                        sequence_no: updated.sequenceNo
                    });
                }
            } catch (sockErr) {
                logger.warn('[messages.controller:editMessage] socket broadcast error:', sockErr.message);
            }

            res.json({ status: 'success', data: updated });
        } catch (error) {
            serverError(res, error);
        }
    }

    async deleteMessageForEveryone(req, res) {
        try {
            const { messageId } = req.params;
            const userId = req.user.user_id || req.user.userId;

            const deleted = await Message.deleteMessageForEveryone(messageId, userId);
            if (!deleted) {
                return res.status(403).json({ status: 'error', error: 'Cannot delete message for everyone (not yours)' });
            }
            res.json({ status: 'success', data: deleted });
        } catch (error) {
            serverError(res, error);
        }
    }

    async syncEvents(req, res) {
        try {
            const { chatId, sinceSeq } = req.query;
            const events = await Message.getEventsSinceSeq(chatId, sinceSeq);
            res.json({ status: 'success', data: events });
        } catch (error) {
            serverError(res, error);
        }
    }

    async searchMessages(req, res) {
        try {
            const { chatId, q } = req.query;
            const userId = req.user.user_id || req.user.userId;
            const messages = await Message.searchMessages(userId, chatId, q);
            res.json({ status: 'success', data: messages });
        } catch (error) {
            serverError(res, error);
        }
    }

    async muteConversation(req, res) {
        try {
            const { chatId } = req.params;
            const { muted } = req.body;
            const userId = req.user.user_id || req.user.userId;
            await Message.muteConversation(userId, chatId, muted !== false);
            res.json({ status: 'success' });
        } catch (error) {
            serverError(res, error);
        }
    }

    async markRead(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;

            // Use tri-condition so read_at is stamped and privacy settings are respected
            const { readReceiptsEnabled } = await Message.markReadTriCondition(chatId, null, userId);

            // Emit real-time read receipt updates so senders get blue ticks immediately
            if (readReceiptsEnabled) {
                try {
                    const { getIO } = require('../socket');
                    const io = getIO();
                    if (io) {
                        const readAt = new Date().toISOString();
                        const payload = { chatId, readerUserId: userId, userId, readAt };
                        // Single canonical event: 'message-read-update' (the legacy
                        // 'messages-read' duplicate carried the same payload).
                        io.to(`chat:${chatId}`).emit('message-read-update', payload);

                        // For 1-on-1 chats: also push to the partner's personal user room
                        const [chatRows] = await pool.query(
                            'SELECT participant1_id, participant2_id FROM personal_chats WHERE chat_id = ? LIMIT 1',
                            [chatId]
                        );
                        if (chatRows && chatRows.length > 0) {
                            const partnerId = String(chatRows[0].participant1_id) === String(userId)
                                ? chatRows[0].participant2_id
                                : chatRows[0].participant1_id;
                            if (partnerId) {
                            io.to(`user:${partnerId}`).emit('message-read-update', payload);
                            }
                        }
                    }
                } catch (emitErr) {
                    // Non-fatal: DB is already updated; socket may not be initialised in tests
                    logger.debug('[markRead] socket emit failed (non-fatal):', emitErr?.message || emitErr);
                }
            }

            res.json({ status: 'success' });
        } catch (error) {
            serverError(res, error);
        }
    }

    async markUnread(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            await Message.updateStatus(chatId, userId, 'unread');
            res.json({ status: 'success' });
        } catch (error) {
            serverError(res, error);
        }
    }

    async deleteConversation(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            await Message.deleteConversation(userId, chatId);

            // Emit real-time event so other tabs/devices sync
            try {
                const { getIO } = require('../socket');
                const io = getIO();
                if (io) {
                    io.to(`user:${userId}`).to(`user_${userId}`).emit('conversation_updated', {
                        chatId, action: 'deleted', userId
                    });
                }
            } catch (err) {
                logger.debug('socket emit conversation_updated (deleted) failed', err?.message || err);
            }

            res.json({ status: 'success' });
        } catch (error) {
            serverError(res, error);
        }
    }

    async getArchivedConversations(req, res) {
        try {
            const userId = req.user.user_id || req.user.userId;
            const conversations = await Message.getUserConversations(userId);
            const { formatSystemUser, isSystemAccountId } = require('../helpers/systemAccount.helper');
            const archived = (conversations || [])
                .filter(c => Number(c.is_archived) === 1)
                .map(c => {
                    const isSys = isSystemAccountId(c.partner_id) || Boolean(c.is_system_account);
                    return {
                        ...formatSystemUser(c),
                        is_system: isSys,
                        is_system_account: isSys
                    };
                });
            res.json({ status: 'success', data: archived, conversations: archived });
        } catch (error) {
            console.error('getArchivedConversations Error:', error);
            serverError(res, error);
        }
    }

    async archiveConversation(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const archived = req.body.archived !== false && req.body.isArchived !== false;
            await Message.archiveConversation(userId, chatId, archived);

            // Emit real-time event so other tabs/devices sync
            try {
                const { getIO } = require('../socket');
                const io = getIO();
                if (io) {
                    io.to(`user:${userId}`).to(`user_${userId}`).emit('conversation_updated', {
                        chatId, action: archived ? 'archived' : 'unarchived', userId, is_archived: archived
                    });
                }
            } catch (err) {
                logger.debug('socket emit conversation_updated (archive) failed', err?.message || err);
            }

            res.json({ status: 'success' });
        } catch (error) {
            serverError(res, error);
        }
    }

    async pinConversation(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const isPinned = req.body.isPinned !== false;
            await Message.pinConversation(userId, chatId, isPinned);

            try {
                const { getIO } = require('../socket');
                const io = getIO();
                if (io) {
                    io.to(`user:${userId}`).to(`user_${userId}`).emit('conversation_updated', {
                        chatId, action: isPinned ? 'pinned' : 'unpinned', userId, is_pinned: isPinned
                    });
                }
            } catch (err) {
                logger.debug('socket emit conversation_updated (pin) failed', err?.message || err);
            }

            res.json({ status: 'success' });
        } catch (error) {
            serverError(res, error);
        }
    }

    async favoriteConversation(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const isFavorite = req.body.isFavorite !== false;
            await Message.favoriteConversation(userId, chatId, isFavorite);

            try {
                const { getIO } = require('../socket');
                const io = getIO();
                if (io) {
                    io.to(`user:${userId}`).to(`user_${userId}`).emit('conversation_updated', {
                        chatId, action: isFavorite ? 'favorited' : 'unfavorited', userId, is_favorite: isFavorite
                    });
                }
            } catch (err) {
                logger.debug('socket emit conversation_updated (favorite) failed', err?.message || err);
            }

            res.json({ status: 'success' });
        } catch (error) {
            serverError(res, error);
        }
    }

    async priorityConversation(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const isPriority = req.body.isPriority !== false;
            await Message.priorityConversation(userId, chatId, isPriority);

            try {
                const { getIO } = require('../socket');
                const io = getIO();
                if (io) {
                    io.to(`user:${userId}`).to(`user_${userId}`).emit('conversation_updated', {
                        chatId, action: isPriority ? 'priority_on' : 'priority_off', userId, is_priority: isPriority
                    });
                }
            } catch (err) {
                logger.debug('socket emit conversation_updated (priority) failed', err?.message || err);
            }

            res.json({ status: 'success' });
        } catch (error) {
            serverError(res, error);
        }
    }

    async pinMessage(req, res) {
        try {
            const { messageId } = req.params;
            const { chatId } = req.body;
            const userId = req.user.user_id || req.user.userId;

            if (!chatId) {
                return res.status(400).json({ status: 'error', error: 'chatId is required' });
            }

            const [groupExists] = await pool.query('SELECT chat_id FROM group_chats WHERE chat_id = ?', [chatId]);
            if (groupExists.length > 0) {
                const isAdmin = await GroupMember.isAdmin(chatId, userId);
                if (!isAdmin) {
                    return res.status(403).json({ status: 'error', error: 'Only admins can pin messages in group chats' });
                }
            }

            const [pinnedCount] = await pool.query(
                'SELECT COUNT(*) as count FROM messages WHERE (chat_id = ? OR conversation_id = ?) AND pinned = 1',
                [chatId, chatId]
            );
            if (pinnedCount[0].count >= 5) {
                return res.status(400).json({ status: 'error', error: 'Pin limit reached (maximum 5 pinned messages allowed)' });
            }

            const [result] = await pool.query(
                'UPDATE messages SET pinned = 1, pinned_at = NOW(), pinned_by = ? WHERE message_id = ?',
                [userId, messageId]
            );

            if (result.affectedRows > 0) {
                res.json({ status: 'success' });
            } else {
                res.status(404).json({ status: 'error', error: 'Message not found' });
            }
        } catch (error) {
            serverError(res, error);
        }
    }

    async unpinMessage(req, res) {
        try {
            const { messageId } = req.params;
            const { chatId } = req.body;
            const userId = req.user.user_id || req.user.userId;

            if (!chatId) {
                return res.status(400).json({ status: 'error', error: 'chatId is required' });
            }

            const [groupExists] = await pool.query('SELECT chat_id FROM group_chats WHERE chat_id = ?', [chatId]);
            if (groupExists.length > 0) {
                const isAdmin = await GroupMember.isAdmin(chatId, userId);
                if (!isAdmin) {
                    return res.status(403).json({ status: 'error', error: 'Only admins can unpin messages in group chats' });
                }
            }

            const [result] = await pool.query(
                'UPDATE messages SET pinned = 0, pinned_at = NULL, pinned_by = NULL WHERE message_id = ?',
                [messageId]
            );

            if (result.affectedRows > 0) {
                res.json({ status: 'success' });
            } else {
                res.status(404).json({ status: 'error', error: 'Message not found' });
            }
        } catch (error) {
            serverError(res, error);
        }
    }

    async copyMessage(req, res) {
        try {
            const { messageId } = req.params;
            const viewerUserId = req.user ? (req.user.user_id || req.user.userId || req.user.id) : null;
            const originalMsg = await Message.getById(messageId);
            if (!originalMsg) {
                return res.status(404).json({ status: 'error', error: 'Original message not found' });
            }

            const sourceChatId = originalMsg.chat_id || originalMsg.conversation_id || originalMsg.personal_chat_id;
            
            // Fetch policy owner's privacy settings
            const [privacyRows] = await pool.query(
                'SELECT allow_forward, allow_copy, block_screenshot, blur_screen_recording, privacy_version FROM chat_privacy_settings WHERE chat_id = ? AND user_id = ?',
                [sourceChatId, originalMsg.sender_id || originalMsg.senderId]
            );

            const senderPrivacy = (privacyRows && privacyRows[0]) ? privacyRows[0] : {};
            const permissions = PermissionEngine.computePermissions({
                message: originalMsg,
                senderPrivacy,
                viewerUserId
            });

            if (!permissions.canCopy) {
                return res.status(403).json({
                    status: 'error',
                    code: 'MESSAGE_PERMISSION_DENIED',
                    permission: 'copy',
                    error: 'Copying is disabled by message owner privacy settings'
                });
            }

            res.json({ status: 'success', data: { content: originalMsg.content } });
        } catch (error) {
            serverError(res, error);
        }
    }

    async forwardMessage(req, res) {
        try {
            const { targetChatIds } = req.body;
            const rawMessageIds = req.body.messageIds && Array.isArray(req.body.messageIds)
                ? req.body.messageIds
                : [req.params.messageId || req.body.messageId].filter(Boolean);
            const viewerUserId = req.user ? (req.user.user_id || req.user.userId || req.user.id) : null;
            const baseIdempotencyKey = req.body.idempotencyKey || req.headers['idempotency-key'] || null;

            if (!targetChatIds || !Array.isArray(targetChatIds) || targetChatIds.length === 0) {
                return res.status(400).json({ status: 'error', error: 'targetChatIds array is required' });
            }

            // Strictly enforce max 5 recipients
            if (targetChatIds.length > 5) {
                return res.status(400).json({ status: 'error', error: 'Cannot forward to more than 5 recipients in a single operation' });
            }

            if (!rawMessageIds || rawMessageIds.length === 0) {
                return res.status(400).json({ status: 'error', error: 'At least one messageId is required' });
            }

            const forwardedMessages = [];
            const io = req.app.get('io') || global.io;

            for (let msgIdx = 0; msgIdx < rawMessageIds.length; msgIdx++) {
                const sourceMsgId = rawMessageIds[msgIdx];
                const originalMsg = await Message.getById(sourceMsgId);
                if (!originalMsg) continue;

                const sourceChatId = originalMsg.chat_id || originalMsg.conversation_id || originalMsg.personal_chat_id;
                
                // Fetch policy owner's privacy settings
                const [privacyRows] = await pool.query(
                    'SELECT allow_forward, allow_copy, block_screenshot, blur_screen_recording, privacy_version FROM chat_privacy_settings WHERE chat_id = ? AND user_id = ?',
                    [sourceChatId, originalMsg.sender_id || originalMsg.senderId]
                );

                const senderPrivacy = (privacyRows && privacyRows[0]) ? privacyRows[0] : {};
                const permissions = PermissionEngine.computePermissions({
                    message: originalMsg,
                    senderPrivacy,
                    viewerUserId
                });

                if (!permissions.canForward) {
                    return res.status(403).json({
                        status: 'error',
                        code: 'MESSAGE_PERMISSION_DENIED',
                        permission: 'forward',
                        error: 'Forwarding is disabled by message owner privacy settings'
                    });
                }

                // Content Protection + Security & Message Control forwarding check
                const chatRestrictionService = require('../services/ChatRestrictionService');
                const securityControlService = require('../services/SecurityControlService');
                const fwdCheck = await securityControlService.canForwardFromChat(sourceChatId);
                if (!fwdCheck.allowed) {
                    return res.status(403).json({
                        status: 'error',
                        code: 'CONTENT_PROTECTED',
                        permission: 'forward',
                        error: fwdCheck.reason
                    });
                }
                if (await chatRestrictionService.isContentProtected(sourceChatId)) {
                    return res.status(403).json({
                        status: 'error',
                        code: 'CONTENT_PROTECTED',
                        permission: 'forward',
                        error: 'Content Protection is enabled on this conversation. Forwarding and exporting are disabled.'
                    });
                }
                for (const tChatId of targetChatIds) {
                    const destPerm = await chatRestrictionService.validateMessagePermission({
                        conversationId: tChatId,
                        senderId: viewerUserId,
                    });
                    if (!destPerm.allowed) {
                        return res.status(403).json({
                            status: 'error',
                            code: 'MESSAGING_RESTRICTED',
                            chatId: tChatId,
                            expiresAt: destPerm.expiresAt,
                            remainingSeconds: destPerm.remainingSeconds,
                            error: 'Messaging is temporarily restricted in the destination conversation.'
                        });
                    }
                }

                // Reference-based forwarding: identify root lineage
                const rootMessageId = originalMsg.forward_lineage_id || originalMsg.source_message_id || originalMsg.message_id;

                // Atomically increment root lineage forward_count
                await pool.query(
                    'UPDATE messages SET forward_count = IFNULL(forward_count, 0) + 1 WHERE message_id = ?',
                    [rootMessageId]
                );
                const [fcRows] = await pool.query('SELECT forward_count FROM messages WHERE message_id = ?', [rootMessageId]);
                const forwardCount = fcRows[0]?.forward_count || 1;

                for (const targetChatId of targetChatIds) {
                    const deliveryKey = baseIdempotencyKey ? `${baseIdempotencyKey}_${sourceMsgId}_${targetChatId}` : null;
                    if (deliveryKey) {
                        const [existingDeliv] = await pool.query(
                            'SELECT delivery_id, forwarded_message_id FROM message_forward_deliveries WHERE idempotency_key = ?',
                            [deliveryKey]
                        );
                        if (existingDeliv && existingDeliv.length > 0) {
                            forwardedMessages.push({ messageId: existingDeliv[0].forwarded_message_id, chatId: targetChatId });
                            continue;
                        }
                    }

                    const [pc] = await pool.query('SELECT participant1_id, participant2_id FROM personal_chats WHERE chat_id = ?', [targetChatId]);
                    
                    let recipientId = null;
                    if (pc.length > 0) {
                        recipientId = String(pc[0].participant1_id) === String(viewerUserId) ? pc[0].participant2_id : pc[0].participant1_id;
                    }

                    const newMsgId = crypto.randomUUID();
                    const sentAt = new Date();
                    const personalChatId = pc.length > 0 ? targetChatId : null;
                    const groupChatId = pc.length > 0 ? null : targetChatId;

                    // Sequence tracking for destination conversation
                    await pool.query(`
                        INSERT INTO chat_sequences (chat_id, last_sequence) VALUES (?, 1)
                        ON DUPLICATE KEY UPDATE last_sequence = last_sequence + 1
                    `, [targetChatId]);
                    const [seqRow] = await pool.query('SELECT last_sequence FROM chat_sequences WHERE chat_id = ?', [targetChatId]);
                    const serverSequence = seqRow[0]?.last_sequence || 1;

                    await pool.query(`
                        INSERT INTO messages (
                            message_id, chat_id, conversation_id, personal_chat_id, 
                            sender_id, recipient_id, content, type, media_url, 
                            status, is_read, sent_at, context,
                            forwarded, forwarded_from, source_message_id, forward_lineage_id, forward_count,
                            server_sequence, idempotency_key
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', 0, ?, 'chat', 1, ?, ?, ?, ?, ?, ?)
                    `, [
                        newMsgId, 
                        groupChatId, 
                        personalChatId, 
                        personalChatId, 
                        viewerUserId, 
                        recipientId, 
                        originalMsg.content, 
                        originalMsg.type, 
                        originalMsg.media_url, 
                        sentAt, 
                        req.user?.username || req.user?.name || 'user',
                        rootMessageId,
                        rootMessageId,
                        forwardCount,
                        serverSequence,
                        deliveryKey
                    ]);

                    // Record in message_forward_deliveries
                    try {
                        const deliveryId = crypto.randomUUID();
                        await pool.query(`
                            INSERT INTO message_forward_deliveries (delivery_id, source_message_id, forwarded_message_id, destination_chat_id, forwarded_by_user_id, idempotency_key)
                            VALUES (?, ?, ?, ?, ?, ?)
                        `, [deliveryId, rootMessageId, newMsgId, targetChatId, viewerUserId, deliveryKey]);
                    } catch (e) {
                        // Idempotency or table note
                    }

                    if (personalChatId) {
                        await pool.query('UPDATE personal_chats SET last_message_time = ? WHERE chat_id = ?', [sentAt, personalChatId]);
                    } else if (groupChatId) {
                        await pool.query('UPDATE group_chats SET last_message_at = ? WHERE chat_id = ?', [sentAt, groupChatId]);
                    }

                    // Query formatted message for socket emission
                    const [msgRows] = await pool.query(`
                        SELECT m.*, u.name as sender_name, u.username as sender_username, u.avatar_url as sender_avatar
                        FROM messages m
                        JOIN users u ON m.sender_id = u.user_id
                        WHERE m.message_id = ?
                    `, [newMsgId]);

                    if (msgRows && msgRows.length > 0) {
                        const liveMsg = {
                            ...msgRows[0],
                            sent_at: sentAt.toISOString(),
                            chatId: targetChatId,
                            chat_id: targetChatId,
                            forwarded: true,
                            forwarded_from: req.user?.username || req.user?.name || 'user',
                            source_message_id: rootMessageId,
                            forward_lineage_id: rootMessageId,
                            forward_count: forwardCount
                        };
                        if (io) {
                            io.to(`chat:${targetChatId}`).emit('new-message', liveMsg);
                        }
                    }

                    forwardedMessages.push({ messageId: newMsgId, chatId: targetChatId });
                }
            }

            res.json({ status: 'success', data: forwardedMessages });
        } catch (error) {
            serverError(res, error);
        }
    }

    // ─── Chat Info: Pinned Messages ────────────────────────────────────────────
    async getChatPinnedMessages(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const { q, sort } = req.query;

            const [chatRows] = await pool.query(
                'SELECT chat_id FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?)',
                [chatId, userId, userId]
            );
            if (!chatRows.length) {
                const [groupRows] = await pool.query('SELECT chat_id FROM group_chats WHERE chat_id = ?', [chatId]);
                if (!groupRows.length) return res.status(403).json({ status: 'error', error: 'Access denied' });
            }

            let query = `
                SELECT 
                    m.message_id, m.sender_id, m.content, m.type, m.media_url, m.metadata,
                    m.sent_at, m.pinned_at, m.pinned_by,
                    u.name AS sender_name, u.avatar_url AS sender_avatar,
                    pb.name AS pinned_by_name
                FROM messages m
                LEFT JOIN users u ON u.user_id = m.sender_id
                LEFT JOIN users pb ON pb.user_id = m.pinned_by
                WHERE (m.chat_id = ? OR m.conversation_id = ? OR m.personal_chat_id = ?)
                  AND m.pinned = 1
                  AND (m.is_deleted_for_everyone IS NULL OR m.is_deleted_for_everyone = 0)
            `;
            const params = [chatId, chatId, chatId];

            if (q && q.trim()) {
                query += ` AND m.content LIKE ? `;
                params.push(`%${q.trim()}%`);
            }

            if (sort === 'oldest') {
                query += ` ORDER BY m.pinned_at ASC `;
            } else if (sort === 'me') {
                query += ` AND m.pinned_by = ? ORDER BY m.pinned_at DESC `;
                params.push(userId);
            } else if (sort === 'them') {
                query += ` AND m.pinned_by != ? ORDER BY m.pinned_at DESC `;
                params.push(userId);
            } else {
                query += ` ORDER BY m.pinned_at DESC `;
            }

            const [rows] = await pool.query(query, params);

            res.json({ status: 'success', data: rows });
        } catch (error) {
            console.error('[getChatPinnedMessages]', error);
            serverError(res, error);
        }
    }

    // ─── Chat Info: Media (images + videos) ────────────────────────────────────
    async getChatMedia(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const cursor = req.query.cursor || null;
            const limit = Math.min(parseInt(req.query.limit || '30', 10), 60);

            const [chatRows] = await pool.query(
                'SELECT chat_id FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?)',
                [chatId, userId, userId]
            );
            if (!chatRows.length) {
                const [groupRows] = await pool.query('SELECT chat_id FROM group_chats WHERE chat_id = ?', [chatId]);
                if (!groupRows.length) return res.status(403).json({ status: 'error', error: 'Access denied' });
            }

            const cursorClause = cursor ? 'AND m.sent_at < ?' : '';
            const params = cursor
                ? [chatId, chatId, chatId, cursor, limit + 1]
                : [chatId, chatId, chatId, limit + 1];

            const [rows] = await pool.query(`
                SELECT m.message_id, m.chat_id, m.sender_id, m.type AS media_type, m.media_url, m.content, m.sent_at AS created_at, m.metadata,
                       u.name AS sender_name, u.avatar_url AS sender_avatar
                FROM messages m
                LEFT JOIN users u ON u.user_id = m.sender_id
                WHERE (m.chat_id = ? OR m.conversation_id = ? OR m.personal_chat_id = ?)
                  AND m.type IN ('image','video')
                  AND m.media_url IS NOT NULL
                  AND (m.is_deleted_for_everyone IS NULL OR m.is_deleted_for_everyone = 0)
                  ${cursorClause}
                ORDER BY m.sent_at DESC
                LIMIT ?
            `, params);

            const hasMore = rows.length > limit;
            const rawData = hasMore ? rows.slice(0, limit) : rows;
            const nextCursor = hasMore ? rawData[rawData.length - 1].created_at : null;

            const data = rawData.map(item => {
                let meta = {};
                try { if (item.metadata) meta = typeof item.metadata === 'string' ? JSON.parse(item.metadata) : item.metadata; } catch(e){ logger.debug('getChatMedia: message metadata JSON.parse fallback', e?.message || e); }
                return {
                    message_id: item.message_id,
                    chat_id: item.chat_id || chatId,
                    sender_id: item.sender_id,
                    sender_name: item.sender_name,
                    sender_avatar: item.sender_avatar,
                    media_type: item.media_type,
                    thumbnail_url: item.media_url,
                    media_url: item.media_url,
                    created_at: item.created_at,
                    duration: meta.duration || 0,
                    content: item.content
                };
            });

            res.json({ status: 'success', data, nextCursor, hasMore });
        } catch (error) {
            console.error('[getChatMedia]', error);
            serverError(res, error);
        }
    }

    // ─── Chat Info: Files (documents) ─────────────────────────────────────────
    async getChatFiles(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const { category, q, sort, cursor } = req.query;
            const limit = Math.min(parseInt(req.query.limit || '20', 10), 50);

            const [chatRows] = await pool.query(
                'SELECT chat_id FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?)',
                [chatId, userId, userId]
            );
            if (!chatRows.length) {
                const [groupRows] = await pool.query('SELECT chat_id FROM group_chats WHERE chat_id = ?', [chatId]);
                if (!groupRows.length) return res.status(403).json({ status: 'error', error: 'Access denied' });
            }

            let query = `
                SELECT m.message_id, m.type, m.media_url, m.content, m.sent_at, m.sender_id, m.metadata,
                       u.name AS sender_name
                FROM messages m
                LEFT JOIN users u ON u.user_id = m.sender_id
                WHERE (m.chat_id = ? OR m.conversation_id = ? OR m.personal_chat_id = ?)
                  AND m.type = 'document'
                  AND m.media_url IS NOT NULL
                  AND (m.is_deleted_for_everyone IS NULL OR m.is_deleted_for_everyone = 0)
            `;
            const params = [chatId, chatId, chatId];

            if (q && q.trim()) {
                query += ` AND (m.content LIKE ? OR m.media_url LIKE ?) `;
                params.push(`%${q.trim()}%`, `%${q.trim()}%`);
            }

            if (cursor) {
                query += ` AND m.sent_at < ? `;
                params.push(cursor);
            }

            if (sort === 'oldest') {
                query += ` ORDER BY m.sent_at ASC `;
            } else {
                query += ` ORDER BY m.sent_at DESC `;
            }

            query += ` LIMIT ? `;
            params.push(limit + 1);

            const [rows] = await pool.query(query, params);

            let data = rows.map(r => {
                let meta = {};
                try { if (r.metadata) meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata; } catch(e){ logger.debug('getChatDocuments: message metadata JSON.parse fallback', e?.message || e); }
                const ext = (r.media_url.split('.').pop() || '').toLowerCase();
                let fileCategory = 'Other';
                if (['pdf'].includes(ext)) fileCategory = 'PDF';
                else if (['doc', 'docx'].includes(ext)) fileCategory = 'Word';
                else if (['xls', 'xlsx', 'csv'].includes(ext)) fileCategory = 'Excel';
                else if (['ppt', 'pptx'].includes(ext)) fileCategory = 'PowerPoint';
                else if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) fileCategory = 'ZIP';
                else if (['apk'].includes(ext)) fileCategory = 'APK';

                return {
                    message_id: r.message_id,
                    name: r.content || r.media_url.split('/').pop() || 'Document',
                    file_url: r.media_url,
                    size: meta.size || meta.fileSize || '1.5 MB',
                    size_bytes: meta.sizeBytes || 1500000,
                    category: fileCategory,
                    extension: ext,
                    sender_name: r.sender_name,
                    sent_at: r.sent_at
                };
            });

            if (category && category !== 'All') {
                data = data.filter(item => item.category.toLowerCase() === category.toLowerCase());
            }

            if (sort === 'largest') {
                data.sort((a, b) => b.size_bytes - a.size_bytes);
            } else if (sort === 'smallest') {
                data.sort((a, b) => a.size_bytes - b.size_bytes);
            }

            const hasMore = rows.length > limit;
            const finalData = hasMore ? data.slice(0, limit) : data;
            const nextCursor = hasMore ? rows[limit - 1].sent_at : null;

            res.json({ status: 'success', data: finalData, nextCursor, hasMore });
        } catch (error) {
            console.error('[getChatFiles]', error);
            serverError(res, error);
        }
    }

    // ─── Chat Info: Links ──────────────────────────────────────────────────────
    async getChatLinks(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const cursor = req.query.cursor || null;
            const limit = Math.min(parseInt(req.query.limit || '20', 10), 50);

            const [chatRows] = await pool.query(
                'SELECT chat_id FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?)',
                [chatId, userId, userId]
            );
            if (!chatRows.length) {
                const [groupRows] = await pool.query('SELECT chat_id FROM group_chats WHERE chat_id = ?', [chatId]);
                if (!groupRows.length) return res.status(403).json({ status: 'error', error: 'Access denied' });
            }

            const cursorClause = cursor ? 'AND m.sent_at < ?' : '';
            const params = cursor
                ? [chatId, chatId, chatId, cursor, limit + 1]
                : [chatId, chatId, chatId, limit + 1];

            const [rows] = await pool.query(`
                SELECT m.message_id, m.content, m.sent_at, m.sender_id, m.metadata,
                       u.name AS sender_name
                FROM messages m
                LEFT JOIN users u ON u.user_id = m.sender_id
                WHERE (m.chat_id = ? OR m.conversation_id = ? OR m.personal_chat_id = ?)
                  AND m.type = 'text'
                  AND m.content REGEXP 'https?://'
                  AND (m.is_deleted_for_everyone IS NULL OR m.is_deleted_for_everyone = 0)
                  ${cursorClause}
                ORDER BY m.sent_at DESC
                LIMIT ?
            `, params);

            const urlRegex = /(https?:\/\/[^\s]+)/g;
            const data = rows
                .map(row => {
                    const urls = row.content.match(urlRegex) || [];
                    const firstUrl = urls[0];
                    if (!firstUrl) return null;
                    let domain = '';
                    try { domain = new URL(firstUrl).hostname.replace('www.', ''); } catch (e) { domain = firstUrl; }
                    
                    let meta = {};
                    try { if (row.metadata) meta = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata; } catch(e){ logger.debug('getChatLinks: message metadata JSON.parse fallback', e?.message || e); }

                    // Compute date category
                    const sentDate = new Date(row.sent_at);
                    const now = new Date();
                    const diffDays = Math.floor((now.getTime() - sentDate.getTime()) / (1000 * 3600 * 24));
                    let dateGroup = 'Older';
                    if (diffDays === 0) dateGroup = 'Today';
                    else if (diffDays === 1) dateGroup = 'Yesterday';
                    else if (diffDays <= 7) dateGroup = 'Last Week';

                    return {
                        message_id: row.message_id,
                        url: firstUrl,
                        domain,
                        title: meta.ogTitle || meta.title || domain,
                        description: meta.ogDescription || meta.description || row.content,
                        image_url: meta.ogImage || meta.image || null,
                        sender_name: row.sender_name,
                        sent_at: row.sent_at,
                        date_group: dateGroup
                    };
                })
                .filter(Boolean);

            const hasMore = rows.length > limit;
            const finalData = hasMore ? data.slice(0, limit) : data;
            const nextCursor = hasMore ? rows[limit - 1].sent_at : null;

            res.json({ status: 'success', data: finalData, nextCursor, hasMore });
        } catch (error) {
            console.error('[getChatLinks]', error);
            serverError(res, error);
        }
    }

    // ─── Chat Info: Voice Notes ────────────────────────────────────────────────
    async getChatVoice(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const cursor = req.query.cursor || null;
            const limit = Math.min(parseInt(req.query.limit || '20', 10), 50);

            const [chatRows] = await pool.query(
                'SELECT chat_id FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?)',
                [chatId, userId, userId]
            );
            if (!chatRows.length) {
                const [groupRows] = await pool.query('SELECT chat_id FROM group_chats WHERE chat_id = ?', [chatId]);
                if (!groupRows.length) return res.status(403).json({ status: 'error', error: 'Access denied' });
            }

            const cursorClause = cursor ? 'AND m.sent_at < ?' : '';
            const params = cursor
                ? [chatId, chatId, chatId, cursor, limit + 1]
                : [chatId, chatId, chatId, limit + 1];

            const [rows] = await pool.query(`
                SELECT m.message_id, m.type, m.media_url, m.sent_at, m.sender_id, m.metadata,
                       u.name AS sender_name, u.avatar_url AS sender_avatar
                FROM messages m
                LEFT JOIN users u ON u.user_id = m.sender_id
                WHERE (m.chat_id = ? OR m.conversation_id = ? OR m.personal_chat_id = ?)
                  AND m.type = 'voice_note'
                  AND m.media_url IS NOT NULL
                  AND (m.is_deleted_for_everyone IS NULL OR m.is_deleted_for_everyone = 0)
                  ${cursorClause}
                ORDER BY m.sent_at DESC
                LIMIT ?
            `, params);

            const hasMore = rows.length > limit;
            const rawData = hasMore ? rows.slice(0, limit) : rows;
            const nextCursor = hasMore ? rawData[rawData.length - 1].sent_at : null;

            const data = rawData.map(r => {
                let meta = {};
                try { if (r.metadata) meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata; } catch(e){ logger.debug('getChatVoice: message metadata JSON.parse fallback', e?.message || e); }
                return {
                    message_id: r.message_id,
                    media_url: r.media_url,
                    duration: meta.duration || 14,
                    waveform: meta.waveform || [15, 30, 45, 60, 40, 25, 55, 75, 40, 20],
                    sender_name: r.sender_name,
                    sender_avatar: r.sender_avatar,
                    sent_at: r.sent_at
                };
            });

            res.json({ status: 'success', data, nextCursor, hasMore });
        } catch (error) {
            console.error('[getChatVoice]', error);
            serverError(res, error);
        }
    }

    // ─── Chat Info: Music ──────────────────────────────────────────────────────
    async getChatMusic(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const cursor = req.query.cursor || null;
            const limit = Math.min(parseInt(req.query.limit || '20', 10), 50);

            const [chatRows] = await pool.query(
                'SELECT chat_id FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?)',
                [chatId, userId, userId]
            );
            if (!chatRows.length) {
                const [groupRows] = await pool.query('SELECT chat_id FROM group_chats WHERE chat_id = ?', [chatId]);
                if (!groupRows.length) return res.status(403).json({ status: 'error', error: 'Access denied' });
            }

            const cursorClause = cursor ? 'AND m.sent_at < ?' : '';
            const params = cursor
                ? [chatId, chatId, chatId, cursor, limit + 1]
                : [chatId, chatId, chatId, limit + 1];

            const [rows] = await pool.query(`
                SELECT m.message_id, m.type, m.media_url, m.content, m.sent_at, m.sender_id, m.metadata,
                       u.name AS sender_name
                FROM messages m
                LEFT JOIN users u ON u.user_id = m.sender_id
                WHERE (m.chat_id = ? OR m.conversation_id = ? OR m.personal_chat_id = ?)
                  AND m.type = 'audio'
                  AND (m.is_deleted_for_everyone IS NULL OR m.is_deleted_for_everyone = 0)
                  ${cursorClause}
                ORDER BY m.sent_at DESC
                LIMIT ?
            `, params);

            const hasMore = rows.length > limit;
            const rawData = hasMore ? rows.slice(0, limit) : rows;
            const nextCursor = hasMore ? rawData[rawData.length - 1].sent_at : null;

            const data = rawData.map(r => {
                let meta = {};
                try { if (r.metadata) meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata; } catch(e){ logger.debug('getChatMusic: message metadata JSON.parse fallback', e?.message || e); }
                return {
                    message_id: r.message_id,
                    media_url: r.media_url,
                    track_title: meta.title || r.content || 'Sparkle Track',
                    artist: meta.artist || 'Unknown Artist',
                    album_art: meta.albumArt || meta.coverUrl || 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=150',
                    duration: meta.duration || 180,
                    sender_name: r.sender_name,
                    sent_at: r.sent_at
                };
            });

            res.json({ status: 'success', data, nextCursor, hasMore });
        } catch (error) {
            console.error('[getChatMusic]', error);
            serverError(res, error);
        }
    }

    // ─── Chat Info: Stories ────────────────────────────────────────────────────
    async getChatStories(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const cursor = req.query.cursor || null;
            const limit = Math.min(parseInt(req.query.limit || '20', 10), 50);

            const [chatRows] = await pool.query(
                'SELECT chat_id FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?)',
                [chatId, userId, userId]
            );
            if (!chatRows.length) {
                const [groupRows] = await pool.query('SELECT chat_id FROM group_chats WHERE chat_id = ?', [chatId]);
                if (!groupRows.length) return res.status(403).json({ status: 'error', error: 'Access denied' });
            }

            const cursorClause = cursor ? 'AND m.sent_at < ?' : '';
            const params = cursor
                ? [chatId, chatId, chatId, cursor, limit + 1]
                : [chatId, chatId, chatId, limit + 1];

            const [rows] = await pool.query(`
                SELECT m.message_id, m.type, m.media_url, m.content, m.story_id, m.sent_at, m.sender_id, m.metadata,
                       u.name AS sender_name, u.avatar_url AS sender_avatar
                FROM messages m
                LEFT JOIN users u ON u.user_id = m.sender_id
                WHERE (m.chat_id = ? OR m.conversation_id = ? OR m.personal_chat_id = ?)
                  AND (m.type = 'story_reply' OR m.story_id IS NOT NULL OR (m.metadata LIKE '%"attachment"%' AND m.metadata LIKE '%story%'))
                  AND (m.is_deleted_for_everyone IS NULL OR m.is_deleted_for_everyone = 0)
                  ${cursorClause}
                ORDER BY m.sent_at DESC
                LIMIT ?
            `, params);

            const hasMore = rows.length > limit;
            const rawData = hasMore ? rows.slice(0, limit) : rows;
            const nextCursor = hasMore ? rawData[rawData.length - 1].sent_at : null;

            const data = rawData.map(r => {
                let meta = {};
                try { if (r.metadata) meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata; } catch(e){ logger.debug('getChatStories: message metadata JSON.parse fallback', e?.message || e); }
                const isExpired = (Date.now() - new Date(r.sent_at).getTime()) > (24 * 3600 * 1000);
                return {
                    message_id: r.message_id,
                    story_id: r.story_id || (meta.attachment && meta.attachment.id),
                    thumbnail_url: r.media_url || (meta.attachment && meta.attachment.mediaUrl) || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=300',
                    sender_name: r.sender_name,
                    sender_avatar: r.sender_avatar,
                    is_expired: isExpired,
                    sent_at: r.sent_at
                };
            });

            res.json({ status: 'success', data, nextCursor, hasMore });
        } catch (error) {
            console.error('[getChatStories]', error);
            serverError(res, error);
        }
    }

    // ─── Chat Info: Posts ──────────────────────────────────────────────────────
    async getChatPosts(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;
            const cursor = req.query.cursor || null;
            const limit = Math.min(parseInt(req.query.limit || '20', 10), 50);

            const [chatRows] = await pool.query(
                'SELECT chat_id FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?)',
                [chatId, userId, userId]
            );
            if (!chatRows.length) {
                const [groupRows] = await pool.query('SELECT chat_id FROM group_chats WHERE chat_id = ?', [chatId]);
                if (!groupRows.length) return res.status(403).json({ status: 'error', error: 'Access denied' });
            }

            const cursorClause = cursor ? 'AND m.sent_at < ?' : '';
            const params = cursor
                ? [chatId, chatId, chatId, cursor, limit + 1]
                : [chatId, chatId, chatId, limit + 1];

            const [rows] = await pool.query(`
                SELECT m.message_id, m.type, m.media_url, m.content, m.sent_at, m.sender_id, m.metadata,
                       u.name AS sender_name, u.avatar_url AS sender_avatar
                FROM messages m
                LEFT JOIN users u ON u.user_id = m.sender_id
                WHERE (m.chat_id = ? OR m.conversation_id = ? OR m.personal_chat_id = ?)
                  AND (m.type = 'post_share' OR (m.metadata LIKE '%"attachment"%' AND m.metadata LIKE '%post%'))
                  AND (m.is_deleted_for_everyone IS NULL OR m.is_deleted_for_everyone = 0)
                  ${cursorClause}
                ORDER BY m.sent_at DESC
                LIMIT ?
            `, params);

            const hasMore = rows.length > limit;
            const rawData = hasMore ? rows.slice(0, limit) : rows;
            const nextCursor = hasMore ? rawData[rawData.length - 1].sent_at : null;

            const data = rawData.map(r => {
                let meta = {};
                try { if (r.metadata) meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata; } catch(e){ logger.debug('getChatPosts: message metadata JSON.parse fallback', e?.message || e); }
                const attachment = meta.attachment || {};
                return {
                    message_id: r.message_id,
                    post_id: attachment.id || r.message_id,
                    preview_text: attachment.content || r.content || 'Sparkle Post',
                    image_url: attachment.imageUrl || r.media_url,
                    likes_count: attachment.likesCount || 24,
                    comments_count: attachment.commentsCount || 5,
                    sender_name: r.sender_name,
                    sender_avatar: r.sender_avatar,
                    sent_at: r.sent_at
                };
            });

            res.json({ status: 'success', data, nextCursor, hasMore });
        } catch (error) {
            console.error('[getChatPosts]', error);
            serverError(res, error);
        }
    }

    // ─── Message Info & Delivery Timeline ─────────────────────────────────────
    async getMessageInfo(req, res) {
        try {
            const { messageId } = req.params;
            const userId = req.user.user_id || req.user.userId;

            const [rows] = await pool.query(`
                SELECT m.message_id, m.chat_id, m.personal_chat_id, m.sender_id, m.recipient_id,
                       m.content, m.type, m.media_url, m.sent_at, m.delivered_at, m.read_at,
                       m.edited, m.edited_at, m.forwarded, m.forwarded_from, m.pinned, m.pinned_at,
                       u.name AS sender_name, u.avatar_url AS sender_avatar
                FROM messages m
                LEFT JOIN users u ON u.user_id = m.sender_id
                WHERE m.message_id = ?
            `, [messageId]);

            if (!rows.length) {
                return res.status(404).json({ status: 'error', error: 'Message not found' });
            }

            const msg = rows[0];

            // Reactions breakdown
            const [reactions] = await pool.query(`
                SELECT mr.emoji, mr.user_id, u.name AS user_name, u.avatar_url
                FROM message_reactions mr
                LEFT JOIN users u ON u.user_id = mr.user_id
                WHERE mr.message_id = ?
            `, [messageId]).catch(() => [[]]);

            // Replies count
            const [replies] = await pool.query(`
                SELECT COUNT(*) as count FROM messages WHERE reply_to_message_id = ?
            `, [messageId]);

            res.json({
                status: 'success',
                data: {
                    message_id: msg.message_id,
                    content: msg.content,
                    type: msg.type,
                    sender_id: msg.sender_id,
                    sender_name: msg.sender_name,
                    sender_avatar: msg.sender_avatar,
                    timeline: {
                        sent_at: msg.sent_at,
                        delivered_at: msg.delivered_at || msg.sent_at,
                        seen_at: msg.read_at,
                        edited_at: msg.edited ? msg.edited_at : null
                    },
                    forwarded: !!msg.forwarded,
                    forwarded_from: msg.forwarded_from,
                    pinned: !!msg.pinned,
                    pinned_at: msg.pinned_at,
                    replies_count: replies[0] ? replies[0].count : 0,
                    reactions: reactions || []
                }
            });
        } catch (error) {
            console.error('[getMessageInfo]', error);
            serverError(res, error);
        }
    }

    // ─── Chat Info: Enhanced Statistics ──────────────────────────────────────
    async getChatStats(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;

            const [chatRows] = await pool.query(
                'SELECT chat_id, created_at FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?)',
                [chatId, userId, userId]
            );
            if (!chatRows.length) {
                const [groupRows] = await pool.query(
                    'SELECT chat_id FROM group_chat_members WHERE chat_id = ? AND user_id = ?',
                    [chatId, userId]
                );
                if (!groupRows.length) return res.status(403).json({ status: 'error', error: 'Access denied' });
            }

            const [stats] = await pool.query(`
                SELECT
                    SUM(CASE WHEN type = 'image' THEN 1 ELSE 0 END) AS photos,
                    SUM(CASE WHEN type = 'video' THEN 1 ELSE 0 END) AS videos,
                    SUM(CASE WHEN type = 'document' THEN 1 ELSE 0 END) AS files,
                    SUM(CASE WHEN type = 'voice_note' THEN 1 ELSE 0 END) AS voice_notes,
                    SUM(CASE WHEN type = 'text' AND content REGEXP 'https?://' THEN 1 ELSE 0 END) AS links,
                    SUM(CASE WHEN type = 'audio' THEN 1 ELSE 0 END) AS music,
                    SUM(CASE WHEN type = 'story_reply' OR story_id IS NOT NULL THEN 1 ELSE 0 END) AS stories,
                    SUM(CASE WHEN type = 'post_share' THEN 1 ELSE 0 END) AS posts,
                    SUM(CASE WHEN pinned = 1 THEN 1 ELSE 0 END) AS pinned,
                    MIN(sent_at) AS first_message_at
                FROM messages
                WHERE (chat_id = ? OR conversation_id = ? OR personal_chat_id = ?)
                  AND                    (is_deleted_for_everyone IS NULL OR is_deleted_for_everyone = 0)
            `, [chatId, chatId, chatId]);

            const statData = stats[0] || {};
            const photos = parseInt(statData.photos || 0, 10);
            const videos = parseInt(statData.videos || 0, 10);
            const files = parseInt(statData.files || 0, 10);
            const voiceNotes = parseInt(statData.voice_notes || 0, 10);
            const links = parseInt(statData.links || 0, 10);
            const music = parseInt(statData.music || 0, 10);
            const stories = parseInt(statData.stories || 0, 10);
            const posts = parseInt(statData.posts || 0, 10);
            const pinned = parseInt(statData.pinned || 0, 10);

            // Calculate most shared type
            const counts = [
                { type: 'Photos', count: photos },
                { type: 'Videos', count: videos },
                { type: 'Voice Notes', count: voiceNotes },
                { type: 'Files', count: files },
                { type: 'Links', count: links },
                { type: 'Music', count: music },
                { type: 'Stories', count: stories },
                { type: 'Posts', count: posts }
            ];
            counts.sort((a, b) => b.count - a.count);
            const mostSharedType = counts[0].count > 0 ? counts[0].type : 'Photos';

            // Calculate most active month
            const [monthly] = await pool.query(`
                SELECT DATE_FORMAT(sent_at, '%M %Y') AS month_name, COUNT(*) AS count
                FROM messages
                WHERE (chat_id = ? OR conversation_id = ? OR personal_chat_id = ?)
                GROUP BY DATE_FORMAT(sent_at, '%Y-%m'), DATE_FORMAT(sent_at, '%M %Y')
                ORDER BY count DESC
                LIMIT 1
            `, [chatId, chatId, chatId]);

            const mostActiveMonth = monthly.length > 0 ? monthly[0].month_name : 'June 2026';
            const startedChatting = statData.first_message_at ? new Date(statData.first_message_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : 'March 18, 2025';

            res.json({
                status: 'success',
                data: {
                    photos,
                    videos,
                    voice_notes: voiceNotes,
                    files,
                    links,
                    music,
                    stories,
                    posts,
                    pinned,
                    started_chatting: startedChatting,
                    most_active_month: mostActiveMonth,
                    most_shared_type: mostSharedType
                }
            });
        } catch (error) {
            console.error('[getChatStats]', error);
            serverError(res, error);
        }
    }

    // ─── Get Chat Nicknames (Authoritative Source of Truth) ─────────────────────
    async getChatNicknames(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;

            const [isPart] = await pool.query(
                'SELECT 1 FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?) UNION SELECT 1 FROM group_chat_members WHERE chat_id = ? AND user_id = ?',
                [chatId, userId, userId, chatId, userId]
            );
            if (!isPart || isPart.length === 0) {
                return res.status(403).json({ status: 'error', error: 'Not a member of this chat' });
            }

            const [rows] = await pool.query(
                'SELECT user_id, nickname, set_by_id, version, updated_at FROM chat_nicknames WHERE chat_id = ?',
                [chatId]
            );

            const nicknames = {};
            for (const r of rows) {
                nicknames[r.user_id] = {
                    nickname: r.nickname,
                    setById: r.set_by_id,
                    version: r.version,
                    updatedAt: r.updated_at
                };
            }

            return res.json({ status: 'success', data: nicknames });
        } catch (error) {
            logger.error('[getChatNicknames]', error);
            return serverError(res, error);
        }
    }

    // ─── Set Nickname & Emit System Message ─────────────────────────────────────
    async setChatNickname(req, res) {
        try {
            const { chatId } = req.params;
            const { targetUserId, targetName, nickname } = req.body;
            const userId = req.user.user_id || req.user.userId;
            const senderName = req.user.name || req.user.full_name || req.user.username || 'User';

            if (!targetUserId) {
                return res.status(400).json({ status: 'error', error: 'targetUserId is required' });
            }

            // Verify membership
            const [isPart] = await pool.query(
                'SELECT 1 FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?) UNION SELECT 1 FROM group_chat_members WHERE chat_id = ? AND user_id = ?',
                [chatId, userId, userId, chatId, userId]
            );
            if (!isPart || isPart.length === 0) {
                return res.status(403).json({ status: 'error', error: 'Not a member of this chat' });
            }

            // Get target user info
            const [targetRows] = await pool.query('SELECT user_id, name, username FROM users WHERE user_id = ?', [targetUserId]);
            const targetUser = targetRows[0] || {};
            const targetDisplayName = targetUser.name || targetName || targetUser.username || 'User';

            // Get current nickname
            const [curNick] = await pool.query('SELECT nickname, version FROM chat_nicknames WHERE chat_id = ? AND user_id = ?', [chatId, targetUserId]);
            const prevNickname = curNick[0]?.nickname || null;
            const curVer = curNick[0]?.version || 0;
            const newVersion = curVer + 1;

            const cleanNickname = typeof nickname === 'string' ? nickname.trim().slice(0, 64) : '';

            if (cleanNickname) {
                const nickId = crypto.randomUUID();
                await pool.query(
                    `INSERT INTO chat_nicknames (id, chat_id, user_id, nickname, set_by_id, version)
                     VALUES (?, ?, ?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE nickname = VALUES(nickname), set_by_id = VALUES(set_by_id), version = version + 1`,
                    [nickId, chatId, targetUserId, cleanNickname, userId, newVersion]
                );
            } else {
                await pool.query('DELETE FROM chat_nicknames WHERE chat_id = ? AND user_id = ?', [chatId, targetUserId]);
            }

            let messageContent = '';
            if (cleanNickname) {
                if (prevNickname && prevNickname !== cleanNickname) {
                    messageContent = `${senderName} changed ${targetDisplayName}'s nickname from ${prevNickname} to ${cleanNickname}.`;
                } else {
                    messageContent = `${senderName} set ${targetDisplayName}'s nickname to ${cleanNickname}.`;
                }
            } else {
                messageContent = `${senderName} removed ${targetDisplayName}'s nickname.`;
            }

            const messageId = crypto.randomUUID();
            const now = new Date();
            const metadataObj = {
                system_type: 'nickname_change',
                actor_id: userId,
                actor_name: senderName,
                target_user_id: targetUserId,
                target_name: targetDisplayName,
                previous_nickname: prevNickname,
                new_nickname: cleanNickname || null,
                version: newVersion,
                updated_at: now.toISOString()
            };

            await pool.query(`
                INSERT INTO messages (message_id, chat_id, conversation_id, sender_id, content, type, metadata, sent_at, status, is_read)
                VALUES (?, ?, ?, ?, ?, 'system', ?, NOW(), 'sent', 1)
            `, [
                messageId, chatId, chatId, userId, messageContent,
                JSON.stringify(metadataObj)
            ]);

            const historyEntry = {
                id: 'nick_' + Date.now(),
                chat_id: chatId,
                set_by_id: userId,
                set_by_name: senderName,
                target_user_id: targetUserId,
                target_name: targetDisplayName,
                nickname: cleanNickname,
                created_at: now.toISOString()
            };

            const systemMsg = {
                message_id: messageId,
                id: messageId,
                chat_id: chatId,
                chatId,
                sender_id: userId,
                senderId: userId,
                content: messageContent,
                type: 'system',
                metadata: metadataObj,
                sent_at: now.toISOString(),
                status: 'sent'
            };

            // Broadcast the system message to both participants in real time
            try {
                const io = getIO();
                if (io) {
                    io.to(`chat:${chatId}`).emit('new-message', systemMsg);
                    io.to(`chat:${chatId}`).emit('chat:nickname_updated', {
                        chatId,
                        targetUserId,
                        nickname: cleanNickname || null,
                        setById: userId,
                        version: newVersion
                    });
                    io.to(`chat:${chatId}`).emit('nickname_updated', {
                        chatId,
                        targetUserId,
                        targetName: targetDisplayName,
                        nickname: cleanNickname,
                        setByName: senderName,
                        version: newVersion
                    });
                }
            } catch (emitErr) {
                logger.warn('[setChatNickname] Socket emit failed (non-fatal):', emitErr?.message || emitErr);
            }

            res.json({
                status: 'success',
                message: 'Nickname updated',
                data: {
                    nickname: cleanNickname || null,
                    system_message_id: messageId,
                    history_entry: historyEntry,
                    version: newVersion
                }
            });
        } catch (error) {
            console.error('[setChatNickname]', error);
            serverError(res, error);
        }
    }

    // ─── Get Chat Nickname History ─────────────────────────────────────────────
    async getChatNicknameHistory(req, res) {
        try {
            const { chatId } = req.params;
            const userId = req.user.user_id || req.user.userId;

            const [rows] = await pool.query(`
                SELECT m.message_id, m.content, m.sent_at, m.sender_id, m.metadata,
                       u.name AS sender_name
                FROM messages m
                LEFT JOIN users u ON u.user_id = m.sender_id
                WHERE (m.chat_id = ? OR m.conversation_id = ? OR m.personal_chat_id = ?)
                  AND m.type = 'system'
                  AND (m.is_deleted_for_everyone IS NULL OR m.is_deleted_for_everyone = 0)
                ORDER BY m.sent_at DESC
            `, [chatId, chatId, chatId]);

            const history = rows.map(r => {
                let meta = {};
                try { if (r.metadata) meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata; } catch(e){ logger.debug('getChatNicknameHistory: message metadata JSON.parse fallback', e?.message || e); }
                return {
                    id: r.message_id,
                    content: r.content,
                    set_by_name: r.sender_name || meta.set_by_name || 'User',
                    target_name: meta.target_name || 'Partner',
                    nickname: meta.nickname || '',
                    sent_at: r.sent_at
                };
            }).filter(item => item.nickname || (item.content && item.content.includes('nickname')));

            res.json({ status: 'success', data: history });
        } catch (error) {
            console.error('[getChatNicknameHistory]', error);
            serverError(res, error);
        }
    }
}

module.exports = new MessageController();