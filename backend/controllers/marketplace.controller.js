const Marketplace = require('../models/Marketplace');
const LostFound = require('../models/LostFound');
const SkillMarket = require('../models/SkillMarket');
const marketplaceSchemas = require('../schemas/marketplace.schemas');
const { validate } = require('../middleware/validation.middleware');
const logger = require('../utils/logger');
const { apiError } = require('../utils/serverError');
const { upload, marketplaceUpload } = require('../utils/fileUpload');
const crypto = require('crypto');
const notificationController = require('./notification.controller');
const pool = require('../config/database');

// Helper for media URLs
const getSafeMediaUrl = (url) => {
    if (!url) return null;
    if (url.startsWith('/uploads/') || url.startsWith('http')) {
        return url;
    }
    return null;
};

// ... existing help functions ...

// Simple normalizeUser - just ensures avatar_url exists without changing structure
const normalizeUser = (user) => {
    if (!user) return null;

    // Clone the user object to avoid mutations
    const normalized = { ...user };

    // Ensure avatar_url exists
    if (!normalized.avatar_url) {
        normalized.avatar_url = '/uploads/avatars/no-profile.png';
    }

    // Ensure user_id exists (some controllers might use id)
    if (!normalized.user_id && normalized.id) {
        normalized.user_id = normalized.id;
    }

    // Ensure affiliation exists
    if (!normalized.affiliation && !normalized.campus) {
        normalized.affiliation = normalized.campus = 'all';
    } else if (!normalized.affiliation) {
        normalized.affiliation = normalized.campus;
    }

    // Ensure name exists
    if (!normalized.name && normalized.username) {
        normalized.name = normalized.username;
    } else if (!normalized.name && normalized.email) {
        normalized.name = normalized.email.split('@')[0];
    } else if (!normalized.name) {
        normalized.name = 'User';
    }

    return normalized;
};

// ========== WEB ROUTES ==========








// ========== API ROUTES ==========



const getListings = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        // Only filter by campus if explicitly requested, otherwise default to 'all' for a global feed
        const affiliation = req.query.affiliation || req.query.campus || 'all';
        
        let location = null;
        if (req.query.location) {
            try {
                location = typeof req.query.location === 'string' ? JSON.parse(req.query.location) : req.query.location;
            } catch (e) {
                logger.warn('Failed to parse location query:', req.query.location);
            }
        }

        const filters = {
            ...req.query,
            location,
            currentUserId: user?.user_id,
            affiliation: affiliation,
            campus: affiliation
        };

        const result = await Marketplace.getListings(filters);

        res.json({
            success: true,
            listings: result.listings,
            pagination: result.pagination
        });
    } catch (error) {
        logger.error('Get listings API error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch listings' });
    }
};

const getCategories = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        const categories = await Marketplace.getCategories({
            campus: req.query.campus || user?.campus || 'all'
        });
        
        res.json({
            success: true,
            categories
        });
    } catch (error) {
        logger.error('Get categories API error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch categories' });
    }
};

const getTrending = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        // trending is popular listings
        const result = await Marketplace.getListings({
            sort: 'popular',
            limit: 5,
            campus: req.query.campus || user?.campus || 'all'
        });
        
        res.json({
            success: true,
            trending: result.listings
        });
    } catch (error) {
        logger.error('Get trending API error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch trending' });
    }
};

const getListingById = async (req, res) => {
    try {
        const listing = await Marketplace.getListingWithMedia(req.params.id);

        if (!listing) {
            return res.status(404).json({
                success: false,
                message: 'Listing not found'
            });
        }

        // Sanitize media URLs
        if (listing.media && Array.isArray(listing.media)) {
            listing.media = listing.media.map(media => ({
                ...media,
                media_url: getSafeMediaUrl(media.media_url)
            }));
        }

        res.json({
            success: true,
            listing: listing
        });
    } catch (error) {
        logger.error('Get listing by ID error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get listing'
        });
    }
};

