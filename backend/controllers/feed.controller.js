const Post = require('../models/Post');
const User = require('../models/User');
const pool = require('../config/database');
const logger = require('../utils/logger');
const { serverError } = require('../utils/serverError');
const crypto = require('crypto');
const notificationController = require('./notification.controller');
const MediaService = require('../services/media.service');
const MediaResolverService = require('../services/mediaResolver.service');
const { resolveStoryAudience, canViewStory } = require('../services/story-audience.service');
const {
    STORY_VIDEO_MAX_DURATION_SECONDS,
    STORY_VIDEO_SUPPORTED_EXTENSIONS
} = require('../config/constants');

// Helper to trim video server-side via Cloudinary video transformations
const trimCloudinaryVideo = (url, start, duration) => {
    if (!url || typeof url !== 'string') return url;
    if (!url.includes('res.cloudinary.com')) return url;
    if (!url.includes('/video/upload/')) return url;
    
    const startVal = parseFloat(start);
    const durationVal = parseFloat(duration);
    
    if (isNaN(startVal) && isNaN(durationVal)) return url;
    
    const transformations = [];
    if (!isNaN(startVal) && startVal > 0) {
        transformations.push(`so_${startVal}`);
    }
    if (!isNaN(durationVal) && durationVal > 0) {
        transformations.push(`du_${durationVal}`);
    }
    
    if (transformations.length === 0) return url;
    
    const transformStr = transformations.join(',');
    
    // Inject right after /video/upload/
    return url.replace('/video/upload/', `/video/upload/${transformStr}/`);
};

// Helper to sanitize avatars - prioritizes internal uploads
const getSafeAvatarUrl = (url) => {
    if (!url) return null;
    return url;
};

// Helper for post media - resolves R2 object keys, local /uploads, and filters dead external hotlinks
const getSafeMediaUrl = (url) => {
    if (!url || typeof url !== 'string') return null;
    let safeUrl = url.trim().replace(/\\/g, '/');
    if (!safeUrl || safeUrl === 'null' || safeUrl === 'undefined') return null;
    if (safeUrl.includes('fbcdn.net') || safeUrl.includes('fbsbx.com')) {
        return '/uploads/defaults/no-image.png';
    }
    if (safeUrl.startsWith('/uploads/')) return safeUrl;
    if (safeUrl.startsWith('uploads/')) return '/' + safeUrl;
    if (safeUrl.startsWith('media/')) {
        return MediaResolverService.resolve(safeUrl) || safeUrl;
    }
    return MediaResolverService.resolve(safeUrl) || safeUrl;
};

const sanitizePostMediaFiles = (mediaFiles) => {
    if (!Array.isArray(mediaFiles)) return mediaFiles;
    return mediaFiles
        .filter((item) => item && (item.url || item.media_url))
        .map((item) => ({
            ...item,
            url: getSafeMediaUrl(item.url || item.media_url)
        }))
        .filter((item) => Boolean(item.url));
};

/**
 * First finite, non-negative number among the given values.
 *
 * The post queries expose the engagement counters under two names: the
 * canonical ones the card reads (spark_count, comment_count, reshare_count,
 * share_count) and the shorter aliases the scorer uses (sparks, comments,
 * shares). Which set a row carries depends on the query that produced it, so
 * the card has to be able to read either.
 */
const toCount = (...values) => {
    for (const value of values) {
        if (value === null || value === undefined || value === '') continue;
        const n = Number(value);
        if (Number.isFinite(n) && n >= 0) return n;
    }
    return 0;
};

/**
 * Normalize one post row for the wire.
 *
 * The cache-hit branches below serve rows straight out of Redis, which were
 * stored BEFORE this sanitizer ran, so they must go through it too — otherwise
 * a cached page serves a placeholder body ("undefined") and an unresolved
 * media key that the DB path would have cleaned up.
 */
const sanitizeFeedPost = (post) => ({
    ...post,
    content: Post.normalizeContent(post.content),
    spark_count: toCount(post.spark_count, post.sparks),
    comment_count: toCount(post.comment_count, post.comments),
    reshare_count: toCount(post.reshare_count),
    share_count: toCount(post.share_count, post.shares),
    media_url: getSafeMediaUrl(post.media_url),
    media_files: sanitizePostMediaFiles(post.media_files),
    avatar_url: getSafeAvatarUrl(post.avatar_url),
    timestamp: post.created_at,
    _id: post.post_id,
});

// Deezer preview CDN audio must be same-origin for the Web Audio graph
// (crossOrigin='anonymous' + AudioContext) and for Android WebView, which
// blocks cleartext HTTP. Serve it through the backend preview proxy.
const isDeezerPreviewHost = (host) => /\.dzcdn\.net$|\.deezer\.com$|^cdnt\d+\./i.test(host || '');

const resolveStoryAudioUrl = (url) => {
    if (!url) return null;
    const safe = getSafeMediaUrl(url);
    if (!safe || safe.startsWith('/')) return safe; // already same-origin
    try {
        const parsed = new URL(safe);
        if (isDeezerPreviewHost(parsed.hostname)) {
            return `/api/music/preview-proxy?url=${encodeURIComponent(safe)}`;
        }
    } catch (_) { /* not a parseable absolute URL — return as-is */ }
    return safe;
};

// Shared gate for story interactions (like/share/view/comment).
// Rejects expired stories (>24h) and viewers the owner hid their story from.
// Returns null when the interaction is allowed, otherwise { status, error }.
// Always answers 404 (not 403) so a blocked viewer cannot probe story existence.
const storyInteractionError = async (storyRow, viewerId, db = pool) => {
    if (storyRow.created_at && new Date(storyRow.created_at).getTime() < Date.now() - 24 * 60 * 60 * 1000) {
        return { status: 404, error: 'Story not found' };
    }
    if (String(storyRow.user_id) === String(viewerId)) return null;
    const [blocked] = await db.query(
        'SELECT 1 FROM story_privacy_blocks WHERE user_id = ? AND blocked_user_id = ?',
        [storyRow.user_id, viewerId]
    );
    if (blocked.length) return { status: 404, error: 'Story not found' };
    return null;
};

// Story boolean switches (comments_enabled / allow_sharing / allow_message_sharing)
// are TINYINT(1) DEFAULT 1, so NULL means "never set" — read it as ON. A switch is
// only OFF when it is explicitly zero-ish, never because the value is missing.
const storyFlagEnabled = (value) => value !== 0 && value !== '0' && value !== false;

// comments_enabled DEFAULT 1: an owner who never toggled comments still has them on.
const areStoryCommentsEnabled = (value) =>
    value === null || value === undefined || storyFlagEnabled(value);

// reply_privacy vocabulary — stories.reply_privacy VARCHAR(20) DEFAULT 'everyone'.
// Unknown/legacy values fall back to 'everyone' so older clients keep working.
const resolveReplyPrivacy = (value) => {
    const privacy = String(value === null || value === undefined ? '' : value).toLowerCase();
    if (privacy === 'off' || privacy === 'followers') return privacy;
    return 'everyone';
};

// Generates a seed based on User-Agent to provide device-level consistent randomness
const getSeedFromDevice = (req) => {
    const ua = req.headers['user-agent'] || 'sparkle-default';
    let hash = 0;
    for (let i = 0; i < ua.length; i++) {
        hash = ((hash << 5) - hash) + ua.charCodeAt(i);
        hash |= 0; // Convert to 32bit integer
    }
    return Math.abs(hash);
};


