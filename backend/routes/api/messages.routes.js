const express = require('express');
const router = express.Router();

// Root controller has ALL standard message methods (getInbox, sendMessage, etc.)
const messageController = require('../../controllers/messages.controller');
// Backend permission-aware controller for new permission endpoints
const permissionController = require('../../controllers/permission.controller');

const { authMiddleware } = require('../../middleware/auth.middleware');

router.use(authMiddleware);

// Inbox & Conversations
router.get('/inbox', messageController.getInbox);
router.get('/conversations', messageController.getInbox);
router.get('/archived', messageController.getArchivedConversations);
router.get('/welcome-cards', messageController.getWelcomeCards);
router.get('/official-chat', messageController.getOfficialChatStatus);
router.post('/official-chat/status', messageController.updateOfficialOnboardingStatus);
router.post('/official-chat/complete-onboarding', (req, res, next) => {
    req.body.targetStatus = 'COMPLETED';
    messageController.updateOfficialOnboardingStatus(req, res, next);
});
router.post('/official-chat/replay', messageController.replayOfficialOnboarding);
router.post('/open', messageController.openConversation);
router.post('/start', messageController.openConversation);
router.post('/chat', messageController.openConversation);
router.get('/mutual-groups/:partnerId', messageController.getMutualGroups);

// Search
router.get('/search', messageController.searchMessages);
router.get('/chat/:chatId/search', messageController.searchMessages);

// Messaging/Chat Actions
router.post('/send', messageController.sendMessage);
router.post('/', messageController.sendMessage); // DashboardAPI Alias
router.post('/read/:chatId', messageController.markRead);
router.post('/unread/:chatId', messageController.markUnread);
router.post('/chat/:chatId/unread', messageController.markUnread);
router.post('/mute/:chatId', messageController.muteConversation);
router.post('/chat/:chatId/mute', messageController.muteConversation);
router.patch('/chat/:chatId/mute', messageController.muteConversation);
router.post('/chat/:chatId/archive', messageController.archiveConversation);
router.patch('/chat/:chatId/archive', messageController.archiveConversation);
router.post('/chat/:chatId/unarchive', (req, res, next) => {
    req.body.archived = false;
    req.body.isArchived = false;
    messageController.archiveConversation(req, res, next);
});
router.post('/chat/:chatId/pin', messageController.pinConversation);
router.patch('/chat/:chatId/pin', messageController.pinConversation);
router.post('/chat/:chatId/favorite', messageController.favoriteConversation);
router.patch('/chat/:chatId/favorite', messageController.favoriteConversation);
router.post('/chat/:chatId/priority', messageController.priorityConversation);
router.patch('/chat/:chatId/priority', messageController.priorityConversation);
router.delete('/chat/:chatId', messageController.deleteConversation);

// Per-message actions
router.delete('/:messageId', messageController.deleteMessage);
router.delete('/:messageId/delete-for-me', messageController.deleteMessage);
router.delete('/:messageId/delete-for-all', messageController.deleteMessageForEveryone);
router.patch('/:messageId', messageController.editMessage);
router.put('/:messageId/edit', messageController.editMessage);
router.post('/:messageId/react', messageController.reactToMessage);
router.delete('/:messageId/react', messageController.removeReaction);
router.post('/:messageId/star', messageController.starMessage);
router.delete('/:messageId/star', messageController.unstarMessage);
router.post('/:messageId/pin', messageController.pinMessage);
router.post('/:messageId/unpin', messageController.unpinMessage);
router.delete('/:messageId/pin', messageController.unpinMessage);
router.post('/:messageId/forward', messageController.forwardMessage);
router.post('/chat/:chatId/messages/:messageId/copy', messageController.copyMessage);
router.post('/chat/:chatId/messages/:messageId/forward', messageController.forwardMessage);
router.post('/:chatId/messages/:messageId/copy', messageController.copyMessage);
router.post('/:chatId/messages/:messageId/forward', messageController.forwardMessage);
router.get('/:messageId/info', messageController.getMessageInfo);
router.get('/sync/events', messageController.syncEvents);

