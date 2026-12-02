const pool = require('../config/database');
const logger = require('../utils/logger');
const { v4: uuidv4 } = require('uuid');
const admin = require('../config/firebase-admin');
const { evaluateOrderPlacement } = require('../utils/marketplaceOrderRules');

/**
 * Attach the first media item to each listing in a single query.
 *
 * Replaces a per-listing SELECT. Each round trip to this database costs
 * 200-500ms and periodically spikes to several seconds, so a loop over N
 * listings turned a single-page read into N sequential round trips —
 * measured at ~20s for 20 listings on /marketplace/listings/recommended.
 *
 * Takes the lowest upload_order per listing, matching the previous
 * `ORDER BY upload_order LIMIT 1` behaviour, and preserves the exact same
 * fallback chain: media row -> image_url -> default image.
 *
 * Mutates the rows in place and returns them, so call sites are unchanged.
 */
async function attachListingMedia(listings) {
    if (!Array.isArray(listings) || listings.length === 0) return listings;

    const ids = listings.map(l => l.listing_id).filter(Boolean);
    if (ids.length === 0) return listings;

    const [rows] = await pool.query(
        'SELECT listing_id, media_url FROM listing_media WHERE listing_id IN (?) ORDER BY upload_order',
        [ids]
    );

    // First occurrence wins: rows arrive ordered by upload_order, so the
    // first row per listing is the same one LIMIT 1 used to return.
    const firstByListing = {};
    for (const row of rows) {
        if (!(row.listing_id in firstByListing)) firstByListing[row.listing_id] = row.media_url;
    }

    for (const listing of listings) {
        listing.media_url = firstByListing[listing.listing_id] || listing.image_url || '/uploads/defaults/no-image.png';
    }
    return listings;
}

class Marketplace {
    /**
     * Get user counts (favorites, etc.) for the navbar
     */
    static async getCounts(userId) {
        try {
            if (!userId) return { favoritesCount: 0, wishlistCount: 0, notificationCount: 0 };
            
            const [favs] = await pool.query('SELECT COUNT(*) as count FROM marketplace_favorites WHERE user_id = ?', [userId]);
            const [wish] = await pool.query('SELECT COUNT(*) as count FROM marketplace_wishlist WHERE user_id = ?', [userId]);
            const [notif] = await pool.query('SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = FALSE', [userId]);
            
            return {
                favoritesCount: favs[0]?.count || 0,
                wishlistCount: 0,
                notificationCount: 0
            };
        } catch (error) {
            logger.error('Error getting user counts:', error);
            return { favoritesCount: 0, wishlistCount: 0, notificationCount: 0 };
        }
    }

    /**
     * Get safe meetup locations for campus
     */
    static async getSafeMeetupLocations(campus = 'all') {
        try {
            let query = 'SELECT * FROM safe_meetup_locations WHERE 1=1';
            const params = [];

            if (campus && campus !== 'all') {
                query += ' AND campus = ?';
                params.push(campus);
            }

            query += ' ORDER BY is_verified DESC, name ASC';
            const [locations] = await pool.query(query, params);
            return locations;
        } catch (error) {
            logger.error('Error getting safe meetup locations:', error);
            // Return defaults if table is missing or DB fails
            return [
                { id: 1, name: 'Campus Security Office', description: 'Available 24/7, high visibility.', lat: -1.2833, lng: 36.8167, campus: 'main_campus' },
                { id: 2, name: 'Student Union Lounge', description: 'Busy public area.', lat: -1.2840, lng: 36.8170, campus: 'main_campus' },
                { id: 3, name: 'Main Library Entrance', description: 'Monitored by cameras.', lat: -1.2850, lng: 36.8180, campus: 'main_campus' }
            ];
        }
    }


    /**
     * Record a view for a listing
     */
    static async recordView(listingId, userId = null) {
        try {
            await pool.query(
                'UPDATE marketplace_listings SET view_count = view_count + 1 WHERE listing_id = ?',
                [listingId]
            );
            return true;
        } catch (error) {
            logger.error('Error recording view:', error);
            return false;
        }
    }

    static async updateAverageRating(listingId) {
        const [reviews] = await pool.query(
            'SELECT AVG(rating) as avg, COUNT(*) as count FROM marketplace_reviews WHERE listing_id = ?',
            [listingId]
        );
        if (reviews[0]) {
            await pool.query(
                'UPDATE marketplace_listings SET average_rating = ? WHERE listing_id = ?',
                [reviews[0].avg || 0, listingId]
            );
        }
    }

    static async getListingReviews(listingId) {
        const [reviews] = await pool.query(
            `SELECT r.*, u.username as reviewer_name, u.avatar_url as reviewer_avatar
             FROM marketplace_reviews r
             JOIN users u ON r.reviewer_id = u.user_id
             WHERE r.listing_id = ?
             ORDER BY r.created_at DESC`,
            [listingId]
        );
        return reviews;
    }

    /**
     * Record a share
     */
    static async recordShare(listingId, userId = null) {
        await pool.query(
            'UPDATE marketplace_listings SET share_count = share_count + 1 WHERE listing_id = ?',
            [listingId]
        );
        return true;
    }

    /**
     * Helper to populate media array and image_urls for a list of listing objects
     */
    static async populateListingsMedia(listings = []) {
        if (!listings || listings.length === 0) return listings;
        try {
            const listingIds = listings.map(l => l.listing_id).filter(Boolean);
            if (listingIds.length === 0) return listings;

            const [allMedia] = await pool.query(
                'SELECT * FROM listing_media WHERE listing_id IN (?) ORDER BY upload_order ASC',
                [listingIds]
            );

            const mediaMap = {};
            for (const m of allMedia) {
                if (!mediaMap[m.listing_id]) mediaMap[m.listing_id] = [];
                mediaMap[m.listing_id].push(m);
            }

            for (const l of listings) {
                const mediaItems = mediaMap[l.listing_id] || [];
                if (mediaItems.length > 0) {
                    l.media = mediaItems;
                    l.image_urls = mediaItems.map(m => m.media_url).filter(Boolean);
                    if (!l.image_url) l.image_url = l.image_urls[0];
                } else if (l.image_url || l.media_url) {
                    const fallbackUrl = l.image_url || l.media_url;
                    l.media = [{ media_url: fallbackUrl, media_type: 'image', upload_order: 0 }];
                    l.image_urls = [fallbackUrl];
                    if (!l.image_url) l.image_url = fallbackUrl;
                } else {
                    l.media = [];
                    l.image_urls = [];
                }
            }
        } catch (err) {
            logger.warn('Failed to populate listings media:', err.message);
        }
        return listings;
    }

    /**
     * Get all marketplace listings with filters (FIXED VERSION)
     */
    static async getListings(filters = {}, userId = null) {
        const {
            search = '',
            query: queryFilter = '',
            category = '',
            campus = '',
            condition = '',
            minPrice = 0,
            maxPrice = 1000000,
            minRating = 0,
            sort = 'newest',
            limit = 20,
            offset = 0,
            currentUserId = null,
            location = null,
            lat = null,
            lng = null,
            radius = 25
        } = filters;

        const effectiveSearch = (search || queryFilter || '').trim();
        const isMetaSearch = /(trending|deals|deal|top rated|popular|hot|featured)/i.test(effectiveSearch);

        const sessionUserId = currentUserId || userId;
        const userLat = location?.lat || lat;
        const userLng = location?.lng || lng;
        const searchRadius = location?.radius || radius;

        try {
            let distanceSelect = '';
            if (userLat && userLng && !isNaN(parseFloat(userLat)) && !isNaN(parseFloat(userLng))) {
                const parsedLat = parseFloat(userLat);
                const parsedLng = parseFloat(userLng);
                distanceSelect = `, CASE 
                    WHEN l.latitude IS NULL OR l.longitude IS NULL THEN NULL
                    ELSE (6371 * acos(LEAST(1.0, GREATEST(-1.0, 
                        cos(radians(${parsedLat})) * cos(radians(l.latitude)) * cos(radians(l.longitude) - radians(${parsedLng})) + 
                        sin(radians(${parsedLat})) * sin(radians(l.latitude))
                    ))))
                END AS distance`;
            }

            let query = `
                SELECT 
                    l.*,
                    u.username as seller_username,
                    u.avatar_url as seller_avatar,
                    l.image_url as media_url,
                    COALESCE(l.average_rating, 0) as seller_rating,
                    0 as review_count,
                    CASE WHEN f.favorite_id IS NOT NULL THEN 1 ELSE 0 END as is_favorited,
                    CASE WHEN w.wishlist_id IS NOT NULL THEN 1 ELSE 0 END as is_wishlisted,
                    (SELECT COUNT(*) FROM marketplace_orders mo
                     WHERE mo.listing_id = l.listing_id
                       AND mo.status IN ('accepted','completed')) as order_count
                    ${distanceSelect}
                FROM marketplace_listings l
                JOIN users u ON l.seller_id = u.user_id
                LEFT JOIN marketplace_favorites f ON l.listing_id = f.listing_id AND f.user_id = ?
                LEFT JOIN marketplace_wishlist w ON l.listing_id = w.listing_id AND w.user_id = ?
                WHERE l.status = 'active' AND l.is_sold = 0
            `;
            
            const params = [sessionUserId, sessionUserId];

            if (effectiveSearch && !isMetaSearch) {
                query += ` AND (l.title LIKE ? OR l.description LIKE ?)`;
                params.push(`%${effectiveSearch}%`, `%${effectiveSearch}%`);
            }

            if (category && category !== 'all') {
                query += ` AND l.category = ?`;
                params.push(category);
            }

            if (campus && campus !== 'all') {
                query += ` AND (l.campus = ? OR l.campus = 'all')`;
                params.push(campus);
            }

            if (condition && condition !== 'all') {
                query += ` AND l.condition = ?`;
                params.push(condition);
            }

            if (!isNaN(parseFloat(minPrice)) && parseFloat(minPrice) > 0) {
                query += ` AND l.price >= ?`;
                params.push(parseFloat(minPrice));
            }

            if (!isNaN(parseFloat(maxPrice)) && parseFloat(maxPrice) < 1000000) {
                query += ` AND l.price <= ?`;
                params.push(parseFloat(maxPrice));
            }

            // High-Precision Location Filtering (Must come AFTER all WHERE clauses!)
            if (userLat && userLng && searchRadius && !isNaN(parseFloat(searchRadius))) {
                query += ` HAVING (distance IS NULL OR distance <= ?)`;
                params.push(parseFloat(searchRadius));
            }

            // 'Recommended' is a personalized feed, not newest/random.
            // Logged-in users get recommendations based on favorited/purchased
            // categories, price band and condition; new/anonymous users get the
            // non-personalized fallback (views then recency) from the model.
            if (sort === 'recommended') {
                const recs = await Marketplace.getRecommendations(sessionUserId, campus || 'all', parseInt(limit));
                await Marketplace.populateListingsMedia(recs);
                return {
                    listings: recs,
                    pagination: {
                        total: recs.length,
                        limit: parseInt(limit),
                        offset: parseInt(offset),
                        hasMore: false
                    }
                };
            }

            // Sorting
            if (sort === 'price_asc') query += ` ORDER BY l.price ASC`;
            else if (sort === 'price_desc') query += ` ORDER BY l.price DESC`;
            else if (sort === 'distance_asc' && userLat && userLng) query += ` ORDER BY (CASE WHEN distance IS NULL THEN 999999 ELSE distance END) ASC`;
            else if (sort === 'popular') query += ` ORDER BY order_count DESC`;
            else query += ` ORDER BY l.created_at DESC`;

            query += ` LIMIT ? OFFSET ?`;
            params.push(parseInt(limit), parseInt(offset));

            const [listings] = await pool.query(query, params);

            // Populate all media and image_urls for returned listings
            await Marketplace.populateListingsMedia(listings);

            // Get total count
            const [totalResult] = await pool.query(
                `SELECT COUNT(*) as total FROM marketplace_listings WHERE status = 'active' AND is_sold = 0`,
                []
            );

            return {
                listings,
                pagination: {
                    total: totalResult[0].total,
                    limit: parseInt(limit),
                    offset: parseInt(offset),
                    hasMore: parseInt(offset) + listings.length < totalResult[0].total
                }
            };
        } catch (error) {
            logger.error('Database error in getListings:', error);
            return { listings: [], total: 0, pagination: { hasMore: false } };
        }
    }

