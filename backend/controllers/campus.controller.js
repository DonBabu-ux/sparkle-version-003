const pool = require('../config/database');
const QRCode = require('qrcode');
const { getIO } = require('../socket');
const PollEngagementService = require('../services/poll-engagement.service');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const { clampPage, clampLimit, clampOffset } = require('../utils/pagination');

/**
 * Answer a 500 without echoing internals to the client.
 *
 * All 25 handlers here returned the raw driver message
 * (`{ error: error.message }`), and this controller logged nothing at
 * all — there was not one logger call in the file — so every failure
 * both leaked the SQL fragment, table or column name, or DSN to the
 * caller and left no trace in the logs to diagnose it from.
 *
 * Logs the error object rather than `.message` so the stack trace
 * survives and pins the call site.
 */
const serverError = (res, err, context) => {
    logger.error(`[campus]${context ? ' ' + context : ''} failed:`, err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
};

const getSafeAvatarUrl = (url) => {
    if (!url) return '/uploads/avatars/no-profile.png';
    if (url.startsWith('http')) return url;
    return url.startsWith('/') ? url : `/${url}`;
};






const getPolls = async (req, res) => {
    try {
        const affiliation = req.query.affiliation || req.query.campus;
        const currentUserId = req.user?.user_id || req.user?.userId || null;
        const filter = req.query.filter || 'for_you'; // 'for_you', 'trending', 'friends', 'new'
        const limit = clampLimit(req.query.limit, { max: 50, fallback: 20 });
        const offset = clampOffset(req.query.offset);
        // creator=me returns the caller's own polls regardless of what the
        // browse feed happens to contain. A creator's own polls must never be
        // dependent on landing on the right page of somebody else's feed.
        const creatorMe = req.query.creator === 'me';
        // Resolved view. creator=me wins over whatever feed was asked for, so
        // the shared LIMIT block at the bottom must see 'creator_me' and not
        // 'for_you' — otherwise a for_you custom LIMIT fires alongside this
        // branch's own and emits two LIMIT clauses.
        const view = creatorMe ? 'creator_me' : filter;
        
        let query = `
            SELECT p.*, u.username, u.name as creator_name, u.avatar_url as creator_avatar,
                   (p.expires_at IS NOT NULL AND p.expires_at < NOW()) as is_expired,
                   (p.expires_at IS NOT NULL AND p.expires_at > NOW() AND p.expires_at < DATE_ADD(NOW(), INTERVAL 6 HOUR)) as is_ending_soon,
                   (SELECT option_id FROM poll_votes WHERE poll_id = p.poll_id AND user_id = ?) as user_voted_option
            FROM polls p 
            JOIN users u ON p.creator_id = u.user_id
            WHERE 1=1
              AND p.deleted_at IS NULL
        `;
        
        const params = [currentUserId];
        if (affiliation && affiliation !== 'all') {
            query += ' AND p.campus = ?';
            params.push(affiliation);
        }

        if (creatorMe && currentUserId) {
            query += ' AND p.creator_id = ?';
            params.push(currentUserId);
            query += ' ORDER BY p.created_at DESC';
            // LIMIT is applied by the shared block below, which keys off `view`
            // so it sees 'creator_me' and appends exactly one LIMIT.
        } else if (filter === 'friends' && currentUserId) {
            query += ' AND p.creator_id IN (SELECT following_id FROM follows WHERE follower_id = ?)';
            params.push(currentUserId);
            query += ' ORDER BY p.created_at DESC';
        } else if (filter === 'trending') {
            // Trending: Primary sort by score, secondary by recent
            query += ' ORDER BY p.engagement_score DESC, p.created_at DESC';
        } else if (filter === 'ending_soon') {
            query += ' AND p.expires_at > NOW()';
            query += ' ORDER BY p.expires_at ASC';
        } else if (filter === 'for_you') {
            query += ' AND (p.expires_at IS NULL OR p.expires_at > NOW())';
            query += ' ORDER BY p.engagement_score DESC, p.created_at DESC';
            // Large candidate pool for personalization
            const candidateLimit = offset === 0 ? 100 : 50; 
            query += ` LIMIT ${candidateLimit} OFFSET ${offset}`;
        } else {
            // 'new' / recent
            query += ' ORDER BY p.created_at DESC';
        }

        // Apply SQL limit if not for_you (for_you has custom limit above)
        if (view !== 'for_you') {
            query += ` LIMIT ${limit} OFFSET ${offset}`;
        }

        const [polls] = await pool.query(query, params);
        
        // 1. Calculate AI-Ranked Personalized Scores (Only for For You)
        let rankedPolls = polls;
        if (filter === 'for_you') {
            rankedPolls = await PollEngagementService.calculateBatchDiscoveryScores(polls, currentUserId);
            // Sort by personalized discovery score
            rankedPolls.sort((a, b) => (b.discovery_score || 0) - (a.discovery_score || 0));
            // Slice to requested limit
            rankedPolls = rankedPolls.slice(0, limit);
        }

        // 2. Batch Fetch Options (cards render live bars) + Social Context
        if (rankedPolls.length > 0) {
            const pollIds = rankedPolls.map(p => p.poll_id);

            const [optRows] = await pool.query(
                'SELECT option_id, poll_id, option_text, vote_count, option_order FROM poll_options WHERE poll_id IN (?) ORDER BY option_order ASC',
                [pollIds]
            );
            const optMap = optRows.reduce((acc, o) => {
                (acc[o.poll_id] = acc[o.poll_id] || []).push(o);
                return acc;
            }, {});
            rankedPolls.forEach(poll => { poll.options = optMap[poll.poll_id] || []; });

            if (currentUserId) {
                const [friendsVoted] = await pool.query(`
                    SELECT v.poll_id, u.avatar_url, u.username 
                    FROM poll_votes v
                    JOIN users u ON v.user_id = u.user_id
                    JOIN follows f ON f.following_id = u.user_id
                    JOIN polls p ON p.poll_id = v.poll_id
                    WHERE v.poll_id IN (?) AND f.follower_id = ? AND p.is_anonymous = 0
                `, [pollIds, currentUserId]);

                // Group by poll_id
                const friendsMap = friendsVoted.reduce((acc, f) => {
                    if (!acc[f.poll_id]) acc[f.poll_id] = [];
                    if (acc[f.poll_id].length < 3) {
                        acc[f.poll_id].push({ ...f, avatar_url: getSafeAvatarUrl(f.avatar_url) });
                    }
                    return acc;
                }, {});

                rankedPolls.forEach(poll => {
                    // Anonymous polls must not expose the creator anywhere.
                    if (poll.is_anonymous) {
                        poll.username = null;
                        poll.creator_name = null;
                        poll.creator_avatar = null;
                        poll.friends_participating = [];
                    } else {
                        poll.creator_avatar = getSafeAvatarUrl(poll.creator_avatar);
                        poll.friends_participating = friendsMap[poll.poll_id] || [];
                    }
                });
            } else {
                rankedPolls.forEach(poll => {
                    if (poll.is_anonymous) {
                        poll.username = null;
                        poll.creator_name = null;
                        poll.creator_avatar = null;
                    } else {
                        poll.creator_avatar = getSafeAvatarUrl(poll.creator_avatar);
                    }
                    poll.friends_participating = [];
                });
            }
        }

        res.json({ 
            polls: rankedPolls, 
            hasMore: filter === 'for_you' ? polls.length > limit : polls.length >= limit 
        });
    } catch (error) {
        serverError(res, error);
    }
};

const getEvents = async (req, res) => {
  try {
    const affiliation = req.query.affiliation || req.query.campus;
    // filter=managed scopes to the caller's own events. It was requested by the
    // Events admin screen and silently ignored — `filter` was never read — so
    // that screen listed every public event on the platform and offered Pause
    // and Delete buttons against strangers' events.
    const managedOnly = req.query.filter === 'managed';
    let query = 'SELECT e.*, u.username FROM campus_events e JOIN users u ON e.creator_id = u.user_id WHERE 1=1';
    const params = [];
    if (affiliation && affiliation !== 'all') {
      query += ' AND e.campus = ?';
      params.push(affiliation);
    }
    if (managedOnly) {
      query += ' AND e.creator_id = ?';
      params.push(req.user?.userId || req.user?.user_id);
    }
    const [events] = await pool.query(query + ' ORDER BY e.start_time ASC', params);
    res.json(events);
  } catch (error) {
    serverError(res, error);
  }
};

// Helper for media - prioritizes internal uploads, fallbacks for broken external
const getSafeMediaUrl = (url) => {
    if (!url) return null;
    if (url.startsWith('/uploads/')) return url;
    if (url.includes('fbcdn.net') || url.includes('fbsbx.com')) {
        return '/uploads/defaults/no-image.png';
    }
    return url;
};

const VALID_LIVE_VISIBILITIES = ['everyone', 'followers', 'nobody'];

const canViewLiveStream = async (streamRow, viewerId) => {
    if (!streamRow) return false;
    const hostId = String(streamRow.streamer_id);
    if (viewerId && String(viewerId) === hostId) return true;

    const visibility = VALID_LIVE_VISIBILITIES.includes(streamRow.visibility)
        ? streamRow.visibility
        : 'everyone';

    if (viewerId) {
        try {
            const [blocks] = await pool.query(
                'SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1',
                [hostId, viewerId, viewerId, hostId]
            );
            if (blocks.length > 0) return false;
        } catch (_) {}
    }

    if (visibility === 'nobody') return false;
    if (visibility === 'followers') {
        if (!viewerId) return false;
        try {
            const [follows] = await pool.query(
                'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ? LIMIT 1',
                [viewerId, hostId]
            );
            return follows.length > 0;
        } catch (_) {
            return false;
        }
    }
    return true;
};

const filterVisibleStreams = async (rows, viewerId) => {
    if (!rows || rows.length === 0) return [];
    const results = [];
    for (const s of rows) {
        if (await canViewLiveStream(s, viewerId)) {
            results.push(s);
        }
    }
    return results;
};

const getStreams = async (req, res) => {
    try {
        const affiliation = req.query.affiliation || req.query.campus;
        const viewerId = req.user?.user_id || req.user?.userId || null;
        let query = 'SELECT s.*, u.username, u.name, u.avatar_url FROM live_streams s JOIN users u ON s.streamer_id = u.user_id WHERE s.status = "live"';
        const params = [];
        if (affiliation && affiliation !== 'all') {
            query += ' AND s.campus = ?';
            params.push(affiliation);
        }
        const [streams] = await pool.query(query + ' ORDER BY s.viewer_count DESC', params);
        const visible = await filterVisibleStreams(streams, viewerId);

        const sanitizedStreams = visible.map(s => ({
            ...s,
            id: s.stream_id,
            avatar_url: getSafeAvatarUrl(s.avatar_url),
            thumbnail_url: getSafeMediaUrl(s.thumbnail_url)
        }));

        res.json(sanitizedStreams);
    } catch (error) {
        serverError(res, error);
    }
};

const createEvent = async (req, res) => {
    try {
        const { title, description, event_type, location, campus, start_time, end_time, is_public, max_attendees, requirements } = req.body;
        const creator_id = req.user.user_id || req.user.userId;
        const event_id = require('crypto').randomUUID();

        await pool.query(
            'INSERT INTO campus_events (event_id, creator_id, title, description, event_type, location, campus, start_time, end_time, is_public, max_attendees, requirements) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [event_id, creator_id, title, description, event_type, location, campus, start_time, end_time, is_public ? 1 : 0, max_attendees || 0, requirements || '']
        );

        res.status(201).json({ message: 'Event created', event_id });
    } catch (error) {
        serverError(res, error);
    }
};

const rsvpEvent = async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body; // status: 'pending' or 'not_going'
        const user_id = req.user.user_id || req.user.userId;
        const rsvp_id = require('crypto').randomUUID();

        // Check if event is full before reserving if max_attendees > 0
        if (status === 'pending') {
            const [events] = await pool.query('SELECT total_rsvps, max_attendees FROM campus_events WHERE event_id = ?', [id]);
            if (events.length > 0 && events[0].max_attendees > 0 && events[0].total_rsvps >= events[0].max_attendees) {
                return res.status(400).json({ error: 'Event is fully booked' });
            }
        }

        if (status === 'not_going') {
            await pool.query('DELETE FROM event_rsvps WHERE user_id = ? AND event_id = ?', [user_id, id]);
        } else {
            // New RSVPs start as 'pending'
            await pool.query(
                'INSERT INTO event_rsvps (rsvp_id, event_id, user_id, event_type, status) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE status = VALUES(status)',
                [rsvp_id, id, user_id, 'campus_event', status]
            );
        }

        // Update total_rsvps cache on the event (Only counting accepted/confirmed if necessary, but here we count all 'pending' + 'accepted')
        await pool.query(`
            UPDATE campus_events 
            SET total_rsvps = (SELECT COUNT(*) FROM event_rsvps WHERE event_id = ? AND status IN ('pending', 'accepted', 'going'))
            WHERE event_id = ?
        `, [id, id]);

        // Real-time Live Update broadcast
        try {
            const io = getIO();
            io.emit('event_updated', { eventId: id });
        } catch(ioErr) {
            logger.debug('socket emit event_updated failed (RSVP update)', ioErr?.message || ioErr);
        }

        res.json({ message: 'RSVP updated' });
    } catch (error) {
        serverError(res, error);
    }
};