const getFeedPosts = async (req, res) => {
    // Tracked outside the try so the error path can release the generation
    // lock. A lock left behind turns the next request into a 429 until its
    // 5s TTL runs out.
    let heldLockKey = null;
    try {
        const currentUserId = req.user.userId || req.user.user_id;
        const affiliation = req.user.affiliation || req.user.campus || 'all';
        const {
            limit = 10,
            offset = 0,
            force = false,
            mode = 'for_you',
            seed = 0,
            device_id = 'web',
        } = req.query;

        const { bandedSeededShuffle, deviceSeedFromIds, applyCreatorSpacing } = require('../utils/feedShuffle');
        const redisService = require('../services/redis.service');

        const numericSeed = Number(seed) || deviceSeedFromIds(currentUserId, device_id);
        const isForceRefresh = force === 'true' || force === true;

        const batchKey = `batch_offset:${currentUserId}:${device_id}:${mode}`;
        const seenKey = `seen:${currentUserId}:${device_id}`;
        const cacheListKey = `feed_cache:${currentUserId}:${device_id}:${mode}`;
        // How far into cacheListKey the client has already scrolled. The list
        // itself is written once per regeneration and then never rewritten;
        // each page only advances this counter. Rewriting the whole remaining
        // list per page moved ~20KB in and ~20KB out over a link that sustains
        // ~30KB/s, which cost 1-2s on every scroll.
        const cachePosKey = `feed_cache_pos:${currentUserId}:${device_id}:${mode}`;
        const lockKey = `lock:feed:${currentUserId}:${device_id}`;
        const refreshKey = `refresh_count:${currentUserId}:${device_id}`;

        let refreshCountRaw, seenRaw, cachedPostsRaw, cachedPosRaw, batchOffsetRaw;
        if (isForceRefresh) {
            [refreshCountRaw, seenRaw] = await Promise.all([
                redisService.get(refreshKey),
                redisService.get(seenKey),
            ]);
            cachedPostsRaw = null;
            cachedPosRaw = null;
            batchOffsetRaw = null;
        } else {
            // The big cached list is read on its own: it is the only value
            // large enough for the cache link to charge real bandwidth
            // (~22KB, 1-2s to read), so it gets its own long-lived in-process
            // entry. Bundling it with the small session keys meant one
            // short-lived key (refresh_count, 3s) forced the whole bundle —
            // including the 22KB list — back over the wire on every scroll.
            const [session, cachedPosts] = await Promise.all([
                redisService.mget(refreshKey, seenKey, cachePosKey, batchKey),
                redisService.get(cacheListKey),
            ]);
            [refreshCountRaw, seenRaw, cachedPosRaw, batchOffsetRaw] = session;
            cachedPostsRaw = cachedPosts;
        }

        if (isForceRefresh) {
            await Promise.all([
                redisService.del(batchKey),
                redisService.del(cacheListKey),
                redisService.del(cachePosKey),
                redisService.incr(refreshKey)
            ]);
        }

        // Add refresh_count to the seed to ensure completely new permutations on every pull-to-refresh
        const refreshCount = Number(refreshCountRaw) || 0;
        const sessionSeed = numericSeed + refreshCount;

        let seenSet = new Set(Array.isArray(seenRaw) ? seenRaw : []);

        const pageLimit = Number(limit) || 10;
        let page = [];

        if (!isForceRefresh) {
            let cachedPosts = Array.isArray(cachedPostsRaw) ? cachedPostsRaw : [];
            const cachedPos = Math.max(0, Number(cachedPosRaw) || 0);
            const available = cachedPosts.length - cachedPos;

            if (available >= pageLimit) {
                // We have enough in the cache! Slice them, advance the cursor, and return immediately.
                page = cachedPosts.slice(cachedPos, cachedPos + pageLimit).map(sanitizeFeedPost);
                // Fire-and-forget: the page is already determined. The write is
                // issued on the same Redis connection before the response is
                // sent, so the next request's read is still ordered after it.
                redisService.set(cachePosKey, cachedPos + pageLimit, 3600).catch(() => {}); // 1 hour TTL

                // Update seen set (fire-and-forget: response is already determined;
                // saves a cache round-trip on every cached page hit)
                const updatedSeen = [...seenSet, ...page.map(p => p.post_id)];
                redisService.set(seenKey, updatedSeen, 86400).catch(() => {});

                return res.json({
                    posts: page,
                    feed: page,
                    seed: sessionSeed,
                    hasMore: true
                });
            } else if (available > 0) {
                // Take whatever is left, we will fetch more to fill the gap if needed
                page = cachedPosts.slice(cachedPos).map(sanitizeFeedPost);
                await redisService.del(cacheListKey);
                redisService.set(cachePosKey, 0, 3600).catch(() => {});
            }
        }

        // --- LOCK ONLY FOR DATABASE REGENERATION ---
        // 5-second lock to prevent concurrent heavy generation
        const lock = await redisService.setNx(lockKey, 'locked', 5);
        // Only a lock that is actually HELD blocks the request. A cache that
        // cannot be reached (reason 'error') must not turn into a 429 — the
        // feed can still be regenerated without the cache.
        if (!lock.acquired && lock.reason === 'held' && !isForceRefresh) {
            // If we already have some partial page from cache, return it instead of 429
            if (page.length > 0) {
                return res.json({
                    posts: page,
                    feed: page,
                    seed: sessionSeed,
                    hasMore: true
                });
            }
            return res.status(429).json({ error: 'Feed is generating, please wait.' });
        }
        if (lock.acquired) heldLockKey = lockKey;

        // 2. If Cache is empty (or we need more), Hit the Database
        // Reuse batchOffsetRaw from the opening parallel fetch instead of a
        // second ~450ms round-trip; force refresh resets to 0 (batchKey deleted above).
        let batchOffset = isForceRefresh ? 0 : (Number(batchOffsetRaw) || 0);

        const fetchLimit = 150; // Massive pool fetch since we only do this rarely now
        let fresh = [];
        let postsFetched = 0;

        const excludeIds = Array.from(seenSet).slice(-500); // Only exclude recent seen to keep query fast
        for (let attempt = 0; attempt < 3; attempt++) {
            const posts = await Post.getFeed(affiliation, currentUserId, fetchLimit, batchOffset, sessionSeed, excludeIds, mode, null);
            postsFetched = posts ? posts.length : 0;

            const chunkSeed = sessionSeed + batchOffset;
            const shuffled = bandedSeededShuffle(posts || [], chunkSeed);

            const batchFresh = shuffled.filter(p => !seenSet.has(p.post_id));

            // Apply Creator Spacing to the batch to prevent same-user clusters
            const spacedFresh = applyCreatorSpacing(batchFresh, 2); // Gap of 2 for Home Feed stability
            fresh = [...fresh, ...spacedFresh];

            batchOffset += fetchLimit;

            if (fresh.length >= pageLimit * 3) {
                break; // Stop fetching if we found plenty to cache
            }
            if (postsFetched < fetchLimit) {
                break; // Hit end of database
            }
        }
        // Persist the final offset once (was per-iteration: up to 3 extra ~450ms rounds).
        // Off the critical path: the response is already determined and this is
        // a one-way ~850ms round-trip to the remote cache.
        redisService.set(batchKey, batchOffset, 86400).catch(() => {});

        // --- Exhaustion Cycle: Soft Reset (Smart Memory Management) ---
        if (fresh.length === 0 && postsFetched < fetchLimit) {
            console.log(`♻️ Feed Exhaustion for user ${currentUserId}. Performing selective reset.`);

            // Instead of clearing everything, just clear the batch offset to try a new discovery slice
            await redisService.del(batchKey);
            batchOffset = 0;

            // Fetch a larger candidate pool to find things the user might have missed
            const posts = await Post.getFeed(affiliation, currentUserId, 150, 0, numericSeed, Array.from(seenSet), mode, null);
            const shuffled = bandedSeededShuffle(posts || [], numericSeed);

            // Filter by what is NOT in the current session batch
            fresh = shuffled.filter(p => !seenSet.has(p.post_id));

            // If still empty, then and only then, perform a full clear
            if (fresh.length === 0) {
                await redisService.del(seenKey);
                seenSet.clear();
                fresh = shuffled.slice(0, pageLimit);
            }
        }

        // 3. Fulfill the page, and stash the REST in Redis for the next scroll
        const allAvailable = [...page, ...fresh];
        const finalPage = allAvailable.slice(0, pageLimit);

        if (allAvailable.length > pageLimit) {
            // The whole list is written once and then left alone; each scroll
            // only advances cachePosKey. Fire-and-forget for the same reason as
            // the seen/batch writes: the response no longer depends on the
            // cache write, and pushing ~20KB of posts to the remote cache
            // costs ~700ms on the wire.
            redisService.set(cacheListKey, allAvailable, 3600).catch(() => {}); // Store for 1 hour
            redisService.set(cachePosKey, pageLimit, 3600).catch(() => {});
        } else {
            // Nothing left over: make sure a stale cursor cannot point past
            // the end of the list we are about to drop.
            redisService.del(cacheListKey).catch(() => {});
            redisService.set(cachePosKey, 0, 3600).catch(() => {});
        }

        if (finalPage.length > 0) {
            const updatedSeen = [...seenSet, ...finalPage.map(p => p.post_id)];
            // Fire-and-forget like the cache-hit branch above: the browser
            // already has its page, and this write costs ~850ms on the wire.
            redisService.set(seenKey, updatedSeen, 86400).catch(() => {});
        }

        // Sanitize
        let sanitizedPosts = finalPage.map(sanitizeFeedPost);

        try {
            const sicCore = require('../services/sic/SparkleIntelligenceCore');
            const sicFeed = await sicCore.getFeedRecommendations(currentUserId, {
                posts: sanitizedPosts,
                deviceContext: {
                    networkTransport: req.headers['x-sparkle-net'] || undefined,
                    saveData: req.headers['save-data'] === 'on',
                },
            });
            if (Array.isArray(sicFeed?.posts) && sicFeed.posts.length > 0) {
                sanitizedPosts = sicFeed.posts;
            }
        } catch (_) {
            // fail open
        }

        // The lock carries a 5s TTL, so releasing it does not have to block the response.
        heldLockKey = null;
        redisService.del(lockKey).catch(() => {});

        res.json({
            posts: sanitizedPosts,
            feed: sanitizedPosts,
            seed: numericSeed,
            hasMore: sanitizedPosts.length > 0
        });
    } catch (error) {
        logger.error('Feed Retrieval Error:', error);
        // Release the generation lock so the failure does not make the next
        // request answer 429 until the 5s TTL expires.
        if (heldLockKey) {
            try {
                await require('../services/redis.service').del(heldLockKey);
            } catch (_) { /* best effort */ }
        }
        res.status(500).json({ error: 'Failed to fetch feed' });
    }
};

const getNewPosts = async (req, res) => {
    try {
        let since = req.query.since;
        if (!since) return res.status(400).json({ error: 'since parameter required' });

        const affiliation = req.user.affiliation || req.user.campus || 'all';
        const currentUserId = req.user.userId || req.user.user_id;

        // Check if 'since' is a UUID (POST_ID) or a timestamp
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(since);

        if (isUuid) {
            const [post] = await pool.query('SELECT created_at FROM posts WHERE post_id = ?', [since]);
            if (post.length > 0) {
                since = post[0].created_at;
            } else {
                // If post not found, assume it's old and just return empty
                return res.json({ posts: [] });
            }
        }

        const posts = await Post.getDeltaPosts(affiliation, currentUserId, since);

        const sanitizedPosts = (posts || []).map(post => ({
            ...post,
            content: Post.normalizeContent(post.content),
            spark_count: toCount(post.spark_count, post.sparks),
            comment_count: toCount(post.comment_count, post.comments),
            reshare_count: toCount(post.reshare_count),
            share_count: toCount(post.share_count, post.shares),
            media_url: getSafeMediaUrl(post.media_url),
            media_files: sanitizePostMediaFiles(post.media_files),
            avatar_url: getSafeAvatarUrl(post.avatar_url),
            timestamp: post.created_at,
            _id: post.post_id, // For frontend compatibility
            is_new_delta: true
        }));

        res.json({ posts: sanitizedPosts });
    } catch (error) {
        logger.error('Get Delta Feed Error:', error);
        res.status(500).json({ error: 'Failed to fetch delta feed' });
    }
};