    /**
     * Get categories with active listing counts
     */
    static async getCategories(filters = {}) {
        let query = `
            SELECT category AS id, 
                   COUNT(*) AS count 
            FROM marketplace_listings 
            WHERE status = 'active' AND is_sold = 0
        `;
        const params = [];

        if (filters.campus && filters.campus !== 'all') {
            query += ` AND campus = ?`;
            params.push(filters.campus);
        }

        query += ` GROUP BY category ORDER BY count DESC`;

        const [rows] = await pool.query(query, params);
        
        const categoryNames = {
            'electronics': 'Electronics',
            'books': 'Books & Notes',
            'fashion': 'Fashion',
            'dorm': 'Dorm Life',
            'services': 'Services',
            'other': 'Other'
        };

        return rows.map(row => ({
            id: row.id,
            name: categoryNames[row.id] || (row.id.charAt(0).toUpperCase() + row.id.slice(1).replace('_', ' ')),
            count: row.count
        }));
    }

    /**
     * Get recommended listings for a user with advanced algorithm
     */
    static async getRecommendations(userId, campus = 'main_campus', limit = 6) {
        try {
            let recommendations = [];

            if (userId) {
                // Advanced algorithm for logged-in users
                // 1. Get user's interaction history (favorites, views, purchases)
                const [userInteractions] = await pool.query(`
                    SELECT DISTINCT ml.category, ml.price, ml.condition
                    FROM marketplace_listings ml
                    LEFT JOIN marketplace_favorites mf ON ml.listing_id = mf.listing_id AND mf.user_id = ?
                    LEFT JOIN marketplace_orders mo ON ml.listing_id = mo.listing_id AND mo.buyer_id = ?
                    WHERE (mf.user_id IS NOT NULL OR mo.buyer_id IS NOT NULL)
                    AND ml.is_sold = FALSE
                    ORDER BY ml.created_at DESC
                    LIMIT 20
                `, [userId, userId]);

                // 2. Calculate user preferences
                const categoryPrefs = {};
                const pricePrefs = { min: 0, max: 0, avg: 0, count: 0 };
                const conditionPrefs = {};

                userInteractions.forEach(item => {
                    const price = parseFloat(item.price);
                    if (!isNaN(price)) {
                        // Category preferences
                        categoryPrefs[item.category] = (categoryPrefs[item.category] || 0) + 1;

                        // Price preferences
                        pricePrefs.min = pricePrefs.count === 0 ? price : Math.min(pricePrefs.min, price);
                        pricePrefs.max = pricePrefs.count === 0 ? price : Math.max(pricePrefs.max, price);
                        pricePrefs.avg = (pricePrefs.avg * pricePrefs.count + price) / (pricePrefs.count + 1);
                        pricePrefs.count++;

                        // Condition preferences
                        conditionPrefs[item.condition] = (conditionPrefs[item.condition] || 0) + 1;
                    }
                });

                // 3. Find most preferred categories
                const topCategories = Object.entries(categoryPrefs)
                    .sort(([,a], [,b]) => b - a)
                    .slice(0, 3)
                    .map(([cat]) => cat);

                // Safe price range fallbacks
                const safeAvg = isNaN(pricePrefs.avg) || pricePrefs.avg === 0 ? 500 : pricePrefs.avg;
                const minRange = Math.max(0, safeAvg * 0.5);
                const maxRange = safeAvg * 2.0;

                // Most preferred condition fallback
                const topConditionEntry = Object.entries(conditionPrefs).sort(([,a], [,b]) => b - a)[0];
                const topCondition = topConditionEntry ? topConditionEntry[0] : 'good';

                // 4. Build recommendation query with scoring
                let query = `
                    SELECT ml.*,
                           u.username as seller_username,
                           u.avatar_url as seller_avatar,
                           (SELECT AVG(rating) FROM marketplace_reviews WHERE reviewee_id = ml.seller_id) as seller_rating,
                           (SELECT COUNT(*) FROM marketplace_reviews WHERE reviewee_id = ml.seller_id) as seller_review_count,
                           (
                               CASE
                                   WHEN ml.category IN (${topCategories.length > 0 ? topCategories.map(() => '?').join(',') : "''"}) THEN 10
                                   ELSE 0
                               END +
                               CASE
                                   WHEN ml.price BETWEEN ? AND ? THEN 5
                                   ELSE 0
                               END +
                               CASE
                                   WHEN ml.condition = ? THEN 3
                                   ELSE 0
                               END +
                               (ml.view_count * 0.1) +
                               (COALESCE((SELECT AVG(rating) FROM marketplace_reviews WHERE reviewee_id = ml.seller_id), 0) * 2)
                           ) as recommendation_score
                    FROM marketplace_listings ml
                    JOIN users u ON ml.seller_id = u.user_id
                    WHERE ml.is_sold = FALSE
                    AND ml.seller_id != ?
                    AND (ml.campus = ? OR ml.campus = 'main_campus')
                    ORDER BY recommendation_score DESC, ml.created_at DESC
                    LIMIT ?
                `;

                const params = [
                    ...topCategories,
                    minRange,
                    maxRange,
                    topCondition,
                    userId,
                    campus,
                    limit
                ];

                const [result] = await pool.query(query, params);
                recommendations = result;
            }

            // Fallback for non-logged-in users or if no personalized recommendations
            if (recommendations.length < limit) {
                const fallbackLimit = limit - recommendations.length;
                const fallbackQuery = `
                    SELECT ml.*, u.username as seller_username, u.avatar_url as seller_avatar,
                           (SELECT AVG(rating) FROM marketplace_reviews WHERE reviewee_id = ml.seller_id) as seller_rating,
                           (SELECT COUNT(*) FROM marketplace_reviews WHERE reviewee_id = ml.seller_id) as seller_review_count
                    FROM marketplace_listings ml
                    JOIN users u ON ml.seller_id = u.user_id
                    WHERE ml.is_sold = FALSE
                    AND (ml.campus = ? OR ml.campus = 'main_campus')
                    ${userId ? 'AND ml.seller_id != ?' : ''}
                    AND ml.listing_id NOT IN (${recommendations.map(r => `'${r.listing_id}'`).join(',') || "'NULL'"})
                    ORDER BY ml.view_count DESC, ml.created_at DESC
                    LIMIT ?
                `;

                const params = [campus];
                if (userId) params.push(userId);
                params.push(fallbackLimit);

                const [fallback] = await pool.query(fallbackQuery, params);
                recommendations = [...recommendations, ...fallback];
            }

            // Add media to all recommendations.
            // Batched: one query for the whole page instead of one per
            // listing. The remote DB round trip is 200-500ms with spikes to
            // multi-second, so the per-listing loop made this endpoint cost
            // N round trips (measured at ~20s for 20 listings).
            await attachListingMedia(recommendations);

            try {
                const sicCore = require('../services/sic/SparkleIntelligenceCore');
                return await sicCore.getMarketplaceRecommendations(userId, recommendations);
            } catch {
                return recommendations;
            }
        } catch (error) {
            logger.error('Database error in getRecommendations:', error);
            // Fallback to simple recommendations
            try {
                const query = `
                    SELECT ml.*, u.username as seller_username, u.avatar_url as seller_avatar,
                           (SELECT AVG(rating) FROM marketplace_reviews WHERE reviewee_id = ml.seller_id) as seller_rating
                    FROM marketplace_listings ml
                    JOIN users u ON ml.seller_id = u.user_id
                    WHERE ml.is_sold = FALSE
                    AND (ml.campus = ? OR ml.campus = 'main_campus')
                    ${userId ? 'AND ml.seller_id != ?' : ''}
                    ORDER BY ml.view_count DESC, ml.created_at DESC
                    LIMIT ?
                `;
                const params = [campus];
                if (userId) params.push(userId);
                params.push(limit);

                const [listings] = await pool.query(query, params);

                // Add media (batched — same reason as the main path)
                await attachListingMedia(listings);

                return listings;
            } catch (fallbackError) {
                logger.error('Fallback recommendation error:', fallbackError);
                return [];
            }
        }
    }


    /**
     * Get a single listing with all its media (for detail pages)
     */
    /**
     * Get a single listing with all its media - FIXED VERSION
     */

/**
     * Fetch a listing for an ownership check or an edit form. Deliberately not
     * getListingWithMedia: that one bumps view_count, which an edit must not do.
     *
     * The controller called Marketplace.getListingById in three places and the
     * method did not exist, so editing a listing threw "getListingById is not a
     * function" before it could ever check ownership.
     */

/**
     * Make an offer on a listing by dropping a structured offer message into the
     * buyer/seller thread, creating the thread if it does not exist yet.
     *
     * The composer's offer modal used to POST /marketplace/listings/:id/offer,
     * a route that never existed, so every "Send Custom Offer" 404'd and the
     * typed price went nowhere. The price travels as JSON in message_text so
     * accept/decline can read it back, and message_type='offer' is already in
     * the table's ENUM.
     */
    static async sendListingOffer({ buyerId, listingId, price }) {
        const amount = Number(parseFloat(String(price)).toFixed(2));
        if (!Number.isFinite(amount) || amount <= 0) throw new Error('INVALID_PRICE');

        const listing = await this.getListingById(listingId);
        if (!listing) throw new Error('LISTING_NOT_FOUND');
        if (listing.seller_id === buyerId) throw new Error('CANNOT_OFFER_OWN');

        const [existing] = await pool.query(
            'SELECT id FROM marketplace_conversations WHERE buyer_id = ? AND seller_id = ? AND listing_id = ?',
            [buyerId, listing.seller_id, listingId]
        );

        let conversationId = existing[0] && existing[0].id;
        if (!conversationId) {
            conversationId = uuidv4();
            await pool.query(
                `INSERT INTO marketplace_conversations (id, buyer_id, seller_id, listing_id, last_message, last_activity_at)
                 VALUES (?, ?, ?, ?, ?, NOW())`,
                [conversationId, buyerId, listing.seller_id, listingId, `Offered ${amount}`]
            );
        }

        const messageId = uuidv4();
        await pool.query(
            `INSERT INTO marketplace_messages (id, conversation_id, sender_id, message_text, message_type)
             VALUES (?, ?, ?, ?, 'offer')`,
            [messageId, conversationId, buyerId, JSON.stringify({ price: amount })]
        );
        await pool.query(
            'INSERT INTO marketplace_message_status (message_id) VALUES (?)',
            [messageId]
        );
        await pool.query(
            'UPDATE marketplace_conversations SET last_message = ?, last_activity_at = NOW() WHERE id = ?',
            [`Offered ${amount}`, conversationId]
        );

        return { conversationId, messageId, price: amount };
    }