const approveRSVP = async (req, res) => {
    try {
        const { eventId, userId, status } = req.body; // status: 'accepted' or 'rejected'
        const currentUserId = req.user.user_id || req.user.userId;

        const [event] = await pool.query('SELECT creator_id FROM campus_events WHERE event_id = ?', [eventId]);
        if (event.length === 0) return res.status(404).json({ error: 'Event not found' });
        if (event[0].creator_id !== currentUserId) return res.status(403).json({ error: 'Only event creator can approve RSVPs' });

        await pool.query('UPDATE event_rsvps SET status = ? WHERE event_id = ? AND user_id = ?', [status, eventId, userId]);

        // Notify user via Socket
        try {
            const io = getIO();
            io.to(`user:${userId}`).emit('event_rsvp_status', { eventId, status });
            io.emit('event_updated', { eventId }); // Update live stats for everyone
        } catch (e) {
            logger.debug(`socket emit event_rsvp_status failed for user ${userId}`, e?.message || e);
        }

        res.json({ status: 'success', message: `RSVP ${status}` });
    } catch (err) {
        serverError(res, err);
    }
};

const generateEventQR = async (req, res) => {
    try {
        const userId = req.user.user_id || req.user.userId;
        const eventId = req.params.id;

        const data = JSON.stringify({ userId, eventId });
        const qr = await QRCode.toDataURL(data);
        
        // Return a simple HTML view or JSON with QR base64
        res.json({ status: 'success', qr });
    } catch(err) {
        serverError(res, err);
    }
};

const checkInEvent = async (req, res) => {
    try {
        const { userId, eventId } = req.body;
        const currentUserId = req.user.user_id || req.user.userId;
        const userRole = req.user.user_role || req.user.userType;

        // Verify that the person checking in is an admin or the event creator
        const [event] = await pool.query('SELECT creator_id FROM campus_events WHERE event_id = ?', [eventId]);
        if (event.length === 0) return res.status(404).json({ error: 'Event not found' });

        if (userRole !== 'admin' && event[0].creator_id !== currentUserId) {
            return res.status(403).json({ error: 'Unauthorized to check-in attendees' });
        }

        // ONLY ACCEPTED users can attend
        const [rsvp] = await pool.query("SELECT status FROM event_rsvps WHERE user_id=? AND event_id=?", [userId, eventId]);
        if (rsvp.length === 0 || rsvp[0].status !== 'accepted') {
            return res.status(400).json({ error: 'Access denied: Entry only for accepted RSVPs' });
        }

        const [result] = await pool.query(
            "UPDATE event_rsvps SET status='attended' WHERE user_id=? AND event_id=?",
            [userId, eventId]
        );

        // Send real-time check-in notification to the dashboard
        try {
            const io = getIO();
            io.emit('event_update', { eventId, type: 'checkin', userId });
        } catch (e) {
            logger.debug(`socket emit event_update checkin failed for event ${eventId}`, e?.message || e);
        }

        res.json({ status: 'success', message: 'Check-in successful' });
    } catch (err) {
        serverError(res, err);
    }
};

const deleteEvent = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.user_id || req.user.userId;
        const userRole = req.user.user_role || req.user.userType;

        const [event] = await pool.query('SELECT creator_id FROM campus_events WHERE event_id = ?', [id]);
        if (event.length === 0) return res.status(404).json({ error: 'Event not found' });

        if (userRole !== 'admin' && event[0].creator_id !== userId) {
            return res.status(403).json({ error: 'Unauthorized to delete this event' });
        }

        await pool.query('DELETE FROM campus_events WHERE event_id = ?', [id]);
        res.json({ status: 'success', message: 'Event deleted' });
    } catch (err) {
        serverError(res, err);
    }
};

const updateEventStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { is_public } = req.body;
        const userId = req.user.user_id || req.user.userId;
        const userRole = req.user.user_role || req.user.userType;

        const [event] = await pool.query('SELECT creator_id FROM campus_events WHERE event_id = ?', [id]);
        if (event.length === 0) return res.status(404).json({ error: 'Event not found' });

        if (userRole !== 'admin' && event[0].creator_id !== userId) {
            return res.status(403).json({ error: 'Unauthorized to update this event' });
        }

        await pool.query('UPDATE campus_events SET is_public = ? WHERE event_id = ?', [is_public ? 1 : 0, id]);
        res.json({ status: 'success', message: 'Event status updated' });
    } catch (err) {
        serverError(res, err);
    }
};

const createPoll = async (req, res) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const { question, options, campus, category, is_anonymous, expires_in, allow_invites } = req.body;
        const creator_id = req.user.user_id || req.user.userId;

        // 0. VALIDATION
        const q = typeof question === 'string' ? question.trim() : '';
        if (q.length < 3 || q.length > 255) {
            await connection.rollback();
            return res.status(400).json({ error: 'Question must be 3-255 characters.' });
        }
        if (!Array.isArray(options)) {
            await connection.rollback();
            return res.status(400).json({ error: 'Options must be an array.' });
        }
        const cleanOptions = [...new Set(options.map(o => (typeof o === 'string' ? o.trim() : '')).filter(o => o.length > 0))];
        if (cleanOptions.length < 2 || cleanOptions.length > 5) {
            await connection.rollback();
            return res.status(400).json({ error: 'Polls need 2-5 unique options.' });
        }
        if (cleanOptions.some(o => o.length > 255)) {
            await connection.rollback();
            return res.status(400).json({ error: 'Each option must be 255 characters or less.' });
        }

        // 1. ANTI-SPAM: Daily Limit (5 polls per day)
        const [dailyPolls] = await connection.query(`
            SELECT COUNT(*) as count FROM polls 
            WHERE creator_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 DAY)
        `, [creator_id]);

        if (dailyPolls[0].count >= 5) {
            await connection.rollback();
            return res.status(429).json({ error: 'Daily poll limit reached (5/day). Try again tomorrow!' });
        }

        const poll_id = uuidv4();

        // Handle Expiry Logic
        let expires_at = null;
        if (expires_in) {
            const now = new Date();
            if (expires_in === '30m') now.setMinutes(now.getMinutes() + 30);
            else if (expires_in === '1h') now.setHours(now.getHours() + 1);
            else if (expires_in === '6h') now.setHours(now.getHours() + 6);
            else if (expires_in === '12h') now.setHours(now.getHours() + 12);
            else if (expires_in === '24h') now.setHours(now.getHours() + 24);
            else if (expires_in === '3d') now.setDate(now.getDate() + 3);
            else if (expires_in === '7d') now.setDate(now.getDate() + 7);
            else {
                const parsed = new Date(expires_in);
                if (!isNaN(parsed.getTime()) && parsed > now) expires_at = parsed;
                else expires_at = new Date(now.getTime() + 24 * 60 * 60 * 1000); // safe fallback
            }

            if (!expires_at) expires_at = now;
        }

        await connection.query(
            'INSERT INTO polls (poll_id, creator_id, question, campus, category, is_anonymous, expires_at, allow_invites) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [poll_id, creator_id, q, campus || req.user.campus, category || 'General', is_anonymous ? 1 : 0, expires_at, allow_invites !== false ? 1 : 0]
        );

        for (let i = 0; i < cleanOptions.length; i++) {
            const option_id = uuidv4();
            await connection.query(
                'INSERT INTO poll_options (option_id, poll_id, option_text, option_order) VALUES (?, ?, ?, ?)',
                [option_id, poll_id, cleanOptions[i], i]
            );
        }

        await connection.commit();
        
        // Trigger Smart Notification Workflow
        PollEngagementService.processPollNotifications(poll_id, creator_id).catch(() => {});

        res.status(201).json({ message: 'Poll created', poll_id });
    } catch (error) {
        await connection.rollback();
        serverError(res, error);
    } finally {
        connection.release();
    }
};

const votePoll = async (req, res) => {
    let connection;
    try {
        const { id } = req.params;
        const { option_id } = req.body;
        const user_id = req.user.user_id || req.user.userId;
        const vote_id = uuidv4();

        connection = await pool.getConnection();
        await connection.beginTransaction();

        // 1. Check Expiry & Participation Data
        const [pollCheck] = await connection.query('SELECT expires_at, total_votes FROM polls WHERE poll_id = ?', [id]);
        if (pollCheck.length === 0) {
            await connection.rollback();
            return res.status(404).json({ error: 'Poll not found' });
        }

        const pollExpired = pollCheck[0].expires_at && new Date(pollCheck[0].expires_at) < new Date();
        if (pollExpired) {
            // Keep the stale flag in sync so every consumer sees the Ended state.
            connection.query('UPDATE polls SET is_expired = 1 WHERE poll_id = ?', [id]).catch(() => {});
            await connection.rollback();
            return res.status(400).json({ error: 'This poll has ended and is no longer accepting votes.' });
        }

        // 2. Check if already voted
        const [existing] = await connection.query(
            'SELECT vote_id FROM poll_votes WHERE poll_id = ? AND user_id = ?',
            [id, user_id]
        );

        if (existing.length > 0) {
            await connection.rollback();
            return res.status(400).json({ error: 'You have already voted on this poll' });
        }

        // 2b. The chosen option must belong to THIS poll (blocks cross-poll count corruption)
        const [optCheck] = await connection.query(
            'SELECT option_id FROM poll_options WHERE option_id = ? AND poll_id = ?',
            [option_id, id]
        );
        if (optCheck.length === 0) {
            await connection.rollback();
            return res.status(400).json({ error: 'Invalid poll option' });
        }

        // 3. Record vote
        await connection.query(
            'INSERT INTO poll_votes (vote_id, poll_id, option_id, user_id) VALUES (?, ?, ?, ?)',
            [vote_id, id, option_id, user_id]
        );

        await connection.query(
            'UPDATE poll_options SET vote_count = COALESCE(vote_count, 0) + 1 WHERE option_id = ?',
            [option_id]
        );

        await connection.query(
            'UPDATE polls SET total_votes = COALESCE(total_votes, 0) + 1 WHERE poll_id = ?',
            [id]
        );

        await connection.commit();
        
        // 4. Async Engagement Scoring & Interaction Tracking
        PollEngagementService.updateEngagementScore(id);
        const [poll] = await pool.query('SELECT category FROM polls WHERE poll_id = ?', [id]);
        if (poll.length > 0) {
            PollEngagementService.trackUserInteraction(user_id, poll[0].category);
        }

        // Increment Vote Streak if first vote of the day
        // NOTE: poll_votes uses `voted_at` (not created_at) — the old column
        // reference threw after commit and turned every vote into a 500.
        await pool.query(`
            UPDATE users 
            SET poll_vote_streak = poll_vote_streak + 1 
            WHERE user_id = ? AND NOT EXISTS (
                SELECT 1 FROM poll_votes 
                WHERE user_id = ? 
                AND voted_at > DATE_SUB(NOW(), INTERVAL 1 DAY)
                AND poll_id != ?
            )
        `, [user_id, user_id, id]);

        // 5. Real-time Broadcast
        const io = getIO();
        if (io) {
            io.emit('poll_participation', { 
                poll_id: id, 
                option_id: option_id,
                total_votes: (pollCheck[0].total_votes || 0) + 1 
            });
        }

        res.json({ message: 'Vote submitted', success: true });
    } catch (error) {
        if (connection) {
            try { await connection.rollback(); } catch (_) { /* already rolled back */ }
        }
        // Concurrent duplicate vote hits the unique key — report it honestly.
        if (error && (error.code === 'ER_DUP_ENTRY' || String(error.message).includes('Duplicate'))) {
            return res.status(400).json({ error: 'You have already voted on this poll' });
        }
        serverError(res, error);
    } finally {
        if (connection) connection.release();
    }
};