const createListing = [
    validate(marketplaceSchemas.createListingSchema),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

            // Files are already uploaded by multer middleware
            const files = req.files || [];
            
            // Process media files
            const media = files.map((file, index) => {
                const url = file.path || file.secure_url || file.url;
                if (!url) {
                    logger.warn(`Missing URL for file ${index}:`, file);
                }
                
                // Register in Cloudinary Architecture
                if (url) {
                    try {
                        const MediaService = require('../services/media.service');
                        const crypto = require('crypto');
                        const fileSizeBytes = file.size || 0;
                        const hashChecksum = crypto.createHash('md5').update(`${user.user_id || user.id}-${fileSizeBytes}-${file.originalname}`).digest('hex');
                        
                        MediaService.registerMedia({
                            ownerId: user.user_id || user.id,
                            category: 'marketplace',
                            cloudinaryPublicId: file.filename,
                            secureUrl: url,
                            lifecycleState: 'active',
                            isReusable: false,
                            fileSizeBytes: fileSizeBytes,
                            hashChecksum: hashChecksum,
                            referencedByFeatures: ['marketplace']
                        }).catch(err => console.error('Media registry fail:', err));
                    } catch (err) {
                        console.error('Failed to register marketplace media:', err.message);
                    }
                }

                return {
                    url: url || 'invalid_url',
                    type: file.mimetype?.startsWith('video/') ? 'video' : 'image',
                    order: index
                };
            }).filter(m => m.url !== 'invalid_url');

            // Get primary image
            const primaryImage = media.find(m => m.type === 'image')?.url || (media.length > 0 ? media[0].url : null);
            
            // Parse tags
            let tags = [];
            if (req.body.tags) {
                try {
                    tags = typeof req.body.tags === 'string' ? JSON.parse(req.body.tags) : req.body.tags;
                } catch (e) {
                    tags = req.body.tags.split(',').map(t => t.trim()).filter(Boolean);
                }
            }
            
            // Resolve coordinates if missing
            const KENYA_PRESETS = [
                { match: /nairobi/i, lat: -1.2921, lng: 36.8219 },
                { match: /mombasa/i, lat: -4.0435, lng: 39.6682 },
                { match: /kisumu/i, lat: -0.0917, lng: 34.7680 },
                { match: /nakuru/i, lat: -0.3031, lng: 36.0800 },
                { match: /eldoret/i, lat: 0.5143, lng: 35.2698 },
                { match: /nyeri/i, lat: -0.4201, lng: 36.9476 },
                { match: /thika/i, lat: -1.0396, lng: 37.0900 },
                { match: /kiambu/i, lat: -1.1714, lng: 36.8356 },
                { match: /ruiru/i, lat: -1.1462, lng: 36.9602 },
                { match: /karatina/i, lat: -0.4813, lng: 37.1268 },
                { match: /othaya/i, lat: -0.5471, lng: 36.9458 },
                { match: /kericho/i, lat: -0.3689, lng: 35.2863 },
                { match: /kitale/i, lat: 1.0197, lng: 35.0023 }
            ];

            let resolvedLat = req.body.latitude ? parseFloat(req.body.latitude) : null;
            let resolvedLng = req.body.longitude ? parseFloat(req.body.longitude) : null;

            if (resolvedLat === null || resolvedLng === null || isNaN(resolvedLat) || isNaN(resolvedLng)) {
                const locText = (req.body.location || req.body.campus || '').toString();
                const matched = KENYA_PRESETS.find(p => p.match.test(locText));
                if (matched) {
                    resolvedLat = matched.lat;
                    resolvedLng = matched.lng;
                } else {
                    // Default to Nairobi coordinates for Kenya marketplace items
                    resolvedLat = -1.2921;
                    resolvedLng = 36.8219;
                }
            }

            // Construct listing data
            const listingData = {
                seller_id: user.user_id || user.id,
                title: req.body.title,
                description: req.body.description || '',
                price: parseFloat(req.body.price) || 0,
                category: req.body.category || 'other',
                condition: req.body.condition || 'good',
                campus: req.body.campus || user.campus || 'main_campus',
                location: req.body.location || 'Nairobi, Kenya',
                latitude: resolvedLat,
                longitude: resolvedLng,
                tags: tags,
                image_url: primaryImage,
                media: media
            };
            
            logger.info(`Attempting to create listing for user ${user.user_id || user.id}`);
            const listingId = await Marketplace.createListing(listingData);
            
            // Notify subscribers who set alerts for this seller
            try {
                const subscriberIds = await Marketplace.getUsersAlertedForSeller(user.user_id || user.id);
                if (subscriberIds && subscriberIds.length > 0) {
                    const SystemMessageService = require('../services/systemMessage.service');
                    for (const subUserId of subscriberIds) {
                        notificationController.createNotification({
                            user_id: subUserId,
                            actor_id: user.user_id || user.id,
                            type: 'marketplace_seller_alert',
                            title: `🔔 ${user.name || user.username || 'A seller'} posted a new item!`,
                            content: `${user.name || user.username || 'A seller'} posted "${req.body.title}"`,
                            related_id: listingId,
                            related_type: 'marketplace_listing',
                            action_url: `/marketplace/listings/${listingId}`
                        }).catch(() => {});

                        try {
                            const officialConvId = await SystemMessageService.ensureSystemConversation(
                                subUserId,
                                'd75fe3b5-7a45-4581-ab13-91934d8b54e2',
                                'Sparkle Marketplace Official',
                                'Official alerts and notifications'
                            );
                            const payload = JSON.stringify({
                                type: 'marketplace_alert',
                                listing_id: listingId,
                                title: req.body.title,
                                price: parseFloat(req.body.price) || 0,
                                image_url: primaryImage,
                                seller_id: user.user_id || user.id,
                                seller_name: user.name || user.username || 'Seller'
                            });
                            await SystemMessageService.sendSystemMessage(
                                officialConvId,
                                'd75fe3b5-7a45-4581-ab13-91934d8b54e2',
                                payload
                            );
                        } catch (sysErr) {
                            logger.warn('Official alert system message failed:', sysErr.message);
                        }
                    }
                }
            } catch (alertErr) {
                logger.warn('Failed sending seller alert notifications:', alertErr.message);
            }

            res.status(201).json({
                success: true,
                message: 'Listing created successfully',
                listing_id: listingId,
                redirect: `/marketplace/listings/${listingId}`
            });
            
        } catch (error) {
            const errorDetails = {
                message: error?.message || 'Unknown Error',
                stack: error?.stack,
                body: req.body,
                userId: req.user?.user_id
            };
            logger.error('Create listing error details:', errorDetails);
            
            res.status(500).json({
                success: false,
                message: 'Failed to create listing',
                debug: process.env.NODE_ENV === 'development' ? errorDetails : undefined
            });
        }
    }
];

const updateListing = [
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

            const listingId = req.params.id;
            
            // Verify user owns the listing
            const listing = await Marketplace.getListingById(listingId);
            
            if (!listing) {
                return res.status(404).json({
                    success: false,
                    message: 'Listing not found'
                });
            }
            
            if (listing.seller_id !== user.user_id) {
                return res.status(403).json({
                    success: false,
                    message: 'Not your listing'
                });
            }
            
            // Process new media if any
            let media = [];
            if (req.files && req.files.length > 0) {
                media = req.files.map((file, index) => {
                    const url = file.path || file.filename;
                    // Register in Cloudinary Architecture
                    try {
                        const MediaService = require('../services/media.service');
                        const crypto = require('crypto');
                        const fileSizeBytes = file.size || 0;
                        const hashChecksum = crypto.createHash('md5').update(`${user.user_id || user.id}-${fileSizeBytes}-${file.originalname}`).digest('hex');
                        
                        MediaService.registerMedia({
                            ownerId: user.user_id || user.id,
                            category: 'marketplace',
                            cloudinaryPublicId: file.filename,
                            secureUrl: url,
                            lifecycleState: 'active',
                            isReusable: false,
                            fileSizeBytes: fileSizeBytes,
                            hashChecksum: hashChecksum,
                            referencedByFeatures: ['marketplace']
                        }).catch(err => console.error('Media registry fail:', err));
                    } catch (err) {
                        console.error('Failed to register marketplace media:', err.message);
                    }

                    return {
                        url: url,
                        type: file.mimetype.startsWith('image/') ? 'image' : 'video',
                        order: index
                    };
                });
            }
            
            // Prepare update data
            const updateData = {
                title: req.body.title,
                description: req.body.description,
                price: req.body.price ? parseFloat(req.body.price) : undefined,
                category: req.body.category,
                condition: req.body.condition,
                campus: req.body.campus,
                location: req.body.location,
                latitude: req.body.latitude ? parseFloat(req.body.latitude) : undefined,
                longitude: req.body.longitude ? parseFloat(req.body.longitude) : undefined,
                status: req.body.status,
                media: media
            };
            
            // Remove undefined fields
            Object.keys(updateData).forEach(key => 
                updateData[key] === undefined && delete updateData[key]
            );
            
            await Marketplace.updateListing(listingId, updateData, user.user_id);

// A price cut is the one change worth telling somebody about. Fire and
// forget: an alert must never fail the update.
const oldPrice = Number(listing?.price);
const newPrice = updateData.price;
if (newPrice !== undefined && Number.isFinite(oldPrice) && newPrice < oldPrice) {
    Marketplace.notifyPriceDrop({
        listingId,
        sellerId: user.user_id,
        oldPrice: listing.price,
        newPrice,
    }).catch((err) => logger.error("Price drop alert failed:", err));
}
            
            res.json({
                success: true,
                message: 'Listing updated successfully'
            });
            
        } catch (error) {
            logger.error('Update listing error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to update listing'
            });
        }
    }
];

