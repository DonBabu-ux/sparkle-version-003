/**
 * MediaRouter — Feature-Based Upload Router
 *
 * Defines which storage provider handles each Sparkle feature.
 * Cloudinary: Stories, Moments, Messages, Voice
 * R2: Posts, Reels, Profiles, Marketplace, Cover, Explore
 * B2: Backup ONLY — never a direct upload destination
 *
 * Security: provider is NEVER accepted from client requests.
 */

const crypto = require('crypto');
const path = require('path');
const storageManager = require('./StorageManager');
const logger = require('../../utils/logger');

// ─── Feature → Provider Routing Map ───────────────────────────────────────────
const FEATURE_ROUTING_MAP = {
    // Cloudinary features — Stories and Messaging only
    story:              'cloudinary',
    story_image:        'cloudinary',
    story_video:        'cloudinary',
    message:            'cloudinary',
    message_image:      'cloudinary',
    message_video:      'cloudinary',
    message_audio:      'cloudinary',
    voice:              'cloudinary',
    message_attachment: 'cloudinary',

    // R2 features — Social/permanent media including Moments and Reels
    moment:             'r2',
    post:               'r2',
    reel:               'r2',
    profile:            'r2',
    avatar:             'r2',
    cover:              'r2',
    marketplace:        'r2',
    marketplace_image:  'r2',
    marketplace_video:  'r2',
    explore:            'r2',
    general:            'r2',
    confession:         'r2',
    system:             'r2',
    highlight:          'r2',
};

// Map feature → media_registry category enum
const FEATURE_CATEGORY_MAP = {
    story:              'story',
    story_image:        'story',
    story_video:        'story',
    moment:             'moment',
    message:            'message',
    message_image:      'message',
    message_video:      'message',
    message_audio:      'message',
    message_attachment: 'message',
    voice:              'message',
    post:               'post',
    reel:               'reel',
    profile:            'profile',
    avatar:             'profile',
    cover:              'profile',
    marketplace:        'marketplace',
    marketplace_image:  'marketplace',
    marketplace_video:  'marketplace',
    explore:            'post',
    confession:         'confession',
    highlight:          'story',
    general:            'temporary',
    system:             'system',
};

// Cloudinary upload folders per feature (Cloudinary features only)
const CLOUDINARY_FOLDER_MAP = {
    story:              'sparkle_stories',
    story_image:        'sparkle_stories',
    story_video:        'sparkle_stories',
    message:            'sparkle_messages',
    message_image:      'sparkle_messages',
    message_video:      'sparkle_messages',
    message_audio:      'sparkle_messages',
    message_attachment: 'sparkle_messages',
    voice:              'sparkle_voice_messages',
    highlight:          'sparkle_stories',
};

class MediaRouter {
    /**
     * Returns the storage provider name for a given feature.
     * Throws if feature is unknown — never silently falls back.
     */
    static getProviderForFeature(feature) {
        const normalized = (feature || '').toLowerCase().replace(/[-\s]/g, '_');
        const provider = FEATURE_ROUTING_MAP[normalized];
        if (!provider) {
            throw new Error(
                `[MediaRouter] Unknown feature: "${feature}". ` +
                `Valid features: ${Object.keys(FEATURE_ROUTING_MAP).join(', ')}`
            );
        }
        return provider;
    }

    /**
     * Returns the storage adapter for a given feature.
     */
    static getAdapterForFeature(feature) {
        const provider = MediaRouter.getProviderForFeature(feature);
        return storageManager.getAdapter(provider);
    }

    /**
     * Returns the media_registry category for a given feature.
     */
    static getCategoryForFeature(feature) {
        const normalized = (feature || '').toLowerCase().replace(/[-\s]/g, '_');
        return FEATURE_CATEGORY_MAP[normalized] || 'temporary';
    }

    /**
     * Returns Cloudinary folder for Cloudinary features.
     */
    static getCloudinaryFolder(feature) {
        const normalized = (feature || '').toLowerCase().replace(/[-\s]/g, '_');
        return CLOUDINARY_FOLDER_MAP[normalized] || 'sparkle_uploads';
    }

    /**
     * Generate a deterministic object key for R2 uploads.
     * Pattern: media/{category}/{YYYY}/{MM}/{assetId}.{ext}
     */
    static generateObjectKey({ feature, assetId, ext }) {
        const category = MediaRouter.getCategoryForFeature(feature);
        const id = assetId || crypto.randomUUID();
        const now = new Date();
        const year = now.getUTCFullYear();
        const month = String(now.getUTCMonth() + 1).padStart(2, '0');
        const cleanExt = (ext || 'bin').replace(/^\./, '').toLowerCase();
        return `media/${category}/${year}/${month}/${id}.${cleanExt}`;
    }

    /**
     * Validate that a feature name is known.
     * Returns true/false — use in middleware for clean 400 errors.
     */
    static isValidFeature(feature) {
        try {
            MediaRouter.getProviderForFeature(feature);
            return true;
        } catch {
            return false;
        }
    }

    /**
     * Full routing map export (for diagnostics/admin).
     */
    static getRoutingMap() {
        return { ...FEATURE_ROUTING_MAP };
    }

    /**
     * Determine feature from HTTP request context (URL + fieldname).
     * Used by upload middleware when no explicit feature is provided.
     */
    static inferFeatureFromRequest(req, fieldname) {
        const url = (req.originalUrl || req.url || '').toLowerCase();

        if (url.includes('/stories') || url.includes('/story')) {
            const isVideo = fieldname === 'video';
            return isVideo ? 'story_video' : 'story_image';
        }
        if (url.includes('/moments') || url.includes('/moment')) return 'moment';  // → R2
        if (url.includes('/messages') || url.includes('/message')) {
            if (fieldname === 'audio' || fieldname === 'voice') return 'voice';
            if (fieldname === 'video') return 'message_video';
            return 'message_image';
        }
        if (url.includes('/marketplace') || url.includes('/market')) return 'marketplace';
        if (url.includes('/profile') || fieldname === 'avatar') return 'profile';
        if (url.includes('/cover')) return 'cover';
        if (url.includes('/reels') || url.includes('/reel') || fieldname === 'video') return 'reel';
        if (url.includes('/posts') || url.includes('/post')) return 'post';
        if (url.includes('/confession')) return 'confession';

        return 'general';
    }
}

module.exports = MediaRouter;
module.exports.FEATURE_ROUTING_MAP = FEATURE_ROUTING_MAP;
module.exports.FEATURE_CATEGORY_MAP = FEATURE_CATEGORY_MAP;