const getPollResults = async (req, res) => {
    try {
        const { id } = req.params;
        const currentUserId = req.user?.user_id || req.user?.userId || null;

        // Fetch the main poll data
        const [polls] = await pool.query(
            'SELECT p.*, u.username, u.name as creator_name, u.avatar_url as creator_avatar FROM polls p JOIN users u ON p.creator_id = u.user_id WHERE p.poll_id = ?',
            [id]
        );

        if (polls.length === 0) return res.status(404).json({ error: 'Poll not found' });
        const poll = polls[0];

        // Expiry is derived from expires_at — the stored flag is never set by a job.
        poll.is_expired = !!(poll.is_expired || (poll.expires_at && new Date(poll.expires_at) < new Date()));
        if (poll.is_expired) {
            pool.query('UPDATE polls SET is_expired = 1 WHERE poll_id = ?', [id]).catch(() => {});
        }

        // Anonymous polls never expose the creator.
        if (poll.is_anonymous) {
            poll.username = null;
            poll.creator_name = null;
            poll.creator_avatar = null;
        } else {
            poll.creator_avatar = getSafeAvatarUrl(poll.creator_avatar);
        }

        // The viewer's own vote decides whether full voter details are visible.
        const [userVote] = await pool.query('SELECT option_id FROM poll_votes WHERE poll_id = ? AND user_id = ?', [id, currentUserId]);
        poll.user_voted_option = userVote.length > 0 ? userVote[0].option_id : null;
        const viewerHasVoted = !!poll.user_voted_option;

        // Fetch options — stable order so unvoted viewers don't see the leader first.
        const [options] = await pool.query(
            'SELECT * FROM poll_options WHERE poll_id = ? ORDER BY option_order ASC',
            [id]
        );

        // Voters are only exposed once the viewer has voted or the poll ended,
        // and never for anonymous polls.
        let voters = [];
        if (!poll.is_anonymous && (viewerHasVoted || poll.is_expired)) {
            [voters] = await pool.query(`
                SELECT v.option_id, u.user_id, u.name, u.username, u.avatar_url,
                       (SELECT COUNT(*) FROM follows WHERE follower_id = ? AND following_id = u.user_id) as is_following
                FROM poll_votes v
                JOIN users u ON v.user_id = u.user_id
                WHERE v.poll_id = ?
                LIMIT 500
            `, [currentUserId, id]);
        }

        // Group voters into options
        poll.options = options.map(opt => ({
            ...opt,
            voters: voters.filter(v => v.option_id === opt.option_id).map(v => ({
                ...v,
                avatar_url: getSafeAvatarUrl(v.avatar_url),
                is_following: !!v.is_following
            }))
        }));
        // Tell the client whether voter details are withheld (pre-vote / anonymous).
        poll.voters_hidden = !viewerHasVoted && !poll.is_expired;
        poll.voters_hidden_anonymous = !!poll.is_anonymous;

        res.json({ poll });
    } catch (error) {
        serverError(res, error);
    }
};

const updatePoll = async (req, res) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const { id } = req.params;
        const userId = req.user.user_id || req.user.userId;
        const { question, options, description, category, expires_in, allow_invites, is_anonymous } = req.body;

        // Ownership check first. A poll the caller does not own must be
        // indistinguishable from one that does not exist.
        const [existing] = await connection.query(
            'SELECT poll_id, created_at, is_expired FROM polls WHERE poll_id = ? AND creator_id = ?',
            [id, userId]
        );
        if (existing.length === 0) {
            await connection.rollback();
            return res.status(404).json({ error: 'Poll not found.' });
        }

        // An expired poll is a closed record: its vote counts already shaped
        // results, so allowing an edit would rewrite history others voted on.
        if (existing[0].is_expired) {
            await connection.rollback();
            return res.status(409).json({ error: 'This poll has closed and can no longer be edited.' });
        }

        const updates = [];
        const params = [];

        if (typeof question === 'string') {
            const q = question.trim();
            if (q.length < 3 || q.length > 255) {
                await connection.rollback();
                return res.status(400).json({ error: 'Question must be 3-255 characters.' });
            }
            updates.push('question = ?');
            params.push(q);
        }

        if (typeof description === 'string') {
            updates.push('description = ?');
            params.push(description.trim() || null);
        }

        if (typeof category === 'string') {
            updates.push('category = ?');
            params.push(category.trim() || null);
        }

        if (typeof is_anonymous === 'boolean') {
            updates.push('is_anonymous = ?');
            params.push(is_anonymous ? 1 : 0);
        }

        if (typeof allow_invites === 'boolean') {
            updates.push('allow_invites = ?');
            params.push(allow_invites ? 1 : 0);
        }

        if (typeof expires_in === 'number' && expires_in > 0) {
            updates.push('expires_at = DATE_ADD(NOW(), INTERVAL ? HOUR)');
            params.push(expires_in);
        }

        // Options are the one destructive edit: someone may already have voted
        // on the set they saw. Only allow it before any vote lands.
        if (Array.isArray(options)) {
            const clean = [...new Set(options.map(o => (typeof o === 'string' ? o.trim() : '')).filter(o => o.length > 0))];
            if (clean.length < 2 || clean.length > 5) {
                await connection.rollback();
                return res.status(400).json({ error: 'Polls need 2-5 unique options.' });
            }
            const [voteCount] = await connection.query(
                'SELECT COUNT(*) AS count FROM poll_votes WHERE poll_id = ?',
                [id]
            );
            if (voteCount[0].count > 0) {
                await connection.rollback();
                return res.status(409).json({ error: 'Options cannot change once the poll has votes.' });
            }

            await connection.query('DELETE FROM poll_options WHERE poll_id = ?', [id]);
            for (let i = 0; i < clean.length; i++) {
                await connection.query(
                    'INSERT INTO poll_options (poll_id, option_text, option_order) VALUES (?, ?, ?)',
                    [id, clean[i], i]
                );
            }
            updates.push('total_votes = 0');
        }

        if (updates.length === 0) {
            await connection.rollback();
            return res.status(400).json({ error: 'Nothing to update.' });
        }

        params.push(id);
        await connection.query(`UPDATE polls SET ${updates.join(', ')} WHERE poll_id = ?`, params);
        await connection.commit();

        res.json({ success: true, message: 'Poll updated.' });
    } catch (error) {
        await connection.rollback().catch(() => { });
        serverError(res, error);
    } finally {
        connection.release();
    }
};

const deletePoll = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.user_id || req.user.userId;

        // Soft delete: keep the poll and its poll_votes rows so other people's
        // vote history stays intact. The row simply stops appearing anywhere.
        const [result] = await pool.query(
            'UPDATE polls SET deleted_at = NOW() WHERE poll_id = ? AND creator_id = ? AND deleted_at IS NULL',
            [id, userId]
        );

        if (!result || result.affectedRows === 0) {
            return res.status(404).json({ error: 'Poll not found or already taken down.' });
        }

        res.json({ success: true, message: 'Poll taken down.' });
    } catch (error) {
        serverError(res, error);
    }
};

// Create a live stream. Live streams live in live_streams ONLY — they are never
// written to moments. That is deliberate: a live is an event, not a post, and
// persists after the broadcast ends only as an ended stream record (TikTok-style).
// Live-stream eligibility check shared between createStream and the eligibility endpoint.
// IMPORTANT: The exception list must NEVER appear in any API response body.
const LIVE_ELIGIBILITY_EXCEPTIONS = [
    'lewismwangi990@gmail.com',
    'evingseglah@gmail.com',
    'johndoe@example.com',
];

const checkLiveEligibility = async (req, res) => {
    try {
        const userId = req.user.user_id || req.user.userId;
        const [users] = await pool.query(
            `SELECT u.email,
                    (SELECT COUNT(*) FROM follows WHERE following_id = u.user_id) as followers_count
             FROM users u WHERE u.user_id = ?`,
            [userId]
        );
        const userRecord = users[0];
        const User = require('../models/User');
        const isSuperuser = User.SUPERUSER_EMAILS && User.SUPERUSER_EMAILS.includes((userRecord?.email || '').toLowerCase());
        const followersCount = Number(userRecord?.followers_count) || 0;
        const userEmail = (req.user?.email || userRecord?.email || '').toLowerCase().trim();
        const eligible = isSuperuser || LIVE_ELIGIBILITY_EXCEPTIONS.includes(userEmail) || followersCount >= 1000;
        // Return minimal reason — do not expose the exception list
        res.json({
            eligible,
            followers_count: followersCount,
            threshold: 1000,
            reason: eligible
                ? 'You are eligible to go live.'
                : `You need at least 1,000 followers to go live. You currently have ${followersCount}.`,
        });
    } catch (err) {
        serverError(res, err, 'checkLiveEligibility');
    }
};