const deleteListing = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user || !user.user_id) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        const listingId = req.params.id || req.params.listingId;
        await Marketplace.deleteListing(listingId, user.user_id);

        res.json({
            success: true,
            message: 'Listing deleted successfully'
        });
    } catch (error) {
        logger.error('Delete listing error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to delete listing'
        });
    }
};

const contactSeller = [
    validate(marketplaceSchemas.contactSellerSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

            const { sellerId, message } = req.body;
            const listingId = req.params.id || req.body.listingId;

            if (user.user_id === sellerId) {
                return res.status(400).json({ success: false, message: 'Cannot contact yourself' });
            }

            const buyerId = user.user_id || user.id;

            // Block check: neither party may contact the other if a block exists in either direction
            // block_id is the primary key on this table; `id` does not exist, and
            // selecting it aborted every contact-seller request with a 500.
            const [blockRows] = await pool.query(
                `SELECT block_id FROM marketplace_user_blocks
                 WHERE (blocker_id = ? AND blocked_id = ?)
                    OR (blocker_id = ? AND blocked_id = ?)
                 LIMIT 1`,
                [buyerId, sellerId, sellerId, buyerId]
            );
            if (blockRows.length > 0) {
                return res.status(403).json({ success: false, message: 'You cannot contact this user.' });
            }

            // Check if thread exists in marketplace_conversations
            const [existingConv] = await pool.query(
                `SELECT id FROM marketplace_conversations WHERE (buyer_id = ? AND seller_id = ?) OR (buyer_id = ? AND seller_id = ?)`,
                [buyerId, sellerId, sellerId, buyerId]
            );

            let chatId;
            if (existingConv.length > 0) {
                chatId = existingConv[0].id;
            } else {
                chatId = crypto.randomUUID();
                await pool.query(
                    `INSERT INTO marketplace_conversations (id, buyer_id, seller_id, listing_id, last_activity_at) VALUES (?, ?, ?, ?, NOW())`,
                    [chatId, buyerId, sellerId, listingId || null]
                );
            }

            // Also mirror in personal_chats for backward compatibility
            try {
                await Marketplace.getOrCreateChat(buyerId, sellerId, listingId);
            } catch (_) {
                logger.debug(`personal_chats mirror getOrCreateChat failed (listing ${listingId || 'n/a'})`, _?.message || _);
            }

            // Check existing messages in this chat
            const [existingMsgs] = await pool.query(
                `SELECT id FROM marketplace_messages WHERE conversation_id = ? LIMIT 1`,
                [chatId]
            );

            if (existingMsgs.length === 0) {
                const listing = listingId ? await Marketplace.getListingWithMedia(listingId) : null;
                const inquiryPayload = JSON.stringify({
                    type: 'marketplace_inquiry',
                    listing_id: listingId,
                    title: listing?.title || 'Marketplace Item',
                    price: listing?.price || 0,
                    image_url: listing?.image_url || listing?.media?.[0]?.media_url,
                    location: listing?.location || listing?.campus || 'Sparkle Network'
                });
                const initialText = message && message.trim() ? message.trim() : 'Is this still available?';
                const msgId = crypto.randomUUID();

                await pool.query(
                    `INSERT INTO marketplace_messages (id, conversation_id, sender_id, message_text, message_type) VALUES (?, ?, ?, ?, 'text')`,
                    [msgId, chatId, buyerId, `${initialText}\n${inquiryPayload}`]
                );
                await pool.query(`INSERT INTO marketplace_message_status (message_id) VALUES (?)`, [msgId]);
                await pool.query(`UPDATE marketplace_conversations SET last_message = ?, last_activity_at = NOW() WHERE id = ?`, [initialText, chatId]);
            } else if (message && message.trim()) {
                const msgId = crypto.randomUUID();
                await pool.query(
                    `INSERT INTO marketplace_messages (id, conversation_id, sender_id, message_text, message_type) VALUES (?, ?, ?, ?, 'text')`,
                    [msgId, chatId, buyerId, message.trim()]
                );
                await pool.query(`INSERT INTO marketplace_message_status (message_id) VALUES (?)`, [msgId]);
                await pool.query(`UPDATE marketplace_conversations SET last_message = ?, last_activity_at = NOW() WHERE id = ?`, [message.trim(), chatId]);
            }

            res.json({ 
                success: true, 
                chatId: chatId, 
                conversationId: chatId,
                redirect: `/marketplace/messages/${chatId}` 
            });
        } catch (error) {
            logger.error('Contact seller error:', error);
            res.status(500).json({ success: false, message: 'Failed to contact seller' });
        }
    }
];

const getUserChats = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });
        const chats = await Marketplace.getUserChats(user.user_id);
        res.json({ success: true, chats: chats || [] });
    } catch (error) {
        logger.error('Get user chats error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch chats' });
    }
};

