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
// battleId -> PK battle state
const activePkBattles = new Map();
// streamId -> battleId
const streamBattleMap = new Map();

const incrementPkScore = (io, streamId, coins) => {
    const battleId = streamBattleMap.get(streamId);
    if (!battleId) return;
    const battle = activePkBattles.get(battleId);
    if (!battle || battle.state !== 'ACTIVE') return;

    const add = Math.max(0, Number(coins) || 0);
    if (battle.hostA.streamId === streamId) {
        battle.hostA.score += add;
    } else if (battle.hostB.streamId === streamId) {
        battle.hostB.score += add;
    } else {
        return;
    }

    const payload = {
        battleId: battle.battleId,
        state: battle.state,
        hostA: battle.hostA,
        hostB: battle.hostB,
        remainingSeconds: battle.remainingSeconds,
        winner: battle.winner,
    };
    io.to(`stream:${battle.hostA.streamId}`).emit('stream:pk-update', payload);
    io.to(`stream:${battle.hostB.streamId}`).emit('stream:pk-update', payload);
};

const LIVE_INDICATOR_GRACE_SECONDS = Math.max(5, Math.min(120, Number(process.env.LIVE_INDICATOR_GRACE_SECONDS) || 15));
const STALE_STREAM_HEARTBEAT_SECONDS = Math.max(60, Number(process.env.STALE_STREAM_HEARTBEAT_SECONDS) || 180);

// In-flight termination deduplication
const terminatedStreamEvents = new Map();

const invalidateLiveCache = async () => {
    try {
        const redisService = require('../services/redis.service');
        if (redisService && typeof redisService.del === 'function') {
            await redisService.del('live:active_streams').catch(() => {});
            await redisService.del('live:active_users').catch(() => {});
        }
    } catch (_) {}
};

const buildEndedPayload = async (streamId, extra = {}) => {
    let row = null;
    try {
        const [rows] = await pool.query(
            `SELECT s.stream_id, s.streamer_id, s.title, s.started_at, s.ended_at, s.peak_viewers, s.viewer_count,
                    u.username, u.name, u.avatar_url
             FROM live_streams s
             JOIN users u ON s.streamer_id = u.user_id
             WHERE s.stream_id = ? LIMIT 1`,
            [streamId]
        );
        row = rows[0] || null;
    } catch (_) {}

    const startedMs = row?.started_at ? new Date(row.started_at).getTime() : Date.now();
    const endedMs = row?.ended_at ? new Date(row.ended_at).getTime() : Date.now();
    const durationSeconds = Math.max(0, Math.floor((endedMs - startedMs) / 1000));
    const state = streamState.get(streamId);

    const existingEventId = terminatedStreamEvents.get(streamId);
    const eventId = existingEventId || `term_${streamId}_${endedMs}`;
    terminatedStreamEvents.set(streamId, eventId);
    if (terminatedStreamEvents.size > 500) {
        const firstKey = terminatedStreamEvents.keys().next().value;
        if (firstKey) terminatedStreamEvents.delete(firstKey);
    }

    return {
        streamId,
        eventId,
        status: 'ended',
        endedAt: new Date(endedMs).toISOString(),
        indicatorExpiresAt: new Date(endedMs + LIVE_INDICATOR_GRACE_SECONDS * 1000).toISOString(),
        durationSeconds,
        reason: extra.reason || 'host_ended',
        host: row ? {
            userId: String(row.streamer_id),
            username: row.username,
            name: row.name || row.username,
            avatar_url: row.avatar_url || null,
        } : null,
        summary: {
            durationSeconds,
            peakViewers: Math.max(Number(row?.peak_viewers) || 0, Number(row?.viewer_count) || 0),
            totalLikes: state?.likesCount || 0,
        },
    };
};

/**
 * Authoritatively terminate a LIVE stream: persist ENDED status, emit idempotent
 * `stream:ended` to viewers and `global:stream-ended` to discovery/Stories, and clean up memory/Redis.
 */
