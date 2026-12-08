const express = require('express');
const router = express.Router();
const feedController = require('../../controllers/feed.controller');
const { authMiddleware } = require('../../middleware/auth.middleware');
const { upload, storiesUpload } = require('../../middleware/upload.middleware');
const { mutationRateLimiter } = require('../../middleware/security.middleware');
const storySettingsService = require('../../services/StorySettingsService');
const pool = require('../../config/database');

// ── Global Story Settings & Audience Hub (always accessible, even with 0 stories) ──
router.get('/settings', authMiddleware, async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const settings = await storySettingsService.getSettings(userId);
        res.json({ success: true, settings });
    } catch (err) {
        res.status(500).json({ error: 'Failed to load story settings' });
    }
});

router.put('/settings', authMiddleware, mutationRateLimiter, async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const settings = await storySettingsService.updateSettings(userId, req.body || {});
        res.json({ success: true, settings });
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message || 'Failed to update story settings' });
    }
});

router.get('/settings/users/search', authMiddleware, async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const users = await storySettingsService.searchUsers(userId, req.query.q || '');
        res.json({ success: true, users });
    } catch (err) {
        res.status(500).json({ error: 'Failed to search users' });
    }
});

router.get('/settings/audience/:type', authMiddleware, async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const members = await storySettingsService.listAudienceMembers(userId, req.params.type);
        res.json({ success: true, members });
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message || 'Failed to load audience members' });
    }
});

router.post('/settings/audience/:type', authMiddleware, mutationRateLimiter, async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const targetUserId = req.body?.userId || req.body?.targetUserId;
        const result = await storySettingsService.addAudienceMember(userId, req.params.type, targetUserId);
        res.json(result);
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message || 'Failed to add member' });
    }
});

router.delete('/settings/audience/:type/:targetUserId', authMiddleware, mutationRateLimiter, async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const result = await storySettingsService.removeAudienceMember(userId, req.params.type, req.params.targetUserId);
        res.json(result);
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message || 'Failed to remove member' });
    }
});

router.post('/:id/restore', authMiddleware, mutationRateLimiter, async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const [rows] = await pool.query('SELECT story_id FROM stories WHERE story_id = ? AND user_id = ?', [req.params.id, userId]);
        if (!rows.length) return res.status(404).json({ error: 'Archived story not found' });
        await pool.query('UPDATE stories SET is_archived = 0 WHERE story_id = ? AND user_id = ?', [req.params.id, userId]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Failed to restore story' });
    }
});

// Canonical archive route: the { success, stories } envelope the archive modal
// parses (feed.controller.getStoryArchive). /highlights/archive stays mounted
// for compat but returns its own shape — new clients should use this one.
router.get('/archive', authMiddleware, feedController.getStoryArchive);
router.get('/active', authMiddleware, feedController.getStories);
router.post('/availability', authMiddleware, feedController.getStoryAvailabilityBatch);
router.get('/single/:id', authMiddleware, feedController.getSingleStory);
router.post('/', authMiddleware, storiesUpload.fields([{ name: 'media', maxCount: 1 }, { name: 'audio', maxCount: 1 }, { name: 'thumbnail', maxCount: 1 }]), feedController.createStory);
// interactions
router.get('/:id/likes', authMiddleware, feedController.getStoryLikes);
router.get('/:id/viewers', authMiddleware, feedController.getStoryViewers);
router.post('/:id/view', authMiddleware, mutationRateLimiter, feedController.viewStory);
router.post('/:id/like', authMiddleware, mutationRateLimiter, feedController.likeStory);
router.post('/:id/share', authMiddleware, mutationRateLimiter, feedController.shareStory);
router.post('/:id/archive', authMiddleware, mutationRateLimiter, feedController.archiveStory);
router.post('/:id/comments/toggle', authMiddleware, mutationRateLimiter, feedController.toggleStoryComments);
router.post('/:id/comments', authMiddleware, mutationRateLimiter, feedController.addStoryComment);
router.get('/:id/comments', authMiddleware, feedController.getStoryComments);
router.patch('/:id/settings', authMiddleware, mutationRateLimiter, feedController.updateStorySettings);
// Story privacy: hide-from-user + the unhide/list pair. Declared above '/:id'
// so the literal 'privacy' path is never captured as a story id.
router.get('/privacy/hidden', authMiddleware, feedController.getHiddenStoryUsers);
router.post('/privacy/hide', authMiddleware, mutationRateLimiter, feedController.hideStoryFromUser);
router.delete('/privacy/hidden/:userId', authMiddleware, feedController.unhideStoryFromUser);
router.delete('/:id', authMiddleware, mutationRateLimiter, feedController.deleteStory);

module.exports = router;