const getChatMessages = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });
        const messages = await Marketplace.getChatMessages(req.params.chatId);
        await Marketplace.markMessagesAsRead(req.params.chatId, user.user_id);
        res.json({ success: true, messages: messages || [] });
    } catch (error) {
        logger.error('Get chat messages error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch messages' });
    }
};

const sendMessage = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });
        const { chatId } = req.params;
        const { content } = req.body;

        // Block check: look up the other participant in this personal chat
        const [chatRows] = await pool.query(
            `SELECT participant1_id, participant2_id FROM personal_chats WHERE chat_id = ?`,
            [chatId]
        );
        if (chatRows.length > 0) {
            const chat = chatRows[0];
            const otherId = chat.participant1_id === user.user_id ? chat.participant2_id : chat.participant1_id;
            // block_id is the primary key on this table; `id` does not exist.
            const [blockRows] = await pool.query(
                `SELECT block_id FROM marketplace_user_blocks
                 WHERE (blocker_id = ? AND blocked_id = ?)
                    OR (blocker_id = ? AND blocked_id = ?)
                 LIMIT 1`,
                [user.user_id, otherId, otherId, user.user_id]
            );
            if (blockRows.length > 0) {
                return res.status(403).json({ success: false, message: 'You cannot contact this user.' });
            }
        }

        const messageId = await Marketplace.sendMessage(chatId, user.user_id, content);
        res.json({ success: true, messageId });
    } catch (error) {
        logger.error('Send message error:', error);
        res.status(500).json({ success: false, message: 'Failed to send message' });
    }
};



const placeOrder = [
    validate(marketplaceSchemas.createOrderSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

            const { listingId, agreedPrice, message, campus, location, scheduledTime } = req.body;
            
            // Server derives all data from database for security
            const orderId = await Marketplace.placeOrder({ 
                listingId, 
                buyerId: user.user_id,
                agreedPrice,
                message,
                campus,
                location,
                scheduledTime
            });
            
            res.json({
                success: true,
                orderId,
                message: 'Order placed successfully! 🛍️'
            });
            
        } catch (error) {
            logger.error('Place order error:', error);
            const messages = {
                LISTING_NOT_FOUND: 'This listing is no longer available.',
                LISTING_NOT_AVAILABLE: 'This listing is no longer available.',
                LISTING_SOLD: 'This item has already been sold.',
                CANNOT_BUY_OWN: 'You cannot place an order on your own listing.',
                ORDER_EXISTS: 'You already have an active order for this listing.'
            };
            const status = error.message === 'LISTING_NOT_FOUND' ? 404
                : ['LISTING_NOT_AVAILABLE', 'LISTING_SOLD', 'ORDER_EXISTS'].includes(error.message) ? 409
                : error.message === 'CANNOT_BUY_OWN' ? 400
                : 500;
            res.status(status).json({
                success: false,
                message: messages[error.message] || 'Failed to place order',
                code: error.message
            });
        }
    }
];



const updateOrderStatus = [
    validate(marketplaceSchemas.updateOrderStatusSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

            const { orderId } = req.params;
            const { status, reason } = req.body;

            await Marketplace.updateOrderStatus(orderId, user.user_id, status, reason);

            const updatedOrder = await Marketplace.getOrderById(orderId, user.user_id);
            res.json({
                success: true,
                order: updatedOrder,
                message: `Order marked as ${status}`
            });
        } catch (error) {
            logger.error('Update order status error:', error);
            const messages = {
                ORDER_NOT_FOUND: 'Order not found.',
                UNAUTHORIZED: 'You are not allowed to change this order.',
                INVALID_TRANSITION: 'This action is not available for the order in its current state.',
                MEETUP_NOT_CONFIRMED: 'Both people must confirm the meetup before the order can be completed.'
            };
            const msg = error.message;
            res.status(msg === 'ORDER_NOT_FOUND' ? 404 : msg === 'UNAUTHORIZED' ? 403 : 409).json({
                success: false,
                message: messages[msg] || 'Could not update this order.',
                code: msg
            });
        }
    }
];

const confirmMeetup = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

        const { orderId } = req.params;
        const result = await Marketplace.confirmMeetup(orderId, user.user_id);

        // If both confirmed, broadcast
        if (result.bothConfirmed) {
            try {
                const admin = require('../config/firebase-admin');
                if (admin) {
                    await admin.database().ref(`marketplace/orders/${orderId}`).update({
                        meetupBothConfirmed: true,
                        updatedAt: Date.now()
                    });
                }
            } catch (fbErr) { logger.warn('Firebase meetup push failed:', fbErr.message); }
        }

        res.json({ success: true, ...result });
        } catch (error) {
            logger.error('Confirm meetup error:', error);
            // The model throws opaque codes (ORDER_NOT_FOUND / UNAUTHORIZED /
            // INVALID_TRANSITION). Same map updateOrderStatus uses — never echo
            // error.message, which for any other failure is a SQL fragment.
            const messages = {
                ORDER_NOT_FOUND: 'Order not found.',
                UNAUTHORIZED: 'You are not allowed to confirm this meetup.',
                INVALID_TRANSITION: 'This meetup cannot be confirmed in its current state.'
            };
            const msg = error.message;
            res.status(msg === 'ORDER_NOT_FOUND' ? 404 : msg === 'UNAUTHORIZED' ? 403 : 409).json({
                success: false,
                message: messages[msg] || 'Could not confirm this meetup.',
                code: msg
            });
        }
};

const disputeOrder = [
    validate(marketplaceSchemas.disputeOrderSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

            const { orderId } = req.params;
            const { reason, description } = req.body;

            const disputeId = await Marketplace.createDispute({
                order_id: orderId,
                raised_by: user.user_id,
                reason,
                description
            });

            res.status(201).json({
                success: true,
                disputeId,
                message: 'Dispute opened. Our team will review the order.'
            });
        } catch (error) {
            logger.error('Dispute order error:', error);
            const messages = {
                ORDER_NOT_FOUND: 'Order not found.',
                UNAUTHORIZED: 'You are not part of this order.',
                INVALID_TRANSITION: 'This order cannot be disputed in its current state.'
            };
            const status = error.message === 'ORDER_NOT_FOUND' ? 404
                : error.message === 'UNAUTHORIZED' ? 403 : 400;
            res.status(status).json({
                success: false,
                message: messages[error.message] || 'Failed to open dispute',
                code: error.message
            });
        }
    }
];


