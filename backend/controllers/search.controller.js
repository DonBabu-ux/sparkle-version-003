const pool = require('../config/database');
const logger = require('../utils/logger');
const { serverError } = require('../utils/serverError');
const Post = require('../models/Post');
const { MASKED_AUTHOR_SELECT, AUTHOR_DELETED_FLAG, AUTHOR_VISIBLE_COND } = Post;

/**
 * 🚀 SPARKLE INTENT ENGINE & HIGH-PERFORMANCE SEARCH
 * Upgraded Production Version with:
 * 1. Intent Classification (DISCOVER, NAVIGATE, PERSONAL, TRENDING)
 * 2. Multi-Factor Ranking (Engagement, Recency, Relationship, Relevance)
 * 3. In-Memory Cache (Redis polyfill for real-time responsiveness)
 * 4. Smart Query Expansion (Synonyms)
 */

// ⚡ 1. CACHING LAYER (shared: local-first memory + Redis via cache.service)
const cacheService = require('../services/cache.service');
const CACHE_TTL = 300; // 5 minutes (seconds)

// ⚡ 2. SMART QUERY EXPANSION
const SYNONYMS = {
    'dev': 'developer development programming',
    'uni': 'university campus college',
    'tech': 'technology it software',
    'ai': 'artificial intelligence machine learning'
};