const terminateStream = async (io, streamId, actorUserId = null, reason = 'host_ended') => {
    if (!streamId) return null;

    // Verify ownership if actorUserId provided
    if (actorUserId) {
        try {
            const [rows] = await pool.query('SELECT streamer_id, status FROM live_streams WHERE stream_id = ? LIMIT 1', [streamId]);
            if (rows.length > 0 && String(rows[0].streamer_id) !== String(actorUserId)) {
                return null;
            }
        } catch (_) {}
    }

    try {
        await pool.query(
            `UPDATE live_streams
             SET status = 'ended',
                 ended_at = COALESCE(ended_at, NOW()),
                 viewer_count = 0,
                 indicator_expires_at = COALESCE(indicator_expires_at, DATE_ADD(NOW(), INTERVAL ? SECOND))
             WHERE stream_id = ?`,
            [LIVE_INDICATOR_GRACE_SECONDS, streamId]
        );
    } catch (e) {
        logger.warn(`Failed to mark stream ended in DB for ${streamId}:`, e.message);
    }

    const payload = await buildEndedPayload(streamId, { reason });

    // Cancel any active PK battle involving this stream
    const battleId = streamBattleMap.get(streamId);
    if (battleId && activePkBattles.has(battleId)) {
        const battle = activePkBattles.get(battleId);
        if (battle.timer) clearInterval(battle.timer);
        battle.state = 'CANCELLED';
        if (io) {
            const cancelPayload = {
                battleId: battle.battleId,
                state: 'CANCELLED',
                hostA: battle.hostA,
                hostB: battle.hostB,
                remainingSeconds: 0,
                winner: null,
            };
            io.to(`stream:${battle.hostA.streamId}`).emit('stream:pk-update', cancelPayload);
            io.to(`stream:${battle.hostB.streamId}`).emit('stream:pk-update', cancelPayload);
        }
        streamBattleMap.delete(battle.hostA.streamId);
        streamBattleMap.delete(battle.hostB.streamId);
        activePkBattles.delete(battleId);
    }

    streamViewers.delete(streamId);
    streamState.delete(streamId);
    await invalidateLiveCache();

    if (io) {
        io.to(`stream:${streamId}`).emit('stream:ended', payload);
        io.emit('global:stream-ended', {
            streamId,
            streamerId: payload.host?.userId || actorUserId || null,
            endedAt: payload.endedAt,
            indicatorExpiresAt: payload.indicatorExpiresAt,
            reason,
        });
    }

    return payload;
};