const getStories = async (req, res) => {
    try {
        const currentUserId = req.user.userId || req.user.user_id;

        // --- BATCH 3: Stories Caching (60 sec TTL) ---
        const redisService = require('../services/redis.service');
        const cacheKey = `stories:active:${currentUserId}`;

        let cached = null;
        try {
            cached = await redisService.get(cacheKey);
        } catch (err) {
            logger.error('getStories cache read error:', err);
        }
        if (cached) return res.json(cached);

        let rows = [];
        const maxRetries = 3;
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const [result] = await pool.query(`
      SELECT 
        s.*,
        u.username,
        u.name as user_name,
        u.avatar_url,
        u.campus,
        TIMESTAMPDIFF(SECOND, NOW(), s.created_at + INTERVAL 24 HOUR) as seconds_left,
        (SELECT COUNT(*) FROM stories WHERE user_id = s.user_id AND created_at > NOW() - INTERVAL 24 HOUR) as user_story_count,
        COALESCE((SELECT COUNT(*) FROM story_likes WHERE story_id = s.story_id), 0) as like_count,
        -- Show is_liked to all users
        COALESCE((SELECT 1 FROM story_likes WHERE story_id = s.story_id AND user_id = ?), 0) as is_liked,
        -- Has the requester viewed this story (drives ring viewed/unviewed state)
        COALESCE((SELECT 1 FROM story_views WHERE story_id = s.story_id AND user_id = ?), 0) as is_viewed
      FROM stories s
      JOIN users u ON s.user_id = u.user_id
      WHERE s.created_at > NOW() - INTERVAL 24 HOUR
      AND (
        s.user_id = ?
        OR s.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)
        OR s.user_id IN (SELECT follower_id FROM follows WHERE following_id = ?)
        OR u.joined_at > DATE_SUB(NOW(), INTERVAL 1 DAY)
      )
       AND s.is_archived = 0
       AND s.user_id NOT IN (
         SELECT user_id FROM story_privacy_blocks WHERE blocked_user_id = ?
       )
       AND s.user_id NOT IN (
         SELECT muted_user_id FROM muted_story_accounts WHERE user_id = ?
       )
       AND s.user_id NOT IN (
         SELECT blocked_id FROM user_blocks WHERE blocker_id = ?
         UNION
         SELECT blocker_id FROM user_blocks WHERE blocked_id = ?
       )
       AND (
         (s.audience = 'public' AND (COALESCE(u.is_private, 0) = 0 OR EXISTS (SELECT 1 FROM follows f WHERE f.following_id = s.user_id AND f.follower_id = ?)))
         OR s.user_id = ?
         OR (s.audience = 'followers' AND EXISTS (SELECT 1 FROM follows f WHERE f.following_id = s.user_id AND f.follower_id = ?))
         OR (s.audience = 'close_friends' AND EXISTS (SELECT 1 FROM close_friends cf WHERE cf.user_id = s.user_id AND (cf.friend_id = ? OR cf.friend_user_id = ?)))
         OR (s.audience IN ('custom', 'only_share_with') AND EXISTS (SELECT 1 FROM story_audience_members sam WHERE sam.owner_user_id = s.user_id AND sam.audience_type = s.audience AND sam.member_user_id = ?))
       )
       ORDER BY s.created_at DESC
       LIMIT 200
    `, [currentUserId, currentUserId, currentUserId, currentUserId, currentUserId, currentUserId, currentUserId, currentUserId, currentUserId, currentUserId, currentUserId, currentUserId, currentUserId, currentUserId, currentUserId]);
                rows = result;
                break;
            } catch (err) {
                if (err.code === 'ECONNRESET' && attempt < maxRetries) {
                    console.warn(`ECONNRESET on getStories attempt ${attempt}, retrying...`);
                    await new Promise(res => setTimeout(res, 200 * attempt));
                } else {
                    throw err;
                }
            }
        }

        // group by user
        const groups = [];
        const map = {};

        for (const s of rows) {
            if (!map[s.user_id]) {
                map[s.user_id] = {
                    user_id: s.user_id,
                    username: s.username,
                    user_name: s.user_name,
                    avatar_url: s.avatar_url,
                    campus: s.campus,
                    stories: []
                };
                groups.push(map[s.user_id]);
            }

            // Fetch participants for this chain if it's an Add Yours sticker
            let participant_avatars = [];
            let total_participants = 0;
            const stickerList = typeof s.stickers === 'string' ? s.stickers : JSON.stringify(s.stickers || []);

            if (s.parent_story_id || stickerList.includes('add_yours')) {
                try {
                    const [responses] = await pool.query(
                        `SELECT u.avatar_url FROM stories s2 
                         JOIN users u ON s2.user_id = u.user_id 
                         WHERE s2.parent_story_id = ? OR s2.story_id = ?
                         ORDER BY s2.created_at DESC LIMIT 3`,
                        [s.story_id, s.story_id]
                    );
                    participant_avatars = responses.map(r => getSafeMediaUrl(r.avatar_url));

                    const [[countRow]] = await pool.query(
                        'SELECT COUNT(*) as count FROM stories WHERE parent_story_id = ?',
                        [s.story_id]
                    );
                    total_participants = countRow.count;
                } catch (e) {
                    console.error('Chain fetch error:', e);
                }
            }

            const layers = typeof s.story_layers === 'string' ? JSON.parse(s.story_layers) : (s.story_layers || []);
            const musicLayer = layers.find(l => l.type === 'music');
            
            // Map legacy fields for backwards compatibility
            const legacyStickers = layers.filter(l => l.type !== 'music').map(l => ({
                id: l.id,
                type: l.type,
                config: l.data || {},
                x: l.x,
                y: l.y,
                scale: l.scale,
                rotation: l.rotation
            }));
            
            const rawAudioUrl = musicLayer ? (musicLayer.data && musicLayer.data.url) : s.audio_url;
            const legacyMusicInfo = musicLayer ? musicLayer.data : (s.music_info ? (typeof s.music_info === 'string' ? JSON.parse(s.music_info) : s.music_info) : null);
            const legacyAudioStart = musicLayer ? (musicLayer.data && musicLayer.data.start) : s.audio_start;
            const legacyAudioDuration = musicLayer ? (musicLayer.data && musicLayer.data.duration) : s.audio_duration;
            // Music is served over the same HTTPS origin as the app. A raw Deezer
            // CDN URL is cross-origin, so AudioContext + CORS would fail and the
            // track would never be audible — route through the preview proxy.
            const legacyAudioUrl = resolveStoryAudioUrl(rawAudioUrl);

            map[s.user_id].stories.push({
                story_id: s.story_id,
                parent_story_id: s.parent_story_id,
                media_url: getSafeMediaUrl(s.media_url),
                media_type: s.media_type,
                type: s.type || 'media',
                collage_data: typeof s.collage_data === 'string' ? JSON.parse(s.collage_data) : s.collage_data,
                caption: s.caption,
                background: s.background,
                audio_url: getSafeMediaUrl(legacyAudioUrl),
                music_info: legacyMusicInfo,
                audio_source: s.audio_source || (musicLayer ? 'pixabay' : null),
                audio_start: legacyAudioStart,
                audio_duration: legacyAudioDuration,
                created_at: s.created_at,
                like_count: parseInt(s.like_count) || 0,
                is_liked: parseInt(s.is_liked) === 1,
                is_viewed: parseInt(s.is_viewed) === 1,
                comments_enabled: s.comments_enabled === null || s.comments_enabled === undefined ? 1 : !!s.comments_enabled,
                audience: s.audience || 'public',
                // Rich media metadata for premium card display
                thumbnail_url: getSafeMediaUrl(s.thumbnail_url),
                width: s.width || null,
                height: s.height || null,
                duration: s.duration ? parseFloat(s.duration) : null,
                file_size: s.file_size || null,
                processing_status: s.processing_status || null,
                story_layers: layers,
                story_duration: s.story_duration || 10,
                story_theme: s.story_theme,
                story_effects: typeof s.story_effects === 'string' ? JSON.parse(s.story_effects) : s.story_effects,
                stickers: legacyStickers.map(st => {
                    if (st.type === 'add_yours') {
                        return {
                            ...st,
                            config: {
                                ...st.config,
                                avatars: participant_avatars.length > 0 ? participant_avatars : (st.config?.avatars || []),
                                responses_count: total_participants || (st.config?.responses_count || 0)
                            }
                        };
                    }
                    return st;
                })
            });
        }

        // Per-group viewed state for the requester — drives ring style + unviewed badge
        for (const g of groups) {
            g.unviewed_count = g.stories.filter(st => !st.is_viewed).length;
            g.is_fully_viewed = g.unviewed_count === 0;
            g.has_close_friends = g.stories.some(st => st.audience === 'close_friends');
        }

        // BATCH 3: this key was only ever read — write it now (60s TTL) so the
        // read above and createStory's del() actually do something.
        try {
            await redisService.set(cacheKey, groups, 60);
        } catch (err) {
            logger.error('getStories cache write error:', err);
        }

        let orderedGroups = groups;
        try {
            const sicCore = require('../services/sic/SparkleIntelligenceCore');
            orderedGroups = await sicCore.getStoryRecommendations(currentUserId, groups);
        } catch (_) {
            // fail open
        }

        res.json(orderedGroups);
    } catch (error) {
        console.error('[Feed Controller] getStories error:', error.message, error.stack);
        res.status(500).json({
            error: 'Failed to fetch stories',
            debug: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
};


const createStory = async (req, res) => {
    try {
        const { 
            caption,
            audio_url = null,
            audio_source = null,
            audio_start = null,
            audio_duration = null,
            music_info = null
        } = req.body;
        let media_url = null;

        console.log('🎬 Story Create Attempt:', {
            hasFiles: !!req.files,
            hasFile: !!req.file,
            fileKeys: req.files ? Object.keys(req.files) : [],
            bodyType: req.body.type,
            textContent: !!req.body.text_content
        });

        if (req.files && req.files.media) {
            media_url = req.files.media[0].path || req.files.media[0].secure_url;
            console.log('📸 Story media from file upload (req.files.media):', media_url);
        } else if (req.file) {
            media_url = req.file.path || req.file.secure_url;
            console.log('📸 Story media from file upload (req.file):', media_url);
        } else if (req.files && Array.isArray(req.files) && req.files.length > 0) {
            media_url = req.files[0].path || req.files[0].secure_url;
            console.log('📸 Story media from file upload (req.files array):', media_url);
        } else if (req.body.media_url) {
            media_url = req.body.media_url;
            console.log('🔗 Story media from URL (media_url):', media_url);
        } else if (req.body.media) {
            media_url = req.body.media;
            console.log('🔗 Story media from URL (media):', media_url);
        }

        // ALWAYS Normalize media_url immediately to prevent .toLowerCase() crash or [object Object] DB entries
        if (media_url) {
            if (Array.isArray(media_url)) {
                media_url = media_url[0];
            }
            if (typeof media_url === 'object' && media_url !== null) {
                media_url = media_url.url || media_url.path || media_url.secure_url || null;
            }
            if (typeof media_url !== 'string' || media_url === '[object Object]') {
                media_url = null;
            }
        }

        if (!media_url && req.body.type !== 'text' && !req.body.text_content) {
            console.error('❌ No media provided in story request after checking all fields');
            return res.status(400).json({ error: 'Media is required for story' });
        }

        // For text-only stories, we use a placeholder or special value if the DB requires NOT NULL
        if ((req.body.type === 'text' || req.body.text_content) && !media_url) {
            media_url = 'text';
            req.body.type = 'text'; // Force type to text for consistency
        }

        const userId = req.user.userId || req.user.user_id;
        if (!userId) {
            console.error('❌ No user ID found in request:', req.user);
            return res.status(401).json({ error: 'User not authenticated' });
        }

        const storyId = crypto.randomUUID();

        // Determine media type
        let media_type = 'image';
        if (req.body.type === 'text') {
            media_type = 'text';
        } else if (req.files && req.files.media) {
            media_type = req.files.media[0].mimetype.startsWith('video') ? 'video' : 'image';
        } else if (req.file) {
            media_type = req.file.mimetype.startsWith('video') ? 'video' : 'image';
        } else if (req.files && Array.isArray(req.files) && req.files.length > 0) {
            media_type = req.files[0].mimetype.startsWith('video') ? 'video' : 'image';
        } else if (media_url) {
            // Try to determine from URL extension; fall back to an explicit
            // media_type from the body (moment reshare URLs often carry no
            // recognizable extension).
            const videoExtensions = STORY_VIDEO_SUPPORTED_EXTENSIONS;
            if (videoExtensions.some(ext => String(media_url).toLowerCase().includes(ext))) {
                media_type = 'video';
            } else if (req.body.media_type === 'video' || req.body.media_type === 'image') {
                media_type = req.body.media_type;
            } else {
                media_type = 'image';
            }
        }

        console.log('📝 Creating story with:', {
            storyId,
            userId,
            media_url,
            media_type,
            caption: caption || 'no caption'
        });

        // Map text content and config to DB columns
        const finalCaption = caption || req.body.text_content || null;
        const finalCollageData = req.body.collage_data || req.body.text_config || null;

        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const background = req.body.background || null;
        const parent_story_id = req.body.parent_story_id || null;
        const stickers = req.body.stickers || null;
        const type = req.body.type || 'media';
        const collage_data_val = finalCollageData;

        let thumbnail_url = null;
        if (req.files && req.files.thumbnail) {
            thumbnail_url = req.files.thumbnail[0].path || req.files.thumbnail[0].secure_url;
            console.log('📸 Story thumbnail from file upload:', thumbnail_url);
        } else if (req.body.thumbnail_url) {
            thumbnail_url = req.body.thumbnail_url;
        }

        const width = req.body.width ? parseInt(req.body.width) : null;
        const height = req.body.height ? parseInt(req.body.height) : null;
        const duration = req.body.duration ? parseFloat(req.body.duration) : null;
        const effectiveVideoDuration = req.body.video_duration ? parseFloat(req.body.video_duration) : duration;
        if (media_type === 'video' && Number.isFinite(effectiveVideoDuration) && effectiveVideoDuration > STORY_VIDEO_MAX_DURATION_SECONDS) {
            return res.status(400).json({
                error: `Story video duration cannot exceed ${STORY_VIDEO_MAX_DURATION_SECONDS} seconds`
            });
        }
        const file_size = req.body.file_size ? parseInt(req.body.file_size) : null;
        const processing_status = req.body.processing_status || 'PUBLISHED';

        // Parse music_info to populate audio_url / audio_duration if not provided directly
        let resolvedAudioUrl = audio_url;
        let resolvedAudioSource = audio_source;
        let resolvedAudioDuration = audio_duration;

        if (!resolvedAudioUrl && music_info) {
            try {
                const parsed = typeof music_info === 'string' ? JSON.parse(music_info) : music_info;
                if (parsed && parsed.audioUrl) {
                    resolvedAudioUrl = parsed.audioUrl;
                    resolvedAudioSource = resolvedAudioSource || 'pixabay';
                    resolvedAudioDuration = resolvedAudioDuration || parsed.duration || null;
                }
            } catch (e) {
                // music_info is not valid JSON — ignore
                logger.debug('createStory: music_info JSON.parse fallback', e?.message || e);
            }
        }

        // Normalise music_info to a stored string
        const musicInfoVal = music_info
            ? (typeof music_info === 'string' ? music_info : JSON.stringify(music_info))
            : null;

        // --- Premium Stories v2 Architecture: Layer Engine ---
        let story_layers = req.body.story_layers;
        if (typeof story_layers === 'string') {
            try {
                story_layers = JSON.parse(story_layers);
            } catch (e) {
                story_layers = null;
            }
        }

        // Backward compatibility: If no layers provided, compile them from stickers & music
        if (!story_layers) {
            story_layers = [];
            if (stickers) {
                try {
                    const parsedStickers = typeof stickers === 'string' ? JSON.parse(stickers) : stickers;
                    if (Array.isArray(parsedStickers)) {
                        parsedStickers.forEach((st, idx) => {
                            story_layers.push({
                                id: st.id || st.sticker_id || `st-${idx}-${Date.now()}`,
                                type: st.type || 'emoji',
                                x: st.x ?? 50,
                                y: st.y ?? 50,
                                nx: typeof st.nx === 'number' ? st.nx : Number(((st.x ?? 50) / 100).toFixed(4)),
                                ny: typeof st.ny === 'number' ? st.ny : Number(((st.y ?? 50) / 100).toFixed(4)),
                                scale: st.scale ?? 1,
                                rotation: st.rotation ?? 0,
                                opacity: 1,
                                zIndex: st.zIndex ?? (idx + 1),
                                locked: false,
                                hidden: false,
                                data: st.config || st.data || {}
                            });
                        });
                    }
                } catch (e) {
                    logger.debug('createStory: stickers JSON.parse fallback', e?.message || e);
                }
            }

            if (resolvedAudioUrl) {
                // Parse music metadata once — a crafted/legacy music_info string
                // must not crash createStory via unguarded JSON.parse.
                let musicMeta = null;
                try {
                    musicMeta = musicInfoVal ? JSON.parse(musicInfoVal) : null;
                } catch (e) {
                    musicMeta = null;
                }
                story_layers.push({
                    id: `music-${Date.now()}`,
                    type: 'music',
                    x: 50,
                    y: 75,
                    scale: 1,
                    rotation: 0,
                    opacity: 1,
                    zIndex: 20,
                    locked: false,
                    hidden: false,
                    data: {
                        trackId: musicMeta?.trackId || musicMeta?.id || 'legacy',
                        title: musicMeta?.title || 'Music',
                        artist: musicMeta?.artist || 'Unknown Artist',
                        url: resolvedAudioUrl,
                        start: audio_start || 0,
                        duration: resolvedAudioDuration || 15,
                        style: musicMeta?.style || 1,
                        thumbnailUrl: musicMeta?.thumbnailUrl || null
                    }
                });
            }
        }

        // --- Interactive sticker persistence (FK targets) -------------------
        // The layer engine is the display source of truth, but the interaction
        // endpoints key off FK rows: sticker_poll_votes.sticker_id ->
        // story_stickers.sticker_id and add_yours_responses.prompt_id ->
        // add_yours_prompts.prompt_id. The composer layers only ever lived in
        // story_layers JSON, so those rows were never created and every vote /
        // response 500'd. Register the layer ids the client actually votes
        // with (the LAYER'S OWN id) here, and serialise the (possibly
        // normalised) id back into story_layers so the viewer keeps voting
        // with the id that was persisted.
        const stickerRows = [];
        const addYoursPromptRows = [];
        if (Array.isArray(story_layers)) {
            const seenStickerIds = new Set();
            const layerNumber = (value, fallback) => {
                if (value === null || value === undefined || value === '') return fallback;
                const parsed = Number(value);
                return Number.isFinite(parsed) ? parsed : fallback;
            };
            for (const layer of story_layers) {
                if (!layer || (layer.type !== 'poll' && layer.type !== 'add_yours' && layer.type !== 'reaction' && layer.type !== 'quiz')) continue;

                // story_stickers.sticker_id is CHAR(36): keep the client id, but
                // normalise anything unusable (missing, non-string, too long,
                // duplicated inside one story) onto an id that fits.
                let stickerId = typeof layer.id === 'string' ? layer.id : '';
                if (!stickerId || stickerId.length > 36 || seenStickerIds.has(stickerId)) {
                    stickerId = crypto.randomUUID();
                }
                layer.id = stickerId;
                seenStickerIds.add(stickerId);

                stickerRows.push([
                    stickerId,
                    storyId,
                    layer.type,
                    JSON.stringify(layer.data ?? layer.config ?? {}),
                    layerNumber(layer.x, 50),
                    layerNumber(layer.y, 50),
                    layerNumber(layer.scale, 1),
                    layerNumber(layer.rotation, 0)
                ]);

                if (layer.type === 'add_yours') {
                    const layerData = layer.data ?? layer.config ?? {};
                    if (typeof layerData.prompt === 'string' && layerData.prompt.trim()) {
                        addYoursPromptRows.push([stickerId, userId, layerData.prompt.slice(0, 255)]);
                    }
                }
            }
        }

        const storyLayersVal = story_layers ? JSON.stringify(story_layers) : null;

        // Story duration (from enum or fallback)
        let storyDurationVal = 10;
        if (req.body.story_duration) {
            storyDurationVal = parseInt(req.body.story_duration) || 10;
        } else if (duration) {
            const durVal = parseFloat(duration);
            if (durVal <= 5) storyDurationVal = 5;
            else if (durVal <= 10) storyDurationVal = 10;
            else if (durVal <= 15) storyDurationVal = 15;
            else storyDurationVal = 30;
        }

        const storyThemeVal = req.body.story_theme || null;
        const storySettingsSvc = require('../services/StorySettingsService');
        const userDefaults = await storySettingsSvc.getSettings(userId).catch(() => ({}));
        const storyAudienceVal = resolveStoryAudience(req.body.audience || userDefaults.default_audience);
        const replyPrivacyVal = ['everyone', 'followers', 'off'].includes(req.body.reply_privacy)
            ? req.body.reply_privacy
            : (userDefaults.reply_policy === 'close_friends' ? 'followers' : (userDefaults.reply_policy || 'everyone'));
        const allowSharingVal = req.body.allow_sharing !== undefined ? (req.body.allow_sharing === true || req.body.allow_sharing === 'true' || req.body.allow_sharing === 1 ? 1 : 0) : (userDefaults.allow_sharing !== false ? 1 : 0);
        const allowMsgSharingVal = req.body.allow_message_sharing !== undefined ? (req.body.allow_message_sharing === true || req.body.allow_message_sharing === 'true' || req.body.allow_message_sharing === 1 ? 1 : 0) : (userDefaults.allow_message_sharing !== false ? 1 : 0);
        const saveToGalleryVal = req.body.save_to_gallery !== undefined ? (req.body.save_to_gallery === true || req.body.save_to_gallery === 'true' || req.body.save_to_gallery === 1 ? 1 : 0) : (userDefaults.auto_save_device ? 1 : 0);
        const saveToArchiveVal = req.body.save_to_archive !== undefined ? (req.body.save_to_archive === true || req.body.save_to_archive === 'true' || req.body.save_to_archive === 1 ? 1 : 0) : (userDefaults.save_to_archive !== false ? 1 : 0);
        const storyEffectsVal = req.body.story_effects 
            ? (typeof req.body.story_effects === 'string' ? req.body.story_effects : JSON.stringify(req.body.story_effects))
            : null;

        // Video Trimming via Cloudinary Transformations
        let trimStart = req.body.video_start || audio_start || null;
        let trimDuration = req.body.video_duration || resolvedAudioDuration || null;

        // Try to pull visual trim boundaries from a music layer if it is defined
        if (Array.isArray(story_layers)) {
            const musicLayer = story_layers.find(l => l.type === 'music');
            if (musicLayer && musicLayer.data) {
                if (!trimStart && musicLayer.data.start !== undefined) trimStart = musicLayer.data.start;
                if (!trimDuration && musicLayer.data.duration !== undefined) trimDuration = musicLayer.data.duration;
            }
        }

        let finalMediaUrl = media_url;
        if (media_type === 'video' && finalMediaUrl && finalMediaUrl.includes('res.cloudinary.com')) {
            finalMediaUrl = trimCloudinaryVideo(finalMediaUrl, trimStart, trimDuration);
            console.log('✂️ Cloudinary video trimmed URL:', finalMediaUrl);
        }

        await pool.query(
            `INSERT INTO stories (
                story_id, user_id, media_url, media_type, caption, 
                background, audio_url, audio_source, audio_start, audio_duration,
                like_count, share_count, expires_at, parent_story_id, stickers,
                music_info, type, collage_data,
                thumbnail_url, width, height, duration, file_size, processing_status,
                story_layers, story_duration, story_version, story_theme, story_effects, audience,
                reply_privacy, allow_sharing, allow_message_sharing, save_to_gallery, save_to_archive
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                storyId, userId, finalMediaUrl, media_type, finalCaption,
                background, resolvedAudioUrl, resolvedAudioSource, audio_start, resolvedAudioDuration,
                expiresAt, parent_story_id, stickers,
                musicInfoVal, type, collage_data_val,
                thumbnail_url, width, height, duration, file_size, processing_status,
                storyLayersVal, storyDurationVal, 1, storyThemeVal, storyEffectsVal, storyAudienceVal,
                replyPrivacyVal, allowSharingVal, allowMsgSharingVal, saveToGalleryVal, saveToArchiveVal
            ]
        );

        // Snapshot audience & per-story override at publish time so future default changes never alter existing stories
        try {
            let customIdsJson = null;
            if (storyAudienceVal === 'custom' || storyAudienceVal === 'only_share_with') {
                const members = await storySettingsSvc.listAudienceMembers(userId, storyAudienceVal);
                customIdsJson = JSON.stringify(members.map((m) => m.user_id));
            }
            const hiddenMembers = await storySettingsSvc.listAudienceMembers(userId, 'hidden');
            const excludedJson = hiddenMembers.length ? JSON.stringify(hiddenMembers.map((m) => m.user_id)) : null;

            await pool.query(
                `INSERT INTO story_settings_overrides (
                    story_id, audience_type, custom_member_ids_json, excluded_user_ids_json,
                    reply_policy, allow_reactions, allow_likes, allow_sharing, allow_resharing,
                    allow_message_sharing, allow_external_sharing, allow_mentions
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    storyId,
                    storyAudienceVal,
                    customIdsJson,
                    excludedJson,
                    req.body.reply_policy || userDefaults.reply_policy || replyPrivacyVal,
                    userDefaults.allow_reactions !== false ? 1 : 0,
                    userDefaults.allow_likes !== false ? 1 : 0,
                    allowSharingVal,
                    userDefaults.allow_resharing !== false ? 1 : 0,
                    allowMsgSharingVal,
                    userDefaults.allow_external_sharing !== false ? 1 : 0,
                    userDefaults.allow_mentions !== false ? 1 : 0,
                ]
            );
        } catch (snapErr) {
            logger.warn(`createStory: snapshot override skipped for ${storyId}: ${snapErr.message}`);
        }

        // Persist the interactive sticker rows so the vote / response endpoints
        // have FK targets. Purely additive: story_layers stays the display
        // source of truth, so a failure here must never fail the publish.
        if (stickerRows.length > 0) {
            try {
                await pool.query(
                    `INSERT INTO story_stickers (sticker_id, story_id, type, config, position_x, position_y, scale, rotation)
                     VALUES ?`,
                    [stickerRows]
                );

                if (addYoursPromptRows.length > 0) {
                    await pool.query(
                        'INSERT INTO add_yours_prompts (prompt_id, creator_id, text) VALUES ?',
                        [addYoursPromptRows]
                    );
                }
                console.log(`✅ Persisted ${stickerRows.length} interactive sticker row(s) for story ${storyId}`);
            } catch (stickerErr) {
                console.error('⚠️ Interactive sticker persistence failed (non-critical):', stickerErr.message);
                logger.warn(`createStory: sticker persistence skipped for ${storyId}: ${stickerErr.message}`);
            }
        }

        // Register media in the centralized Cloudinary architecture
        if (finalMediaUrl && finalMediaUrl !== 'text') {
            try {
                // Generate a lightweight hash heuristic to detect duplicate uploads
                const fileSizeBytes = req.files?.media ? req.files.media[0].size : (req.file ? req.file.size : 0);
                const originalName = req.files?.media ? req.files.media[0].originalname : (req.file ? req.file.originalname : 'unknown');
                const hashChecksum = crypto.createHash('md5').update(`${userId}-${fileSizeBytes}-${originalName}`).digest('hex');

                // Check for duplicates before registering
                const duplicate = await MediaService.findDuplicate(userId, hashChecksum);
                if (!duplicate) {
                    await MediaService.registerMedia({
                        ownerId: userId,
                        category: 'story',
                        cloudinaryPublicId: req.files && req.files.media ? req.files.media[0].filename : (req.file ? req.file.filename : 'url_import_' + storyId),
                        secureUrl: media_url,
                        thumbnailUrl: thumbnail_url,
                        lifecycleState: 'active',
                        expiresAt: expiresAt,
                        isReusable: true, // Stories are reusable for Memories/Highlights
                        referencedByFeatures: ['stories'],
                        fileSizeBytes: fileSizeBytes,
                        hashChecksum: hashChecksum
                    });
                    console.log('✅ Story media registered in Cloudinary architecture.');
                }
            } catch (mediaErr) {
                console.error('⚠️ Media registry failed (non-critical):', mediaErr.message);
            }
        }

        console.log('✅ Story created successfully:', storyId);

        // Invalidate story cache so the dashboard immediately reflects the new story
        try {
            const redisService = require('../services/redis.service');
            await redisService.del(`stories:active:${userId}`);
            console.log('🗑️ Stories cache invalidated for user:', userId);
        } catch (cacheErr) {
            console.warn('⚠️ Cache invalidation failed (non-critical):', cacheErr.message);
        }

        // Broadcast story published via Socket.IO
        try {
            const io = req.app.get('io');
            if (io) {
                io.emit('story:published', {
                    story_id: storyId,
                    user_id: userId,
                    media_url,
                    media_type,
                    thumbnail_url,
                    created_at: new Date()
                });
                console.log('📡 Story WebSocket event emitted for user:', userId);
            }
        } catch (socketErr) {
            console.warn('⚠️ WebSocket broadcast failed (non-critical):', socketErr.message);
        }

        // Create a notification for the user that their story was published successfully
        try {
            const { v4: uuidv4 } = require('uuid');
            const notificationId = uuidv4();
            await pool.query(
                `INSERT INTO notifications (
                    notification_id, user_id, type, title, content, 
                    related_id, related_type, actor_id, action_url, aggregation_count
                ) VALUES (?, ?, 'story_published', 'Story Published', 'Your story has been uploaded and is now live! 🌟', ?, 'story', ?, ?, 1)`,
                [
                    notificationId,
                    userId,
                    storyId,
                    userId,
                    `/stories/${userId}`
                ]
            );
            console.log('✅ Success notification created for user story.');
        } catch (notifErr) {
            console.error('⚠️ Failed to create notification for story publish:', notifErr.message);
        }

        res.status(201).json({
            status: 'success',
            message: 'Story created',
            story_id: storyId
        });

    } catch (error) {
        console.error('❌ Create Story Error:', error);
        logger.error('Create Story Error:', error);
        serverError(res, error);
    }
};

const { acquireActionLock } = require('../utils/actionGuard');

// toggle like on a story and notify owner
const likeStory = async (req, res) => {
    let connection;
    try {
        const storyId = req.params.id;
        const userId = req.user.userId || req.user.user_id;

        console.log(`📝 Like story request - Story: ${storyId}, User: ${userId}`);

        if (!storyId || !userId) {
            return res.status(400).json({ error: 'Missing storyId or userId' });
        }

        // Action Deduplication (Priority 1)
        const allowed = await acquireActionLock(userId, storyId, 'like_story', 2);
        if (!allowed) {
            console.log('🔒 Action deduped: like_story');
            return res.json({ success: true, action: 'deduped', liked: true }); // Assume liked for frontend consistency on spam
        }

        // Get connection for transaction
        connection = await pool.getConnection();
        await connection.beginTransaction();

        // Check if story exists and LOCK it to prevent deadlocks during concurrent likes
        const [storiesFound] = await connection.query(
            'SELECT story_id, user_id, created_at FROM stories WHERE story_id = ? FOR UPDATE',
            [storyId]
        );

        if (!storiesFound || storiesFound.length === 0) {
            await connection.rollback();
            return res.status(404).json({ error: 'Story not found' });
        }

        // Expired stories and hidden-from-you stories are not interactable
        const gate = await storyInteractionError(storiesFound[0], userId, connection);
        if (gate) {
            await connection.rollback();
            return res.status(gate.status).json({ error: gate.error });
        }

        // Check if already liked
        const [existingRows] = await connection.query(
            'SELECT like_id FROM story_likes WHERE story_id = ? AND user_id = ? FOR UPDATE',
            [storyId, userId]
        );

        let liked = false;
        if (existingRows && existingRows.length > 0) {
            // Unlike
            await connection.query('DELETE FROM story_likes WHERE story_id = ? AND user_id = ?', [storyId, userId]);
            await connection.query(
                'UPDATE stories SET like_count = GREATEST(COALESCE(like_count, 0) - 1, 0) WHERE story_id = ?',
                [storyId]
            );
            liked = false;
            console.log('👎 Story unliked');
        } else {
            // Like
            const likeId = crypto.randomUUID();
            await connection.query(
                'INSERT INTO story_likes (like_id, story_id, user_id) VALUES (?, ?, ?)',
                [likeId, storyId, userId]
            );
            await connection.query(
                'UPDATE stories SET like_count = COALESCE(like_count, 0) + 1 WHERE story_id = ?',
                [storyId]
            );
            liked = true;
            console.log('👍 Story liked');

            // Create notification for story owner (if not self)
            const storyData = storiesFound[0];
            if (storyData.user_id !== userId) {
                try {
                    const [actor] = await connection.query('SELECT name FROM users WHERE user_id = ?', [userId]);
                    await notificationController.createNotification({
                        user_id: storyData.user_id,
                        type: 'story_like',
                        title: 'New Story Love',
                        content: `Someone just loved your story!`,
                        actor_id: userId,
                        actor_name: actor[0]?.name,
                        action_url: `/stories/${storyData.user_id}`
                    }, connection);
                } catch (notifErr) {
                    logger.error('Notification error (ignoring):', notifErr);
                }
            }
        }

        await connection.commit();
        res.json({ success: true, liked, action: liked ? 'liked' : 'unliked' });

    } catch (error) {
        if (connection) await connection.rollback();
        logger.error('Like story error:', error);
        serverError(res, error);
    } finally {
        if (connection) connection.release();
    }
};

// get all expired stories for the current user (archive).
// This is the CANONICAL archive route (/stories/archive); /highlights/archive
// stays mounted for compat but returns a different shape. Both envelopes are
// documented here so a client can tell which one it is talking to.
const getStoryArchive = async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;

        // Find stories older than 24 hours
        const [rows] = await pool.query(`
            SELECT * FROM stories
            WHERE user_id = ?
            AND created_at < NOW() - INTERVAL 24 HOUR
            ORDER BY created_at DESC
        `, [userId]);

        const sanitizedStories = rows.map(s => ({
            id: s.story_id,
            media_url: s.media_url,
            media_type: s.media_type,
            caption: s.caption || null,
            thumbnail_url: s.thumbnail_url || null,
            audience: s.audience || null,
            is_archived: !!s.is_archived,
            created_at: s.created_at
        }));

        res.json({ success: true, stories: sanitizedStories, total: sanitizedStories.length });
    } catch (error) {
        logger.error('Get Story Archive Error:', error);
        res.status(500).json({ error: 'Failed to fetch archive' });
    }
};