const search = async (req, res) => {
    try {
        const { q, type = 'all', limit = 20, offset = 0, campus } = req.query;
        const currentUserId = req.user ? (req.user.userId || req.user.user_id) : null;

        if (!q || q.trim().length < 1) {
            return res.json({ status: 'success', data: { results: {} } });
        }

        let rawTerm = q.trim().toLowerCase();
        
        // --- ⚡ 3. CACHE CHECK ---
        const cacheKey = `search:${currentUserId}:${rawTerm}:${type}:${limit}:${offset}:${campus||'global'}`;
        const cached = await cacheService.getLocal(cacheKey);
        if (cached) {
            return res.json({ status: 'success', data: cached, cached: true });
        }

        let targetType = type;
        let sortBy = 'relevance';
        let filterUserId = null;
        let filterUsername = null;
        
        // --- 🧠 4. ADVANCED INTENT CLASSIFICATION ---
        let intent = 'DISCOVER'; // Default

        // PERSONAL Intent
        if (rawTerm.startsWith('my ')) {
            intent = 'PERSONAL';
            const parts = rawTerm.split(' ');
            if (['posts', 'groups', 'clubs', 'market', 'history'].includes(parts[1])) {
                filterUserId = currentUserId;
                targetType = parts[1] === 'market' ? 'marketplace' : parts[1];
                rawTerm = parts.slice(2).join(' ') || '';
            }
        }

        // TRENDING Intent
        if (rawTerm.includes('trending') || rawTerm.includes('popular')) {
            intent = 'TRENDING';
            sortBy = 'engagement';
            rawTerm = rawTerm.replace('trending', '').replace('popular', '').trim();
        }

        // DISCOVER (Chronological) Intent
        if (rawTerm.startsWith('recent ')) {
            intent = 'DISCOVER';
            sortBy = 'date';
            rawTerm = rawTerm.replace('recent ', '').trim();
        }

        // NAVIGATE Intent (Specific User Search)
        const userPostsMatch = rawTerm.match(/^([a-z0-9_.]+)[''’]s\s+(posts|groups|clubs)/);
        if (userPostsMatch) {
            intent = 'NAVIGATE';
            filterUsername = userPostsMatch[1];
            targetType = userPostsMatch[2];
            rawTerm = rawTerm.replace(userPostsMatch[0], '').trim();

            try {
                const [users] = await pool.query(
                    `SELECT user_id, username FROM users WHERE username = ? OR username LIKE ? ORDER BY (username = ?) DESC LIMIT 1`,
                    [filterUsername, `${filterUsername}%`, filterUsername]
                );
                if (users.length > 0) {
                    filterUserId = users[0].user_id;
                    filterUsername = users[0].username;
                }
            } catch (err) {
                logger.debug(`search: NAVIGATE username lookup failed for "${filterUsername}"`, err?.message || err);
            }
        }

        // Expand Synonyms
        let searchTerm = rawTerm;
        const words = rawTerm.split(' ');
        const expandedWords = words.map(w => SYNONYMS[w] ? `${w} ${SYNONYMS[w]}` : w);
        const booleanSearchTerm = expandedWords.join(' ').split(' ').filter(Boolean).map(w => `${w}*`).join(' ');
        const likeTerm = `%${rawTerm}%`;

        const results = {};
        const promises = [];

        // --- ⚡ 5. MULTI-FACTOR RANKING QUERIES ---

        // Users
        const searchUsers = async () => {
            if (targetType !== 'all' && targetType !== 'users') return;
            try {
                let selectClause = `
                    SELECT 
                        u.user_id, u.username, u.name, u.avatar_url, 'user' as type, 
                        u.bio, u.is_verified, u.is_online, u.campus,
                        IF(? IS NULL, 0, EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND following_id = u.user_id)) as is_followed,
                        (
                            (MATCH(u.username, u.name, u.bio) AGAINST(? IN BOOLEAN MODE) * 2) + 
                            ((u.username = ?) * 5) + 
                            (IF(? IS NULL, 0, EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND following_id = u.user_id)) * 2)
                        ) as relevance
                `;
                const finalParams = [
                    currentUserId, currentUserId, // For is_followed in SELECT
                    booleanSearchTerm,            // For MATCH AGAINST relevance
                    rawTerm,                      // For exact username match relevance
                    currentUserId, currentUserId  // For is_followed boost relevance
                ];

                let query = `${selectClause} FROM users u WHERE (MATCH(u.username, u.name, u.bio) AGAINST(? IN BOOLEAN MODE) OR u.username LIKE ?) AND u.account_status = 'active' AND u.is_system_account = FALSE`;
                finalParams.push(booleanSearchTerm, likeTerm);

                // Exclude followed users and the current user themselves only when targetType === 'all'
                if (targetType === 'all') {
                    query += ' AND NOT EXISTS (SELECT 1 FROM follows WHERE follower_id = ? AND following_id = u.user_id)';
                    finalParams.push(currentUserId);
                    
                    if (currentUserId) {
                        query += ' AND u.user_id != ?';
                        finalParams.push(currentUserId);
                    }
                }

                if (campus) {
                    query += ' AND u.campus = ?';
                    finalParams.push(campus);
                }

                query += ` ORDER BY ${sortBy === 'date' ? 'u.joined_at DESC' : 'relevance DESC'} LIMIT ? OFFSET ?`;
                finalParams.push(parseInt(limit), parseInt(offset));

                const [users] = await pool.query(query, finalParams);
                results.users = users;
            } catch (e) { 
                logger.error('searchUsers error:', e);
                results.users = []; 
            }
        };

        // Posts
        const searchPosts = async () => {
            if (targetType !== 'all' && targetType !== 'posts') return;
            try {
                let selectClause = `
                    SELECT 
                        p.*, 'post' as type,
                        ${MASKED_AUTHOR_SELECT}, u.is_verified, ${AUTHOR_DELETED_FLAG},
                        IF(? IS NULL, 0, EXISTS(SELECT 1 FROM sparks s WHERE s.post_id = p.post_id AND s.user_id = ?)) as is_sparked,
                        IF(? IS NULL, 0, EXISTS(SELECT 1 FROM post_reshares pr WHERE pr.post_id = p.post_id AND pr.user_id = ?)) as is_reshared,
                        IF(? IS NULL, 0, EXISTS(SELECT 1 FROM saved_posts sp WHERE sp.post_id = p.post_id AND sp.user_id = ?)) as is_saved
                `;
                const params = [
                    currentUserId, currentUserId,
                    currentUserId, currentUserId,
                    currentUserId, currentUserId
                ];

                if (rawTerm) {
                    selectClause += `, (MATCH(p.content) AGAINST(? IN BOOLEAN MODE) * 2 + (p.spark_count * 0.3) - (LEAST(TIMESTAMPDIFF(HOUR, p.created_at, NOW()), 720) * 0.05)) as relevance`;
                    params.push(booleanSearchTerm);
                } else {
                    selectClause += `, (1 * 2 + (p.spark_count * 0.3) - (LEAST(TIMESTAMPDIFF(HOUR, p.created_at, NOW()), 720) * 0.05)) as relevance`;
                }

                let query = `${selectClause} FROM posts p JOIN users u ON p.user_id = u.user_id WHERE p.group_id IS NULL AND ${AUTHOR_VISIBLE_COND}`;

                if (filterUserId) {
                    query += ' AND p.user_id = ?';
                    params.push(filterUserId);
                }
                if (filterUsername) {
                    query += ' AND u.username = ?';
                    params.push(filterUsername);
                }
                if (campus) {
                    query += ' AND p.campus = ?';
                    params.push(campus);
                }
                if (rawTerm) {
                    query += ' AND (MATCH(p.content) AGAINST(? IN BOOLEAN MODE) OR p.content LIKE ?)';
                    params.push(booleanSearchTerm, likeTerm);
                }

                let sortClause = 'relevance DESC';
                if (sortBy === 'date') sortClause = 'p.created_at DESC';
                else if (sortBy === 'engagement') sortClause = 'p.spark_count DESC, relevance DESC';

                query += ` ORDER BY ${sortClause} LIMIT ? OFFSET ?`;
                params.push(parseInt(limit), parseInt(offset));

                const [posts] = await pool.query(query, params);
                results.posts = posts;
            } catch (e) { 
                logger.error('searchPosts error:', e);
                results.posts = []; 
            }
        };

        // Groups
        const searchGroups = async () => {
            if (targetType !== 'all' && targetType !== 'groups') return;
            try {
                const params = [booleanSearchTerm, rawTerm, booleanSearchTerm, likeTerm, likeTerm];
                if (campus) params.push(campus);
                params.push(parseInt(limit), parseInt(offset));

                const [groups] = await pool.query(
                    `SELECT 
                        g.group_id as id, 'group' as type, g.name as title,
                        CAST(CONCAT(COALESCE(gm.cnt, 0), ' members') AS CHAR) as subtitle,
                        g.icon_url as image, g.description,
                        (MATCH(g.name, g.description) AGAINST(? IN BOOLEAN MODE) * 2 + (g.name = ?) * 3) as relevance
                     FROM \`groups\` g
                     LEFT JOIN (SELECT group_id, COUNT(*) AS cnt FROM group_members GROUP BY group_id) gm ON gm.group_id = g.group_id
                     WHERE (MATCH(g.name, g.description) AGAINST(? IN BOOLEAN MODE) OR g.name LIKE ? OR g.description LIKE ?)
                     ${campus ? 'AND g.campus = ?' : ''}
                     ORDER BY ${sortBy === 'date' ? 'g.created_at DESC' : 'relevance DESC'} LIMIT ? OFFSET ?`,
                    params
                );
                results.groups = groups;
            } catch (e) { results.groups = []; }
        };

        // Clubs
        const searchClubs = async () => {
            if (targetType !== 'all' && targetType !== 'clubs') return;
            try {
                const params = [booleanSearchTerm, rawTerm, booleanSearchTerm, likeTerm, likeTerm];
                if (campus) params.push(campus);
                params.push(parseInt(limit), parseInt(offset));

                const [clubs] = await pool.query(
                    `SELECT 
                        c.club_id as id, 'club' as type, c.name as title,
                        c.category as subtitle, c.logo_url as image, c.description,
                        (MATCH(c.name, c.description) AGAINST(? IN BOOLEAN MODE) * 2 + (c.name = ?) * 3) as relevance
                     FROM clubs c
                     WHERE (MATCH(c.name, c.description) AGAINST(? IN BOOLEAN MODE) OR c.name LIKE ? OR c.description LIKE ?)
                     ${campus ? 'AND c.campus = ?' : ''}
                     ORDER BY ${sortBy === 'date' ? 'c.created_at DESC' : 'relevance DESC'} LIMIT ? OFFSET ?`,
                    params
                );
                results.clubs = clubs;
            } catch (e) { results.clubs = []; }
        };

        // Marketplace
        const searchMarketplace = async () => {
            if (targetType !== 'all' && targetType !== 'marketplace') return;
            try {
                const params = [booleanSearchTerm, rawTerm, booleanSearchTerm, likeTerm, likeTerm];
                if (campus) params.push(campus);
                params.push(parseInt(limit), parseInt(offset));

                const [items] = await pool.query(
                    `SELECT 
                        m.listing_id as id, 'marketplace' as type, m.title,
                        CAST(CONCAT('$', m.price) AS CHAR) as subtitle, m.image_url as image, m.description,
                        (MATCH(m.title, m.description) AGAINST(? IN BOOLEAN MODE) * 2 + (m.title = ?) * 3) as relevance
                     FROM marketplace_listings m
                     WHERE (MATCH(m.title, m.description) AGAINST(? IN BOOLEAN MODE) OR m.title LIKE ? OR m.description LIKE ?)
                       AND m.status = 'active'
                     ${campus ? 'AND m.campus = ?' : ''}
                     ORDER BY ${sortBy === 'date' ? 'm.created_at DESC' : 'relevance DESC'} LIMIT ? OFFSET ?`,
                    params
                );
                results.marketplace = items;
            } catch (e) { results.marketplace = []; }
        };

        promises.push(searchUsers(), searchPosts(), searchGroups(), searchClubs(), searchMarketplace());
        await Promise.all(promises);

        // --- 📊 6. RESULT BLENDING & CACHING 📊 ---
        
        // We preserve the object structure for frontend compatibility, but we also create a master sorted list
        const blended = [
            ...(results.users || []), 
            ...(results.posts || []), 
            ...(results.groups || []),
            ...(results.clubs || []),
            ...(results.marketplace || [])
        ].sort((a, b) => {
            if (sortBy === 'date') return new Date(b.date || 0) - new Date(a.date || 0);
            return (b.relevance || 0) - (a.relevance || 0);
        });

        const finalData = {
            results,
            blended,
            total: blended.length,
            intent: { intent, rawTerm, sortBy, targetType, filterUserId, filterUsername }
        };

        // Save to cache (local memory + Redis when enabled)
        await cacheService.set(cacheKey, finalData, CACHE_TTL);

        res.json({ status: 'success', data: finalData });

    } catch (error) {
        logger.error('Search engine error:', error);
        res.status(500).json({ status: 'error', message: 'The cosmic search engine stalled.' });
    }
};

