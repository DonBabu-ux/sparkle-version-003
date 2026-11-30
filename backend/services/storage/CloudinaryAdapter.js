const cloudinary = require('cloudinary').v2;
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const StorageProvider = require('./StorageProvider.interface');
const logger = require('../../utils/logger');

function parseCloudinaryUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const match = rawUrl.trim().match(/^cloudinary:\/\/([^:]+):([^@]+)@([^/?\s]+)$/i);
    if (!match) return null;
    return { apiKey: match[1], apiSecret: match[2], cloudName: match[3] };
}

class CloudinaryAdapter extends StorageProvider {
    constructor() {
        super('cloudinary');
        const parsed = parseCloudinaryUrl(process.env.CLOUDINARY_URL);
        const envCloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
        // Prefer CLOUDINARY_URL cloud_name if envCloudName contains spaces or is missing
        this.cloudName = (parsed && (!envCloudName || /\s/.test(envCloudName)))
            ? parsed.cloudName
            : (envCloudName || parsed?.cloudName || '');
        this.apiKey = process.env.CLOUDINARY_API_KEY || parsed?.apiKey || '';
        this.apiSecret = process.env.CLOUDINARY_API_SECRET || parsed?.apiSecret || '';

        cloudinary.config({
            cloud_name: this.cloudName,
            api_key: this.apiKey,
            api_secret: this.apiSecret,
            secure: true
        });
    }

    /**
     * Upload an object into Cloudinary (Stories, Moments, Messages, Voice)
     */
    async uploadObject({ key, body, contentType, metadata = {}, resourceType: explicitResourceType, folder }) {
        return new Promise((resolve, reject) => {
            const isVideoOrAudio = contentType && (contentType.startsWith('video') || contentType.startsWith('audio'));
            const resourceType = explicitResourceType || (isVideoOrAudio ? 'video' : 'auto');
            const cleanPublicId = key.replace(/\.[^/.]+$/, '');

            let sha256 = null;
            if (Buffer.isBuffer(body)) {
                sha256 = crypto.createHash('sha256').update(body).digest('hex');
            }

            const uploadStream = cloudinary.uploader.upload_stream(
                {
                    public_id: cleanPublicId,
                    folder: folder || undefined,
                    resource_type: resourceType,
                    context: metadata
                },
                (error, result) => {
                    if (error) return reject(error);
                    resolve({
                        key: result.public_id,
                        bucket: this.cloudName,
                        publicUrl: result.secure_url,
                        etag: result.etag,
                        size: result.bytes,
                        format: result.format,
                        resourceType: result.resource_type,
                        version: result.version,
                        width: result.width,
                        height: result.height,
                        duration: result.duration,
                        sha256
                    });
                }
            );

            if (Buffer.isBuffer(body)) {
                uploadStream.end(body);
            } else if (body && typeof body.pipe === 'function') {
                body.pipe(uploadStream);
            } else {
                reject(new Error('Invalid body passed to Cloudinary uploadObject'));
            }
        });
    }

    /**
     * Create a signed direct upload session for Cloudinary
     */
    async getSignedUploadUrl({ key, folder = 'sparkle_uploads', resourceType = 'auto', expiresInSeconds = 3600 }) {
        const timestamp = Math.floor(Date.now() / 1000);
        const publicId = key ? key.replace(/\.[^/.]+$/, '') : undefined;
        const paramsToSign = {
            timestamp,
            ...(folder ? { folder } : {}),
            ...(publicId ? { public_id: publicId } : {})
        };
        const signature = cloudinary.utils.api_sign_request(paramsToSign, this.apiSecret);
        return {
            uploadUrl: `https://api.cloudinary.com/v1_1/${this.cloudName}/${resourceType}/upload`,
            method: 'POST',
            fields: {
                ...paramsToSign,
                api_key: this.apiKey,
                signature
            },
            key: publicId || key,
            publicUrl: publicId ? this.getPublicUrl({ key: publicId, resourceType }) : '',
            expiresAt: new Date((timestamp + expiresInSeconds) * 1000).toISOString()
        };
    }