const deleteStory = async (req, res) => {
    try {
        const storyId = req.params.id;
        const userId = req.user.userId || req.user.user_id;

        if (!storyId) return res.status(400).json({ error: 'Missing story ID' });

        // Read the story's media URLs before the row disappears.
        const [stories] = await pool.query(
            'SELECT media_url, thumbnail_url, audio_url FROM stories WHERE story_id = ? AND user_id = ?',
            [storyId, userId]
        );

        if (!stories || stories.length === 0) {
            return res.status(404).json({ error: 'Story not found or unauthorized' });
        }

        const [result] = await pool.query(
            'DELETE FROM stories WHERE story_id = ? AND user_id = ?',
            [storyId, userId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: 'Story not found or unauthorized' });
        }

        // Cloudinary + media_registry cleanup — never blocks the delete.
        try {
            await MediaService.deleteMediaForUrls([
                stories[0].media_url,
                stories[0].thumbnail_url,
                stories[0].audio_url
            ]);
        } catch (mediaErr) {
            logger.error('Delete story: media cleanup failed (ignored):', mediaErr.message);
        }

        try {
            const redisService = require('../services/redis.service');
            await redisService.del(`stories:active:${userId}`);
        } catch { /* ignore */ }

        try {
            const io = require('../socket').getIO();
            if (io) {
                io.emit('story:deleted', { storyId, userId });
            }
        } catch { /* ignore */ }

        res.json({ success: true, message: 'Story deleted successfully' });
    } catch (error) {
        logger.error('Delete story error:', error);
        res.status(500).json({ error: 'Failed to delete story' });
    }
};