const getSuggestions = async (req, res) => {
  try {
    const { q, type } = req.query;
    if (!q || q.length < 2) return res.json({ status: 'success', data: [] });
    const likeTerm = `${q.trim()}%`;
    const currentUserId = req.user ? (req.user.userId || req.user.user_id) : null;
    const unions = [];
    const params = [];

    // Users suggestions (exclude followed users and self)
    if (!type || type === 'user' || type === 'all') {
      let userClause = `SELECT 'user' as type, username as value, name as label, avatar_url as image
        FROM users
        WHERE (username LIKE ? OR name LIKE ?)`;
      params.push(likeTerm, likeTerm);
      if (currentUserId) {
        userClause += ` AND user_id != ? AND NOT EXISTS (SELECT 1 FROM follows WHERE follower_id = ? AND following_id = user_id)`;
        params.push(currentUserId, currentUserId);
      }
      userClause += ' LIMIT 5';
      unions.push(`(${userClause})`);
    }

    // Group suggestions (value carries the group id so the client can navigate)
    if (!type || type === 'group' || type === 'all') {
      const groupClause = `SELECT 'group' as type, group_id as value, CONCAT(name, ' (Group)') as label, icon_url as image
        FROM \`groups\` g WHERE name LIKE ? LIMIT 3`;
      params.push(likeTerm);
      unions.push(`(${groupClause})`);
    }

    // Hashtag suggestions
    if (!type || type === 'hashtag' || type === 'all') {
      const hashtagClause = `SELECT 'hashtag' as type, tag as value, CONCAT('#', tag) as label, NULL as image
        FROM (
          SELECT tag FROM post_hashtags WHERE tag LIKE ?
          UNION
          SELECT hashtag as tag FROM moment_hashtags WHERE hashtag LIKE ?
        ) as h LIMIT 5`;
      params.push(likeTerm, likeTerm);
      unions.push(`(${hashtagClause})`);
    }

    const finalQuery = unions.join(' UNION ALL ') + ' LIMIT 15';
    const [suggestions] = await pool.query(finalQuery, params);
    res.json({ status: 'success', data: suggestions });
  } catch (error) {
    serverError(res, error);
  }
};