    /**
     * Download an object stream from Cloudinary (uses original untransformed asset when possible)
     */
    async downloadObject({ key, publicUrl, resourceType = 'auto' }) {
        // Prefer the original untransformed Cloudinary asset URL if key is known
        let targetUrl = publicUrl;
        if (key && !key.startsWith('url_import_')) {
            const effectiveType = resourceType === 'auto'
                ? (publicUrl && /\/video\/upload\//i.test(publicUrl) ? 'video' : 'image')
                : resourceType;
            targetUrl = cloudinary.url(key, {
                secure: true,
                resource_type: effectiveType
            });
        }
        if (!targetUrl) {
            throw new Error(`No URL or public_id available for Cloudinary downloadObject (${key})`);
        }
        const client = targetUrl.startsWith('https') ? https : http;

        return new Promise((resolve, reject) => {
            client.get(targetUrl, { timeout: 60000 }, (res) => {
                if (res.statusCode !== 200) {
                    res.resume();
                    return reject(new Error(`Failed to fetch Cloudinary media (${res.statusCode}) for ${key || targetUrl}`));
                }
                resolve({
                    stream: res,
                    contentType: res.headers['content-type'],
                    contentLength: parseInt(res.headers['content-length'] || '0', 10),
                    etag: res.headers['etag']
                });
            }).on('error', reject);
        });
    }

    /**
     * Head object metadata (tries image then video if resourceType is 'auto')
     */
    async headObject({ key, resourceType = 'image' }) {
        const typesToTry = resourceType === 'auto' ? ['image', 'video', 'raw'] : [resourceType];
        for (const rt of typesToTry) {
            try {
                const res = await cloudinary.api.resource(key, { resource_type: rt });
                return {
                    exists: true,
                    contentLength: res.bytes,
                    contentType: res.format ? `${rt}/${res.format}` : undefined,
                    lastModified: new Date(res.created_at),
                    metadata: res.context || {},
                    width: res.width,
                    height: res.height,
                    duration: res.duration,
                    resourceType: rt,
                    secureUrl: res.secure_url
                };
            } catch (err) {
                if (err.error?.http_code === 404 || err.http_code === 404) {
                    continue;
                }
                throw err;
            }
        }
        return { exists: false };
    }

    /**
     * Delete an asset from Cloudinary
     */
    async deleteObject({ key, resourceType = 'image' }) {
        try {
            const res = await cloudinary.uploader.destroy(key, { resource_type: resourceType });
            return { deleted: res.result === 'ok' || res.result === 'not found', result: res.result };
        } catch (err) {
            logger.error(`[CloudinaryAdapter] Delete failed for ${key}:`, err.message);
            throw err;
        }
    }

    /**
     * Generate a signed delivery URL (authenticated/private assets)
     */
    async getSignedDownloadUrl({ key, resourceType = 'image', expiresInSeconds = 3600 }) {
        const expiresAt = Math.floor(Date.now() / 1000) + expiresInSeconds;
        return cloudinary.utils.private_download_url(key, '', {
            resource_type: resourceType,
            expires_at: expiresAt
        });
    }

    /**
     * Get transformation/public URL
     */
    getPublicUrl({ key, resourceType = 'auto', transformation = [] }) {
        return cloudinary.url(key, {
            secure: true,
            resource_type: resourceType,
            transformation: transformation.length ? transformation : undefined
        });
    }

    /**
     * Health check
     */
    async healthCheck() {
        try {
            const res = await cloudinary.api.ping();
            return { ok: res.status === 'ok', cloudName: this.cloudName, provider: 'cloudinary' };
        } catch (err) {
            return { ok: false, error: err.message || String(err), cloudName: this.cloudName, provider: 'cloudinary' };
        }
    }
}

module.exports = CloudinaryAdapter;