// Marketplace search history: the words AND the filters, so the composer can
// restore the whole search. marketplace_search_history was never written.
const getMarketplaceNotifications = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: "Unauthorized" });
        const notifications = await Marketplace.getMarketplaceNotifications(user.user_id);
        await Marketplace.markMarketplaceNotificationsRead(user.user_id);
        res.json({ success: true, notifications });
    } catch (err) {
        logger.error("Marketplace notifications error:", err);
        res.status(500).json({ success: false, message: "Failed to load your alerts" });
    }
};

const recordSearchHistory = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: "Unauthorized" });

        await Marketplace.recordMarketplaceSearch(user.user_id, {
            query: req.body?.query,
            category: req.body?.category,
            campus: req.body?.campus,
            minPrice: req.body?.minPrice,
            maxPrice: req.body?.maxPrice,
        });
        res.status(201).json({ success: true });
    } catch (err) {
        logger.error("Record search history error:", err);
        // A history row is a nicety; never fail the screen over it.
        res.status(201).json({ success: true });
    }
};

const getSearchHistory = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: "Unauthorized" });
        const history = await Marketplace.getMarketplaceSearchHistory(user.user_id);
        res.json({ success: true, history });
    } catch (err) {
        logger.error("Search history error:", err);
        res.status(500).json({ success: false, message: "Failed to load your searches" });
    }
};

const deleteSearchHistory = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: "Unauthorized" });

        const { searchId } = req.params;
        if (searchId === "all") {
            await Marketplace.clearMarketplaceSearchHistory(user.user_id);
        } else {
            await Marketplace.deleteMarketplaceSearch(user.user_id, searchId);
        }
        res.json({ success: true });
    } catch (err) {
        logger.error("Delete search history error:", err);
        res.status(500).json({ success: false, message: "Failed to remove that search" });
    }
};

const getSellerAnalytics = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: "Unauthorized" });

        const analytics = await Marketplace.getSellerAnalytics(user.user_id);
        res.json({ success: true, analytics });
    } catch (err) {
        logger.error("Seller analytics error:", err);
        res.status(500).json({ success: false, message: "Failed to load your stats" });
    }
};

const getMyDisputes = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

        const disputes = await Marketplace.getDisputesForUser(user.user_id);
        res.json({ success: true, disputes });
    } catch (err) {
        logger.error('Get disputes error:', err);
        res.status(500).json({ success: false, message: 'Failed to load your disputes' });
    }
};

/**
 * Resolve a dispute. Admin only. This is the one path out of the terminal
 * 'disputed' state besides either side cancelling, and the only way an order
 * can reach 'completed' after a dispute.
 */
const resolveDispute = [
    validate(marketplaceSchemas.resolveDisputeSchema, 'body'),
    async (req, res) => {
        try {
            const admin = normalizeUser(req.user);
            if (!admin) return res.status(401).json({ success: false, message: 'Unauthorized' });

            const role = admin.role || 'user';
            if (role !== 'admin' && role !== 'moderator') {
                return res.status(403).json({ success: false, message: 'Admins only' });
            }

            const { disputeId } = req.params;
            const { resolution, notes, orderOutcome } = req.body;

            const result = await Marketplace.resolveDispute({
                disputeId,
                adminId: admin.user_id,
                resolution,
                notes,
                orderOutcome
            });

            res.json({
                success: true,
                orderId: result.orderId,
                outcome: result.outcome,
                message: 'Dispute resolved'
            });
        } catch (err) {
            logger.error('Resolve dispute error:', err);
            const status = err.message === 'DISPUTE_NOT_FOUND' ? 404 : 400;
            res.status(status).json({
                success: false,
                message: err.message === 'DISPUTE_NOT_FOUND' ? 'Dispute not found' : 'Failed to resolve dispute',
                code: err.message
            });
        }
    }
];

const getOrderById = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });
        const order = await Marketplace.getOrderById(req.params.orderId, user.user_id);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        res.json({ success: true, order });
    } catch (error) {
        logger.error('Get order by ID error:', error);
        res.status(500).json({ success: false, message: 'Failed to load order' });
    }
};

const getOrders = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });
        
        const { limit = 20, offset = 0, role } = req.query;
        
        const result = await Marketplace.getUserOrders({
            userId: user.user_id,
            limit: parseInt(limit),
            offset: parseInt(offset),
            role // 'buyer', 'seller', or null for both
        });
        
        res.json({
            success: true,
            orders: result.orders || [],
            pagination: result.pagination
        });
        
    } catch (error) {
        logger.error('Get orders error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch orders'
        });
    }
};

const toggleFavorite = [
    validate(marketplaceSchemas.toggleFavoriteSchema, 'body'), // Body might still be required by schema
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user || !user.user_id) {
                return res.status(401).json({
                    success: false,
                    message: 'Authentication required'
                });
            }

            // Get listingId from params (URL) or fallback to body
            const listingId = req.params.id || req.body.listingId;
            
            if (!listingId) {
                return res.status(400).json({ success: false, message: 'Listing ID is required' });
            }

            const result = await Marketplace.toggleFavorite(user.user_id, listingId);

            // Notify seller when someone favorites their listing (non-blocking)
            if (result.favorited) {
                try {
                    const [[listing]] = await pool.query(
                        'SELECT seller_id, title FROM marketplace_listings WHERE listing_id = ?', 
                        [listingId]
                    );
                    if (listing && listing.seller_id !== user.user_id) {
                        notificationController.createNotification({
                            user_id: listing.seller_id,
                            actor_id: user.user_id,
                            type: 'marketplace_like',
                            title: '❤️ Someone liked your listing!',
                            content: `${user.name || user.username || 'A user'} liked your listing: "${listing.title}"`,
                            related_id: listingId,
                            related_type: 'marketplace_listing',
                            action_url: `/marketplace/listings/${listingId}`
                        }).catch(() => {});
                    }
                } catch (_) { logger.debug('marketplace notification fanout failed (non-blocking)'); }
            }

            res.json({
                success: true,
                favorited: result.favorited
            });
        } catch (error) {
            logger.error('Toggle favorite error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to update favorite'
            });
        }
    }
];