// get like count + whether current user liked
const getStoryLikes = async (req, res) => {
    try {
        const storyId = req.params.id;
        const userId = req.user.userId || req.user.user_id;

        const [[countRow]] = await pool.query('SELECT like_count FROM stories WHERE story_id = ?', [storyId]);
        const [[exists]] = await pool.query('SELECT 1 FROM story_likes WHERE story_id = ? AND user_id = ?', [storyId, userId]);

        res.json({
            like_count: (countRow && countRow.like_count) || 0,
            liked: !!exists
        });
    } catch (error) {
        logger.error('Get story likes error:', error);
        res.status(500).json({ error: 'Failed to fetch likes' });
    }
};

// record a share on a story and notify owner
const shareStory = async (req, res) => {
    let connection;
    try {
        const storyId = req.params.id;
        const userId = req.user.userId || req.user.user_id;

        console.log(`📝 Share story request - Story: ${storyId}, User: ${userId}`);

        // Validate inputs
        if (!storyId || !userId) {
            return res.status(400).json({ error: 'Missing storyId or userId' });
        }

        // Action Deduplication
        const allowed = await acquireActionLock(userId, storyId, 'share_story', 5); // 5 sec block for share
        if (!allowed) {
            console.log('🔒 Action deduped: share_story');
            return res.json({ success: true, share_count: 0, deduped: true });
        }

        // First check if story exists
        const [story] = await pool.query('SELECT story_id, user_id, created_at, allow_sharing FROM stories WHERE story_id = ?', [storyId]);
        if (!story || story.length === 0) {
            console.log('❌ Story not found:', storyId);
            return res.status(404).json({ error: 'Story not found' });
        }

        // Expired stories and hidden-from-you stories are not shareable
        const gate = await storyInteractionError(story[0], userId);
        if (gate) {
            return res.status(gate.status).json({ error: gate.error });
        }

        // The owner's sharing switch (stories.allow_sharing, DEFAULT 1) is only
        // persisted in updateStorySettings — enforce it on the read path too.
        if (!storyFlagEnabled(story[0].allow_sharing)) {
            return res.status(403).json({ error: 'Sharing is turned off for this story' });
        }

        // Get connection for transaction
        connection = await pool.getConnection();
        await connection.beginTransaction();

        // Record share
        const shareId = crypto.randomUUID();
        await connection.query(
            'INSERT INTO story_shares (share_id, story_id, user_id) VALUES (?, ?, ?)',
            [shareId, storyId, userId]
        );

        await connection.query(
            'UPDATE stories SET share_count = COALESCE(share_count, 0) + 1 WHERE story_id = ?',
            [storyId]
        );

        console.log('📤 Story share recorded');

        // Create notification for story owner (if not self)
        if (story[0].user_id !== userId) {
            try {
                const [actor] = await connection.query(
                    'SELECT name FROM users WHERE user_id = ?',
                    [userId]
                );
                const notificationId = crypto.randomUUID();
                await connection.query(
                    `INSERT INTO notifications (notification_id, user_id, type, title, content, actor_id, action_url) 
                     VALUES (?, ?, 'story_share', 'Story Spreading', 'Someone shared your story with their circle', ?, ?)`,
                    [
                        notificationId,
                        story[0].user_id,
                        userId,
                        `/stories/${story[0].user_id}`
                    ]
                );
                console.log('📨 Notification created for story share');
            } catch (notifErr) {
                logger.error('Failed to create notification:', notifErr);
                // Continue even if notification fails
            }
        }

        await connection.commit();

        // Get updated share count
        const [[info]] = await pool.query('SELECT share_count FROM stories WHERE story_id = ?', [storyId]);
        const shareCount = info?.share_count || 0;

        console.log(`✅ Story shared successfully, total shares: ${shareCount}`);
        res.json({ success: true, share_count: shareCount });

    } catch (error) {
        if (connection) await connection.rollback();
        logger.error('Share Story Error:', error);
        console.error('❌ Share story error details:', error.message);
        serverError(res, error);
    } finally {
        if (connection) connection.release();
    }
};

