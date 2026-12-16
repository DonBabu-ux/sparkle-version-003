// socket/streamSignaling.js — WebRTC signaling, real-time comments, guests & interactions for Sparkle Live
const logger = require('../utils/logger');
const pool = require('../config/database');
const crypto = require('crypto');

// streamId -> Set of socket.ids of viewers
const streamViewers = new Map();
// socket.id -> streamId
const socketStream = new Map();
// streamId -> { likesCount: number, pinnedComment: any, guestSockets: Set<string> }
const streamState = new Map();

const getOrCreateStreamState = (streamId) => {
    if (!streamState.has(streamId)) {
        streamState.set(streamId, {
            hostUserId: null,
            likesCount: 0,
            pinnedComment: null,
            allowComments: true,
            allowGuestRequests: true,
            activeGuest: null,
            guestSockets: new Set(),
            moderatorUserIds: new Set()
        });
    }
    return streamState.get(streamId);
};

// Per-socket comment rate limiter (min 800ms between comments)
const lastCommentAt = new Map();
const MAX_COMMENT_LENGTH = 300;

const isHostOrModerator = async (streamId, userId) => {
    if (!streamId || !userId) return false;
    const state = getOrCreateStreamState(streamId);
    if (state.hostUserId && String(state.hostUserId) === String(userId)) return true;
    if (state.moderatorUserIds.has(String(userId))) return true;
    try {
        const [rows] = await pool.query(
            'SELECT streamer_id FROM live_streams WHERE stream_id = ? LIMIT 1',
            [streamId]
        );
        if (rows.length > 0 && String(rows[0].streamer_id) === String(userId)) {
            state.hostUserId = String(rows[0].streamer_id);
            return true;
        }
        const [mods] = await pool.query(
            'SELECT 1 FROM live_stream_moderators WHERE stream_id = ? AND user_id = ? LIMIT 1',
            [streamId, userId]
        );
        if (mods.length > 0) {
            state.moderatorUserIds.add(String(userId));
            return true;
        }
    } catch (_) {}
    return false;
};