const createStream = async (req, res) => {
    try {
        const { title, description, campus, category, stream_url, visibility } = req.body;
        const streamerId = req.user.user_id || req.user.userId;

        if (!title || !String(title).trim()) {
            return res.status(400).json({ error: 'Stream title is required' });
        }

        // Server-side follower verification (1,000 follower threshold)
        const [users] = await pool.query(
            `SELECT u.email, u.username, u.avatar_url, u.live_activity_visibility, u.live_visibility_apply_future,
                    (SELECT COUNT(*) FROM follows WHERE following_id = u.user_id) as followers_count
             FROM users u WHERE u.user_id = ?`,
            [streamerId]
        );
        const userRecord = users[0];
        const User = require('../models/User');
        const isSuperuser = User.SUPERUSER_EMAILS && User.SUPERUSER_EMAILS.includes((userRecord?.email || '').toLowerCase());
        const followersCount = Number(userRecord?.followers_count) || 0;

        // Check server-side eligibility exceptions (module-level constant — never exposed in responses)
        const userEmail = (req.user?.email || userRecord?.email || '').toLowerCase().trim();
        const isExceptionAccount = LIVE_ELIGIBILITY_EXCEPTIONS.includes(userEmail);
        if (isExceptionAccount) {
            logger.info(`[live] eligibility exception applied for user ${streamerId}`);
        }

        if (!isSuperuser && !isExceptionAccount && followersCount < 1000) {
            return res.status(403).json({
                error: 'You need at least 1,000 followers to go live on Sparkle.',
                followers_count: followersCount,
                threshold: 1000
            });
        }

        // Mark any prior live stream by this user as ended & notify connected sockets
        const [priorStreams] = await pool.query(
            'SELECT stream_id FROM live_streams WHERE streamer_id = ? AND status = "live"',
            [streamerId]
        );
        if (priorStreams.length > 0) {
            await pool.query('UPDATE live_streams SET status = "ended", ended_at = NOW() WHERE streamer_id = ? AND status = "live"', [streamerId]);
            try {
                const io = getIO();
                if (io) {
                    priorStreams.forEach(ps => {
                        io.to(`stream:${ps.stream_id}`).emit('stream:ended', { streamId: ps.stream_id });
                        io.emit('global:stream-ended', { streamId: ps.stream_id, streamerId });
                    });
                }
            } catch (_) {}
        }

        const stream_id = require('crypto').randomUUID();
        const resolvedStreamUrl = (stream_url && String(stream_url).trim())
            || `webrtc://${stream_id}`;
        const resolvedCampus = campus || req.user.campus || 'General';
        const savedDefaultVis = VALID_LIVE_VISIBILITIES.includes(userRecord?.live_activity_visibility)
            ? userRecord.live_activity_visibility
            : 'everyone';
        const applyFuture = userRecord?.live_visibility_apply_future !== 0;
        const resolvedVisibility = VALID_LIVE_VISIBILITIES.includes(visibility)
            ? visibility
            : (applyFuture ? savedDefaultVis : 'everyone');

        await pool.query(
            'INSERT INTO live_streams (stream_id, streamer_id, title, description, campus, category, stream_url, status, visibility, viewer_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
            [stream_id, streamerId, String(title).trim().slice(0, 255), description || null, resolvedCampus, category || 'general', resolvedStreamUrl, 'live', resolvedVisibility]
        );

        // Broadcast global stream-started event across Socket.IO
        try {
            const io = getIO();
            if (io) {
                io.emit('global:stream-started', {
                    streamId: stream_id,
                    streamerId,
                    title: String(title).trim().slice(0, 255),
                    category: category || 'general',
                    username: userRecord?.username || req.user.username || 'Sparkle Creator',
                    avatar_url: getSafeAvatarUrl(userRecord?.avatar_url || req.user.avatar_url)
                });
            }
        } catch (_) {}

        // Notify followers about the new live broadcast
        try {
            const NotificationService = require('../services/notification.service');
            const [followerRows] = await pool.query(
                'SELECT follower_id FROM follows WHERE following_id = ? LIMIT 200',
                [streamerId]
            );
            const followerIds = followerRows.map(r => String(r.follower_id));
            if (followerIds.length > 0) {
                const streamerName = req.user.name || req.user.username || 'Someone you follow';
                await NotificationService.send({
                    type: 'live_stream',
                    priority: 'HIGH',
                    recipients: followerIds,
                    data: {
                        title: `${streamerName} is LIVE now! 🔴`,
                        content: `${String(title).trim().slice(0, 80)}`,
                        url: `/streams?streamId=${stream_id}`,
                        streamId: stream_id,
                        streamerId: String(streamerId)
                    }
                });
            }
        } catch (notifErr) {
            logger.warn(`Live stream follower notification failed: ${notifErr.message}`);
        }

        res.status(201).json({ message: 'Stream created', stream_id, stream_url: resolvedStreamUrl });
    } catch (error) {
        serverError(res, error);
    }
};

// Post an update to a live stream
const postStreamUpdate = async (req, res) => {
    try {
        const { id } = req.params;
        const { content } = req.body;
        const streamerId = req.user.user_id || req.user.userId;
        const update_id = require('crypto').randomUUID();

        if (!content || !content.trim()) {
            return res.status(400).json({ error: 'Content is required' });
        }

        // Verify ownership
        const [streams] = await pool.query('SELECT * FROM live_streams WHERE stream_id = ? AND streamer_id = ?', [id, streamerId]);
        if (streams.length === 0) return res.status(403).json({ error: 'Not your stream' });

        await pool.query(
            'INSERT INTO stream_updates (update_id, stream_id, content, created_at) VALUES (?, ?, ?, NOW())',
            [update_id, id, content.trim()]
        );

        res.status(201).json({ message: 'Update posted', update_id });
    } catch (error) {
        serverError(res, error);
    }
};

// Follow a stream (get updates)
const followStream = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.user_id || req.user.userId;
        const follow_id = require('crypto').randomUUID();

        await pool.query(
            'INSERT INTO stream_followers (follow_id, stream_id, user_id, followed_at) VALUES (?, ?, ?, NOW()) ON DUPLICATE KEY UPDATE followed_at = NOW()',
            [follow_id, id, userId]
        );

        res.json({ message: 'Stream followed. You will receive updates.' });
    } catch (error) {
        serverError(res, error);
    }
};

const getEventAttendees = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.user_id || req.user.userId;

        // Security Check: Only creator can see full attendee details for management
        const [event] = await pool.query('SELECT creator_id FROM campus_events WHERE event_id = ?', [id]);
        if (event.length === 0) return res.status(404).json({ error: 'Event not found' });
        
        // If not creator, return basic list (or restrict depending on privacy needs)
        // For now, let's allow public view of names but restrict admin actions
        
        const [attendees] = await pool.query(
            `SELECT r.user_id, r.status, u.name, u.username, u.avatar_url
             FROM event_rsvps r
             JOIN users u ON r.user_id = u.user_id
             WHERE r.event_id = ?
             ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, u.username ASC`,
            [id]
        );
        res.json(attendees);
    } catch (error) {
        serverError(res, error);
    }
};

// Share a poll — returns a shareable link
const sharePoll = async (req, res) => {
    try {
        const { id } = req.params;
        const baseUrl = `${req.protocol}://${req.get('host')}`;
        res.json({ status: 'success', data: { share_url: `${baseUrl}/polls/${id}` } });
    } catch (error) {
        serverError(res, error);
    }
};

// Share an event — returns a shareable link
const shareEvent = async (req, res) => {
    try {
        const { id } = req.params;
        const baseUrl = `${req.protocol}://${req.get('host')}`;
        res.json({ status: 'success', data: { share_url: `${baseUrl}/events/${id}` } });
    } catch (error) {
        serverError(res, error);
    }
};

const endStream = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.userId || req.user.user_id;
        await pool.query('UPDATE live_streams SET status = ?, ended_at = NOW() WHERE stream_id = ? AND streamer_id = ?', ['ended', id, userId]);
        try {
            const io = getIO();
            if (io) {
                io.to(`stream:${id}`).emit('stream:ended', { streamId: id });
            }
        } catch (_) {}
        res.json({ success: true, message: 'Stream ended' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to end stream' });
    }
};

const updateEvent = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.user_id || req.user.userId;
        const { title, description, max_attendees, requirements } = req.body;

        const [event] = await pool.query('SELECT creator_id FROM campus_events WHERE event_id = ?', [id]);
        if (event.length === 0) return res.status(404).json({ error: 'Event not found' });
        if (event[0].creator_id !== userId) return res.status(403).json({ error: 'Unauthorized to edit this event' });

        const updates = [];
        const params = [];
        if (title) { updates.push('title = ?'); params.push(title); }
        if (description) { updates.push('description = ?'); params.push(description); }
        if (max_attendees) { updates.push('max_attendees = ?'); params.push(max_attendees); }
        if (requirements) { updates.push('requirements = ?'); params.push(requirements); }

        if (updates.length > 0) {
            params.push(id);
            await pool.query(`UPDATE campus_events SET ${updates.join(', ')} WHERE event_id = ?`, params);
        }

        res.json({ success: true, message: 'Event updated' });
    } catch (error) {
        serverError(res, error);
    }
};