const viewStory = async (req, res) => {
    try {
        const storyId = req.params.id;
        const userId = req.user.userId || req.user.user_id;

        // Owners never view-mark their own stories — otherwise they would
        // appear in their own viewer list like a different account.
        const [storyRows] = await pool.query('SELECT user_id, created_at FROM stories WHERE story_id = ?', [storyId]);
        if (storyRows.length === 0) {
            return res.status(404).json({ error: 'Story not found' });
        }
        if (String(storyRows[0].user_id) === String(userId)) {
            return res.json({ success: true, skipped: true });
        }

        // Do not record views on expired stories or from hidden viewers
        const gate = await storyInteractionError(storyRows[0], userId);
        if (gate) {
            return res.status(gate.status).json({ error: gate.error });
        }

        const viewId = crypto.randomUUID();
        await pool.query(
            'INSERT IGNORE INTO story_views (view_id, story_id, user_id) VALUES (?, ?, ?)',
            [viewId, storyId, userId]
        );

        await pool.query(
            // The owner's own view never counts — otherwise the story shows
            // "N views" that includes the author (WhatsApp/Facebook semantics).
            'UPDATE stories SET view_count = (SELECT COUNT(*) FROM story_views WHERE story_id = ? AND user_id != ?) WHERE story_id = ?',
            [storyId, userId, storyId]
        );

        try {
            const io = require('../socket').getIO();
            if (io) {
                io.to(`user:${userId}`).emit('story:viewed', {
                    storyId,
                    ownerId: storyRows[0].user_id
                });
            }
        } catch { /* ignore */ }

        res.json({ success: true });
    } catch (error) {
        logger.error('View Story Error:', error);
        res.status(500).json({ error: 'Failed to record view' });
    }
};