const handleStreamEvents = (io, socket) => {
    const userId = String(socket.userId || '');

    // Broadcaster announces they are live and ready for viewers
    socket.on('stream:broadcaster-join', async ({ streamId, streamerInfo }) => {
        if (!streamId) return;
        socket.join(`stream:${streamId}`);
        socket.join(`stream:${streamId}:broadcaster`);
        socketStream.set(socket.id, streamId);
        const state = getOrCreateStreamState(streamId);
        state.hostUserId = userId;

        logger.info(`[LiveStream] Broadcaster joined room stream:${streamId} (user: ${userId})`);

        // Emit global event across entire app so avatars can light up with LIVE badge in real-time
        io.emit('global:stream-started', {
            streamId,
            streamerId: userId,
            title: streamerInfo?.title || 'Live Stream',
            avatar_url: streamerInfo?.avatar_url || null,
            username: streamerInfo?.username || null
        });
    });

    // Viewer requests to join a live stream
    socket.on('stream:viewer-join', async ({ streamId, userInfo }) => {
        if (!streamId) return;

        // Enforce LIVE activity visibility & blocks server-side
        try {
            const [rows] = await pool.query(
                'SELECT streamer_id, status, visibility FROM live_streams WHERE stream_id = ? LIMIT 1',
                [streamId]
            );
            if (rows.length > 0) {
                const s = rows[0];
                if (s.status !== 'live') {
                    socket.emit('stream:ended', { streamId });
                    return;
                }
                const hostId = String(s.streamer_id);
                if (hostId !== userId) {
                    const [blocks] = await pool.query(
                        'SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1',
                        [hostId, userId, userId, hostId]
                    );
                    if (blocks.length > 0) {
                        socket.emit('stream:error', { message: 'You cannot view this LIVE stream.' });
                        return;
                    }
                    if (s.visibility === 'nobody') {
                        socket.emit('stream:error', { message: 'This LIVE stream is private.' });
                        return;
                    }
                    if (s.visibility === 'followers') {
                        const [follows] = await pool.query(
                            'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ? LIMIT 1',
                            [userId, hostId]
                        );
                        if (follows.length === 0) {
                            socket.emit('stream:error', { message: 'Only followers can watch this LIVE stream.' });
                            return;
                        }
                    }
                }
            }
        } catch (err) {
            logger.warn(`stream:viewer-join privacy check error: ${err.message}`);
        }

        socket.join(`stream:${streamId}`);
        socketStream.set(socket.id, streamId);

        if (!streamViewers.has(streamId)) {
            streamViewers.set(streamId, new Set());
        }
        streamViewers.get(streamId).add(socket.id);

        const currentViewerCount = streamViewers.get(streamId).size;
        const state = getOrCreateStreamState(streamId);

        // Notify broadcaster that a new viewer joined, so broadcaster can initiate WebRTC offer
        io.to(`stream:${streamId}:broadcaster`).emit('stream:viewer-joined', {
            viewerSocketId: socket.id,
            viewerUserId: userId,
            userInfo: userInfo || null,
            streamId,
            viewerCount: currentViewerCount,
        });

        // If a guest is currently active, notify the guest so they can send a WebRTC offer to this new viewer
        if (state.activeGuest && state.activeGuest.guestSocketId && state.activeGuest.guestSocketId !== socket.id) {
            io.to(state.activeGuest.guestSocketId).emit('stream:viewer-joined', {
                viewerSocketId: socket.id,
                viewerUserId: userId,
                userInfo: userInfo || null,
                streamId,
                viewerCount: currentViewerCount,
            });
        }

        // Broadcast updated viewer count to all viewers in stream
        io.to(`stream:${streamId}`).emit('stream:viewer-count', {
            streamId,
            viewerCount: currentViewerCount,
        });

        // Send current stream state (pinned comment, likes, active guest) to newly joined viewer
        socket.emit('stream:initial-state', {
            streamId,
            viewerCount: currentViewerCount,
            likesCount: state.likesCount,
            pinnedComment: state.pinnedComment,
            allowComments: state.allowComments,
            allowGuestRequests: state.allowGuestRequests,
            activeGuest: state.activeGuest,
        });

        // Emit a friendly system message inside the stream room
        if (userInfo?.username) {
            io.to(`stream:${streamId}`).emit('stream:system-event', {
                type: 'user_joined',
                username: userInfo.username,
                name: userInfo.name || userInfo.username,
                userId: userId,
                timestamp: Date.now()
            });
        }

        // Update viewer count in DB
        try {
            await pool.query('UPDATE live_streams SET viewer_count = ? WHERE stream_id = ?', [currentViewerCount, streamId]);
        } catch (e) {
            logger.warn(`Failed to update viewer count for ${streamId}:`, e.message);
        }
    });

    // Broadcaster sends WebRTC SDP offer to a specific viewer
    socket.on('stream:offer', ({ streamId, viewerSocketId, sdp }) => {
        if (!streamId || !viewerSocketId || !sdp) return;
        io.to(viewerSocketId).emit('stream:offer', {
            streamId,
            broadcasterSocketId: socket.id,
            sdp,
        });
    });

    // Viewer sends WebRTC SDP answer back to broadcaster
    socket.on('stream:answer', ({ streamId, broadcasterSocketId, sdp }) => {
        if (!streamId || !broadcasterSocketId || !sdp) return;
        io.to(broadcasterSocketId).emit('stream:answer', {
            streamId,
            viewerSocketId: socket.id,
            sdp,
        });
    });

    // Relaying ICE candidate between broadcaster and viewer
    socket.on('stream:ice-candidate', ({ targetSocketId, candidate }) => {
        if (!targetSocketId || !candidate) return;
        io.to(targetSocketId).emit('stream:ice-candidate', {
            fromSocketId: socket.id,
            candidate,
        });
    });

    // ── LIVE COMMENTS ──────────────────────────────────────────────────────────
    socket.on('stream:comment', async (data) => {
        try {
            const { streamId, content, user } = data || {};
            if (!streamId || typeof content !== 'string' || !content.trim()) return;

            const state = getOrCreateStreamState(streamId);
            if (state.allowComments === false && String(state.hostUserId) !== userId) {
                socket.emit('stream:error', { message: 'Comments are disabled by the host.' });
                return;
            }

            const now = Date.now();
            const prevAt = lastCommentAt.get(socket.id) || 0;
            if (now - prevAt < 800) {
                socket.emit('stream:error', { message: 'You are commenting too fast. Please wait a moment.' });
                return;
            }
            lastCommentAt.set(socket.id, now);

            const cleanContent = content.trim().slice(0, MAX_COMMENT_LENGTH);

            // Check if user is muted in this stream
            try {
                const [mutes] = await pool.query(
                    'SELECT 1 FROM live_stream_mutes WHERE stream_id = ? AND user_id = ? AND muted_until > NOW()',
                    [streamId, userId]
                );
                if (mutes.length > 0) {
                    socket.emit('stream:error', { message: 'You have been muted in this stream.' });
                    return;
                }
            } catch (err) {
                logger.warn(`Mute check failed: ${err.message}`);
            }

            const commentId = 'cmt_' + now + '_' + crypto.randomBytes(4).toString('hex');
            const isHost = Boolean(state.hostUserId && String(state.hostUserId) === userId);
            const isModerator = state.moderatorUserIds.has(userId);
            const commentPayload = {
                id: commentId,
                streamId,
                userId,
                username: user?.username || 'User',
                name: user?.name || user?.username || 'User',
                avatar_url: user?.avatar_url || null,
                content: cleanContent,
                isHost,
                isGuest: Boolean(user?.isGuest && state.guestSockets.has(socket.id)),
                isModerator,
                timestamp: now
            };

            // Broadcast comment to everyone in stream
            io.to(`stream:${streamId}`).emit('stream:comment', commentPayload);

            // Persist to DB asynchronously
            try {
                await pool.query(
                    'INSERT INTO live_stream_comments (stream_id, user_id, content) VALUES (?, ?, ?)',
                    [streamId, userId, cleanContent]
                );
            } catch (dbErr) {
                logger.warn(`Failed to persist live stream comment: ${dbErr.message}`);
            }
        } catch (e) {
            logger.error(`stream:comment error: ${e.message}`);
        }
    });

    socket.on('stream:delete-comment', async ({ streamId, commentId }) => {
        if (!streamId || !commentId) return;
        if (!(await isHostOrModerator(streamId, userId))) {
            socket.emit('stream:error', { message: 'Only the host or moderators can delete comments.' });
            return;
        }
        const state = getOrCreateStreamState(streamId);
        if (state.pinnedComment && state.pinnedComment.id === commentId) {
            state.pinnedComment = null;
            io.to(`stream:${streamId}`).emit('stream:comment-unpinned', {});
        }
        io.to(`stream:${streamId}`).emit('stream:comment-deleted', { commentId });
    });

    socket.on('stream:pin-comment', async ({ streamId, comment }) => {
        if (!streamId || !comment) return;
        if (!(await isHostOrModerator(streamId, userId))) {
            socket.emit('stream:error', { message: 'Only the host or moderators can pin comments.' });
            return;
        }
        const state = getOrCreateStreamState(streamId);
        state.pinnedComment = comment;
        io.to(`stream:${streamId}`).emit('stream:comment-pinned', { comment });
    });

    socket.on('stream:unpin-comment', async ({ streamId }) => {
        if (!streamId) return;
        if (!(await isHostOrModerator(streamId, userId))) return;
        const state = getOrCreateStreamState(streamId);
        state.pinnedComment = null;
        io.to(`stream:${streamId}`).emit('stream:comment-unpinned', {});
    });

    socket.on('stream:toggle-comments', async ({ streamId, allowComments }) => {
        if (!streamId) return;
        if (!(await isHostOrModerator(streamId, userId))) return;
        const state = getOrCreateStreamState(streamId);
        state.allowComments = Boolean(allowComments);
        io.to(`stream:${streamId}`).emit('stream:comments-toggled', { allowComments: state.allowComments });
    });

    // ── LIKES & FLOATING HEARTS ────────────────────────────────────────────────
    socket.on('stream:like', ({ streamId, count }) => {
        if (!streamId) return;
        const state = getOrCreateStreamState(streamId);
        const increment = typeof count === 'number' && count > 0 ? Math.min(count, 50) : 1;
        state.likesCount += increment;

        io.to(`stream:${streamId}`).emit('stream:like', {
            likesCount: state.likesCount,
            userId,
            increment
        });
    });

    // ── GIFTS (Server-authoritative via POST /api/streams/:id/gift) ─────────────
    // Direct client socket 'stream:gift' emissions are intentionally disabled to prevent unpaid gifts.

    // ── MULTI-GUEST & CO-HOSTING ───────────────────────────────────────────────
    socket.on('stream:guest-request', async ({ streamId, user }) => {
        if (!streamId) return;
        const state = getOrCreateStreamState(streamId);
        if (state.allowGuestRequests === false) {
            socket.emit('stream:error', { message: 'Guest requests are currently disabled by the host.' });
            return;
        }
        try {
            await pool.query(
                `INSERT INTO live_stream_guests (stream_id, user_id, status, role)
                 VALUES (?, ?, 'pending', 'guest')
                 ON DUPLICATE KEY UPDATE status = 'pending', left_at = NULL`,
                [streamId, userId]
            );
        } catch (_) {}
        // Notify broadcaster only
        io.to(`stream:${streamId}:broadcaster`).emit('stream:guest-request', {
            guestSocketId: socket.id,
            guestUserId: userId,
            user: user || { username: 'Viewer' }
        });
    });

    socket.on('stream:guest-cancel', async ({ streamId }) => {
        if (!streamId) return;
        try {
            await pool.query(
                `UPDATE live_stream_guests SET status = 'left', left_at = NOW() WHERE stream_id = ? AND user_id = ?`,
                [streamId, userId]
            );
        } catch (_) {}
        io.to(`stream:${streamId}:broadcaster`).emit('stream:guest-cancelled', {
            guestSocketId: socket.id,
            guestUserId: userId,
        });
    });

    socket.on('stream:guest-accept', async ({ streamId, guestSocketId, guestUserId, user }) => {
        if (!streamId || !guestSocketId) return;
        if (!(await isHostOrModerator(streamId, userId))) {
            socket.emit('stream:error', { message: 'Only the host can accept guest requests.' });
            return;
        }
        const state = getOrCreateStreamState(streamId);
        state.guestSockets.add(guestSocketId);
        state.activeGuest = {
            socketId: guestSocketId,
            guestSocketId,
            userId: String(guestUserId || ''),
            username: user?.username || 'Guest',
            name: user?.name || user?.username || 'Guest',
            avatar_url: user?.avatar_url || null,
        };

        try {
            await pool.query(
                `UPDATE live_stream_guests SET status = 'accepted', joined_at = NOW() WHERE stream_id = ? AND user_id = ?`,
                [streamId, guestUserId]
            );
        } catch (_) {}

        const viewerSockets = Array.from(streamViewers.get(streamId) || []);

        // Notify the specific guest that their request was accepted
        io.to(guestSocketId).emit('stream:guest-accepted', {
            streamId,
            broadcasterSocketId: socket.id,
            viewerSocketIds: viewerSockets.filter(id => id !== guestSocketId),
        });

        // Announce to stream that a guest has joined
        io.to(`stream:${streamId}`).emit('stream:guest-status-change', {
            guestSocketId,
            guestUserId,
            user: state.activeGuest,
            status: 'active'
        });
    });

    socket.on('stream:guest-decline', async ({ streamId, guestSocketId, guestUserId }) => {
        if (!streamId || !guestSocketId) return;
        if (!(await isHostOrModerator(streamId, userId))) return;
        try {
            if (guestUserId) {
                await pool.query(
                    `UPDATE live_stream_guests SET status = 'declined' WHERE stream_id = ? AND user_id = ?`,
                    [streamId, guestUserId]
                );
            }
        } catch (_) {}
        io.to(guestSocketId).emit('stream:guest-declined', { streamId });
    });

    socket.on('stream:toggle-guests', async ({ streamId, allowGuestRequests }) => {
        if (!streamId) return;
        if (!(await isHostOrModerator(streamId, userId))) return;
        const state = getOrCreateStreamState(streamId);
        state.allowGuestRequests = Boolean(allowGuestRequests);
        io.to(`stream:${streamId}`).emit('stream:guests-toggled', { allowGuestRequests: state.allowGuestRequests });
    });

    // Guest relay for multi-guest WebRTC exchange
    socket.on('stream:guest-offer', ({ targetSocketId, streamId, sdp }) => {
        if (!targetSocketId || !sdp) return;
        io.to(targetSocketId).emit('stream:guest-offer', {
            fromSocketId: socket.id,
            fromUserId: userId,
            streamId,
            sdp
        });
    });

    socket.on('stream:guest-answer', ({ targetSocketId, streamId, sdp }) => {
        if (!targetSocketId || !sdp) return;
        io.to(targetSocketId).emit('stream:guest-answer', {
            fromSocketId: socket.id,
            streamId,
            sdp
        });
    });

    socket.on('stream:guest-ice', ({ targetSocketId, candidate }) => {
        if (!targetSocketId || !candidate) return;
        io.to(targetSocketId).emit('stream:guest-ice', {
            fromSocketId: socket.id,
            candidate
        });
    });

    socket.on('stream:guest-leave', async ({ streamId }) => {
        if (!streamId) return;
        const state = getOrCreateStreamState(streamId);
        state.guestSockets.delete(socket.id);
        if (state.activeGuest && state.activeGuest.guestSocketId === socket.id) {
            state.activeGuest = null;
        }
        try {
            await pool.query(
                `UPDATE live_stream_guests SET status = 'left', left_at = NOW() WHERE stream_id = ? AND user_id = ?`,
                [streamId, userId]
            );
        } catch (_) {}

        io.to(`stream:${streamId}`).emit('stream:guest-left', {
            guestSocketId: socket.id,
            guestUserId: userId
        });
    });

    socket.on('stream:guest-remove', async ({ streamId, guestSocketId, guestUserId }) => {
        if (!streamId || !guestSocketId) return;
        if (!(await isHostOrModerator(streamId, userId))) return;
        const state = getOrCreateStreamState(streamId);
        state.guestSockets.delete(guestSocketId);
        if (state.activeGuest && state.activeGuest.guestSocketId === guestSocketId) {
            state.activeGuest = null;
        }
        try {
            if (guestUserId) {
                await pool.query(
                    `UPDATE live_stream_guests SET status = 'removed', left_at = NOW() WHERE stream_id = ? AND user_id = ?`,
                    [streamId, guestUserId]
                );
            }
        } catch (_) {}

        io.to(guestSocketId).emit('stream:guest-removed', { streamId });
        io.to(`stream:${streamId}`).emit('stream:guest-left', {
            guestSocketId,
            guestUserId
        });
    });

    // ── MODERATION ─────────────────────────────────────────────────────────────
    socket.on('stream:mute-user', async ({ streamId, targetUserId, durationMinutes }) => {
        if (!streamId || !targetUserId) return;
        const mins = durationMinutes || 15;
        try {
            await pool.query(
                `INSERT INTO live_stream_mutes (stream_id, user_id, muted_until, muted_by)
                 VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), ?)
                 ON DUPLICATE KEY UPDATE muted_until = DATE_ADD(NOW(), INTERVAL ? MINUTE), muted_by = ?`,
                [streamId, targetUserId, mins, userId, mins, userId]
            );
        } catch (e) {
            logger.warn(`DB live stream mute failed: ${e.message}`);
        }
        io.to(`stream:${streamId}`).emit('stream:user-muted', { targetUserId, durationMinutes: mins });
    });

    // Viewer leaves stream
    const handleViewerLeave = async (streamId, socketId) => {
        if (!streamId) return;
        socket.leave(`stream:${streamId}`);
        socketStream.delete(socketId);

        const state = streamState.get(streamId);
        if (state) {
            state.guestSockets.delete(socketId);
            if (state.activeGuest && state.activeGuest.guestSocketId === socketId) {
                const leftGuestUserId = state.activeGuest.userId;
                state.activeGuest = null;
                io.to(`stream:${streamId}`).emit('stream:guest-left', {
                    guestSocketId: socketId,
                    guestUserId: leftGuestUserId,
                });
            }
        }

        if (streamViewers.has(streamId)) {
            const viewers = streamViewers.get(streamId);
            viewers.delete(socketId);
            const count = viewers.size;

            io.to(`stream:${streamId}:broadcaster`).emit('stream:viewer-left', {
                viewerSocketId: socketId,
                streamId,
                viewerCount: count,
            });

            io.to(`stream:${streamId}`).emit('stream:viewer-count', {
                streamId,
                viewerCount: count,
            });

            try {
                await pool.query('UPDATE live_streams SET viewer_count = ? WHERE stream_id = ?', [count, streamId]);
            } catch (e) {
                logger.warn(`Failed to update viewer count on leave:`, e.message);
            }
        }
    };

    socket.on('stream:viewer-leave', async ({ streamId }) => {
        await handleViewerLeave(streamId, socket.id);
    });

    // Broadcaster explicitly ends stream
    socket.on('stream:end', async ({ streamId }) => {
        if (!streamId) return;
        io.to(`stream:${streamId}`).emit('stream:ended', { streamId });
        io.emit('global:stream-ended', { streamId, streamerId: userId });

        streamViewers.delete(streamId);
        streamState.delete(streamId);
        socketStream.delete(socket.id);

        try {
            await pool.query('UPDATE live_streams SET status = "ended", ended_at = NOW(), viewer_count = 0 WHERE stream_id = ?', [streamId]);
        } catch (e) {
            logger.warn(`Failed to mark stream ended in DB:`, e.message);
        }
    });

    // Cleanup on disconnect
    socket.on('disconnect', async () => {
        lastCommentAt.delete(socket.id);
        const streamId = socketStream.get(socket.id);
        if (streamId) {
            await handleViewerLeave(streamId, socket.id);
        }
    });
};

module.exports = { handleStreamEvents };