let reaperStarted = false;
const startStaleStreamReaper = (io) => {
    if (reaperStarted) return;
    reaperStarted = true;

    const timer = setInterval(async () => {
        try {
            const [stale] = await pool.query(
                `SELECT stream_id, streamer_id
                 FROM live_streams
                 WHERE status = 'live'
                   AND COALESCE(last_heartbeat_at, started_at) < DATE_SUB(NOW(), INTERVAL ? SECOND)
                 LIMIT 20`,
                [STALE_STREAM_HEARTBEAT_SECONDS]
            );
            for (const row of stale) {
                const state = streamState.get(row.stream_id);
                const hostSocketAlive = state?.hostSocketId && io?.sockets?.sockets?.has(state.hostSocketId);
                if (!hostSocketAlive) {
                    logger.info(`[LiveStream] Reaping stale stream ${row.stream_id}`);
                    await terminateStream(io, row.stream_id, null, 'expired');
                }
            }

            // Clear expired indicator_expires_at markers (grace period complete)
            await pool.query(
                `UPDATE live_streams
                 SET indicator_expires_at = NULL
                 WHERE status != 'live' AND indicator_expires_at IS NOT NULL AND indicator_expires_at <= NOW()`
            ).catch(() => {});
        } catch (err) {
            logger.warn('[LiveStream] Stale stream reaper error:', err.message);
        }
    }, 60_000);
    if (timer.unref) timer.unref();
};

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
    startStaleStreamReaper(io);

    // Broadcaster announces they are live and ready for viewers
    socket.on('stream:broadcaster-join', async ({ streamId, streamerInfo }) => {
        if (!streamId) return;
        socket.join(`stream:${streamId}`);
        socket.join(`stream:${streamId}:broadcaster`);
        socketStream.set(socket.id, streamId);
        const state = getOrCreateStreamState(streamId);
        const wasReconnecting = state.hostUserId === userId && state.hostDisconnectedAt;
        state.hostUserId = userId;
        state.hostSocketId = socket.id;
        state.hostDisconnectedAt = null;

        try {
            await pool.query('UPDATE live_streams SET last_heartbeat_at = NOW() WHERE stream_id = ? AND status = "live"', [streamId]);
        } catch (_) {}

        if (wasReconnecting) {
            io.to(`stream:${streamId}`).emit('stream:host-reconnected', { streamId });
        }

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

    // Broadcaster heartbeat to prevent stale-stream reaping while active
    socket.on('stream:heartbeat', async ({ streamId }) => {
        if (!streamId) return;
        const state = streamState.get(streamId);
        if (state && String(state.hostUserId) === userId) {
            state.hostDisconnectedAt = null;
            state.hostSocketId = socket.id;
        }
        try {
            await pool.query(
                'UPDATE live_streams SET last_heartbeat_at = NOW() WHERE stream_id = ? AND streamer_id = ? AND status = "live"',
                [streamId, userId]
            );
        } catch (_) {}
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
            if (rows.length === 0 || rows[0].status !== 'live') {
                const endedPayload = await buildEndedPayload(streamId, { reason: 'already_ended' });
                socket.emit('stream:ended', endedPayload);
                return;
            }
            const s = rows[0];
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

        // Update viewer count & peak_viewers in DB
        try {
            await pool.query(
                'UPDATE live_streams SET viewer_count = ?, peak_viewers = GREATEST(COALESCE(peak_viewers, 0), ?) WHERE stream_id = ?',
                [currentViewerCount, currentViewerCount, streamId]
            );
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

    // ── PK BATTLES ─────────────────────────────────────────────────────────────
    socket.on('stream:pk-invite', async ({ fromStreamId, targetStreamId, fromUsername, durationSeconds = 180 }) => {
        if (!fromStreamId || !targetStreamId || fromStreamId === targetStreamId) return;
        if (!(await isHostOrModerator(fromStreamId, userId))) return;

        const battleId = 'pk_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
        const duration = Math.min(600, Math.max(30, Number(durationSeconds) || 180));

        io.to(`stream:${targetStreamId}:broadcaster`).emit('stream:pk-invited', {
            battleId,
            fromStreamId,
            fromUserId: userId,
            fromUsername: fromUsername || 'Host',
            targetStreamId,
            durationSeconds: duration,
        });
    });

    socket.on('stream:pk-accept', async ({ battleId, fromStreamId, targetStreamId, hostAUsername, hostBUsername, durationSeconds = 180 }) => {
        if (!battleId || !fromStreamId || !targetStreamId) return;
        if (!(await isHostOrModerator(targetStreamId, userId))) return;

        const duration = Math.min(600, Math.max(30, Number(durationSeconds) || 180));
        const battle = {
            battleId,
            state: 'ACTIVE',
            hostA: { streamId: fromStreamId, userId: '', username: hostAUsername || 'Host A', score: 0 },
            hostB: { streamId: targetStreamId, userId, username: hostBUsername || 'Host B', score: 0 },
            remainingSeconds: duration,
            winner: null,
            timer: null,
        };

        activePkBattles.set(battleId, battle);
        streamBattleMap.set(fromStreamId, battleId);
        streamBattleMap.set(targetStreamId, battleId);

        const emitState = () => {
            const payload = {
                battleId: battle.battleId,
                state: battle.state,
                hostA: battle.hostA,
                hostB: battle.hostB,
                remainingSeconds: battle.remainingSeconds,
                winner: battle.winner,
            };
            io.to(`stream:${fromStreamId}`).emit('stream:pk-update', payload);
            io.to(`stream:${targetStreamId}`).emit('stream:pk-update', payload);
        };

        emitState();

        battle.timer = setInterval(() => {
            if (!activePkBattles.has(battleId)) {
                clearInterval(battle.timer);
                return;
            }
            battle.remainingSeconds -= 1;
            if (battle.remainingSeconds <= 0) {
                clearInterval(battle.timer);
                battle.remainingSeconds = 0;
                battle.state = 'COMPLETED';
                if (battle.hostA.score > battle.hostB.score) battle.winner = 'hostA';
                else if (battle.hostB.score > battle.hostA.score) battle.winner = 'hostB';
                else battle.winner = 'draw';
                emitState();
                streamBattleMap.delete(fromStreamId);
                streamBattleMap.delete(targetStreamId);
                activePkBattles.delete(battleId);
            } else {
                emitState();
            }
        }, 1000);
    });

    socket.on('stream:pk-cancel', async ({ battleId, streamId }) => {
        if (!battleId) return;
        const battle = activePkBattles.get(battleId);
        if (!battle) return;
        if (streamId && !(await isHostOrModerator(streamId, userId))) return;

        if (battle.timer) clearInterval(battle.timer);
        battle.state = 'CANCELLED';
        const payload = {
            battleId: battle.battleId,
            state: 'CANCELLED',
            hostA: battle.hostA,
            hostB: battle.hostB,
            remainingSeconds: 0,
            winner: null,
        };
        io.to(`stream:${battle.hostA.streamId}`).emit('stream:pk-update', payload);
        io.to(`stream:${battle.hostB.streamId}`).emit('stream:pk-update', payload);
        streamBattleMap.delete(battle.hostA.streamId);
        streamBattleMap.delete(battle.hostB.streamId);
        activePkBattles.delete(battleId);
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
        socketStream.delete(socket.id);
        await terminateStream(io, streamId, userId, 'host_ended');
    });

    // Cleanup on disconnect
    socket.on('disconnect', async () => {
        lastCommentAt.delete(socket.id);
        const streamId = socketStream.get(socket.id);
        if (streamId) {
            const state = streamState.get(streamId);
            if (state && state.hostSocketId === socket.id) {
                state.hostDisconnectedAt = Date.now();
                socketStream.delete(socket.id);
                io.to(`stream:${streamId}`).emit('stream:host-reconnecting', { streamId });
            } else {
                await handleViewerLeave(streamId, socket.id);
            }
        }
    });
};

module.exports = {
    handleStreamEvents,
    incrementPkScore,
    terminateStream,
    buildEndedPayload,
    LIVE_INDICATOR_GRACE_SECONDS,
};