const addStoryComment = async (req, res) => {
    try {
        const storyId = req.params.id;
        const userId = req.user.userId || req.user.user_id;
        const { text } = req.body;

        if (!text) return res.status(400).json({ error: 'Comment text is required' });

        // Story must exist, be active, not hidden from commenter, comments on
        const [storyRows] = await pool.query(
            'SELECT user_id, created_at, comments_enabled, allow_message_sharing, reply_privacy FROM stories WHERE story_id = ?',
            [storyId]
        );
        if (!storyRows.length) return res.status(404).json({ error: 'Story not found' });
        const gate = await storyInteractionError(storyRows[0], userId);
        if (gate) return res.status(gate.status).json({ error: gate.error });
        // comments_enabled is read off the row: 0/false turns comments off,
        // while NULL (never toggled) keeps the DEFAULT 1 behaviour.
        if (!areStoryCommentsEnabled(storyRows[0].comments_enabled)) {
            return res.status(403).json({ error: 'Comments are turned off for this story' });
        }
        // The owner's sharing switches decide who may reply: allow_message_sharing
        // off closes replies entirely, reply_privacy narrows the audience.
        if (!storyFlagEnabled(storyRows[0].allow_message_sharing)) {
            return res.status(403).json({ error: 'Replies are turned off for this story' });
        }
        const replyPrivacy = resolveReplyPrivacy(storyRows[0].reply_privacy);
        if (replyPrivacy === 'off') {
            return res.status(403).json({ error: 'Replies are turned off for this story' });
        }
        if (replyPrivacy === 'followers') {
            const [followRows] = await pool.query(
                'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ? LIMIT 1',
                [userId, storyRows[0].user_id]
            );
            if (!followRows.length) {
                return res.status(403).json({ error: 'Only followers can reply to this story' });
            }
        }

        const commentId = crypto.randomUUID();
        await pool.query(
            'INSERT INTO story_comments (comment_id, story_id, user_id, text) VALUES (?, ?, ?, ?)',
            [commentId, storyId, userId, text]
        );

        // Notify the story author (if not self) — the viewer list already
        // covers story views, so only replies reach the bell.
        if (storyRows[0].user_id !== userId) {
            try {
                const [actor] = await pool.query('SELECT name FROM users WHERE user_id = ?', [userId]);
                const notificationId = await notificationController.createNotification({
                    user_id: storyRows[0].user_id,
                    type: 'story_reply',
                    title: 'New Story Reply',
                    content: 'Someone replied to your story!',
                    actor_id: userId,
                    actor_name: actor[0]?.name,
                    action_url: `/stories/${storyRows[0].user_id}`
                }, pool);
                if (notificationId) console.log('📨 Notification created for story reply');
            } catch (notifErr) {
                logger.error('Notification error (ignoring):', notifErr);
            }
        }

        res.json({ success: true, comment_id: commentId });
    } catch (error) {
        logger.error('Add Story Comment Error:', error);
        res.status(500).json({ error: 'Failed to post comment' });
    }
};

const getStoryComments = async (req, res) => {
    try {
        const storyId = req.params.id;
        const viewerId = req.user.userId || req.user.user_id;
        const [storyRows] = await pool.query(
            'SELECT user_id, audience, created_at, comments_enabled FROM stories WHERE story_id = ?',
            [storyId]
        );
        if (!storyRows.length) return res.status(404).json({ error: 'Story not found' });
        const story = storyRows[0];

        // Same visibility gate as the feed: private audiences (only_me /
        // close_friends / followers-only) must not leak their comment threads.
        const allowed = await canViewStory(pool, story, viewerId);
        if (!allowed) {
            return res.status(403).json({ error: 'This story is private' });
        }

        // Comments off closes the public read path; the owner keeps access to
        // their own thread (the toggle only ever hid it from everyone else).
        const isOwner = String(story.user_id) === String(viewerId);
        if (!areStoryCommentsEnabled(story.comments_enabled) && !isOwner) {
            return res.status(403).json({ error: 'Comments are turned off for this story' });
        }

        const [comments] = await pool.query(`
            SELECT sc.*, u.username, u.avatar_url 
            FROM story_comments sc
            JOIN users u ON sc.user_id = u.user_id
            WHERE sc.story_id = ?
            ORDER BY sc.created_at DESC
        `, [storyId]);
        // Avatars go through the same sanitiser the rest of the feed uses.
        res.json(comments.map(c => ({ ...c, avatar_url: getSafeMediaUrl(c.avatar_url) })));
    } catch (error) {
        logger.error('Get Story Comments Error:', error);
        res.status(500).json({ error: 'Failed to fetch comments' });
    }
};

const updateStorySettings = async (req, res) => {
    try {
        const storyId = req.params.id;
        const userId = req.user.userId || req.user.user_id;
        const storySettingsSvc = require('../services/StorySettingsService');
        const result = await storySettingsSvc.updatePerStorySettings(storyId, userId, req.body || {});
        res.json(result);
    } catch (error) {
        logger.error('Update Story Settings Error:', error);
        res.status(error.status || 500).json({ error: error.message || 'Failed to update settings' });
    }
};

const getStoryViewers = async (req, res) => {
    try {
        const storyId = req.params.id;
        const userId = req.user.userId || req.user.user_id;

        // Only the story's owner may see who viewed/liked/shared it
        const [storyRows] = await pool.query('SELECT user_id FROM stories WHERE story_id = ?', [storyId]);
        if (!storyRows.length) {
            return res.status(404).json({ error: 'Story not found' });
        }
        const ownerId = storyRows[0].user_id;
        if (String(ownerId) !== String(userId)) {
            return res.status(403).json({ error: 'Only the story owner can see viewers' });
        }

        // UNION collapses rows that tie on created_at in an arbitrary order, so
        // the viewer row order used to shuffle between two identical requests.
        // Order by the (user, interaction) pair and break ties on a stable key:
        // type is deterministic per source table, user_id is unique per user.
        // A user who both viewed AND liked still yields two rows — the tiebreak
        // keeps view-before-like-before-share stable instead of random.
        const [viewers] = await pool.query(`
            SELECT u.user_id, u.username, u.name, u.avatar_url, 'view' as type, sv.created_at
            FROM story_views sv
            JOIN users u ON sv.user_id = u.user_id
            WHERE sv.story_id = ? AND (? IS NULL OR sv.user_id != ?)
            UNION
            SELECT u.user_id, u.username, u.name, u.avatar_url, 'like' as type, sl.created_at
            FROM story_likes sl
            JOIN users u ON sl.user_id = u.user_id
            WHERE sl.story_id = ? AND (? IS NULL OR sl.user_id != ?)
            UNION
            SELECT u.user_id, u.username, u.name, u.avatar_url, 'share' as type, ss.created_at
            FROM story_shares ss
            JOIN users u ON ss.user_id = u.user_id
            WHERE ss.story_id = ? AND (? IS NULL OR ss.user_id != ?)
            ORDER BY created_at DESC, type ASC, user_id ASC
        `, [storyId, ownerId, ownerId, storyId, ownerId, ownerId, storyId, ownerId, ownerId]);

        // Page the ordered set so a viral story's viewer list cannot be fetched
        // (and rendered) in one unbounded response. The body stays the plain row
        // array StoryViewer already parses; pagination travels in headers so no
        // existing caller has to change.
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
        const start = (page - 1) * limit;
        const total = viewers.length;
        const rows = viewers.slice(start, start + limit);

        res.set('X-Total-Count', String(total));
        res.set('X-Page', String(page));
        res.set('X-Per-Page', String(limit));
        res.json(rows);
    } catch (error) {
        logger.error('Get Viewers Error:', error);
        res.status(500).json({ error: 'Failed to fetch viewers' });
    }
};