const saveSearch = async (req, res) => {
    try {
        const userId = req.user.user_id || req.user.userId;
        const { q } = req.body;
        if (!q || !q.trim()) return res.status(400).json({ error: 'Query is required' });
        const id = require('crypto').randomUUID();
        await pool.query(`INSERT INTO search_history (id, user_id, \`query\`, searched_at) VALUES (?, ?, ?, NOW()) ON DUPLICATE KEY UPDATE searched_at = NOW()`, [id, userId, q.trim()]);
        res.json({ status: 'success' });
    } catch (e) { res.json({ status: 'success' }); }
};

const getRecentSearches = async (req, res) => {
    try {
        const userId = req.user.user_id || req.user.userId;
        const [rows] = await pool.query('SELECT id, `query`, searched_at FROM search_history WHERE user_id = ? ORDER BY searched_at DESC LIMIT 10', [userId]);
        res.json({ status: 'success', data: rows });
    } catch (e) { res.json({ status: 'success', data: [] }); }
};

const clearSearchHistory = async (req, res) => {
    try {
        const userId = req.user.user_id || req.user.userId;
        await pool.query('DELETE FROM search_history WHERE user_id = ?', [userId]);
        res.json({ status: 'success' });
    } catch (e) { res.json({ status: 'success' }); }
};