const getFavorites = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user || !user.user_id) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        const favorites = await Marketplace.getUserFavorites(user.user_id);

        res.json({
            success: true,
            favorites: favorites || []
        });
    } catch (error) {
        logger.error('Get favorites error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch favorites'
        });
    }
};



// Lost & Found endpoints
const getLostFoundItems = async (req, res) => {
    try {
        const items = await Marketplace.getLostFoundItems(req.query);

        const sanitizedItems = items.map(i => ({
            ...i,
            image_url: getSafeMediaUrl(i.image_url)
        }));

        res.json({
            success: true,
            items: sanitizedItems || []
        });
    } catch (error) {
        logger.error('Get lost & found items error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch items'
        });
    }
};

const createLostFoundItem = [
    validate(marketplaceSchemas.createLostFoundSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user || !user.user_id) {
                return res.status(401).json({
                    success: false,
                    message: 'Authentication required'
                });
            }

            const { type, title, description, category, location, date_lost_found, contact_info } = req.body;

            if (!type || !['lost', 'found'].includes(type)) {
                return res.status(400).json({ success: false, message: 'Type must be "lost" or "found"' });
            }
            if (!title || !title.trim()) {
                return res.status(400).json({ success: false, message: 'Title is required' });
            }

            // Handle optional uploaded image
            const imageUrl = req.file ? (req.file.path || `/uploads/${req.file.filename}`) : null;

            const itemData = {
                item_id: crypto.randomUUID(),
                reporter_id: user.user_id,
                type,
                title: title.trim(),
                description: description ? description.trim() : null,
                category: category || 'other',
                campus: user.campus || 'main_campus',
                location: location ? location.trim() : null,
                date_lost_found: date_lost_found || new Date().toISOString().split('T')[0],
                contact_info: contact_info ? contact_info.trim() : null,
                image_url: imageUrl,
                media: imageUrl ? [imageUrl] : []
            };

            await LostFound.create(itemData);

            res.status(201).json({
                success: true,
                message: 'Item reported successfully',
                item_id: itemData.item_id
            });
        } catch (error) {
            logger.error('Create lost & found item error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to create item'
            });
        }
    }
];

// Skill offers endpoints
const getSkillOffers = async (req, res) => {
    try {
        const offers = await SkillMarket.findAll(req.query);
        res.json({
            success: true,
            offers: offers || []
        });
    } catch (error) {
        logger.error('Get skill offers error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch skill offers'
        });
    }
};

const createSkillOffer = [
    validate(marketplaceSchemas.createSkillOfferSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user || !user.user_id) {
                return res.status(401).json({
                    success: false,
                    message: 'Authentication required'
                });
            }

            const { title, description, category, skill_type, price, is_free } = req.body;

            if (!title || !title.trim()) {
                return res.status(400).json({ success: false, message: 'Title is required' });
            }
            if (!category) {
                return res.status(400).json({ success: false, message: 'Category is required' });
            }

            const offerData = {
                offer_id: crypto.randomUUID(),
                user_id: user.user_id,
                title: title.trim(),
                description: description ? description.trim() : null,
                category,
                skill_type: skill_type || 'teaching',
                price: is_free ? 0 : (parseFloat(price) || 0),
                is_free: is_free ? 1 : 0,
                campus: user.campus || 'main_campus'
            };

            await SkillMarket.createOffer(offerData);

            res.status(201).json({
                success: true,
                message: 'Skill offer created successfully',
                offer_id: offerData.offer_id
            });
        } catch (error) {
            logger.error('Create skill offer error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to create skill offer'
            });
        }
    }
];

// ========== NEW SAFETY & REVIEW FEATURES ==========



const getRecommendations = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        const { limit = 20, campus } = req.query;
        // 'Recommended' uses real user signals (favorites, purchases, category,
        // price band, condition) with a non-personalized fallback for new or
        // anonymous users. It is never just the newest listings.
        const listings = await Marketplace.getRecommendations(
            user?.user_id,
            campus || (user?.campus || 'all'),
            parseInt(limit, 10) || 20
        );
        res.json({ success: true, listings: listings || [] });
    } catch (error) {
        logger.error('Get recommendations error:', error);
        res.status(500).json({ success: false, listings: [] });
    }
};

const createReview = [
    validate(marketplaceSchemas.createReviewSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            const reviewData = {
                listing_id: req.body.listing_id,
                reviewer_id: user.user_id,
                reviewee_id: req.body.reviewee_id,
                rating: req.body.rating,
                comment: req.body.comment,
                transaction_type: req.body.transaction_type || 'purchase'
            };
            const result = await Marketplace.createReview(reviewData);
            res.json({ success: true, message: result.updated ? 'Review updated' : 'Review submitted' });
        } catch (error) {
            logger.error('Create review error:', error);
            apiError(res, error);
        }
    }
];

const replyToReview = [
    validate(marketplaceSchemas.replyToReviewSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

            const { reviewId } = req.params;
            const { reply } = req.body;

            await Marketplace.replyToReview(reviewId, user.user_id, reply);

            res.json({ success: true, message: 'Reply posted' });
        } catch (error) {
            logger.error('Reply to review error:', error);
            // replyToReview in the model re-throws whatever the driver raised, so
            // this message is a SQL fragment. The old 404 check compared it
            // against 'Review not found or not yours', a string the model never
            // throws, so it never matched and every failure fell through to 400
            // with the driver text attached.
            apiError(res, error);
        }
    }
];

const toggleWishlist = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

        const { id } = req.params;
        const result = await Marketplace.toggleWishlist(user.user_id, id);
        
        res.json({ success: true, ...result });
    } catch (error) {
        logger.error('Toggle wishlist error:', error);
        res.status(500).json({ success: false, message: 'Failed to toggle wishlist' });
    }
};