// Message permissions (used by frontend action modal)
router.get('/:messageId/permissions', permissionController.getMessagePermissions);

// ── Chat Content Protection & Timed Messaging Restrictions ──────────────────
router.get('/chat/:chatId/restriction', async (req, res) => {
    try {
        const svc = require('../../services/ChatRestrictionService');
        const userId = req.user.user_id || req.user.userId;
        const status = await svc.getRestrictionStatus({ conversationId: req.params.chatId, userId });
        res.json({ status: 'success', data: status });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message });
    }
});

router.put('/chat/:chatId/content-protection', async (req, res) => {
    try {
        const svc = require('../../services/ChatRestrictionService');
        const userId = req.user.user_id || req.user.userId;
        const { otherUserId } = await svc.assertParticipant(req.params.chatId, userId);
        const result = await svc.setContentProtection({
            conversationId: req.params.chatId,
            actorUserId: userId,
            enabled: Boolean(req.body?.enabled),
        });
        const io = req.app.get('io') || global.io;
        if (io) {
            io.to(`user:${userId}`).emit('restriction:updated', result);
            io.to(`user:${otherUserId}`).emit('restriction:updated', result);
        }
        res.json({ status: 'success', data: result });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message });
    }
});

router.post('/chat/:chatId/restrict', async (req, res) => {
    try {
        const svc = require('../../services/ChatRestrictionService');
        const userId = req.user.user_id || req.user.userId;
        const created = await svc.createRestriction({
            conversationId: req.params.chatId,
            restrictedByUserId: userId,
            restrictedUserId: req.body?.restrictedUserId || null,
            durationSeconds: req.body?.durationSeconds,
        });
        const io = req.app.get('io') || global.io;
        if (io) {
            io.to(`chat:${req.params.chatId}`).emit('restriction:created', created);
            io.to(`user:${created.restrictedUserId}`).emit('restriction:created', created);
            io.to(`user:${created.restrictedByUserId}`).emit('restriction:created', created);
        }
        res.status(201).json({ status: 'success', data: created });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message, existingRestriction: err.existingRestriction || null });
    }
});

router.delete('/chat/:chatId/restrict', async (req, res) => {
    try {
        const svc = require('../../services/ChatRestrictionService');
        const userId = req.user.user_id || req.user.userId;
        const cancelled = await svc.cancelRestriction({ conversationId: req.params.chatId, actorUserId: userId });
        const io = req.app.get('io') || global.io;
        if (io) {
            io.to(`chat:${req.params.chatId}`).emit('restriction:cancelled', cancelled);
            io.to(`user:${cancelled.restrictedUserId}`).emit('restriction:cancelled', cancelled);
            io.to(`user:${cancelled.restrictedByUserId}`).emit('restriction:cancelled', cancelled);
        }
        res.json({ status: 'success', data: cancelled });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message });
    }
});

router.get('/chat/:chatId/restriction/history', async (req, res) => {
    try {
        const svc = require('../../services/ChatRestrictionService');
        const userId = req.user.user_id || req.user.userId;
        const history = await svc.getRestrictionHistory({ conversationId: req.params.chatId, userId });
        res.json({ status: 'success', data: history });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message });
    }
});
router.get('/:chatId/privacy', permissionController.getPrivacySettings);
router.patch('/:chatId/privacy', permissionController.updatePrivacySettings);
router.post('/:chatId/capture-attempt', permissionController.recordCaptureAttempt);

// Security & Message Control Centre
router.get('/:chatId/security-controls', async (req, res) => {
    try {
        const svc = require('../../services/SecurityControlService');
        const userId = req.user.user_id || req.user.userId;
        const data = await svc.getSecurityState(req.params.chatId, userId);
        res.json({ status: 'success', data });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message });
    }
});

