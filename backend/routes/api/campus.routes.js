const express = require('express');
const router = express.Router();
const campusController = require('../../controllers/campus.controller');
const { authMiddleware, optionalAuthMiddleware } = require('../../middleware/auth.middleware');

// ---- Polls ----
router.get('/polls', optionalAuthMiddleware, campusController.getPolls);                                                // Browse (supports ?campus= filter)
router.post('/polls', authMiddleware, campusController.createPoll);                             // Create poll (with duration via expires_at)
router.put('/polls/:id', authMiddleware, campusController.updatePoll);                          // Edit own poll
router.delete('/polls/:id', authMiddleware, campusController.deletePoll);                       // Take down own poll (soft delete)
router.post('/polls/:id/vote', authMiddleware, campusController.votePoll);                      // Vote
router.get('/polls/:id/results', optionalAuthMiddleware, campusController.getPollResults);                              // View results
router.post('/polls/:id/invite', authMiddleware, campusController.inviteToPoll);                    // NEW - Invite others
router.get('/polls/:id/share', campusController.sharePoll);                                     // NEW — share poll link
router.post('/polls/:id/predict', authMiddleware, campusController.predictPollWinner);              // NEW — predict winner
router.post('/polls/:id/interaction', authMiddleware, campusController.trackPollInteraction);      // NEW — track skips/shares

// ---- Events ----
router.get('/events', campusController.getEvents);                                              // Browse events
router.post('/events', authMiddleware, campusController.createEvent);                           // Create event
router.post('/events/:id/rsvp', authMiddleware, campusController.rsvpEvent);                   // RSVP
router.get('/events/:id/attendees', authMiddleware, campusController.getEventAttendees);        // NEW — view attendees
router.get('/events/:id/share', campusController.shareEvent);                                   // NEW — share event link
router.get('/events/:id/qr', authMiddleware, campusController.generateEventQR);                 // Generate QR
router.post('/events/checkin', authMiddleware, campusController.checkInEvent);                  // Check-In user
router.delete('/events/:id', authMiddleware, campusController.deleteEvent);                    // Admin/Creator Delete
router.patch('/events/:id/status', authMiddleware, campusController.updateEventStatus);         // Admin/Creator Update Status
router.post('/events/rsvp/approve', authMiddleware, campusController.approveRSVP);              // Admin/Creator Approve/Reject
router.patch('/events/:id', authMiddleware, campusController.updateEvent);                      // NEW - Edit event
router.get('/events/:id/analytics', authMiddleware, campusController.getEventAnalytics);        // NEW - View stats
router.post('/events/:id/notify', authMiddleware, campusController.notifyAttendees);           // NEW - Send announcement

// ---- Streams (Live Video & Audio) ----
router.get('/streams', optionalAuthMiddleware, campusController.getStreams);                      // Browse live streams
router.get('/streams/active', optionalAuthMiddleware, campusController.getStreams);               // DashboardAPI Alias
router.get('/streams/active-users', optionalAuthMiddleware, campusController.getActiveStreamers); // Active live streamer IDs for avatars
router.get('/streams/rankings', optionalAuthMiddleware, campusController.getLiveRankings);         // Top LIVE creators ranking
router.get('/streams/eligibility', authMiddleware, campusController.checkLiveEligibility);      // Live eligibility check
router.get('/streams/privacy', authMiddleware, campusController.getLivePrivacy);                // Get LIVE activity privacy settings
router.put('/streams/privacy', authMiddleware, campusController.updateLivePrivacy);             // Update LIVE activity privacy settings
router.get('/streams/gifts/catalog', optionalAuthMiddleware, campusController.getGiftCatalog);  // Gift catalog + frequently used
router.post('/streams', authMiddleware, campusController.createStream);                         // Create live stream
router.post('/streams/start', authMiddleware, campusController.createStream);                   // DashboardAPI Alias
router.get('/streams/:id/comments', optionalAuthMiddleware, campusController.getStreamComments);  // Get stream comments
router.post('/streams/:id/star-comment', authMiddleware, campusController.sendStarComment);     // Send paid Star Comment
router.post('/streams/:id/gift', authMiddleware, campusController.sendStreamGift);              // Send stream gift with wallet
router.get('/streams/:id/stats', optionalAuthMiddleware, campusController.getStreamStats);      // Get stream statistics
router.post('/streams/:id/updates', authMiddleware, campusController.postStreamUpdate);         // Post update to stream
router.post('/streams/:id/follow', authMiddleware, campusController.followStream);              // Follow stream for updates
router.post('/streams/:id/join', authMiddleware, campusController.joinStream);                  // Join stream (enforces privacy & blocks)
router.post('/streams/:id/leave', authMiddleware, (req, res) => res.json({ success: true }));
router.post('/streams/:id/end', authMiddleware, campusController.endStream);                    // End stream

module.exports = router;
