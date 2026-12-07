/**
 * upload.middleware.js — Feature-aware upload middleware
 *
 * Routes uploads to the CORRECT provider per feature:
 * - Stories, Moments, Messages, Voice → Cloudinary
 * - Posts, Reels, Profiles, Marketplace, Cover → Cloudflare R2
 * - B2 → backup only, never direct upload
 *
 * Provider is determined SERVER-SIDE only. Never trusted from client.
 */

const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { CompressedCloudinaryStorage } = require('../utils/compressStorage');
const R2StorageEngine = require('../utils/r2Storage');
const MediaRouter = require('../services/storage/MediaRouter');
require('dotenv').config();

// ─── Configure Cloudinary (parse from CLOUDINARY_URL to avoid spaces in env) ──
const cloudinaryUrl = process.env.CLOUDINARY_URL || '';
const cloudinaryUrlMatch = cloudinaryUrl.match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
cloudinary.config(
    cloudinaryUrlMatch
        ? {
              cloud_name: cloudinaryUrlMatch[3],
              api_key:    cloudinaryUrlMatch[1],
              api_secret: cloudinaryUrlMatch[2],
          }
        : {
              cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
              api_key:    process.env.CLOUDINARY_API_KEY,
              api_secret: process.env.CLOUDINARY_API_SECRET,
          }
);

// ─── Cloudinary Storage Factories ─────────────────────────────────────────────

