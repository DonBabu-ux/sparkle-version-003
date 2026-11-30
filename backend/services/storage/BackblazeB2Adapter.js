const { 
    S3Client, 
    PutObjectCommand, 
    GetObjectCommand, 
    HeadObjectCommand, 
    DeleteObjectCommand, 
    ListObjectsV2Command,
    CreateMultipartUploadCommand,
    UploadPartCommand,
    CompleteMultipartUploadCommand,
    AbortMultipartUploadCommand
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const crypto = require('crypto');
const StorageProvider = require('./StorageProvider.interface');
const logger = require('../../utils/logger');

class BackblazeB2Adapter extends StorageProvider {
    constructor(config = {}) {
        super('backblaze_b2');

        this.keyId = config.keyId || process.env.B2_APPLICATION_KEY_ID;
        this.applicationKey = config.applicationKey || process.env.B2_APPLICATION_KEY;
        this.bucket = config.bucket || process.env.B2_BUCKET_NAME || 'sparkle-media-archive';
        this.endpoint = config.endpoint || process.env.B2_ENDPOINT || 'https://s3.us-west-004.backblazeb2.com';
        this.publicDomain = (config.publicDomain || process.env.B2_PUBLIC_DOMAIN || '').replace(/\/+$/, '');

        // Extract region from endpoint if present (e.g., s3.us-west-004.backblazeb2.com -> us-west-004)
        const regionMatch = this.endpoint.match(/s3\.([a-z0-9-]+)\.backblazeb2\.com/i);
        this.region = regionMatch ? regionMatch[1] : (config.region || 'us-west-004');

        if (!this.keyId || !this.applicationKey) {
            logger.warn('[BackblazeB2Adapter] Missing B2 credentials. B2 client will fail when called.');
        }

        this.client = new S3Client({
            region: this.region,
            endpoint: this.endpoint,
            credentials: {
                accessKeyId: this.keyId || 'dummy',
                secretAccessKey: this.applicationKey || 'dummy'
            }
        });
    }

    /**
     * Upload an object into Backblaze B2 (archive tier)
     */
    async uploadObject({ key, body, contentType, metadata = {}, bucket }) {
        const targetBucket = bucket || this.bucket;
        let sha256 = null;
        let size = null;

        if (Buffer.isBuffer(body)) {
            size = body.length;
            sha256 = crypto.createHash('sha256').update(body).digest('hex');
        }

        const command = new PutObjectCommand({
            Bucket: targetBucket,
            Key: key,
            Body: body,
            ContentType: contentType || 'application/octet-stream',
            Metadata: {
                ...metadata,
                ...(sha256 ? { 'sha256-checksum': sha256 } : {})
            }
        });

        const res = await this.client.send(command);
        const publicUrl = this.getPublicUrl({ key, bucket: targetBucket });

        return {
            key,
            bucket: targetBucket,
            publicUrl,
            etag: res.ETag ? res.ETag.replace(/"/g, '') : null,
            size,
            sha256
        };
    }

    /**
     * Download an object from Backblaze B2
     */
    async downloadObject({ key, bucket }) {
        const targetBucket = bucket || this.bucket;
        const command = new GetObjectCommand({
            Bucket: targetBucket,
            Key: key
        });

        const res = await this.client.send(command);
        return {
            stream: res.Body,
            contentType: res.ContentType,
            contentLength: res.ContentLength,
            etag: res.ETag ? res.ETag.replace(/"/g, '') : null,
            metadata: res.Metadata || {}
        };
    }

    /**
     * Head object metadata
     */
    async headObject({ key, bucket }) {
        const targetBucket = bucket || this.bucket;
        try {
            const command = new HeadObjectCommand({
                Bucket: targetBucket,
                Key: key
            });
            const res = await this.client.send(command);
            return {
                exists: true,
                contentLength: res.ContentLength,
                contentType: res.ContentType,
                etag: res.ETag ? res.ETag.replace(/"/g, '') : null,
                lastModified: res.LastModified,
                metadata: res.Metadata || {},
                sha256: res.Metadata ? res.Metadata['sha256-checksum'] : null
            };
        } catch (err) {
            if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) {
                return { exists: false };
            }
            throw err;
        }
    }

    /**
     * Delete an object from Backblaze B2
     */
    async deleteObject({ key, bucket }) {
        const targetBucket = bucket || this.bucket;
        const command = new DeleteObjectCommand({
            Bucket: targetBucket,
            Key: key
        });
        await this.client.send(command);
        return { deleted: true, key, bucket: targetBucket };
    }

    /**
     * Signed download URL from B2
     */
    async getSignedDownloadUrl({ key, expiresInSeconds = 3600, bucket }) {
        const targetBucket = bucket || this.bucket;
        const command = new GetObjectCommand({
            Bucket: targetBucket,
            Key: key
        });

        return await getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
    }

    /**
     * Get URL for B2
     */
    getPublicUrl({ key, bucket }) {
        const targetBucket = bucket || this.bucket;
        const cleanKey = key.replace(/^\/+/, '');
        if (this.publicDomain) {
            return `${this.publicDomain}/${cleanKey}`;
        }
        return `${this.endpoint}/${targetBucket}/${cleanKey}`;
    }

    /**
     * Stream a Readable directly into B2 via S3 multipart upload (for large videos/backups).
     * Never buffers the whole file in memory; computes SHA-256 on the fly.
     */
    async uploadStreamMultipart({ key, stream, contentType, metadata = {}, bucket, partSize = 8 * 1024 * 1024 }) {
        const targetBucket = bucket || this.bucket;
        const hash = crypto.createHash('sha256');
        let totalSize = 0;

        // Buffer into partSize chunks (minimum S3 part size is 5MB except last part)
        const minPartSize = Math.max(partSize, 5 * 1024 * 1024);
        let chunks = [];
        let bufferedBytes = 0;
        let partNumber = 1;
        let uploadId = null;
        const completedParts = [];

        const flushPart = async (partBuf) => {
            if (!uploadId) {
                const init = await this.client.send(new CreateMultipartUploadCommand({
                    Bucket: targetBucket,
                    Key: key,
                    ContentType: contentType || 'application/octet-stream',
                    Metadata: metadata
                }));
                uploadId = init.UploadId;
            }
            const up = await this.client.send(new UploadPartCommand({
                Bucket: targetBucket,
                Key: key,
                UploadId: uploadId,
                PartNumber: partNumber,
                Body: partBuf
            }));
            completedParts.push({ ETag: up.ETag, PartNumber: partNumber });
            partNumber++;
        };

        try {
            for await (const chunk of stream) {
                const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                hash.update(buf);
                totalSize += buf.length;
                chunks.push(buf);
                bufferedBytes += buf.length;

                if (bufferedBytes >= minPartSize) {
                    const combined = Buffer.concat(chunks);
                    chunks = [];
                    bufferedBytes = 0;
                    await flushPart(combined);
                }
            }

            const tail = chunks.length > 0 ? Buffer.concat(chunks) : Buffer.alloc(0);
            const sha256 = hash.digest('hex');

            if (!uploadId) {
                // Entire stream was smaller than minPartSize -> single PutObject
                const res = await this.client.send(new PutObjectCommand({
                    Bucket: targetBucket,
                    Key: key,
                    Body: tail,
                    ContentType: contentType || 'application/octet-stream',
                    Metadata: {
                        ...metadata,
                        'sha256-checksum': sha256
                    }
                }));
                return {
                    key,
                    bucket: targetBucket,
                    publicUrl: this.getPublicUrl({ key, bucket: targetBucket }),
                    etag: res.ETag ? res.ETag.replace(/"/g, '') : null,
                    size: totalSize,
                    sha256
                };
            }

            if (tail.length > 0) {
                await flushPart(tail);
            }

            const comp = await this.client.send(new CompleteMultipartUploadCommand({
                Bucket: targetBucket,
                Key: key,
                UploadId: uploadId,
                MultipartUpload: { Parts: completedParts }
            }));

            return {
                key,
                bucket: targetBucket,
                publicUrl: this.getPublicUrl({ key, bucket: targetBucket }),
                etag: comp.ETag ? comp.ETag.replace(/"/g, '') : null,
                size: totalSize,
                sha256
            };
        } catch (err) {
            if (uploadId) {
                await this.client.send(new AbortMultipartUploadCommand({
                    Bucket: targetBucket,
                    Key: key,
                    UploadId: uploadId
                })).catch(() => {});
            }
            throw err;
        }
    }

    /**
     * Health check
     */
    async healthCheck() {
        if (!this.keyId || !this.applicationKey) {
            return { ok: false, error: 'Missing B2 credentials', provider: 'backblaze_b2' };
        }
        try {
            const command = new ListObjectsV2Command({
                Bucket: this.bucket,
                MaxKeys: 1
            });
            await this.client.send(command);
            return { ok: true, bucket: this.bucket, provider: 'backblaze_b2' };
        } catch (err) {
            return { ok: false, error: err.message, provider: 'backblaze_b2' };
        }
    }
}

module.exports = BackblazeB2Adapter;