const getUserReviews = async (req, res) => {
    try {
        const { userId } = req.params;
        const reviews = await Marketplace.getUserReviews(userId);
        res.json({ success: true, reviews });
    } catch (error) {
        logger.error('Get user reviews error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch reviews' });
    }
};

const getCounts = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.json({ success: true, favoritesCount: 0, wishlistCount: 0, notificationCount: 0 });
        const counts = await Marketplace.getCounts(user.user_id);
        res.json({ success: true, ...counts });
    } catch (error) {
        logger.error('Get counts error:', error);
        res.json({ success: true, favoritesCount: 0, wishlistCount: 0, notificationCount: 0 });
    }
};

const getSafeMeetupLocations = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        const campus = req.query.campus || user?.campus || 'all';
        const locations = await Marketplace.getSafeMeetupLocations(campus);
        res.json({ success: true, locations });
    } catch (error) {
        logger.error('Get safe meetup locations error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch meetup locations' });
    }
};

const sendListingOffer = [
    validate(marketplaceSchemas.listingOfferSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });
            const result = await Marketplace.sendListingOffer({
                buyerId: user.user_id,
                listingId: req.params.id,
                price: req.body.price,
            });
            res.status(201).json({ success: true, ...result });
        } catch (error) {
            const messages = { LISTING_NOT_FOUND: 'Listing not found.', CANNOT_OFFER_OWN: 'You cannot offer on your own listing.', INVALID_PRICE: 'Enter a price greater than zero.' };
            const status = error.message === 'LISTING_NOT_FOUND' ? 404 : error.message === 'UNAUTHORIZED' ? 403 : 400;
            res.status(status).json({ success: false, message: messages[error.message] || "Failed to send offer", code: error.message });
        }
    }
];

const resolveOfferMessage = [
    validate(marketplaceSchemas.resolveOfferSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });
            const result = await Marketplace.resolveOfferMessage({
                messageId: req.params.messageId,
                userId: user.user_id,
                accept: !!req.body.accept,
            });
            res.json({ success: true, ...result });
        } catch (error) {
            const messages = { OFFER_NOT_FOUND: 'Offer not found.', CANNOT_ANSWER_OWN: 'You cannot answer your own offer.', UNAUTHORIZED: 'You are not part of this conversation.' };
            const status = error.message === 'UNAUTHORIZED' ? 403 : error.message === 'OFFER_NOT_FOUND' ? 404 : 400;
            res.status(status).json({ success: false, message: messages[error.message] || "Failed to resolve the offer", code: error.message });
        }
    }
];

const boostListing = [
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            const { id } = req.params;
        if (!user) return res.status(401).json({ success: false, message: "Unauthorized" });
        // Boosting used to take any listing id with no ownership check.
        const boostTarget = await Marketplace.getListingById(id);
        if (!boostTarget) return res.status(404).json({ success: false, message: "Listing not found" });
        if (boostTarget.seller_id !== user.user_id) {
            return res.status(403).json({ success: false, message: "Not your listing" });
        }
            await Marketplace.boostListing(id);
            res.json({ success: true, message: 'Listing boosted!' });
        } catch (error) {
            logger.error('Boost listing error:', error);
            res.status(500).json({ success: false, message: 'Failed to boost listing' });
        }
    }
];

const toggleSellerFavorite = [
    validate(marketplaceSchemas.favoriteSellerSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

            const { sellerId } = req.body;
            const result = await Marketplace.toggleFavoriteSeller(user.user_id, sellerId);

            res.json({
                success: true,
                favorited: result.favorited
            });
        } catch (error) {
            logger.error('Toggle seller favorite error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to update seller wishlist'
            });
        }
    }
];

const getSellerFavoriteStatus = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user || !user.user_id) return res.json({ success: true, favorited: false });

        const { sellerId } = req.params;
        const favorited = await Marketplace.isFavoriteSeller(user.user_id, sellerId);
        res.json({ success: true, favorited });
    } catch (error) {
        logger.error('Get seller favorite status error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch seller follow status' });
    }
};

const blockUser = [
    validate(marketplaceSchemas.blockUserSchema, 'body'),
    async (req, res) => {
        try {
            const user = normalizeUser(req.user);
            const { userId, reason } = req.body;
            await Marketplace.blockUser(user.user_id, userId, reason);
            res.json({ success: true, message: 'User blocked' });
        } catch (error) {
            logger.error('Block user error:', error);
            apiError(res, error);
        }
    }
];

const reportListing = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

        const listingId = req.params.id || req.body.listingId;
        const { reason, details } = req.body;

        const [[listing]] = await pool.query(
            'SELECT listing_id FROM marketplace_listings WHERE listing_id = ?',
            [listingId]
        );
        if (!listing) {
            return res.status(404).json({ success: false, message: 'Listing not found' });
        }

        const [[recent]] = await pool.query(
            `SELECT report_id FROM listing_reports
             WHERE listing_id = ? AND reporter_id = ? AND status = 'pending'
               AND created_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)
             LIMIT 1`,
            [listingId, user.user_id]
        );
        if (recent) {
            return res.status(429).json({
                success: false,
                message: 'You already reported this listing. Our team is reviewing it.'
            });
        }

        const reportId = crypto.randomUUID();
        await pool.query(
            `INSERT INTO listing_reports
             (report_id, listing_id, reporter_id, reason, details, status)
             VALUES (?, ?, ?, ?, ?, 'pending')`,
            [reportId, listingId, user.user_id, reason, details || null]
        );

        res.status(201).json({
            success: true,
            reportId,
            message: 'Report received. Our moderation team will review it.'
        });
    } catch (error) {
        logger.error('Report listing error:', error);
        res.status(500).json({ success: false, message: 'Failed to submit report' });
    }
};

const markAsSold = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

        const listingId = req.params.id || req.params.listingId;
        const updated = await Marketplace.updateListingStatus(listingId, user.user_id, true);
        if (!updated) {
            return res.status(404).json({ success: false, message: 'Listing not found or not yours' });
        }
        res.json({ success: true, message: 'Item marked as sold' });
    } catch (error) {
        logger.error('Mark as sold error:', error);
        res.status(500).json({ success: false, message: 'Failed to mark listing as sold' });
    }
};