const getEventAnalytics = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.user_id || req.user.userId;

        const [event] = await pool.query('SELECT creator_id FROM campus_events WHERE event_id = ?', [id]);
        if (event.length === 0) return res.status(404).json({ error: 'Event not found' });
        if (event[0].creator_id !== userId) return res.status(403).json({ error: 'Unauthorized' });

        const [[stats]] = await pool.query(
            `SELECT 
                COUNT(*) as total_rsvps,
                SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved_count,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_count,
                SUM(CASE WHEN status = 'checked_in' THEN 1 ELSE 0 END) as checked_in_count
             FROM event_rsvps WHERE event_id = ?`,
            [id]
        );

        res.json(stats);
    } catch (error) {
        serverError(res, error);
    }
};

const notifyAttendees = async (req, res) => {
    try {
        const { id } = req.params;
        const { message } = req.body;
        const userId = req.user.user_id || req.user.userId;

        const [event] = await pool.query('SELECT creator_id, title FROM campus_events WHERE event_id = ?', [id]);
        if (event.length === 0) return res.status(404).json({ error: 'Event not found' });
        if (event[0].creator_id !== userId) return res.status(403).json({ error: 'Unauthorized' });

        res.json({ success: true, message: 'Announcement sent to all attendees' });
    } catch (error) {
        serverError(res, error);
    }
};