router.patch('/:chatId/security-controls', async (req, res) => {
    try {
        const svc = require('../../services/SecurityControlService');
        const userId = req.user.user_id || req.user.userId;
        const idempotencyKey = req.body?.idempotencyKey || req.headers['idempotency-key'] || null;
        const data = await svc.updateSecurityControls({
            chatId: req.params.chatId,
            actorUserId: userId,
            patch: req.body || {},
            idempotencyKey
        });
        res.json({ status: 'success', data });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message });
    }
});

router.get('/:chatId/security-activity', async (req, res) => {
    try {
        const svc = require('../../services/SecurityControlService');
        const userId = req.user.user_id || req.user.userId;
        const limit = req.query.limit ? Number(req.query.limit) : 50;
        const events = await svc.getSecurityActivity(req.params.chatId, userId, limit);
        res.json({ status: 'success', data: events });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message });
    }
});

router.get('/:chatId/export', async (req, res) => {
    try {
        const svc = require('../../services/SecurityControlService');
        const userId = req.user.user_id || req.user.userId;
        const payload = await svc.exportConversation({ chatId: req.params.chatId, userId });
        res.json({ status: 'success', data: payload });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', code: err.code || undefined, error: err.message });
    }
});

// Admin Structured Code Messages
router.post('/chat/:chatId/structured', async (req, res) => {
    try {
        const svc = require('../../services/StructuredMessageService');
        const userId = req.user.user_id || req.user.userId;
        const idempotencyKey = req.body?.idempotencyKey || req.headers['idempotency-key'] || null;
        const result = await svc.publishStructuredMessage({
            chatId: req.params.chatId,
            publisherUserId: userId,
            rawPayload: req.body?.payload ?? req.body,
            idempotencyKey
        });
        res.json({ status: 'success', data: result });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message });
    }
});

router.patch('/structured/:messageId', async (req, res) => {
    try {
        const svc = require('../../services/StructuredMessageService');
        const userId = req.user.user_id || req.user.userId;
        const result = await svc.updateStructuredMessage({
            messageId: req.params.messageId,
            publisherUserId: userId,
            rawPayload: req.body?.payload ?? req.body
        });
        res.json({ status: 'success', data: result });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message });
    }
});

router.delete('/structured/:messageId', async (req, res) => {
    try {
        const svc = require('../../services/StructuredMessageService');
        const userId = req.user.user_id || req.user.userId;
        const result = await svc.withdrawStructuredMessage({
            messageId: req.params.messageId,
            publisherUserId: userId
        });
        res.json({ status: 'success', data: result });
    } catch (err) {
        res.status(err.status || 500).json({ status: 'error', error: err.message });
    }
});

// Chat Shared Content Explorer & Info Endpoints
router.get('/chat/:chatId/pinned', messageController.getChatPinnedMessages);
router.get('/chat/:chatId/media', messageController.getChatMedia);
router.get('/chat/:chatId/files', messageController.getChatFiles);
router.get('/chat/:chatId/links', messageController.getChatLinks);
router.get('/chat/:chatId/voice', messageController.getChatVoice);
router.get('/chat/:chatId/music', messageController.getChatMusic);
router.get('/chat/:chatId/stories', messageController.getChatStories);
router.get('/chat/:chatId/posts', messageController.getChatPosts);
router.get('/chat/:chatId/stats', messageController.getChatStats);
router.get('/chat/:chatId/nicknames', messageController.getChatNicknames);
router.get('/:chatId/nicknames', messageController.getChatNicknames);
router.post('/chat/:chatId/nickname', messageController.setChatNickname);
router.post('/:chatId/nickname', messageController.setChatNickname);
router.get('/chat/:chatId/nickname-history', messageController.getChatNicknameHistory);

// Conversation messages (Keep these at the end to avoid route conflicts)
router.get('/chat/:chatId', messageController.getConversationMessages);
router.get('/:chatId', messageController.getConversationMessages);

module.exports = router;