const relistItem = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        const { id } = req.params;
        const newId = await Marketplace.relistItem(id, user.user_id);
        res.json({ success: true, listingId: newId });
    } catch (error) {
        logger.error('Relist item error:', error);
        apiError(res, error);
    }
};

// ── View Tracking ─────────────────────────────────────────────────────────────
const recordView = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        const { id } = req.params;

        // Increment view_count in DB (deduplicated per session via header flag from frontend)
        await pool.query(
            'UPDATE marketplace_listings SET view_count = view_count + 1 WHERE listing_id = ?',
            [id]
        );

        // Notify seller (max once per day per viewer — simple check)
        if (user) {
            try {
                const [[listing]] = await pool.query(
                    'SELECT seller_id, title, view_count FROM marketplace_listings WHERE listing_id = ?',
                    [id]
                );
                if (listing && listing.seller_id !== user.user_id) {
                    // only notify at milestone view counts to reduce noise
                    const views = listing.view_count;
                    if ([10, 25, 50, 100, 250, 500].includes(views)) {
                        notificationController.createNotification({
                            user_id: listing.seller_id,
                            actor_id: user.user_id,
                            type: 'marketplace_view',
                            title: `👀 Your listing reached ${views} views!`,
                            content: `"${listing.title}" has been viewed ${views} times. Keep it active!`,
                            related_id: id,
                            related_type: 'marketplace_listing',
                            action_url: `/marketplace/listings/${id}`
                        }).catch(() => {});
                    }
                }
            } catch (_) { logger.debug('marketplace notification fanout failed (non-blocking)'); }
        }

        res.json({ success: true });
    } catch (error) {
        logger.error('Record view error:', error);
        res.json({ success: false }); // silent fail
    }
};

// ── Share Tracking ────────────────────────────────────────────────────────────
const recordShare = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        const { id } = req.params;

        // Notify the seller about the share
        if (user) {
            try {
                const [[listing]] = await pool.query(
                    'SELECT seller_id, title FROM marketplace_listings WHERE listing_id = ?',
                    [id]
                );
                if (listing && listing.seller_id !== user.user_id) {
                    notificationController.createNotification({
                        user_id: listing.seller_id,
                        actor_id: user.user_id,
                        type: 'marketplace_share',
                        title: '🔗 Someone shared your listing!',
                        content: `${user.name || user.username || 'A user'} shared your listing: "${listing.title}"`,
                        related_id: id,
                        related_type: 'marketplace_listing',
                        action_url: `/marketplace/listings/${id}`
                    }).catch(() => {});
                }
            } catch (_) { logger.debug('marketplace notification fanout failed (non-blocking)'); }
        }

        res.json({ success: true });
    } catch (error) {
        logger.error('Record share error:', error);
        res.json({ success: false }); // silent fail
    }
};

const getSellerProfile = async (req, res) => {
    try {
        const { id } = req.params;
        const profile = await Marketplace.getSellerProfile(id);
        if (!profile) {
            return res.status(404).json({ success: false, message: 'Seller not found' });
        }
        res.json({ success: true, seller: profile });
    } catch (error) {
        logger.error('Get seller profile error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch seller profile' });
    }
};

const toggleSellerAlert = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user || !user.user_id) return res.status(401).json({ success: false, message: 'Unauthorized' });

        const sellerId = req.params.sellerId || req.body.sellerId;
        if (!sellerId) return res.status(400).json({ success: false, message: 'Seller ID is required' });

        const result = await Marketplace.toggleSellerAlert(user.user_id, sellerId);
        res.json({ success: true, ...result });
    } catch (error) {
        logger.error('Toggle seller alert error:', error);
        res.status(500).json({ success: false, message: 'Failed to update alert preference' });
    }
};

const getSellerAlertStatus = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user || !user.user_id) return res.json({ success: true, isAlerted: false });

        const { sellerId } = req.params;
        const result = await Marketplace.getSellerAlertStatus(user.user_id, sellerId);
        res.json({ success: true, ...result });
    } catch (error) {
        logger.error('Get seller alert status error:', error);
        res.json({ success: true, isAlerted: false });
    }
};

const getWishlist = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user || !user.user_id) return res.status(401).json({ success: false, message: 'Unauthorized' });
        const wishlist = await Marketplace.getUserWishlist(user.user_id);
        res.json({ success: true, listings: wishlist || [] });
    } catch (error) {
        logger.error('Get wishlist error:', error);
        res.status(500).json({ success: false, message: 'Failed to load wishlist' });
    }
};

const getMyListings = async (req, res) => {
    try {
        const user = normalizeUser(req.user);
        if (!user || !user.user_id) return res.status(401).json({ success: false, message: 'Unauthorized' });

        const listings = await Marketplace.getUserListings(user.user_id);
        res.json({ success: true, listings: listings || [] });
    } catch (error) {
        logger.error('Get my listings error:', error);
        res.status(500).json({ success: false, message: 'Failed to load your listings' });
    }
};

module.exports = {
    // API Routes
    getListings,
    getWishlist,
    getMyListings,
    getCategories,
    getTrending,
    getListingById,
    createListing,
    updateListing,
    deleteListing,
    contactSeller,
    getUserChats,
    getChatMessages,
    sendMessage,
    toggleFavorite,
    toggleWishlist,
    getFavorites,
    getLostFoundItems,
    createLostFoundItem,
    getSkillOffers,
    createSkillOffer,
    getSellerProfile,

    // Order management
    placeOrder,
    updateOrderStatus,
    confirmMeetup,
    disputeOrder,
getMyDisputes,
getSellerAnalytics,
getSearchHistory,
getMarketplaceNotifications,
recordSearchHistory,
deleteSearchHistory,
resolveDispute,
    getOrderById,
    getOrders,

    // New Safety & Review Features
    getSafeMeetupLocations,
    reportListing,
    blockUser,
    createReview,
    replyToReview,
    getUserReviews,
    boostListing,
sendListingOffer,
resolveOfferMessage,
    markAsSold,
    relistItem,
    getRecommendations,
    toggleSellerFavorite,
    getSellerFavoriteStatus,
    toggleSellerAlert,
    getSellerAlertStatus,
    recordView,
    recordShare,
    getCounts
};