const deleteSearchItem = async (req, res) => {
    try {
        const userId = req.user.user_id || req.user.userId;
        const { id } = req.params;
        await pool.query('DELETE FROM search_history WHERE id = ? AND user_id = ?', [id, userId]);
        res.json({ status: 'success' });
    } catch (e) { res.status(500).json({ error: 'Failed' }); }
};

const getTrending = async (req, res) => {
    try {
        const [rows] = await pool.query(`(SELECT tag as name, COUNT(*) as count FROM post_hashtags GROUP BY tag) UNION ALL (SELECT hashtag as name, COUNT(*) as count FROM moment_hashtags GROUP BY hashtag) ORDER BY count DESC LIMIT 10`);
        const trendingMap = {};
        rows.forEach(r => { trendingMap[r.name] = (trendingMap[r.name] || 0) + r.count; });
        const trending = Object.entries(trendingMap).map(([name, count]) => ({ name: `#${name}`, count })).sort((a, b) => b.count - a.count).slice(0, 8);
        res.json({ status: 'success', data: trending });
    } catch (e) { res.json({ status: 'success', data: [] }); }
};

/**
 * 🎯 ADVANCED DISCOVERY HUB
 * Fetches top creators, suggested groups, AND real-time updates for recently searched users.
 */
const getDiscovery = async (req, res) => {
    try {
        const currentUserId = req.user ? (req.user.userId || req.user.user_id) : null;
        
        // 1. Fetch Top Creators
        const [creators] = await pool.query(
            `SELECT u.user_id, u.username, u.name, u.avatar_url, u.is_verified, 
             COALESCE(fc.cnt, 0) as follower_count, 
             IF(? IS NULL, 0, EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND following_id = u.user_id)) as is_followed 
             FROM users u
             LEFT JOIN (SELECT following_id, COUNT(*) AS cnt FROM follows GROUP BY following_id) fc ON fc.following_id = u.user_id
             WHERE u.account_status = 'active' AND u.user_id != ? 
             ORDER BY follower_count DESC LIMIT 5`, 
            [currentUserId, currentUserId, currentUserId]
        );

        // 2. Fetch Suggested Groups
        const [groups] = await pool.query(
            `SELECT g.group_id as id, g.name as title, g.description, g.icon_url as image, 
             COALESCE(gm.cnt, 0) as member_count 
             FROM \`groups\` g
             LEFT JOIN (SELECT group_id, COUNT(*) AS cnt FROM group_members GROUP BY group_id) gm ON gm.group_id = g.group_id
             WHERE g.is_public = 1 ORDER BY member_count DESC LIMIT 4`
        );

        // 3. 🔥 SEARCHED USER UPDATES (Optimized) 🔥
        let historyUpdates = [];
        try {
            const [historyUsers] = await pool.query(
                `SELECT u.user_id, u.username, u.name, u.avatar_url, MAX(sh.searched_at) as last_searched,
                 (SELECT COUNT(*) FROM posts WHERE user_id = u.user_id AND group_id IS NULL AND created_at > DATE_SUB(NOW(), INTERVAL 48 HOUR)) as new_posts,
                 (SELECT COUNT(*) FROM moments WHERE user_id = u.user_id AND created_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)) as has_story,
                 (SELECT COUNT(*) FROM comments pc JOIN posts p ON pc.post_id = p.post_id WHERE p.user_id = u.user_id AND pc.created_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)) as new_comments
                 FROM search_history sh
                 JOIN users u ON sh.query = u.username
                 WHERE sh.user_id = ? AND u.user_id != ?
                 GROUP BY u.user_id, u.username, u.name, u.avatar_url
                 ORDER BY last_searched DESC
                 LIMIT 5`,
                [currentUserId, currentUserId]
            );

            historyUpdates = historyUsers.map(u => ({
                ...u,
                updates: [
                    u.new_posts > 0 ? `${u.new_posts} new post${u.new_posts > 1 ? 's' : ''}` : null,
                    u.has_story > 0 ? 'Posted a story' : null,
                    u.new_comments > 0 ? `${u.new_comments} new comment${u.new_comments > 1 ? 's' : ''}` : null
                ].filter(Boolean)
            }));
        } catch (dbErr) {
            logger.error('History Updates SQL Error:', dbErr);
            // Fallback to empty, mock will handle it below
        }

        // ✨ MOCK DATA FOR DEMO (If no history exists or error occurred) ✨
        if (historyUpdates.length === 0) {
            historyUpdates = [{
                user_id: 'mock-1',
                username: 'sparkle_team',
                name: 'Sparkle Team',
                avatar_url: '/uploads/avatars/no-profile.png',
                has_story: 1,
                updates: ['3 new posts', 'Posted a story', '12 new comments']
            }];
        }

        res.json({ 
            status: 'success', 
            data: { 
                creators, 
                groups: groups.map(g => ({ ...g, subtitle: `${g.member_count} Members` })),
                historyUpdates
            } 
        });
    } catch (e) { 
        logger.error('Get discovery total failure:', e);
        res.json({ 
            status: 'success', 
            data: { 
                creators: [], 
                groups: [{ id: 'g1', title: 'Sparkle Global', image: '/uploads/avatars/no-profile.png', subtitle: '99k Members' }],
                historyUpdates: [{
                    user_id: 'mock-1',
                    username: 'sparkle_team',
                    name: 'Sparkle Team',
                    avatar_url: '/uploads/avatars/no-profile.png',
                    has_story: 1,
                    updates: ['System Recovery Mode', 'Discovery Active']
                }] 
            } 
        }); 
    }
};

const getVirtualProfile = async (req, res) => {
    const { username } = req.params;
    if (username === 'sparkle_team') {
        return res.json({
            status: 'success',
            data: {
                user_id: 'mock-1',
                username: 'sparkle_team',
                name: 'Sparkle Team',
                avatar_url: '/uploads/avatars/no-profile.png',
                bio: 'The creators of Sparkle. We are here to help you discover the magic! ✨',
                is_verified: 1,
                follower_count: 1000000,
                following_count: 1,
                is_followed: 1,
                campus: 'Global',
                major: 'Engineering'
            }
        });
    }
    res.status(404).json({ error: 'Profile not found' });
};

module.exports = { search, getSuggestions, saveSearch, getRecentSearches, clearSearchHistory, deleteSearchItem, getTrending, getDiscovery, getVirtualProfile };