    /**
     * Accept or decline an offer. Only the counterpart may answer, and an
     * accepted offer moves the agreed price of any pending order on that
     * listing so the two sides stop negotiating in two places.
     */
    static async resolveOfferMessage({ messageId, userId, accept }) {
        const [rows] = await pool.query(
            `SELECT m.id, m.conversation_id, m.sender_id, m.message_text, m.message_type
             FROM marketplace_messages m WHERE m.id = ?`,
            [messageId]
        );
        const offer = rows[0];
        if (!offer || offer.message_type !== 'offer') throw new Error('OFFER_NOT_FOUND');
        if (offer.sender_id === userId) throw new Error('CANNOT_ANSWER_OWN');

        const [conv] = await pool.query(
            'SELECT buyer_id, seller_id, listing_id FROM marketplace_conversations WHERE id = ?',
            [offer.conversation_id]
        );
        const c = conv[0];
        if (!c || (c.buyer_id !== userId && c.seller_id !== userId)) throw new Error('UNAUTHORIZED');

        let price = null;
        try {
            const parsed = JSON.parse(offer.message_text || '{}');
            if (Number.isFinite(parsed.price)) price = Number(parsed.price);
        } catch { /* an unreadable offer can still be answered, it just has no price */ }

        if (accept && price !== null) {
            await pool.query(
                `UPDATE marketplace_orders SET agreed_price = ?
                 WHERE listing_id = ? AND status = 'pending'
                   AND ((buyer_id = ? AND seller_id = ?) OR (buyer_id = ? AND seller_id = ?))`,
                [price, c.listing_id, offer.sender_id, userId, userId, offer.sender_id]
            );
        }

        const note = accept ? 'Offer accepted' : 'Offer declined';
        const replyId = uuidv4();
        await pool.query(
            `INSERT INTO marketplace_messages (id, conversation_id, sender_id, message_text, message_type)
             VALUES (?, ?, ?, ?, 'system')`,
            [replyId, offer.conversation_id, userId, note]
        );
        await pool.query('INSERT INTO marketplace_message_status (message_id) VALUES (?)', [replyId]);
        await pool.query(
            'UPDATE marketplace_conversations SET last_message = ?, last_activity_at = NOW() WHERE id = ?',
            [note, offer.conversation_id]
        );

        return { conversationId: offer.conversation_id, accepted: !!accept, price };
    }
    static async getListingById(listingId) {
        const [rows] = await pool.query(
            `SELECT listing_id, seller_id, title, description, price, category,
                    \`condition\`, campus, location, status, is_sold, tags
             FROM marketplace_listings
             WHERE listing_id = ?`,
            [listingId]
        );
        return rows[0] || null;
    }
    static async getListingWithMedia(listingId, userId = null) {
        const connection = await pool.getConnection();
        try {
            // Increment view count
            await connection.query(
                'UPDATE marketplace_listings SET view_count = view_count + 1 WHERE listing_id = ?',
                [listingId]
            ).catch(() => {}); // Non-critical

            // Get listing with seller info and is_favorited status
            const [listings] = await connection.query(`
                SELECT 
                    ml.*,
                    u.username as seller_username,
                    u.avatar_url as seller_avatar,
                    u.campus as seller_campus,
                    u.is_verified as seller_verified,
                    (SELECT AVG(rating) FROM marketplace_reviews WHERE reviewee_id = ml.seller_id) as seller_rating,
                    (SELECT COUNT(*) FROM marketplace_reviews WHERE reviewee_id = ml.seller_id) as seller_review_count,
                    CASE WHEN f.favorite_id IS NOT NULL THEN 1 ELSE 0 END as is_favorited,
                    CASE WHEN w.wishlist_id IS NOT NULL THEN 1 ELSE 0 END as is_wishlisted
                FROM marketplace_listings ml
                JOIN users u ON ml.seller_id = u.user_id
                LEFT JOIN marketplace_favorites f ON ml.listing_id = f.listing_id AND f.user_id = ?
                LEFT JOIN marketplace_wishlist w ON ml.listing_id = w.listing_id AND w.user_id = ?
                WHERE ml.listing_id = ? AND ml.status != 'deleted'
            `, [userId, userId, listingId]);

            if (listings.length === 0) return null;

            const listing = listings[0];

            // Fetch all media
            const [media] = await connection.query(
                'SELECT * FROM listing_media WHERE listing_id = ? ORDER BY upload_order',
                [listingId]
            );
            listing.media = media;
            listing.image_urls = media
                .filter(m => m.media_type === 'image')
                .map(m => m.media_url);

            if (listing.image_urls.length === 0 && listing.image_url) {
                listing.image_urls = [listing.image_url];
            }

            return listing;
        } catch (error) {
            logger.error('Database error in getListingWithMedia:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Place an order with listing snapshot
     * Derives critical values from DB but allows custom meetup details.
     */
    static async placeOrder(orderData) {
        const connection = await pool.getConnection();
        const { 
            listingId, 
            buyerId, 
            agreedPrice, 
            campus, 
            location, 
            scheduledTime,
            message 
        } = orderData;

        try {
            await connection.beginTransaction();

            // 1. Get listing details (snapshot and existence check)
            const [listings] = await connection.query(
                'SELECT * FROM marketplace_listings WHERE listing_id = ? FOR UPDATE',
                [listingId]
            );

            if (listings.length === 0) throw new Error('LISTING_NOT_FOUND');
            const listing = listings[0];

            // 2. Enforce one active order per listing. The listing row is locked
            // above, so concurrent buyers serialize here and only one can pass.
            const [existing] = await connection.query(
                "SELECT order_id, buyer_id FROM marketplace_orders WHERE listing_id = ? AND status IN ('pending', 'accepted') LIMIT 1",
                [listingId]
            );
            const placementError = evaluateOrderPlacement({
                listing,
                activeOrder: existing[0] || null,
                buyerId
            });
            if (placementError) throw new Error(placementError);

            const orderId = uuidv4();
            const finalPrice = agreedPrice || listing.price;

            // 3. Create order record (Snapshot data)
            await connection.query(
                `INSERT INTO marketplace_orders 
                (order_id, listing_id, buyer_id, seller_id, 
                 listing_title, listing_description, price_at_time, 
                 currency, item_condition, agreed_price, campus, 
                 location_description, scheduled_time, status) 
                VALUES (?, ?, ?, ?, ?, ?, ?, 'KES', ?, ?, ?, ?, ?, 'pending')`,
                [
                    orderId, listingId, buyerId, listing.seller_id, 
                    listing.title, listing.description, listing.price, 
                    listing.condition, finalPrice, campus || listing.campus, 
                    location || listing.location, scheduledTime || null
                ]
            );

            // 4. Update listing status to 'pending' to prevent multiple buyers
            await connection.query(
                "UPDATE marketplace_listings SET status = 'pending' WHERE listing_id = ?",
                [listingId]
            );

            // 5. Initial audit log
            await connection.query(
                'INSERT INTO order_audit_log (log_id, order_id, actor_id, action, new_status, changes) VALUES (?, ?, ?, ?, ?, ?)',
                [uuidv4(), orderId, buyerId, 'ORDER_PLACED', 'pending', JSON.stringify({ message })]
            );

            await connection.commit();

            // 6. Push to Firebase for real-time seller notification
            try {
                const firebaseRef = admin.database().ref(`marketplace/orders/${orderId}`);
                await firebaseRef.set({
                    orderId,
                    listingId,
                    buyerId,
                    sellerId: listing.seller_id,
                    status: 'pending',
                    price: finalPrice,
                    createdAt: new Date().toISOString()
                });
            } catch (firebaseError) {
                logger.error('Firebase push failed in placeOrder:', firebaseError);
            }

            return orderId;
        } catch (error) {
            await connection.rollback();
            logger.error('Error in placeOrder transaction:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Update a listing with dynamic fields
     */
    static async updateListing(listingId, updateData, sellerId = null) {
        const connection = await pool.getConnection();
        const { media, ...fields } = updateData;

        const ALLOWED_FIELDS = ['title', 'description', 'price', 'category', 'condition', 'campus', 'location', 'latitude', 'longitude', 'status'];

        try {
            await connection.beginTransaction();

            // Re-verify ownership in the model so ANY caller (not just the
            // controller) cannot edit someone else’s listing.
            if (sellerId !== null && sellerId !== undefined) {
                const [owner] = await connection.query(
                    'SELECT seller_id FROM marketplace_listings WHERE listing_id = ?',
                    [listingId]
                );
                if (!owner || owner.length === 0 || owner[0].seller_id !== sellerId) {
                    throw new Error('Listing not found or unauthorized');
                }
            }


            if (Object.keys(fields).some((key) => ALLOWED_FIELDS.includes(key))) {
                const setClauses = Object.keys(fields).filter((key) => ALLOWED_FIELDS.includes(key)).map(key => `\`${key}\` = ?`).join(', ');
                const values = Object.keys(fields).filter((key) => ALLOWED_FIELDS.includes(key)).map((key) => fields[key]);
                
                await connection.query(
                    `UPDATE marketplace_listings SET ${setClauses}, updated_at = CURRENT_TIMESTAMP WHERE listing_id = ?`,
                    [...values, listingId]
                );
            }

            // Update media if provided
            if (media && media.length > 0) {
                // Remove old media
                await connection.query('DELETE FROM listing_media WHERE listing_id = ?', [listingId]);
                
                for (const m of media) {
                    await connection.query(
                        'INSERT INTO listing_media (media_id, listing_id, media_url, media_type, upload_order) VALUES (?, ?, ?, ?, ?)',
                        [uuidv4(), listingId, m.url, m.type, m.order]
                    );
                }
            }

            await connection.commit();
        } catch (error) {
            await connection.rollback();
            logger.error('Error in updateListing:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Boost a listing visibility
     */
    static async boostListing(listingId) {
        await pool.query(
            'UPDATE marketplace_listings SET boost_count = boost_count + 1, last_boosted_at = NOW(), is_promoted = 1 WHERE listing_id = ?',
            [listingId]
        );
    }

    /**
     * Create a listing (Unified method for the fixed controller)
     */
    static async createListing(listingData) {
        const connection = await pool.getConnection();
        const {
            seller_id, title, description, price, category, 
            condition, campus, location, latitude, longitude, tags, image_url, media
        } = listingData;

        try {
            await connection.beginTransaction();

            const listingId = uuidv4();

            // Insert listing
            await connection.query(
                `INSERT INTO marketplace_listings 
                (listing_id, seller_id, title, description, price, category, \`condition\`, campus, location, latitude, longitude, image_url, tags) 
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    listingId,
                    seller_id,
                    title,
                    description || '',
                    parseFloat(price),
                    category || 'other',
                    condition || 'good',
                    campus,
                    location || '', latitude ?? null, longitude ?? null,
                    image_url,
                    Array.isArray(tags) ? JSON.stringify(tags) : tags || null
                ]
            );

            // Insert media
            if (media && media.length > 0) {
                for (const m of media) {
                    await connection.query(
                        'INSERT INTO listing_media (media_id, listing_id, media_url, media_type, upload_order) VALUES (?, ?, ?, ?, ?)',
                        [uuidv4(), listingId, m.url, m.type, m.order]
                    );
                }
            }

            await connection.commit();
            return listingId;
        } catch (error) {
            await connection.rollback();
            logger.error('Error in createListing:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    static async createListingWithMedia(sellerId, listingData, mediaFiles = []) {
        const connection = await pool.getConnection();
        
        try {
            await connection.beginTransaction();

            // Generate listing ID
            const [uuidResult] = await connection.query('SELECT UUID() as uuid');
            const listingId = uuidResult[0].uuid;

            // Use first media file as image_url if available
            // Cloudinary URLs come from file.path (set by CloudinaryStorage)
            const imageUrl = mediaFiles.length > 0 && mediaFiles[0].type === 'image' 
                ? mediaFiles[0].url 
                : null;

            // Insert listing - match your existing table columns
            await connection.query(
                `INSERT INTO marketplace_listings 
                (listing_id, seller_id, title, description, price, category, condition, campus, location, image_url) 
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    listingId,
                    sellerId,
                    listingData.title.trim(),
                    listingData.description.trim(),
                    parseFloat(listingData.price),
                    listingData.category || 'other',
                    listingData.condition || 'good',
                    listingData.campus,
                    listingData.location || '',
                    imageUrl
                ]
            );

            // Try to insert media files into listing_media table if it exists
            try {
                for (let i = 0; i < mediaFiles.length; i++) {
                    const media = mediaFiles[i];
                    
                    const [mediaUuidResult] = await connection.query('SELECT UUID() as uuid');
                    const mediaId = mediaUuidResult[0].uuid;
                    
                    await connection.query(
                        `INSERT INTO listing_media (media_id, listing_id, media_url, media_type, upload_order) 
                         VALUES (?, ?, ?, ?, ?)`,
                        [
                            mediaId,
                            listingId,
                            media.url,
                            media.type,
                            i
                        ]
                    );
                }
            } catch (mediaError) {
                // listing_media table might not exist, that's OK
                logger.warn('Could not insert media files:', mediaError.message);
            }

            await connection.commit();
            return listingId;
        } catch (error) {
            await connection.rollback();
            logger.error('Transaction error in createListingWithMedia:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Update listing status (using is_sold)
     */
    static async updateListingStatus(listingId, sellerId, isSold) {
        const soldAt = isSold ? new Date() : null;

        try {
            const [result] = await pool.query(
                `UPDATE marketplace_listings 
                 SET is_sold = ?, status = ?, sold_at = ?, updated_at = CURRENT_TIMESTAMP 
                 WHERE listing_id = ? AND seller_id = ?`,
                [isSold ? 1 : 0, isSold ? 'sold' : 'active', soldAt, listingId, sellerId]
            );

            return result.affectedRows > 0;
        } catch (error) {
            logger.error('Database error in updateListingStatus:', error);
            throw new Error('Failed to update listing status');
        }
    }

    /**
     * Delete listing (soft delete using is_sold flag)
     */
    static async deleteListing(listingId, sellerId) {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            const [result] = await connection.query(
                `UPDATE marketplace_listings 
                 SET is_sold = TRUE, status = 'deleted', updated_at = CURRENT_TIMESTAMP 
                 WHERE listing_id = ? AND seller_id = ?`,
                [listingId, sellerId]
            );

            if (result.affectedRows === 0) {
                throw new Error('Listing not found or unauthorized');
            }

            await connection.commit();
            return true;
        } catch (error) {
            await connection.rollback();
            logger.error('Transaction error in deleteListing:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Get user's listings
     */
    static async getUserListings(userId) {
        try {
            const [listings] = await pool.query(
                `SELECT ml.*
                 FROM marketplace_listings ml 
                 WHERE ml.seller_id = ?
                 ORDER BY ml.created_at DESC`,
                [userId]
            );

            await Marketplace.populateListingsMedia(listings);
            return listings;
        } catch (error) {
            logger.error('Database error in getUserListings:', error);
            throw new Error('Failed to fetch user listings');
        }
    }

    /**
     * Get or create personal chat for marketplace
     */
    static async getOrCreateChat(userId1, userId2, listingId = null) {
        // Ensure consistent ordering for unique constraint
        const [participant1, participant2] = [userId1, userId2].sort();

        try {
            // Check if personal_chats table exists
            const [tables] = await pool.query("SHOW TABLES LIKE 'personal_chats'");
            if (tables.length === 0) {
                // Table doesn't exist, return a mock chat object
                return {
                    chat_id: 'temp-chat-' + Date.now(),
                    participant1_id: participant1,
                    participant2_id: participant2,
                    listing_id: listingId
                };
            }

            const [existingChats] = await pool.query(
                `SELECT * FROM personal_chats 
                 WHERE participant1_id = ? AND participant2_id = ? 
                 AND (marketplace_listing_id = ? OR (marketplace_listing_id IS NULL AND ? IS NULL))`,
                [participant1, participant2, listingId, listingId]
            );

            if (existingChats.length > 0) {
                return existingChats[0];
            }

            // Create new chat
            const [uuidResult] = await pool.query('SELECT UUID() as uuid');
            const chatId = uuidResult[0].uuid;
            
            await pool.query(
                `INSERT INTO personal_chats (chat_id, participant1_id, participant2_id, marketplace_listing_id) 
                 VALUES (?, ?, ?, ?)`,
                [chatId, participant1, participant2, listingId]
            );

            return {
                chat_id: chatId,
                participant1_id: participant1,
                participant2_id: participant2,
                marketplace_listing_id: listingId
            };
        } catch (error) {
            logger.error('Database error in getOrCreateChat:', error);
            // Return a mock chat object if table doesn't exist
            return {
                chat_id: 'temp-chat-' + Date.now(),
                participant1_id: participant1,
                participant2_id: participant2,
                marketplace_listing_id: listingId
            };
        }
    }

    /**
     * Send message in personal chat
     */
    static async sendMessage(chatId, senderId, content) {
        if (!content || content.trim().length === 0) {
            throw new Error('Message content is required');
        }

        if (content.length > 1000) {
            throw new Error('Message too long (max 1000 characters)');
        }

        // Check if messages table exists
        const [tables] = await pool.query("SHOW TABLES LIKE 'messages'");
        if (tables.length === 0) {
            // Table doesn't exist, just return a mock message ID
            return 'temp-message-' + Date.now();
        }

        const connection = await pool.getConnection();

        try {
            await connection.beginTransaction();

            // Generate message ID
            const [uuidResult] = await connection.query('SELECT UUID() as uuid');
            const messageId = uuidResult[0].uuid;

            // Insert message
            await connection.query(
                `INSERT INTO messages (message_id, conversation_id, sender_id, type, content) 
                 VALUES (?, ?, ?, 'text', ?)`,
                [messageId, chatId, senderId, content.trim()]
            );

            // Update chat last message if personal_chats table exists
            try {
                const truncatedContent = content.length > 200 ? content.substring(0, 197) + '...' : content;
                await connection.query(
                    `UPDATE personal_chats 
                     SET last_message = ?, last_message_time = CURRENT_TIMESTAMP 
                     WHERE chat_id = ?`,
                    [truncatedContent, chatId]
                );
            } catch (chatError) {
                // personal_chats table might not exist or have different structure
                logger.warn('Could not update chat last message:', chatError.message);
            }

            await connection.commit();
            return messageId;
        } catch (error) {
            await connection.rollback();
            logger.error('Transaction error in sendMessage:', error);
            throw new Error('Failed to send message');
        } finally {
            connection.release();
        }
    }

    /**
     * Get chat messages
     */
    static async getChatMessages(chatId, limit = 50) {
        try {
            // Check if messages table exists
            const [tables] = await pool.query("SHOW TABLES LIKE 'messages'");
            if (tables.length === 0) {
                return [];
            }

            const [messages] = await pool.query(
                `SELECT m.*, u.username as sender_username, u.avatar_url as sender_avatar
                 FROM messages m
                 JOIN users u ON m.sender_id = u.user_id
                 WHERE m.conversation_id = ?
                 ORDER BY m.sent_at DESC
                 LIMIT ?`,
                [chatId, limit]
            );

            return messages.reverse(); // Return in chronological order
        } catch (error) {
            logger.error('Database error in getChatMessages:', error);
            return [];
        }
    }

    /**
     * Get user's personal chats
     */
    static async getUserChats(userId) {
        for (let attempt = 1; attempt <= 2; attempt++) {
            try {
                // Check if personal_chats table exists
                const [tables] = await pool.query("SHOW TABLES LIKE 'personal_chats'");
                if (tables.length === 0) {
                    return [];
                }

                const [chats] = await pool.query(
                    `SELECT pc.*, 
                            u1.username as participant1_name,
                            u2.username as participant2_name,
                            ml.title as listing_title,
                            ml.listing_id,
                            ml.seller_id,
                            ml.price as listing_price,
                            ml.image_url as listing_image,
                            ml.status as listing_status,
                            (SELECT content FROM messages WHERE conversation_id = pc.chat_id ORDER BY sent_at DESC LIMIT 1) as last_message,
                            CASE 
                                WHEN pc.participant1_id = ? THEN u2.avatar_url
                                ELSE u1.avatar_url
                            END as other_user_avatar,
                            CASE 
                                WHEN pc.participant1_id = ? THEN u2.username
                                ELSE u1.username
                            END as other_user_name
                     FROM personal_chats pc
                     JOIN users u1 ON pc.participant1_id = u1.user_id
                     JOIN users u2 ON pc.participant2_id = u2.user_id
                     LEFT JOIN marketplace_listings ml ON pc.marketplace_listing_id = ml.listing_id
                     WHERE (pc.participant1_id = ? OR pc.participant2_id = ?)
                     ORDER BY pc.last_message_time DESC`,
                    [userId, userId, userId, userId]
                );

                return chats;
            } catch (error) {
                const transient = error && ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'PROTOCOL_CONNECTION_LOST'].includes(error.code);
                if (attempt < 2 && transient) {
                    await new Promise(resolve => setTimeout(resolve, 700));
                    continue;
                }
                logger.error('Database error in getUserChats:', error);
                return [];
            }
        }
        return [];
    }

    /**
     * Mark messages as read
     */
    static async markMessagesAsRead(chatId, userId) {
        try {
            // Check if messages table exists
            const [tables] = await pool.query("SHOW TABLES LIKE 'messages'");
            if (tables.length === 0) {
                return true;
            }

            await pool.query(
                `UPDATE messages m
                 SET m.is_read = TRUE
                 WHERE m.conversation_id = ? 
                 AND m.sender_id != ?
                 AND m.is_read = FALSE`,
                [chatId, userId]
            );

            return true;
        } catch (error) {
            logger.error('Database error in markMessagesAsRead:', error);
            return false;
        }
    }

    /**
     * Get unread message count
     */
    static async getUnreadCount(userId) {
        try {
            // Check if messages table exists
            const [tables] = await pool.query("SHOW TABLES LIKE 'messages'");
            if (tables.length === 0) {
                return 0;
            }

            const [result] = await pool.query(
                `SELECT COUNT(*) as unread_count
                 FROM messages m
                 WHERE (EXISTS (
                    SELECT 1 FROM personal_chats pc 
                    WHERE pc.chat_id = m.conversation_id 
                    AND (pc.participant1_id = ? OR pc.participant2_id = ?)
                 ))
                 AND m.sender_id != ?
                 AND m.is_read = FALSE`,
                [userId, userId, userId]
            );

            return result[0]?.unread_count || 0;
        } catch (error) {
            logger.error('Database error in getUnreadCount:', error);
            return 0;
        }
    }

    /**
     * Toggle favorite/wishlist
     */
    static async toggleFavorite(userId, listingId) {
        const connection = await pool.getConnection();
        
        try {
            await connection.beginTransaction();

            const [existing] = await connection.query(
                'SELECT * FROM marketplace_favorites WHERE user_id = ? AND listing_id = ?',
                [userId, listingId]
            );

            if (existing.length > 0) {
                await connection.query(
                    'DELETE FROM marketplace_favorites WHERE user_id = ? AND listing_id = ?',
                    [userId, listingId]
                );
                await connection.commit();
                return { favorited: false };
            } else {
                const favoriteId = require('crypto').randomUUID();
                await connection.query(
                    'INSERT INTO marketplace_favorites (favorite_id, user_id, listing_id) VALUES (?, ?, ?)',
                    [favoriteId, userId, listingId]
                );
                await connection.commit();
                return { favorited: true };
            }
        } catch (error) {
            await connection.rollback();
            logger.error('Transaction error in toggleFavorite:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Wishlist Management (Separate from Likes)
     */
    static async toggleWishlist(userId, listingId) {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            const [existing] = await connection.query(
                'SELECT wishlist_id FROM marketplace_wishlist WHERE user_id = ? AND listing_id = ?',
                [userId, listingId]
            );

            if (existing.length > 0) {
                await connection.query('DELETE FROM marketplace_wishlist WHERE wishlist_id = ?', [existing[0].wishlist_id]);
                await connection.commit();
                return { wishlisted: false };
            } else {
                const wishlist_id = require('crypto').randomUUID();
                await connection.query(
                    'INSERT INTO marketplace_wishlist (wishlist_id, user_id, listing_id) VALUES (?, ?, ?)',
                    [wishlist_id, userId, listingId]
                );
                await connection.commit();
                return { wishlisted: true };
            }
        } catch (error) {
            if (connection) await connection.rollback();
            logger.error('Transaction error in toggleWishlist:', error);
            throw error;
        } finally {
            if (connection) connection.release();
        }
    }

    static async getUserWishlist(userId) {
        try {
            const [rows] = await pool.query(
                `SELECT ml.*, mw.created_at as wishlisted_at
                 FROM marketplace_wishlist mw
                 JOIN marketplace_listings ml ON mw.listing_id = ml.listing_id
                 WHERE mw.user_id = ? AND ml.is_sold = FALSE
                 ORDER BY mw.created_at DESC`,
                [userId]
            );
            return rows;
        } catch (error) {
            logger.error('Database error in getUserWishlist:', error);
            return [];
        }
    }

    /**
     * Seller Favoriting
     */
    static async toggleSellerFavorite(userId, sellerId) {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            const [existing] = await connection.query(
                'SELECT * FROM marketplace_favorite_sellers WHERE user_id = ? AND seller_id = ?',
                [userId, sellerId]
            );

            if (existing.length > 0) {
                await connection.query(
                    'DELETE FROM marketplace_favorite_sellers WHERE user_id = ? AND seller_id = ?',
                    [userId, sellerId]
                );
                await connection.commit();
                return { favorited: false };
            } else {
                const favoriteId = require('crypto').randomUUID();
                await connection.query(
                    'INSERT INTO marketplace_favorite_sellers (favorite_id, user_id, seller_id) VALUES (?, ?, ?)',
                    [favoriteId, userId, sellerId]
                );
                await connection.commit();
                return { favorited: true };
            }
        } catch (error) {
            await connection.rollback();
            logger.error('Transaction error in toggleSellerFavorite:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    static async getFavoriteSellers(userId) {
        const [rows] = await pool.query(
            `SELECT u.*, 
                    (SELECT AVG(rating) FROM marketplace_reviews WHERE reviewee_id = u.user_id) as average_rating
             FROM marketplace_favorite_sellers mfs
             JOIN users u ON mfs.seller_id = u.user_id
             WHERE mfs.user_id = ?`,
            [userId]
        );
        return rows;
    }


    /**
     * Get user's favorites
     */
    static async getUserFavorites(userId) {
        try {
            // Check if marketplace_favorites table exists
            const [tables] = await pool.query("SHOW TABLES LIKE 'marketplace_favorites'");
            if (tables.length === 0) {
                return [];
            }

            const [favorites] = await pool.query(
                `SELECT ml.*, mf.created_at as favorited_at
                 FROM marketplace_favorites mf
                 JOIN marketplace_listings ml ON mf.listing_id = ml.listing_id
                 WHERE mf.user_id = ? AND ml.is_sold = FALSE
                 ORDER BY mf.created_at DESC`,
                [userId]
            );

            return favorites;
        } catch (error) {
            logger.error('Database error in getUserFavorites:', error);
            return [];
        }
    }

    /**
     * Get lost & found items
     */
    static async getLostFoundItems(filters = {}) {
        try {
            // Check if lost_found_items table exists
            const [tables] = await pool.query("SHOW TABLES LIKE 'lost_found_items'");
            if (tables.length === 0) {
                return [];
            }

            let query = `
                SELECT lfi.*, u.username as reporter_username, u.avatar_url as reporter_avatar
                FROM lost_found_items lfi
                JOIN users u ON lfi.reporter_id = u.user_id
                WHERE lfi.status = 'open'
            `;
            const params = [];

            if (filters.campus && this.isValidCampus(filters.campus)) {
                query += ' AND lfi.campus = ?';
                params.push(filters.campus);
            }

            if (filters.type && ['lost', 'found'].includes(filters.type)) {
                query += ' AND lfi.type = ?';
                params.push(filters.type);
            }

            query += ' ORDER BY lfi.created_at DESC LIMIT 20';

            const [items] = await pool.query(query, params);
            return items;
        } catch (error) {
            logger.error('Database error in getLostFoundItems:', error);
            return [];
        }
    }

    /**
     * Get skill offers
     */
    static async getSkillOffers(filters = {}) {
        try {
            // Check if skill_offers table exists
            const [tables] = await pool.query("SHOW TABLES LIKE 'skill_offers'");
            if (tables.length === 0) {
                return [];
            }

            let query = `
                SELECT so.*, u.username, u.avatar_url
                FROM skill_offers so
                JOIN users u ON so.user_id = u.user_id
                WHERE so.is_active = TRUE
            `;
            const params = [];

            if (filters.campus && this.isValidCampus(filters.campus)) {
                query += ' AND so.campus = ?';
                params.push(filters.campus);
            }

            if (filters.category) {
                query += ' AND so.category = ?';
                params.push(filters.category);
            }

            query += ' ORDER BY so.created_at DESC LIMIT 20';

            const [offers] = await pool.query(query, params);
            return offers;
        } catch (error) {
            logger.error('Database error in getSkillOffers:', error);
            return [];
        }
    }



    /**
     * Update order status with business-rule enforcement.
     * - accepted / rejected → seller only (from pending)
     * - cancelled           → buyer or seller (from pending/accepted)
     * - completed           → both parties confirmed meetup
     */
    static async updateOrderStatus(orderId, userId, newStatus, reason = null) {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            // Lock order row
            const [[order]] = await connection.query(
                'SELECT * FROM marketplace_orders WHERE order_id = ? FOR UPDATE',
                [orderId]
            );

            if (!order) throw new Error('ORDER_NOT_FOUND');
            const oldStatus = order.status;

            // Validate participant
            const isBuyer = order.buyer_id === userId;
            const isSeller = order.seller_id === userId;
            if (!isBuyer && !isSeller) throw new Error('UNAUTHORIZED');

            // Validate transition using helper
            this.validateStatusTransition(oldStatus, newStatus, isBuyer, isSeller);

            // Special check for complete
            if (newStatus === 'completed') {
                if (!order.meetup_confirmed_by_buyer || !order.meetup_confirmed_by_seller) {
                    throw new Error('MEETUP_NOT_CONFIRMED');
                }
            }

            // Update data
            const updateData = {
                status: newStatus,
                last_action_by: userId,
                last_action_at: new Date()
            };

            if (newStatus === 'accepted')  updateData.accepted_at = new Date();
            if (newStatus === 'rejected')  updateData.rejected_at = new Date();
            if (newStatus === 'cancelled') {
                updateData.cancelled_at = new Date();
                updateData.cancelled_by = userId;
                updateData.cancellation_reason = reason;
            }
            if (newStatus === 'completed') updateData.completed_at = new Date();
            if (newStatus === 'disputed')  updateData.disputed_at = new Date();

            const setClauses = Object.keys(updateData).map(key => `${key} = ?`).join(', ');
            const values = Object.values(updateData);
            
            await connection.query(
                `UPDATE marketplace_orders SET ${setClauses}, updated_at = CURRENT_TIMESTAMP WHERE order_id = ?`,
                [...values, orderId]
            );

            // Reactivate/finalize listing. Only restore a listing that is still
            // pending and unsold, so a manually sold item is not resurrected.
            if (['rejected', 'cancelled'].includes(newStatus)) {
                await connection.query(
                    "UPDATE marketplace_listings SET status = 'active' WHERE listing_id = ? AND status = 'pending' AND is_sold = 0",
                    [order.listing_id]
                );
            } else if (newStatus === 'completed') {
                await connection.query(
                    "UPDATE marketplace_listings SET is_sold = 1, status = 'sold', sold_at = NOW() WHERE listing_id = ?",
                    [order.listing_id]
                );
            }

            // Audit log
            await connection.query(
                `INSERT INTO order_audit_log (log_id, order_id, actor_id, action, old_status, new_status, changes)
                 VALUES (?, ?, ?, 'STATUS_CHANGE', ?, ?, ?)`,
                [uuidv4(), orderId, userId, oldStatus, newStatus, JSON.stringify({ reason })]
            );

            await connection.commit();

            // Update Firebase
            try {
                const firebaseRef = admin.database().ref(`marketplace/orders/${orderId}`);
                await firebaseRef.update({
                    status: newStatus,
                    updatedAt: new Date().toISOString(),
                    lastActionBy: userId
                });
            } catch (firebaseError) {
                logger.error('Firebase update failed:', firebaseError);
            }

            return true;
        } catch (error) {
            await connection.rollback();
            logger.error('Transaction error in updateOrderStatus:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Helper to validate status transitions
     */
    static validateStatusTransition(oldStatus, newStatus, isBuyer, isSeller) {
        const transitions = {
            'pending': {
                'accepted': isSeller,
                'rejected': isSeller,
                'cancelled': isBuyer || isSeller,
            },
            'accepted': {
                'cancelled': isBuyer || isSeller,
                'completed': isBuyer || isSeller,
                'disputed': isBuyer || isSeller
            },
            'rejected': {},
            'cancelled': {},
            'completed': {},
            // 'disputed' used to be a dead end: nothing could move the order
            // out of it, so one raised dispute froze the order permanently. Either side
            // can cancel out of one, and an admin resolves it through resolveDispute,
            // which bypasses this table for the 'completed' outcome.
            'disputed': {
              'cancelled': isBuyer || isSeller
            }
        };

        if (!transitions[oldStatus] || transitions[oldStatus][newStatus] === undefined) {
            throw new Error('INVALID_TRANSITION');
        }
        if (!transitions[oldStatus][newStatus]) {
            throw new Error('UNAUTHORIZED');
        }
    }

    /**
     * Confirm meetup attendance (buyer or seller)
     * When both confirm, order can be completed.
     */
    static async confirmMeetup(orderId, userId) {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            const [[order]] = await connection.query(
                'SELECT * FROM marketplace_orders WHERE order_id = ? FOR UPDATE',
                [orderId]
            );

            if (!order) throw new Error('ORDER_NOT_FOUND');
            if (order.status !== 'accepted') throw new Error('INVALID_TRANSITION');

            const isBuyer = order.buyer_id === userId;
            const isSeller = order.seller_id === userId;
            if (!isBuyer && !isSeller) throw new Error('UNAUTHORIZED');

            if (isBuyer) {
                await connection.query('UPDATE marketplace_orders SET meetup_confirmed_by_buyer = 1 WHERE order_id = ?', [orderId]);
            } else {
                await connection.query('UPDATE marketplace_orders SET meetup_confirmed_by_seller = 1 WHERE order_id = ?', [orderId]);
            }

            await connection.commit();

            const [[updated]] = await pool.query(
                'SELECT meetup_confirmed_by_buyer, meetup_confirmed_by_seller FROM marketplace_orders WHERE order_id = ?',
                [orderId]
            );

            const bothConfirmed = updated.meetup_confirmed_by_buyer && updated.meetup_confirmed_by_seller;

            // Update Firebase
            try {
                const firebaseRef = admin.database().ref(`marketplace/orders/${orderId}`);
                await firebaseRef.update({
                    meetupConfirmedByBuyer: !!updated.meetup_confirmed_by_buyer,
                    meetupConfirmedBySeller: !!updated.meetup_confirmed_by_seller,
                    meetupBothConfirmed: !!bothConfirmed,
                    updatedAt: new Date().toISOString()
                });
            } catch (firebaseError) {
                logger.error('Firebase update failed:', firebaseError);
            }

            return {
                buyerConfirmed: !!updated.meetup_confirmed_by_buyer,
                sellerConfirmed: !!updated.meetup_confirmed_by_seller,
                bothConfirmed: !!bothConfirmed
            };
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Get single order details – only accessible by buyer or seller
     */
    static async getOrderById(orderId, userId) {
        try {
            const [rows] = await pool.query(
                `SELECT o.*,
                        lm.media_url AS listing_image,
                        buyer.username   AS buyer_username,
                        buyer.avatar_url AS buyer_avatar,
                        seller.username  AS seller_username,
                        seller.avatar_url AS seller_avatar
                 FROM marketplace_orders o
                 LEFT JOIN listing_media lm ON lm.listing_id = o.listing_id AND lm.upload_order = 0
                 JOIN users buyer   ON o.buyer_id  = buyer.user_id
                 JOIN users seller  ON o.seller_id = seller.user_id
                 WHERE o.order_id = ?
                   AND (o.buyer_id = ? OR o.seller_id = ?)`,
                [orderId, userId, userId]
            );
            return rows[0] || null;
        } catch (error) {
            logger.error('Database error in getOrderById:', error);
            return null;
        }
    }

    /**
     * Raise a dispute for an order
     */
    static async createDispute(disputeData) {
        const connection = await pool.getConnection();
        const { order_id, raised_by, reason, description } = disputeData;

        try {
            await connection.beginTransaction();

            const [[order]] = await connection.query(
                'SELECT * FROM marketplace_orders WHERE order_id = ? FOR UPDATE',
                [order_id]
            );
            if (!order) throw new Error('ORDER_NOT_FOUND');
            if (order.buyer_id !== raised_by && order.seller_id !== raised_by) {
                throw new Error('UNAUTHORIZED');
            }
            if (order.status !== 'accepted') throw new Error('INVALID_TRANSITION');

            const dispute_id = uuidv4();
            const oldStatus = order.status;

            await connection.query(
                `INSERT INTO order_disputes (dispute_id, order_id, raised_by, reason, description, status) 
                 VALUES (?, ?, ?, ?, ?, 'open')`,
                [dispute_id, order_id, raised_by, reason, description || null]
            );

            await connection.query(
                "UPDATE marketplace_orders SET status = 'disputed', disputed_at = NOW(), last_action_by = ?, last_action_at = NOW() WHERE order_id = ?",
                [raised_by, order_id]
            );

            await connection.query(
                `INSERT INTO order_audit_log (log_id, order_id, actor_id, action, old_status, new_status, changes)
                 VALUES (?, ?, ?, 'DISPUTE_RAISED', ?, 'disputed', ?)`,
                [uuidv4(), order_id, raised_by, oldStatus, JSON.stringify({ dispute_id, reason })]
            );

            await connection.commit();
            return dispute_id;
        } catch (error) {
            await connection.rollback();
            logger.error('Error in createDispute:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Get orders for a user (as buyer or seller) with images – KES prices
     */
    /**
     * Get user's orders with filters and pagination
     */
    static async getUserOrders(filters) {
        const { userId, limit, offset, role } = filters;
        
        let query = `
            SELECT o.*,
                   lm.media_url AS listing_image,
                   buyer.username AS buyer_username,
                   seller.username AS seller_username
            FROM marketplace_orders o
            LEFT JOIN listing_media lm ON lm.listing_id = o.listing_id AND lm.upload_order = 0
            JOIN users buyer ON o.buyer_id = buyer.user_id
            JOIN users seller ON o.seller_id = seller.user_id
            WHERE 1=1
        `;
        const params = [];

        if (role === 'buyer') {
            query += ' AND o.buyer_id = ?';
            params.push(userId);
        } else if (role === 'seller') {
            query += ' AND o.seller_id = ?';
            params.push(userId);
        } else {
            query += ' AND (o.buyer_id = ? OR o.seller_id = ?)';
            params.push(userId, userId);
        }

        query += ' ORDER BY o.created_at DESC LIMIT ? OFFSET ?';
        params.push(limit, offset);

        const [orders] = await pool.query(query, params);

        // Get count
        let countQuery = 'SELECT COUNT(*) as total FROM marketplace_orders WHERE 1=1';
        const countParams = [];
        if (role === 'buyer') {
            countQuery += ' AND buyer_id = ?';
            countParams.push(userId);
        } else if (role === 'seller') {
            countQuery += ' AND seller_id = ?';
            countParams.push(userId);
        } else {
            countQuery += ' AND (buyer_id = ? OR seller_id = ?)';
            countParams.push(userId, userId);
        }

        const [[countResult]] = await pool.query(countQuery, countParams);

        return {
            orders,
            pagination: {
                total: countResult.total,
                limit,
                offset,
                hasMore: offset + orders.length < countResult.total
            }
        };
    }

    /**
     * Get user's orders (Legacy - matching current usage)
     */
    static async getOrders(userId) {
        try {
            const [orders] = await pool.query(
                `SELECT o.*,
                        COALESCE(lm.media_url, ml.image_url) AS image_url,
                        buyer.username   AS buyer_username,
                        buyer.avatar_url AS buyer_avatar,
                        seller.username  AS seller_username,
                        seller.avatar_url AS seller_avatar,
                        CASE WHEN o.buyer_id = ? THEN o.seller_id  ELSE o.buyer_id      END AS other_user_id,
                        CASE WHEN o.buyer_id = ? THEN seller.username  ELSE buyer.username  END AS other_username,
                        CASE WHEN o.buyer_id = ? THEN seller.avatar_url ELSE buyer.avatar_url END AS other_avatar
                 FROM marketplace_orders o
                 JOIN marketplace_listings ml ON o.listing_id = ml.listing_id
                 LEFT JOIN listing_media lm   ON lm.listing_id = o.listing_id AND lm.upload_order = 0
                 JOIN users buyer             ON o.buyer_id  = buyer.user_id
                 JOIN users seller            ON o.seller_id = seller.user_id
                 WHERE o.buyer_id = ? OR o.seller_id = ?
                 ORDER BY o.created_at DESC`,
                [userId, userId, userId, userId, userId]
            );
            return orders;
        } catch (error) {
            logger.error('Database error in getOrders:', error);
            return [];
        }
    }

    /**
     * VALIDATION HELPERS
     */
    static isValidCategory(category) {
        const validCategories = [
            'electronics', 'books', 'fashion', 'home', 'services', 'other', 'clothing', 'furniture', 'academic',
            'student_market', 'blackmarket', 'fashion_lab', 'dorm_life', 'electronics_books', 'fashion lab', 'dorm life', 'electronics & books',
            'electronics & appliances', 'fashion & beauty', 'home & garden', 'property', 'jobs', 'vehicles',
            'housing', 'rentals', 'home-garden', 'household-appliances', 'jewelry', 'baby-kids', 'health',
            'toys-games', 'pet-supplies', 'tools'
        ];
        return validCategories.includes(category);
    }

    static isValidCampus(campus) {
        const validCampuses = [
            'main_campus', 'north_campus', 'south_campus', 'downtown', 'all', 'main campus', 'north campus', 'south campus',
            'west_campus', 'east_campus'
        ];
        return validCampuses.includes(campus);
    }

    static isValidCondition(condition) {
        const validConditions = ['new', 'like_new', 'good', 'fair', 'poor', 'used', 'used_like_new', 'used_good', 'used_fair'];
        return validConditions.includes(condition);
    }

    static isValidMediaType(type) {
        return ['image', 'video'].includes(type);
    }

    static async getSellerProfile(identifier) {
        try {
            // Check if identifier is a UUID or a username
            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);
            const whereClause = isUuid ? 'u.user_id = ?' : 'u.username = ?';

            // Get user basic info and aggregate ratings
            const [users] = await pool.query(
                `SELECT u.user_id, u.username, u.name, u.avatar_url, u.campus, u.is_verified, u.joined_at as created_at,
                        (SELECT AVG(rating) FROM marketplace_reviews WHERE reviewee_id = u.user_id) as average_rating,
                        (SELECT COUNT(*) FROM marketplace_reviews WHERE reviewee_id = u.user_id) as total_reviews,
                        (SELECT COUNT(*) FROM marketplace_listings WHERE seller_id = u.user_id AND status = 'active') as active_listings
                 FROM users u
                 WHERE ${whereClause}`,
                [identifier]
            );

            if (users.length === 0) return null;
            const user = users[0];
            const userId = user.user_id;

            // Get recent listings
            const [listings] = await pool.query(
                `SELECT * FROM marketplace_listings 
                 WHERE seller_id = ? AND status = 'active' 
                 ORDER BY created_at DESC LIMIT 20`,
                [userId]
            );

            // Get recent reviews received
            const [reviews] = await pool.query(
                `SELECT r.*, u.username as reviewer_name, u.avatar_url as reviewer_avatar
                 FROM marketplace_reviews r
                 JOIN users u ON r.reviewer_id = u.user_id
                 WHERE r.reviewee_id = ?
                 ORDER BY r.created_at DESC LIMIT 10`,
                [userId]
            );

            return {
                ...user,
                listings,
                reviews
            };
        } catch (error) {
            logger.error('Error in getSellerProfile:', error);
            throw error;
        }
    }

    /**
     * Get all reviews received by a user (as a seller)
     */
    static async getUserReviews(userId) {
        try {
            const [reviews] = await pool.query(
                `SELECT r.*, u.username as reviewer_name, u.avatar_url as reviewer_avatar
                 FROM marketplace_reviews r
                 JOIN users u ON r.reviewer_id = u.user_id
                 WHERE r.reviewee_id = ?
                 ORDER BY r.created_at DESC`,
                [userId]
            );
            return reviews;
        } catch (error) {
            logger.error('Error in getUserReviews:', error);
            // If table doesn't exist yet, return empty array gracefully
            return [];
        }
    }

    /**
     * Create or update a review for a seller
     */
    static async createReview(reviewData) {
        const { listing_id, reviewer_id, reviewee_id, rating, comment, transaction_type } = reviewData;
        try {
            // Ensure table exists
            await pool.query(`
                CREATE TABLE IF NOT EXISTS marketplace_reviews (
                    review_id CHAR(36) PRIMARY KEY,
                    listing_id CHAR(36) DEFAULT NULL,
                    reviewer_id CHAR(36) NOT NULL,
                    reviewee_id CHAR(36) NOT NULL,
                    rating TINYINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
                    comment TEXT DEFAULT NULL,
                    transaction_type VARCHAR(50) DEFAULT 'purchase',
                    reply TEXT DEFAULT NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    UNIQUE KEY unique_review (reviewer_id, reviewee_id, listing_id),
                    INDEX idx_reviews_reviewee (reviewee_id, created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
            `);

            // Upsert review
            const review_id = uuidv4();
            const [existing] = await pool.query(
                'SELECT review_id FROM marketplace_reviews WHERE reviewer_id = ? AND reviewee_id = ? AND listing_id <=> ?',
                [reviewer_id, reviewee_id, listing_id || null]
            );

            if (existing.length > 0) {
                await pool.query(
                    'UPDATE marketplace_reviews SET rating = ?, comment = ?, updated_at = NOW() WHERE review_id = ?',
                    [rating, comment || null, existing[0].review_id]
                );
                if (listing_id) await this.updateAverageRating(listing_id);
                return { updated: true, review_id: existing[0].review_id };
            }

            await pool.query(
                `INSERT INTO marketplace_reviews (review_id, listing_id, reviewer_id, reviewee_id, rating, comment, transaction_type)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [review_id, listing_id || null, reviewer_id, reviewee_id, rating, comment || null, transaction_type || 'purchase']
            );
            if (listing_id) await this.updateAverageRating(listing_id);
            return { updated: false, review_id };
        } catch (error) {
            logger.error('Error in createReview:', error);
            throw error;
        }
    }

    /**
     * Block a user from the marketplace
     */
    static async blockUser(blockerId, blockedId, reason) {
        try {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS marketplace_user_blocks (
                    block_id CHAR(36) PRIMARY KEY,
                    blocker_id CHAR(36) NOT NULL,
                    blocked_id CHAR(36) NOT NULL,
                    reason TEXT DEFAULT NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE KEY unique_block (blocker_id, blocked_id)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
            `);

            const [existing] = await pool.query(
                'SELECT block_id FROM marketplace_user_blocks WHERE blocker_id = ? AND blocked_id = ?',
                [blockerId, blockedId]
            );

            if (existing.length > 0) {
                await pool.query('DELETE FROM marketplace_user_blocks WHERE block_id = ?', [existing[0].block_id]);
                return { blocked: false };
            }

            await pool.query(
                'INSERT INTO marketplace_user_blocks (block_id, blocker_id, blocked_id, reason) VALUES (?, ?, ?, ?)',
                [uuidv4(), blockerId, blockedId, reason || null]
            );
            return { blocked: true };
        } catch (error) {
            logger.error('Error in blockUser:', error);
            throw error;
        }
    }

    /**
     * Check whether the current user follows (favorites) a seller.
     * MUST query marketplace_seller_favorites — the same table used by the
     * final toggleFavoriteSeller definition below (class method order wins).
     */
    static async isFavoriteSeller(userId, sellerId) {
        const [rows] = await pool.query(
            'SELECT 1 FROM marketplace_seller_favorites WHERE user_id = ? AND seller_id = ? LIMIT 1',
            [userId, sellerId]
        );
        return rows.length > 0;
    }

    /**
     * Toggle favorite seller (follow/unfollow a seller)
     */
    static async toggleFavoriteSeller(userId, sellerId) {
        try {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS marketplace_seller_favorites (
                    id CHAR(36) PRIMARY KEY,
                    user_id CHAR(36) NOT NULL,
                    seller_id CHAR(36) NOT NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE KEY unique_seller_fav (user_id, seller_id)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
            `);

            const [existing] = await pool.query(
                'SELECT id FROM marketplace_seller_favorites WHERE user_id = ? AND seller_id = ?',
                [userId, sellerId]
            );

            if (existing.length > 0) {
                await pool.query('DELETE FROM marketplace_seller_favorites WHERE id = ?', [existing[0].id]);
                return { favorited: false };
            }

            await pool.query(
                'INSERT INTO marketplace_seller_favorites (id, user_id, seller_id) VALUES (?, ?, ?)',
                [uuidv4(), userId, sellerId]
            );
            return { favorited: true };
        } catch (error) {
            logger.error('Error in toggleFavoriteSeller:', error);
            throw error;
        }
    }

    /**
     * Relist a sold/expired item as a fresh active listing
     */
    static async relistItem(listingId, sellerId) {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();

            const [rows] = await connection.query(
                'SELECT * FROM marketplace_listings WHERE listing_id = ? AND seller_id = ?',
                [listingId, sellerId]
            );
            if (rows.length === 0) throw new Error('LISTING_NOT_FOUND');

            const newId = uuidv4();
            const original = rows[0];

            await connection.query(
                `INSERT INTO marketplace_listings
                 (listing_id, seller_id, title, description, price, category, \`condition\`, campus, location, latitude, longitude, image_url, tags, status, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NOW(), NOW())`,
                [
                    newId, sellerId, original.title, original.description,
                    original.price, original.category, original.condition,
                    original.campus, original.location,
                    original.latitude || null, original.longitude || null,
                    original.image_url, original.tags
                ]
            );

            // Copy media
            const [media] = await connection.query(
                'SELECT * FROM listing_media WHERE listing_id = ?', [listingId]
            );
            for (const m of media) {
                await connection.query(
                    'INSERT INTO listing_media (media_id, listing_id, media_url, media_type, upload_order) VALUES (?, ?, ?, ?, ?)',
                    [uuidv4(), newId, m.media_url, m.media_type, m.upload_order]
                );
            }

            await connection.commit();
            return newId;
        } catch (error) {
            await connection.rollback();
            logger.error('Error in relistItem:', error);
            throw error;
        } finally {
            connection.release();
        }
    }

    /**
     * Add a reply to a review (seller response)
     */
    static async replyToReview(reviewId, sellerId, reply) {
        try {
            await pool.query(
                `UPDATE marketplace_reviews r
                 JOIN marketplace_listings ml ON r.listing_id = ml.listing_id
                 SET r.reply = ?
                 WHERE r.review_id = ? AND ml.seller_id = ?`,
                [reply, reviewId, sellerId]
            );
            return { success: true };
        } catch (error) {
            logger.error('Error in replyToReview:', error);
            throw error;
        }
    }
    /**
     * Delete a chat conversation
     */
    static async deleteChat(chatId, userId) {
        try {
            // First verify user is a participant
            const [chat] = await pool.query(
                'SELECT * FROM personal_chats WHERE chat_id = ? AND (participant1_id = ? OR participant2_id = ?)',
                [chatId, userId, userId]
            );

            if (chat.length === 0) throw new Error('CHAT_NOT_FOUND_OR_UNAUTHORIZED');

            const connection = await pool.getConnection();
            try {
                await connection.beginTransaction();

                // Delete messages first
                await connection.query('DELETE FROM messages WHERE conversation_id = ?', [chatId]);
                // Delete the chat record
                await connection.query('DELETE FROM personal_chats WHERE chat_id = ?', [chatId]);

                await connection.commit();
                return true;
            } catch (err) {
                await connection.rollback();
                throw err;
            } finally {
                connection.release();
            }
        } catch (error) {
            logger.error('Database error in deleteChat:', error);
            throw error;
        }
    }

    /**
     * Toggle alert notifications for a seller
     */
    static async toggleSellerAlert(userId, sellerId) {
        try {
            const [existing] = await pool.query(
                'SELECT alert_id, is_active FROM marketplace_seller_alerts WHERE user_id = ? AND seller_id = ?',
                [userId, sellerId]
            );

            if (existing.length > 0) {
                const newActive = existing[0].is_active ? 0 : 1;
                await pool.query(
                    'UPDATE marketplace_seller_alerts SET is_active = ?, updated_at = NOW() WHERE alert_id = ?',
                    [newActive, existing[0].alert_id]
                );
                return { isAlerted: !!newActive };
            } else {
                const alert_id = uuidv4();
                await pool.query(
                    'INSERT INTO marketplace_seller_alerts (alert_id, user_id, seller_id, is_active) VALUES (?, ?, ?, 1)',
                    [alert_id, userId, sellerId]
                );
                return { isAlerted: true };
            }
        } catch (error) {
            logger.error('Error in toggleSellerAlert:', error);
            throw error;
        }
    }

    /**
     * Get alert status for a seller
     */
    static async getSellerAlertStatus(userId, sellerId) {
        try {
            if (!userId || !sellerId) return { isAlerted: false };
            const [rows] = await pool.query(
                'SELECT is_active FROM marketplace_seller_alerts WHERE user_id = ? AND seller_id = ?',
                [userId, sellerId]
            );
            return { isAlerted: rows.length > 0 && !!rows[0].is_active };
        } catch (error) {
            logger.error('Error in getSellerAlertStatus:', error);
            return { isAlerted: false };
        }
    }

    /**
     * Get all users subscribed to alerts for a seller
     */
    static async getUsersAlertedForSeller(sellerId) {
        try {
            const [rows] = await pool.query(
                'SELECT user_id FROM marketplace_seller_alerts WHERE seller_id = ? AND is_active = 1',
                [sellerId]
            );
            return rows.map(r => r.user_id);
        } catch (error) {
            logger.error('Error in getUsersAlertedForSeller:', error);
            return [];
        }
    }

/**
     * Disputes for orders this user is a party to (buyer or seller), newest first.
     * order_disputes was written by createDispute and never read by anything,
     * so a user had no way to see the dispute they had raised.
     */

/**
     * Seller performance, aggregated server-side. marketplace_listings already
     * counts views, boosts and shares per listing, and marketplace_orders holds
     * the deals; the settings screen just had nothing to read.
     *
     * One query per figure rather than one per listing: this runs on the
     * settings screen for a seller with any number of listings.
     */

/**
     * Remember a marketplace search, filters included, so the composer can
     * restore the whole thing and not just the words. `marketplace_search_history`
     * was modelled with category, campus and price bounds but never written.
     *
     * Re-issuing the same query moves it back to the top rather than stacking
     * duplicates, and the list is capped so it cannot grow without bound.
     */

/**
     * Tell everyone who saved this listing that its price dropped.
     * `marketplace_notifications` has had a price_drop type since the schema was
     * written and nothing has ever filled it.
     *
     * One insert for all watchers rather than one query per watcher, and the
     * seller's own row is skipped because they already know.
     */
    static async notifyPriceDrop({ listingId, sellerId, oldPrice, newPrice }) {
        const [watchers] = await pool.query(
            `SELECT DISTINCT user_id FROM marketplace_wishlist
             WHERE listing_id = ? AND user_id <> ?`,
            [listingId, sellerId]
        );
        if (watchers.length === 0) return { notified: 0 };

        const rows = watchers
            .map(() => "(UUID(), ?, 'price_drop', ?, ?, ?, NOW())")
            .join(', ');
        const values = watchers.flatMap((w) => [
            w.user_id,
            listingId,
            `Price drop: ${oldPrice} → ${newPrice}`,
            'A listing you saved just got cheaper.',
        ]);

        await pool.query(
            `INSERT INTO marketplace_notifications
             (notification_id, user_id, listing_id, title, content, created_at)
             VALUES ${rows}`,
            values
        );
        return { notified: watchers.length };
    }

    static async getMarketplaceNotifications(userId) {
        const [rows] = await pool.query(
            `SELECT notification_id, type, listing_id, title, content, is_read, created_at
             FROM marketplace_notifications
             WHERE user_id = ?
             ORDER BY created_at DESC
             LIMIT 50`,
            [userId]
        );
        return rows;
    }

    static async markMarketplaceNotificationsRead(userId) {
        await pool.query(
            `UPDATE marketplace_notifications
             SET is_read = 1, read_at = NOW()
             WHERE user_id = ? AND is_read = 0`,
            [userId]
        );
    }
    static async recordMarketplaceSearch(userId, params) {
        const searchId = uuidv4();
        await pool.query(
            `INSERT INTO marketplace_search_history
             (search_id, user_id, search_query, category, campus, min_price, max_price)
             VALUES (?, ?, ?, NULLIF(?, ''), NULLIF(?, ''), ?, ?)`,
            [
                searchId,
                userId,
                String(params.query || '').trim().slice(0, 255),
                params.category || '',
                params.campus || '',
                params.minPrice ?? null,
                params.maxPrice ?? null,
            ]
        );

        // Re-running the same query should float to the top, not duplicate.
        if (params.query) {
            await pool.query(
                `DELETE FROM marketplace_search_history
                 WHERE user_id = ?
                   AND search_id <> ?
                   AND search_query = ?`,
                [userId, searchId, String(params.query).trim().slice(0, 255)]
            );
        }

        // Cap the list; the derived table sidesteps MySQL's restriction on
        // selecting from the table being deleted from.
        await pool.query(
            `DELETE FROM marketplace_search_history
             WHERE user_id = ?
               AND search_id NOT IN (
                 SELECT search_id FROM (
                   SELECT search_id FROM marketplace_search_history
                   WHERE user_id = ? ORDER BY created_at DESC, search_id DESC
                   LIMIT 20
                 ) AS recent
               )`,
            [userId, userId]
        );
    }

    static async getMarketplaceSearchHistory(userId) {
        const [rows] = await pool.query(
            `SELECT search_id, search_query, category, campus, min_price, max_price, created_at
             FROM marketplace_search_history
             WHERE user_id = ?
             ORDER BY created_at DESC, search_id DESC
             LIMIT 20`,
            [userId]
        );
        return rows;
    }

    static async deleteMarketplaceSearch(userId, searchId) {
        await pool.query(
            'DELETE FROM marketplace_search_history WHERE user_id = ? AND search_id = ?',
            [userId, searchId]
        );
    }

    static async clearMarketplaceSearchHistory(userId) {
        await pool.query('DELETE FROM marketplace_search_history WHERE user_id = ?', [userId]);
    }
    static async getSellerAnalytics(sellerId) {
        const [listingRows] = await pool.query(
            `SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN is_sold = 1 THEN 1 ELSE 0 END) AS sold,
                SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
                COALESCE(SUM(view_count), 0) AS views,
                COALESCE(SUM(share_count), 0) AS shares,
                COALESCE(SUM(boost_count), 0) AS boosts
             FROM marketplace_listings
             WHERE seller_id = ? AND status <> 'deleted'`,
            [sellerId]
        );

        const [orderRows] = await pool.query(
            `SELECT
                COUNT(*) AS orders,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
                COALESCE(SUM(agreed_price), 0) AS agreed_total
             FROM marketplace_orders
             WHERE seller_id = ?`,
            [sellerId]
        );

        const listings = Number((listingRows[0] || {}).total) || 0;
        const views = Number((listingRows[0] || {}).views) || 0;
        const orders = Number((orderRows[0] || {}).orders) || 0;

        return {
            listings,
            active: Number((listingRows[0] || {}).active) || 0,
            sales: Number((listingRows[0] || {}).sold) || 0,
            views,
            shares: Number((listingRows[0] || {}).shares) || 0,
            boosts: Number((listingRows[0] || {}).boosts) || 0,
            orders,
            completed: Number((orderRows[0] || {}).completed) || 0,
            agreed_total: Number((orderRows[0] || {}).agreed_total) || 0,
            // Orders per view, guarded so a brand new seller does not get NaN.
            engagement_rate: views > 0 ? orders / views : 0,
        };
    }
    static async getDisputesForUser(userId) {
        const [rows] = await pool.query(
            `SELECT d.dispute_id, d.order_id, d.raised_by, d.reason, d.description,
                    d.status, d.resolution_notes, d.resolved_at, d.created_at,
                    o.listing_title, o.status AS order_status, o.buyer_id, o.seller_id
             FROM order_disputes d
             JOIN marketplace_orders o ON o.order_id = d.order_id
             WHERE o.buyer_id = ? OR o.seller_id = ?
             ORDER BY d.created_at DESC
             LIMIT 100`,
            [userId, userId]
        );
        return rows;
    }

    /**
     * Resolve a dispute. Admin only: the controller checks req.user.role, because
     * the transition table deliberately leaves 'completed' from 'disputed'
     * closed so only a human can put the deal back together.
     */
    static async resolveDispute({ disputeId, adminId, resolution, notes, orderOutcome }) {
        const outcome = orderOutcome === 'completed' ? 'completed' : 'cancelled';
        const [rows] = await pool.query(
            'SELECT order_id FROM order_disputes WHERE dispute_id = ?',
            [disputeId]
        );
        if (rows.length === 0) throw new Error('DISPUTE_NOT_FOUND');
        const orderId = rows[0].order_id;

        await pool.query(
            `UPDATE order_disputes
             SET status = ?, resolution_notes = ?, resolved_by = ?, resolved_at = NOW()
             WHERE dispute_id = ?`,
            [resolution, notes || null, adminId, disputeId]
        );

        // Allow-listed columns only, so a caller can never write an arbitrary field.
        const fields = ['last_action_by = ?', 'last_action_at = NOW()', 'status = ?'];
        const values = [adminId, outcome];
        if (outcome === 'completed') {
            fields.push('completed_at = NOW()');
        } else {
            fields.push('cancelled_at = NOW()', 'cancelled_by = ?');
            values.push(adminId);
        }
        values.push(orderId);
        await pool.query(
            `UPDATE marketplace_orders SET ${fields.join(', ')} WHERE order_id = ?`,
            values
        );

        // A deal settled in the buyer's favour still hands the item over, so the
        // listing is marked sold exactly as the normal completion path does.
        if (outcome === 'completed') {
            await pool.query(
                `UPDATE marketplace_listings SET is_sold = 1, status = 'sold'
                 WHERE listing_id = (SELECT listing_id FROM marketplace_orders WHERE order_id = ?)`,
                [orderId]
            );
        }

        await pool.query(
            `INSERT INTO order_audit_log
             (log_id, order_id, actor_id, action, old_status, new_status, changes)
             VALUES (?, ?, ?, 'DISPUTE_RESOLVED', 'disputed', ?, ?)`,
            [uuidv4(), orderId, adminId, outcome, JSON.stringify({ dispute_id: disputeId, resolution, notes })]
        );

        return { orderId, outcome };
    }

}



module.exports = Marketplace;