function makeCloudinaryStorage(feature, { resourceType = 'auto', maxEdge = 1600, quality = 80 } = {}) {
    const folder = MediaRouter.getCloudinaryFolder(feature);
    const base = new CloudinaryStorage({
        cloudinary,
        params: async (req, file) => ({
            folder,
            resource_type: resourceType,
            public_id: `${feature}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
            allowed_formats: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'mp4', 'mov', 'avi', 'webm', 'm4v', 'ogg', 'opus', 'aac'],
        }),
    });
    // For videos/audio, skip image compression
    if (resourceType === 'video' || resourceType === 'raw') return base;
    return new CompressedCloudinaryStorage(base, { maxEdge, quality });
}

// ─── Shared file filters ───────────────────────────────────────────────────────

const fileFilterImagesAndVideos = (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isMediaMime = file.mimetype
        ? file.mimetype.startsWith('image/') ||
          file.mimetype.startsWith('video/') ||
          file.mimetype === 'application/octet-stream'
        : false;
    const isMediaExt = /\.(jpg|jpeg|png|gif|webp|jfif|avif|heic|heif|bmp|svg|mp4|webm|mov|avi|m4v)$/i.test(ext);
    if (isMediaMime || isMediaExt) return cb(null, true);
    cb(new Error('Invalid file type! Only images and videos are allowed.'));
};

const fileFilterImages = (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isImageMime = file.mimetype
        ? file.mimetype.startsWith('image/') || file.mimetype === 'application/octet-stream'
        : false;
    const isImageExt = /\.(jpg|jpeg|png|gif|webp|jfif|avif|heic|heif|bmp|svg|tiff)$/i.test(ext);
    if (isImageMime || isImageExt) return cb(null, true);
    cb(new Error('Invalid file type! Only images are allowed.'));
};

const fileFilterAudio = (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isAudioMime = file.mimetype ? file.mimetype.startsWith('audio/') : false;
    const isAudioExt = /\.(mp3|ogg|opus|aac|wav|m4a|webm)$/i.test(ext);
    if (isAudioMime || isAudioExt) return cb(null, true);
    cb(new Error('Invalid file type! Only audio files are allowed.'));
};

// ─── Storage Engine Instances ──────────────────────────────────────────────────

// Stories, Messages, Voice → R2 (unified primary storage; Cloudinary account disabled)
const storyStorage    = new R2StorageEngine({ category: 'story',   maxEdge: 1920, quality: 85 });
const messageStorage  = new R2StorageEngine({ category: 'message', maxEdge: 1600, quality: 80 });
const voiceStorage    = new R2StorageEngine({ category: 'voice',   maxEdge: 1600, quality: 80 });

// R2 (correct provider for these features — including Moments and Reels)
const momentStorage      = new R2StorageEngine({ category: 'moment',      maxEdge: 1920, quality: 85 });
const postStorage        = new R2StorageEngine({ category: 'post',        maxEdge: 1600, quality: 80 });
const reelStorage        = new R2StorageEngine({ category: 'reel',        maxEdge: 1920, quality: 85 });
const profileStorage     = new R2StorageEngine({ category: 'profile',     maxEdge: 800,  quality: 85 });
const coverStorage       = new R2StorageEngine({ category: 'cover',       maxEdge: 1920, quality: 80 });
const marketplaceStorage = new R2StorageEngine({ category: 'marketplace', maxEdge: 1200, quality: 80 });
const generalStorage     = new R2StorageEngine({ category: 'general',     maxEdge: 1600, quality: 80 });

// ─── Multer Instances ──────────────────────────────────────────────────────────

// General / fallback (R2)
const upload = multer({
    storage: generalStorage,
    fileFilter: fileFilterImagesAndVideos,
    limits: { fileSize: 15 * 1024 * 1024 },
});

// Stories → Cloudinary
const storiesUpload = multer({
    storage: storyStorage,
    fileFilter: fileFilterImagesAndVideos,
    limits: { fileSize: 25 * 1024 * 1024 },
});

// Moments → R2 (high-quality video/image, permanent social content)
const momentsUpload = multer({
    storage: momentStorage,
    fileFilter: fileFilterImagesAndVideos,
    limits: { fileSize: 200 * 1024 * 1024 }, // 200 MB for high-res reels
});

// Messages → Cloudinary
const messageUpload = multer({
    storage: messageStorage,
    fileFilter: fileFilterImagesAndVideos,
    limits: { fileSize: 25 * 1024 * 1024 },
});

// Voice messages → Cloudinary (raw resource)
const voiceUpload = multer({
    storage: voiceStorage,
    fileFilter: fileFilterAudio,
    limits: { fileSize: 10 * 1024 * 1024 },
});

// Posts → R2
const postUpload = multer({
    storage: postStorage,
    fileFilter: fileFilterImagesAndVideos,
    limits: { fileSize: 25 * 1024 * 1024 },
});

// Reels → R2
const reelsUpload = multer({
    storage: reelStorage,
    fileFilter: fileFilterImagesAndVideos,
    limits: { fileSize: 200 * 1024 * 1024 },
});

// Profile / avatar → R2
const profileUpload = multer({
    storage: profileStorage,
    fileFilter: fileFilterImages,
    limits: { fileSize: 10 * 1024 * 1024 },
});

// Cover → R2
const coverUpload = multer({
    storage: coverStorage,
    fileFilter: fileFilterImages,
    limits: { fileSize: 10 * 1024 * 1024 },
});

// Marketplace → R2
const marketplaceUpload = multer({
    storage: marketplaceStorage,
    fileFilter: fileFilterImages,
    limits: { fileSize: 10 * 1024 * 1024 },
});

/**
 * Dynamic factory: createFeatureUpload(feature) → multer instance
 * For controllers that want feature-based uploads without importing individual instances.
 */
function createFeatureUpload(feature, opts = {}) {
    const provider = MediaRouter.getProviderForFeature(feature);

    if (provider === 'cloudinary') {
        const storage = makeCloudinaryStorage(feature, opts);
        return multer({
            storage,
            fileFilter: fileFilterImagesAndVideos,
            limits: { fileSize: opts.maxSize || 25 * 1024 * 1024 },
        });
    }

    // R2
    const category = MediaRouter.getCategoryForFeature(feature);
    const storage = new R2StorageEngine({
        category,
        maxEdge: opts.maxEdge || 1600,
        quality: opts.quality || 80,
    });
    return multer({
        storage,
        fileFilter: fileFilterImagesAndVideos,
        limits: { fileSize: opts.maxSize || 25 * 1024 * 1024 },
    });
}

module.exports = {
    upload,
    storiesUpload,
    momentsUpload,
    messageUpload,
    voiceUpload,
    postUpload,
    reelsUpload,
    profileUpload,
    coverUpload,
    marketplaceUpload,
    createFeatureUpload,
    cloudinary,
};