const archiveStory = async (req, res) => {
    try {
        const storyId = req.params.id;
        const userId = req.user.userId || req.user.user_id;

        const [result] = await pool.query(
            'UPDATE stories SET is_archived = 1 WHERE story_id = ? AND user_id = ?',
            [storyId, userId]
        );

        if (result.affectedRows === 0) {
            return res.status(403).json({ error: 'Unauthorized or story not found' });
        }

        res.json({ success: true, message: 'Story archived' });
    } catch (error) {
        logger.error('Archive Story Error:', error);
        res.status(500).json({ error: 'Failed to archive story' });
    }
};

const toggleStoryComments = async (req, res) => {
    try {
        const storyId = req.params.id;
        const userId = req.user.userId || req.user.user_id;

        const [stories] = await pool.query('SELECT comments_enabled FROM stories WHERE story_id = ? AND user_id = ?', [storyId, userId]);
        if (stories.length === 0) return res.status(404).json({ error: 'Story not found' });

        // comments_enabled is DEFAULT 1, so NULL means "never toggled" = ON:
        // the first toggle must turn comments OFF, not ON.
        const newStatus = areStoryCommentsEnabled(stories[0].comments_enabled) ? 0 : 1;
        await pool.query('UPDATE stories SET comments_enabled = ? WHERE story_id = ?', [newStatus, storyId]);

        res.json({ success: true, comments_enabled: newStatus });
    } catch (error) {
        logger.error('Toggle Comments Error:', error);
        res.status(500).json({ error: 'Failed to toggle comments' });
    }
};

const hideStoryFromUser = async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const blockedUserId = req.body.blockedUserId;

        if (!blockedUserId) return res.status(400).json({ error: 'Blocked User ID is required' });

        const blockId = crypto.randomUUID();
        await pool.query(
            'INSERT IGNORE INTO story_privacy_blocks (block_id, user_id, blocked_user_id) VALUES (?, ?, ?)',
            [blockId, userId, blockedUserId]
        );

        res.json({ success: true, message: 'Story hidden from user' });
    } catch (error) {
        logger.error('Hide Story Error:', error);
        res.status(500).json({ error: 'Failed to hide story' });
    }
};

// GET /stories/privacy/hidden — list the users whose stories the caller has
// hidden, with the profile info the privacy sheet renders. Ordered by the
// block's created_at (then id) so pagination is deterministic.
const getHiddenStoryUsers = async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;

        const [rows] = await pool.query(`
            SELECT b.block_id, b.blocked_user_id, b.created_at,
                   u.user_id, u.username, u.name, u.avatar_url
            FROM story_privacy_blocks b
            JOIN users u ON b.blocked_user_id = u.user_id
            WHERE b.user_id = ?
            ORDER BY b.created_at DESC, b.block_id ASC
        `, [userId]);

        res.json({ success: true, hidden: rows, total: rows.length });
    } catch (error) {
        logger.error('Get Hidden Story Users Error:', error);
        res.status(500).json({ error: 'Failed to fetch hidden users' });
    }
};

// DELETE /stories/privacy/hidden/:userId — undo a hide. Errors when the block
// never existed so the caller cannot treat a typo'd id as a successful unhide.
const unhideStoryFromUser = async (req, res) => {
    try {
        const userId = req.user.userId || req.user.user_id;
        const blockedUserId = req.params.userId;

        if (!blockedUserId) return res.status(400).json({ error: 'User ID is required' });

        const [result] = await pool.query(
            'DELETE FROM story_privacy_blocks WHERE user_id = ? AND blocked_user_id = ?',
            [userId, blockedUserId]
        );

        if (!result || result.affectedRows === 0) {
            return res.status(404).json({ error: 'No hidden story found for that user' });
        }

        res.json({ success: true, message: 'Story unhidden' });
    } catch (error) {
        logger.error('Unhide Story Error:', error);
        res.status(500).json({ error: 'Failed to unhide story' });
    }
};

// GET /stories/single/:id — resolve a single story by its own ID.
// Used by the /story/:storyId snapshot page (expired-story memorial card)
// and by StoryViewer when a link was shared with a story_id instead of the
// owner's user_id.
const getSingleStory = async (req, res) => {
    try {
        const storyId = req.params.id;
        const [rows] = await pool.query(`
            SELECT s.story_id, s.user_id, s.media_url, s.media_type, s.caption,
                   s.like_count, s.created_at, s.audience,
                   u.username, u.name AS user_name, u.avatar_url
            FROM stories s
            JOIN users u ON s.user_id = u.user_id
            WHERE s.story_id = ?
        `, [storyId]);
        if (!rows.length) return res.status(404).json({ error: 'Story not found' });

        const s = rows[0];
        // Link-shared stories must not leak private audiences: a shared link
        // resolves here, so apply the same visibility rule as the feed.
        const viewerId = req.user.userId || req.user.user_id;
        const allowed = await canViewStory(pool, s, viewerId);
        if (!allowed) {
            return res.status(403).json({ error: 'This story is private' });
        }
        const isExpired = new Date(s.created_at).getTime() < Date.now() - 24 * 60 * 60 * 1000;

        res.json({
            story: {
                story_id: s.story_id,
                user_id: s.user_id,
                username: s.username,
                user_name: s.user_name,
                avatar_url: s.avatar_url,
                media_url: s.media_url === 'text' ? null : getSafeMediaUrl(s.media_url),
                media_type: s.media_type,
                caption: s.caption,
                created_at: s.created_at,
                like_count: s.like_count || 0,
                is_expired: isExpired
            }
        });
    } catch (error) {
        logger.error('Get single story error:', error);
        res.status(500).json({ error: 'Failed to fetch story' });
    }
};

/**
 * POST /api/stories/availability
 * Batch story availability metadata for Messages conversation partner IDs.
 * Enforces full per-story visibility via canViewStory (audience, close friends,
 * custom audiences, hide-from, blocks, private accounts, expiry).
 */
const getStoryAvailabilityBatch = async (req, res) => {
    try {
        const viewerId = req.user.userId || req.user.user_id;
        const rawIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
        const uniqueIds = Array.from(
            new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))
        ).slice(0, 100);

        if (uniqueIds.length === 0) {
            return res.json({ status: 'success', data: {} });
        }

        const placeholders = uniqueIds.map(() => '?').join(',');
        const [rows] = await pool.query(
            `SELECT s.story_id, s.user_id, s.audience, s.created_at, s.expires_at,
                    COALESCE((SELECT 1 FROM story_views sv WHERE sv.story_id = s.story_id AND sv.user_id = ? LIMIT 1), 0) AS is_viewed
             FROM stories s
             WHERE s.user_id IN (${placeholders})
               AND s.is_archived = 0
               AND s.created_at > NOW() - INTERVAL 24 HOUR
             ORDER BY s.created_at ASC`,
            [viewerId, ...uniqueIds]
        );

        const availability = {};
        for (const uid of uniqueIds) {
            availability[uid] = {
                userId: uid,
                hasActiveStory: false,
                totalCount: 0,
                unseenCount: 0,
                viewedCount: 0,
                latestCreatedAt: null,
                expiresAt: null
            };
        }

        for (const row of rows || []) {
            const allowed = await canViewStory(pool, row, viewerId);
            if (!allowed) continue;

            const uid = String(row.user_id);
            const entry = availability[uid];
            if (!entry) continue;

            entry.hasActiveStory = true;
            entry.totalCount += 1;
            if (Number(row.is_viewed) === 1) {
                entry.viewedCount += 1;
            } else {
                entry.unseenCount += 1;
            }

            const createdIso = row.created_at ? new Date(row.created_at).toISOString() : null;
            const expiresIso = row.expires_at
                ? new Date(row.expires_at).toISOString()
                : (row.created_at ? new Date(new Date(row.created_at).getTime() + 24 * 3600 * 1000).toISOString() : null);

            if (createdIso && (!entry.latestCreatedAt || createdIso > entry.latestCreatedAt)) {
                entry.latestCreatedAt = createdIso;
            }
            if (expiresIso && (!entry.expiresAt || expiresIso > entry.expiresAt)) {
                entry.expiresAt = expiresIso;
            }
        }

        return res.json({ status: 'success', data: availability });
    } catch (error) {
        logger.error('getStoryAvailabilityBatch error:', error);
        return res.status(500).json({ status: 'error', error: 'Failed to check story availability' });
    }
};

module.exports = {
    getFeedPosts,
    getNewPosts,
    getStories,
    getStoryAvailabilityBatch,
    getSingleStory,
    createStory,
    likeStory,
    getStoryLikes,
    getStoryArchive,
    shareStory,
    deleteStory,
    viewStory,
    getStoryViewers,
    archiveStory,
    toggleStoryComments,
    hideStoryFromUser,
    getHiddenStoryUsers,
    unhideStoryFromUser,
    addStoryComment,
    getStoryComments,
    updateStorySettings
};