const inviteToPoll = async (req, res) => {
    try {
        const { id } = req.params;
        const { user_ids } = req.body; // Array of user IDs to invite
        const inviter_id = req.user.user_id || req.user.userId;

        if (!user_ids || !Array.isArray(user_ids)) {
            return res.status(400).json({ error: 'user_ids must be an array' });
        }

        const [poll] = await pool.query('SELECT question, allow_invites FROM polls WHERE poll_id = ?', [id]);
        if (poll.length === 0) return res.status(404).json({ error: 'Poll not found' });
        if (!poll[0].allow_invites) return res.status(403).json({ error: 'Invitations are disabled for this poll' });

        const [inviter] = await pool.query('SELECT name FROM users WHERE user_id = ?', [inviter_id]);
        const inviterName = inviter[0].name || 'Someone';

        for (const target_id of user_ids) {
            // Prevent duplicate invites
            const [existing] = await pool.query('SELECT invite_id FROM poll_invites WHERE poll_id = ? AND invitee_id = ?', [id, target_id]);
            if (existing.length > 0) continue;

            const invite_id = uuidv4();
            await pool.query(
                'INSERT INTO poll_invites (invite_id, poll_id, inviter_id, invitee_id) VALUES (?, ?, ?, ?)',
                [invite_id, id, inviter_id, target_id]
            );

            // Send notification
            await pool.query(`
                INSERT INTO notifications (notification_id, user_id, type, title, content, related_id, actor_id, action_url)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                uuidv4(),
                target_id,
                'poll_invite',
                'Poll Invitation',
                `${inviterName} invited you to vote on: "${poll[0].question}"`,
                id,
                inviter_id,
                `/polls/${id}`
            ]);
        }

        res.json({ success: true, message: 'Invitations sent' });
    } catch (error) {
        serverError(res, error);
    }
};

exports.predictPollWinner = async (req, res) => {
    const { id } = req.params;
    const { option_id } = req.body;
    const user_id = req.user.user_id;

    try {
        const [poll] = await pool.query('SELECT is_expired, expires_at FROM polls WHERE poll_id = ?', [id]);
        if (poll.length === 0) return res.status(404).json({ message: 'Poll not found' });
        const ended = poll[0].is_expired || (poll[0].expires_at && new Date(poll[0].expires_at) < new Date());
        if (ended) return res.status(400).json({ message: 'Poll has already ended' });

        const predictionId = uuidv4();
        await pool.query(`
            INSERT INTO poll_predictions (prediction_id, poll_id, user_id, option_id)
            VALUES (?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE option_id = VALUES(option_id)
        `, [predictionId, id, user_id, option_id]);

        res.json({ message: 'Prediction recorded' });
    } catch (err) {
        console.error('Prediction error:', err);
        res.status(500).json({ message: 'Error recording prediction' });
    }
};

exports.trackPollInteraction = async (req, res) => {
    const { id } = req.params;
    const { type } = req.body; // 'share', 'skip', 'save'
    const user_id = req.user.user_id;

    try {
        if (type === 'share') {
            await pool.query('UPDATE polls SET share_count = share_count + 1 WHERE poll_id = ?', [id]);
        }

        // Update behavioral interest
        const [poll] = await pool.query('SELECT category FROM polls WHERE poll_id = ?', [id]);
        if (poll.length > 0) {
            await pool.query(`
                INSERT INTO user_poll_interests (user_id, category, interaction_count)
                VALUES (?, ?, 1)
                ON DUPLICATE KEY UPDATE interaction_count = interaction_count + 1
            `, [user_id, poll[0].category]);
        }

        await PollEngagementService.updateEngagementScore(id);
        res.json({ message: 'Interaction tracked' });
    } catch (err) {
        console.error('Interaction tracking error:', err);
        res.status(500).json({ message: 'Error tracking interaction' });
    }
};

const getLiveRankings = async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT u.user_id, u.username, u.name, u.avatar_url,
                   COALESCE(SUM(g.coins), 0) AS total_coins,
                   COUNT(DISTINCT s.stream_id) AS stream_count,
                   MAX(CASE WHEN s.status = 'live' THEN 1 ELSE 0 END) AS is_live_now
            FROM users u
            JOIN live_streams s ON s.streamer_id = u.user_id
            LEFT JOIN live_stream_gifts g ON g.stream_id = s.stream_id
            WHERE s.started_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
            GROUP BY u.user_id, u.username, u.name, u.avatar_url
            ORDER BY is_live_now DESC, total_coins DESC, stream_count DESC
            LIMIT 10
        `);
        res.json({
            rankings: rows.map((r, idx) => ({
                rank: idx + 1,
                user_id: String(r.user_id),
                username: r.username,
                name: r.name || r.username,
                avatar_url: getSafeAvatarUrl(r.avatar_url),
                total_coins: Number(r.total_coins) || 0,
                is_live_now: Boolean(r.is_live_now),
            })),
        });
    } catch (err) {
        serverError(res, err, 'getLiveRankings');
    }
};

const getActiveStreamers = async (req, res) => {
    try {
        const viewerId = req.user?.user_id || req.user?.userId || null;
        const [rows] = await pool.query(`
            SELECT s.stream_id, s.streamer_id, s.title, s.category, s.visibility, s.viewer_count, s.started_at,
                   u.username, u.name, u.avatar_url
            FROM live_streams s
            JOIN users u ON s.streamer_id = u.user_id
            WHERE s.status = 'live'
            ORDER BY s.viewer_count DESC
        `);
        const visible = await filterVisibleStreams(rows, viewerId);
        res.json({
            activeStreams: visible.map(r => ({
                stream_id: r.stream_id,
                streamer_id: r.streamer_id,
                title: r.title,
                category: r.category,
                visibility: r.visibility || 'everyone',
                viewer_count: r.viewer_count,
                started_at: r.started_at,
                username: r.username,
                name: r.name,
                avatar_url: getSafeAvatarUrl(r.avatar_url)
            }))
        });
    } catch (err) {
        serverError(res, err, 'getActiveStreamers');
    }
};

const joinStream = async (req, res) => {
    try {
        const { id } = req.params;
        const viewerId = req.user.user_id || req.user.userId;
        const [streams] = await pool.query(
            'SELECT stream_id, streamer_id, status, visibility FROM live_streams WHERE stream_id = ? LIMIT 1',
            [id]
        );
        if (streams.length === 0 || streams[0].status !== 'live') {
            return res.status(404).json({ error: 'Live stream not found or has ended.' });
        }
        const allowed = await canViewLiveStream(streams[0], viewerId);
        if (!allowed) {
            return res.status(403).json({
                error: 'You do not have permission to view this LIVE stream.',
                visibility: streams[0].visibility || 'everyone'
            });
        }
        res.json({ success: true, stream_id: id, visibility: streams[0].visibility || 'everyone' });
    } catch (err) {
        serverError(res, err, 'joinStream');
    }
};

const getLivePrivacy = async (req, res) => {
    try {
        const userId = req.user.user_id || req.user.userId;
        const [rows] = await pool.query(
            'SELECT live_activity_visibility, live_visibility_apply_future FROM users WHERE user_id = ? LIMIT 1',
            [userId]
        );
        const row = rows[0] || {};
        res.json({
            visibility: VALID_LIVE_VISIBILITIES.includes(row.live_activity_visibility)
                ? row.live_activity_visibility
                : 'everyone',
            applyToFuture: row.live_visibility_apply_future !== 0
        });
    } catch (err) {
        serverError(res, err, 'getLivePrivacy');
    }
};

const updateLivePrivacy = async (req, res) => {
    try {
        const userId = req.user.user_id || req.user.userId;
        const { visibility, applyToFuture, streamId } = req.body;

        if (!VALID_LIVE_VISIBILITIES.includes(visibility)) {
            return res.status(400).json({ error: 'visibility must be everyone, followers, or nobody' });
        }

        const applyFlag = applyToFuture === undefined ? 1 : (applyToFuture ? 1 : 0);

        if (applyFlag === 1) {
            await pool.query(
                'UPDATE users SET live_activity_visibility = ?, live_visibility_apply_future = ? WHERE user_id = ?',
                [visibility, applyFlag, userId]
            );
        } else {
            await pool.query(
                'UPDATE users SET live_visibility_apply_future = 0 WHERE user_id = ?',
                [userId]
            );
        }

        if (streamId) {
            await pool.query(
                'UPDATE live_streams SET visibility = ? WHERE stream_id = ? AND streamer_id = ? AND status = "live"',
                [visibility, streamId, userId]
            );
            try {
                const io = getIO();
                if (io) {
                    io.to(`stream:${streamId}`).emit('stream:visibility-updated', { streamId, visibility });
                }
            } catch (_) {}
        }

        res.json({
            success: true,
            visibility,
            applyToFuture: Boolean(applyFlag)
        });
    } catch (err) {
        serverError(res, err, 'updateLivePrivacy');
    }
};

const getStreamComments = async (req, res) => {
    try {
        const { id } = req.params;
        const viewerId = req.user?.user_id || req.user?.userId || null;
        const [streamRows] = await pool.query('SELECT stream_id, streamer_id, visibility FROM live_streams WHERE stream_id = ? LIMIT 1', [id]);
        if (streamRows.length > 0 && !(await canViewLiveStream(streamRows[0], viewerId))) {
            return res.status(403).json({ error: 'You do not have permission to view this LIVE stream.' });
        }
        const [comments] = await pool.query(`
            SELECT c.id, c.content, c.is_pinned, c.created_at,
                   u.user_id, u.username, u.name, u.avatar_url,
                   (s.streamer_id = c.user_id) AS is_host,
                   EXISTS(SELECT 1 FROM live_stream_moderators WHERE stream_id = c.stream_id AND user_id = c.user_id) AS is_moderator
            FROM live_stream_comments c
            JOIN users u ON c.user_id = u.user_id
            JOIN live_streams s ON c.stream_id = s.stream_id
            WHERE c.stream_id = ? AND c.is_deleted = 0
            ORDER BY c.created_at DESC
            LIMIT 50
        `, [id]);
        const formatted = comments.reverse().map(c => ({
            id: String(c.id),
            streamId: id,
            userId: String(c.user_id),
            username: c.username,
            name: c.name || c.username,
            avatar_url: getSafeAvatarUrl(c.avatar_url),
            content: c.content,
            isHost: Boolean(c.is_host),
            isModerator: Boolean(c.is_moderator),
            timestamp: new Date(c.created_at).getTime()
        }));
        res.json({ comments: formatted });
    } catch (err) {
        serverError(res, err, 'getStreamComments');
    }
};

const LIVE_GIFT_CATALOG = [
    { id: 'heart', name: 'Heart', coins: 10, icon: '💖', category: 'gifts' },
    { id: 'rose', name: 'Rose', coins: 25, icon: '🌹', category: 'gifts' },
    { id: 'sparkle', name: 'Sparkle', coins: 50, icon: '✨', category: 'gifts' },
    { id: 'crown', name: 'Crown', coins: 100, icon: '👑', category: 'gifts' },
    { id: 'confetti', name: 'Confetti', coins: 30, icon: '🎉', category: 'interactive' },
    { id: 'fireworks', name: 'Fireworks', coins: 150, icon: '🎆', category: 'interactive' },
    { id: 'spotlight', name: 'Spotlight', coins: 200, icon: '🌟', category: 'interactive' },
    { id: 'fest', name: 'Sparkle Fest', coins: 75, icon: '🎪', category: 'fest' },
    { id: 'golden_mic', name: 'Golden Mic', coins: 300, icon: '🎤', category: 'fest' },
    { id: 'diamond', name: 'Diamond', coins: 250, icon: '💎', category: 'exclusive' },
    { id: 'rocket', name: 'Rocket', coins: 500, icon: '🚀', category: 'exclusive' },
    { id: 'galaxy', name: 'Galaxy', coins: 1000, icon: '🌌', category: 'exclusive' },
];

const STAR_COMMENT_TIERS = {
    standard: { id: 'standard', label: 'Standard', coins: 15, durationSeconds: 30 },
    premium: { id: 'premium', label: 'Premium', coins: 50, durationSeconds: 90 },
};

const getGiftCatalog = async (req, res) => {
    try {
        const userId = req.user?.user_id || req.user?.userId || null;
        let frequentGiftIds = [];
        if (userId) {
            try {
                const [rows] = await pool.query(
                    `SELECT gift_id, gift_name, COUNT(*) as cnt, MAX(created_at) as last_used
                     FROM live_stream_gifts
                     WHERE sender_id = ?
                     GROUP BY gift_id, gift_name
                     ORDER BY cnt DESC, last_used DESC
                     LIMIT 8`,
                    [userId]
                );
                frequentGiftIds = rows
                    .map(r => r.gift_id || LIVE_GIFT_CATALOG.find(g => g.name.toLowerCase() === String(r.gift_name || '').toLowerCase())?.id)
                    .filter(Boolean);
            } catch (_) {}
        }
        res.json({
            gifts: LIVE_GIFT_CATALOG,
            frequentGiftIds: Array.from(new Set(frequentGiftIds)),
            starCommentTiers: STAR_COMMENT_TIERS,
        });
    } catch (err) {
        serverError(res, err, 'getGiftCatalog');
    }
};

const sendStarComment = async (req, res) => {
    const conn = await pool.getConnection();
    try {
        const { id } = req.params;
        const { content, tier = 'standard', clientRequestId } = req.body;
        const senderId = req.user.user_id || req.user.userId;

        const cleanContent = typeof content === 'string' ? content.trim().slice(0, 150) : '';
        if (!cleanContent) {
            conn.release();
            return res.status(400).json({ error: 'Star comment text is required.' });
        }

        const tierConfig = STAR_COMMENT_TIERS[tier];
        if (!tierConfig) {
            conn.release();
            return res.status(400).json({ error: 'Invalid Star Comment tier.' });
        }

        const [streams] = await conn.query(
            'SELECT streamer_id, status FROM live_streams WHERE stream_id = ? LIMIT 1',
            [id]
        );
        if (streams.length === 0 || streams[0].status !== 'live') {
            conn.release();
            return res.status(404).json({ error: 'Stream not found or has ended.' });
        }
        const streamerId = streams[0].streamer_id;
        if (String(streamerId) === String(senderId)) {
            conn.release();
            return res.status(400).json({ error: 'You cannot send a Star Comment to your own stream.' });
        }

        const reqKey = clientRequestId ? String(clientRequestId).slice(0, 64) : null;
        if (reqKey) {
            const [existing] = await conn.query(
                'SELECT comment_id, coins, duration_seconds, expires_at FROM live_star_comments WHERE stream_id = ? AND sender_id = ? AND client_request_id = ? LIMIT 1',
                [id, senderId, reqKey]
            );
            if (existing.length > 0) {
                const [w] = await conn.query('SELECT available_balance FROM wallets WHERE user_id = ? LIMIT 1', [senderId]);
                conn.release();
                return res.json({
                    success: true,
                    duplicate: true,
                    commentId: existing[0].comment_id,
                    coins: existing[0].coins,
                    durationSeconds: existing[0].duration_seconds,
                    expiresAt: new Date(existing[0].expires_at).getTime(),
                    remainingBalanceCents: w.length ? Number(w[0].available_balance) : 0,
                });
            }
        }

        await conn.beginTransaction();

        const [senderWallets] = await conn.query(
            'SELECT available_balance FROM wallets WHERE user_id = ? FOR UPDATE',
            [senderId]
        );
        const centsNeeded = tierConfig.coins * 100;
        const currentBalance = senderWallets.length ? Number(senderWallets[0].available_balance) : 0;

        if (currentBalance < centsNeeded) {
            await conn.rollback();
            conn.release();
            return res.status(400).json({
                error: 'Insufficient Sparkle Coins balance.',
                requiredCoins: tierConfig.coins,
                currentBalanceCents: currentBalance,
            });
        }

        await conn.query(
            'UPDATE wallets SET available_balance = available_balance - ? WHERE user_id = ?',
            [centsNeeded, senderId]
        );

        await conn.query(
            `INSERT INTO wallets (user_id, available_balance) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE available_balance = available_balance + ?`,
            [streamerId, centsNeeded, centsNeeded]
        );

        const commentId = 'star_' + Date.now() + '_' + require('crypto').randomBytes(4).toString('hex');
        const expiresAtMs = Date.now() + tierConfig.durationSeconds * 1000;

        await conn.query(
            `INSERT INTO live_star_comments (comment_id, stream_id, sender_id, recipient_id, tier, coins, duration_seconds, content, client_request_id, expires_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND))`,
            [commentId, id, senderId, streamerId, tierConfig.id, tierConfig.coins, tierConfig.durationSeconds, cleanContent, reqKey, tierConfig.durationSeconds]
        );

        await conn.commit();
        conn.release();

        const starPayload = {
            id: commentId,
            streamId: id,
            userId: String(senderId),
            username: req.user.username || 'User',
            name: req.user.name || req.user.username || 'User',
            avatar_url: getSafeAvatarUrl(req.user.avatar_url),
            content: cleanContent,
            tier: tierConfig.id,
            coins: tierConfig.coins,
            durationSeconds: tierConfig.durationSeconds,
            expiresAt: expiresAtMs,
            timestamp: Date.now(),
        };

        try {
            const io = getIO();
            if (io) {
                io.to(`stream:${id}`).emit('stream:star-comment', starPayload);
            }
        } catch (_) {}

        res.json({
            success: true,
            starComment: starPayload,
            remainingBalanceCents: currentBalance - centsNeeded,
        });
    } catch (err) {
        await conn.rollback().catch(() => {});
        conn.release();
        serverError(res, err, 'sendStarComment');
    }
};

const sendStreamGift = async (req, res) => {
    const conn = await pool.getConnection();
    try {
        const { id } = req.params;
        const { giftId, giftName, clientRequestId } = req.body;
        const senderId = req.user.user_id || req.user.userId;

        const catalogGift = LIVE_GIFT_CATALOG.find(
            g => (giftId && g.id === giftId) || (giftName && g.name.toLowerCase() === String(giftName).toLowerCase())
        );
        if (!catalogGift) {
            conn.release();
            return res.status(400).json({ error: 'Invalid or unavailable gift selected.' });
        }
        const coinAmount = catalogGift.coins;

        const [streams] = await conn.query('SELECT streamer_id, title FROM live_streams WHERE stream_id = ? AND status = "live"', [id]);
        if (streams.length === 0) {
            conn.release();
            return res.status(404).json({ error: 'Stream not found or has ended' });
        }
        const streamerId = streams[0].streamer_id;
        if (String(streamerId) === String(senderId)) {
            conn.release();
            return res.status(400).json({ error: 'You cannot send a gift to your own stream' });
        }

        const reqKey = clientRequestId ? String(clientRequestId).slice(0, 64) : null;
        if (reqKey) {
            const [existing] = await conn.query(
                'SELECT id, coins FROM live_stream_gifts WHERE stream_id = ? AND sender_id = ? AND client_request_id = ? LIMIT 1',
                [id, senderId, reqKey]
            );
            if (existing.length > 0) {
                const [w] = await conn.query('SELECT available_balance FROM wallets WHERE user_id = ? LIMIT 1', [senderId]);
                conn.release();
                return res.json({
                    success: true,
                    duplicate: true,
                    giftId: catalogGift.id,
                    giftName: catalogGift.name,
                    coins: existing[0].coins,
                    remainingBalanceCents: w.length ? Number(w[0].available_balance) : 0,
                });
            }
        }

        await conn.beginTransaction();

        // 1. Check sender wallet balance with FOR UPDATE
        const [senderWallets] = await conn.query(
            'SELECT available_balance FROM wallets WHERE user_id = ? FOR UPDATE',
            [senderId]
        );
        const centsNeeded = coinAmount * 100;
        const currentBalance = senderWallets.length ? Number(senderWallets[0].available_balance) : 0;

        if (currentBalance < centsNeeded) {
            await conn.rollback();
            conn.release();
            return res.status(400).json({
                error: 'Insufficient wallet balance to send gift.',
                requiredCoins: coinAmount,
                currentBalanceCents: currentBalance
            });
        }

        // Deduct from sender
        await conn.query(
            'UPDATE wallets SET available_balance = available_balance - ? WHERE user_id = ?',
            [centsNeeded, senderId]
        );

        // Credit to streamer (create wallet if not exists)
        await conn.query(
            `INSERT INTO wallets (user_id, available_balance) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE available_balance = available_balance + ?`,
            [streamerId, centsNeeded, centsNeeded]
        );

        // Record gift in ledger
        await conn.query(
            `INSERT INTO live_stream_gifts (stream_id, sender_id, recipient_id, gift_id, gift_name, coins, client_request_id)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [id, senderId, streamerId, catalogGift.id, catalogGift.name, coinAmount, reqKey]
        );

        await conn.commit();
        conn.release();

        // Broadcast real-time gift event over Socket.IO & update active PK battle score
        try {
            const io = getIO();
            if (io) {
                io.to(`stream:${id}`).emit('stream:gift-received', {
                    streamId: id,
                    giftId: catalogGift.id,
                    giftName: catalogGift.name,
                    coins: coinAmount,
                    icon: catalogGift.icon,
                    sender: {
                        userId: senderId,
                        username: req.user.username || 'User',
                        name: req.user.name || req.user.username || 'User',
                        avatar_url: getSafeAvatarUrl(req.user.avatar_url)
                    },
                    timestamp: Date.now()
                });
                const { incrementPkScore } = require('../socket/streamSignaling');
                incrementPkScore(io, id, coinAmount);
            }
        } catch (_) {}

        res.json({
            success: true,
            message: 'Gift sent successfully',
            giftId: catalogGift.id,
            giftName: catalogGift.name,
            coins: coinAmount,
            remainingBalanceCents: currentBalance - centsNeeded
        });
    } catch (err) {
        await conn.rollback().catch(() => {});
        conn.release();
        serverError(res, err, 'sendStreamGift');
    }
};

const getStreamStats = async (req, res) => {
    try {
        const { id } = req.params;
        const [streams] = await pool.query('SELECT * FROM live_streams WHERE stream_id = ?', [id]);
        if (streams.length === 0) return res.status(404).json({ error: 'Stream not found' });
        const s = streams[0];

        const [commentCount] = await pool.query('SELECT COUNT(*) as count FROM live_stream_comments WHERE stream_id = ?', [id]);
        const [giftStats] = await pool.query('SELECT COUNT(*) as gift_count, COALESCE(SUM(coins), 0) as total_coins FROM live_stream_gifts WHERE stream_id = ?', [id]);

        const startMs = new Date(s.started_at).getTime();
        const endMs = s.ended_at ? new Date(s.ended_at).getTime() : Date.now();
        const durationSecs = Math.max(0, Math.floor((endMs - startMs) / 1000));

        res.json({
            stream_id: s.stream_id,
            title: s.title,
            category: s.category,
            status: s.status,
            viewer_count: s.viewer_count || 0,
            duration_seconds: durationSecs,
            total_comments: commentCount[0]?.count || 0,
            total_gifts: giftStats[0]?.gift_count || 0,
            total_coins: giftStats[0]?.total_coins || 0
        });
    } catch (err) {
        serverError(res, err, 'getStreamStats');
    }
};

module.exports = {
    getPolls,
    getEvents,
    getStreams,
    createEvent,
    rsvpEvent,
    createPoll,
    updatePoll,
    deletePoll,
    votePoll,
    getPollResults,
    createStream,
    postStreamUpdate,
    followStream,
    getEventAttendees,
    sharePoll,
    shareEvent,
    endStream,
    generateEventQR,
    checkInEvent,
    deleteEvent,
    updateEventStatus,
    approveRSVP,
    updateEvent,
    getEventAnalytics,
    notifyAttendees,
    inviteToPoll,
    predictPollWinner: exports.predictPollWinner,
    trackPollInteraction: exports.trackPollInteraction,
    checkLiveEligibility,
    getActiveStreamers,
    getStreamComments,
    sendStreamGift,
    getStreamStats,
    joinStream,
    getLivePrivacy,
    updateLivePrivacy,
    canViewLiveStream,
    getGiftCatalog,
    sendStarComment,
    getLiveRankings,
};
