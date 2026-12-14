const cron = require('node-cron');
const { safeQuery } = require('../config/database');
const redisService = require('../services/redis.service');
const logger = require('../utils/logger');
const Post = require('../models/Post');

const POOL_KEY = 'feed:candidate_pool:v3';

/**
 * In-process copy of the candidate pool.
 *
 * The pool is ~99KB of JSON. The managed cache endpoint sustains only ~30KB/s
 * on bulk reads (measured from this host: a 1KB GET costs ~250ms because it
 * is RTT-bound, a 99KB GET costs 9-15s because it is bandwidth-bound), so
 * every feed regeneration paid a 9-15s GET before it could score a single
 * post.
 *
 * This job already rebuilds the whole pool every 3 minutes in this same
 * process, so the freshest copy is already in memory here. Serving it
 * directly removes the network read entirely; Redis stays as the shared
 * fallback for the case where this process has not built a pool yet (and for
 * other instances, which each run this job too).
 *
 * The cache holds the RAW rows. Post.getFeed mutates the rows it scores
 * (discovery_score, final_score, is_followed), so it copies before use —
 * sharing the objects themselves would leak one request's scores into
 * another's.
 */
let localPool = null;
let localPoolBuiltAt = 0;
const LOCAL_POOL_TTL_MS = 300000;

/** The freshly built pool, or null when this process has none (or it is stale). */
function getLocalPool() {
    if (!localPool) return null;
    if (Date.now() - localPoolBuiltAt > LOCAL_POOL_TTL_MS) return null;
    return localPool;
}

/**
 * The candidate pool for this process.
 *
 * Prefers the in-process copy and falls back to the shared Redis copy, which
 * is what a cold process (or one whose local pool expired) reads.
 */
async function getCandidatePool() {
    const local = getLocalPool();
    if (local) return local;
    const shared = await redisService.get(POOL_KEY);
    return Array.isArray(shared) ? shared : null;
}

async function buildCandidatePool() {
    try {
        // 1. Fetch posts without media first
        const posts = await safeQuery(`
            SELECT p.post_id, p.user_id, p.content, p.media_url, p.media_type, p.post_type, p.campus, 
                   p.group_id, p.location, p.created_at, p.category, p.comments_enabled,
                   ${Post.MASKED_AUTHOR_SELECT},
                   ${Post.AUTHOR_DELETED_FLAG},
                   u.campus as user_affiliation, u.is_private, u.profile_visibility,
                   COALESCE(p.spark_count, 0) as sparks,
                   COALESCE(p.comment_count, 0) as comments,
                   COALESCE(p.share_count, 0) as shares,
                   COALESCE(p.view_count, 0) as views,
                   -- The feed consumer reads spark_count / comment_count /
                   -- reshare_count / share_count. The aliases above are what
                   -- the scorer uses, but a row that only carries them renders
                   -- 0 likes on every post card.
                   COALESCE(p.spark_count, 0) as spark_count,
                   COALESCE(p.comment_count, 0) as comment_count,
                   COALESCE(p.reshare_count, 0) as reshare_count,
                   COALESCE(p.share_count, 0) as share_count
            FROM posts p
            JOIN users u ON p.user_id = u.user_id
            WHERE (
                p.created_at > NOW() - INTERVAL 30 DAY
                OR p.is_seed = 1
                OR u.username LIKE 'seed_user_%'
                -- Older posts that carry media must still be candidates: the
                -- 150-newest window is otherwise all text-only seed posts, so
                -- every real image post fell out of the pool and the feed
                -- rendered without images.
                OR (p.media_url IS NOT NULL AND p.media_url <> '')
            )
            AND (p.scheduled_at IS NULL OR p.scheduled_at <= NOW())
            -- Exclude deleted-author posts from the candidate pool entirely
            AND (u.account_status = 'active' OR u.account_status IS NULL)
            -- Pool order does not affect ranking (scoring re-sorts), only membership.
            -- Media posts first: they are the oldest rows in the table, so a
            -- plain created_at ordering pushed every one of them past the
            -- LIMIT and the feed never received an image candidate.
            ORDER BY (p.media_url IS NOT NULL AND p.media_url <> '') DESC, p.created_at DESC
            LIMIT 150
        `);

        if (posts && posts.length > 0) {
            // 2. Fetch media for these posts in one go
            const postIds = posts.map(p => p.post_id);
            const media = await safeQuery(`
                SELECT post_id, media_url as url, media_type as type 
                FROM post_media 
                WHERE post_id IN (?) 
                ORDER BY upload_order ASC
            `, [postIds]);

            // 3. Map media to posts
            const mediaMap = {};
            media.forEach(m => {
                if (!mediaMap[m.post_id]) mediaMap[m.post_id] = [];
                mediaMap[m.post_id].push({ url: m.url, type: m.type });
            });

            const enrichedPosts = posts.map(p => ({
                ...p,
                media_files: mediaMap[p.post_id] || []
            }));

            // Key versioned after the pool query change above so the cached pool built
            // by the old query expires instead of pinning text-only posts.
            await redisService.set(POOL_KEY, enrichedPosts, 300); // 300 sec TTL

            // Keep the freshest copy in-process too: reading it back from the
            // cache endpoint costs 2-15s at this size, and the feed reads the
            // pool on every regeneration.
            localPool = enrichedPosts;
            localPoolBuiltAt = Date.now();

            logger.info(`🔄 Candidate Pool refreshed with ${enrichedPosts.length} posts`);
        }
    } catch (error) {
        const errorMsg = error?.message || String(error).slice(0, 200);
        logger.error('Failed to build candidate pool: ' + errorMsg);
    }
}

// Run every 3 minutes to avoid DB connection pool starvation
cron.schedule('0 */3 * * * *', buildCandidatePool);

// Build once at startup so the first feed request after a deploy has a pool
// to score. Without this the local pool is empty until the cron first fires
// (up to 3 minutes), and every feed request in that window falls back to
// reading the pool from the cache endpoint.
setTimeout(() => { buildCandidatePool(); }, 2000);

module.exports = { buildCandidatePool, getCandidatePool };
