/**
 * StorageProvider Interface / Base Class
 * Defines the unified contract that any storage adapter (Cloudflare R2, Backblaze B2, Cloudinary) must adhere to.
 */
class StorageProvider {
    constructor(name) {
        this.name = name;
    }

    /** Upload an object (Buffer, Readable Stream, or Uint8Array) */
    async uploadObject(params) {
        throw new Error(`uploadObject not implemented in ${this.name}`);
    }

    /** Unified alias for uploadObject */
    async upload(params) {
        return this.uploadObject(params);
    }

    /** Download an object as a stream */
    async downloadObject(params) {
        throw new Error(`downloadObject not implemented in ${this.name}`);
    }

    /** Unified alias for downloadObject */
    async getObject(params) {
        return this.downloadObject(params);
    }

    /** Retrieve metadata / verify existence */
    async headObject(params) {
        throw new Error(`headObject not implemented in ${this.name}`);
    }

    /** Unified alias for headObject */
    async getObjectMetadata(params) {
        return this.headObject(params);
    }

    /** Verify object exists and optionally matches expected size / checksum */
    async verifyObject({ key, bucket, expectedSize, expectedSha256, resourceType }) {
        const meta = await this.headObject({ key, bucket, resourceType });
        if (!meta || !meta.exists) {
            return { ok: false, exists: false, reason: 'OBJECT_NOT_FOUND' };
        }
        if (expectedSize !== undefined && expectedSize !== null && meta.contentLength !== undefined) {
            if (Number(meta.contentLength) !== Number(expectedSize)) {
                return {
                    ok: false,
                    exists: true,
                    reason: 'SIZE_MISMATCH',
                    expectedSize: Number(expectedSize),
                    actualSize: Number(meta.contentLength),
                    meta
                };
            }
        }
        if (expectedSha256 && meta.sha256 && meta.sha256 !== expectedSha256) {
            return {
                ok: false,
                exists: true,
                reason: 'CHECKSUM_MISMATCH',
                expectedSha256,
                actualSha256: meta.sha256,
                meta
            };
        }
        return { ok: true, exists: true, meta };
    }

    /** Delete an object permanently */
    async deleteObject(params) {
        throw new Error(`deleteObject not implemented in ${this.name}`);
    }

    /** Generate presigned URL or signed params for direct client upload */
    async getSignedUploadUrl(params) {
        throw new Error(`getSignedUploadUrl not implemented in ${this.name}`);
    }

    /** Create an upload session (presigned PUT or signed upload payload) */
    async createUploadSession(params) {
        return this.getSignedUploadUrl(params);
    }

    /** Complete a direct upload session by verifying the object */
    async completeUpload(params) {
        return this.verifyObject(params);
    }

    /** Generate presigned URL for secure download/streaming */
    async getSignedDownloadUrl(params) {
        throw new Error(`getSignedDownloadUrl not implemented in ${this.name}`);
    }

    /** Unified alias for getSignedDownloadUrl */
    async generateSignedUrl(params) {
        return this.getSignedDownloadUrl(params);
    }

    /** Get public or CDN delivery URL for this object */
    getPublicUrl(params) {
        throw new Error(`getPublicUrl not implemented in ${this.name}`);
    }

    /** Unified alias for getPublicUrl */
    getDeliveryUrl(params) {
        return this.getPublicUrl(params);
    }

    /** Initiate a multipart upload for large files/videos */
    async createMultipartUpload(params) {
        throw new Error(`createMultipartUpload not supported in ${this.name}`);
    }

    /** Generate a presigned URL for a specific multipart part */
    async getSignedPartUrl(params) {
        throw new Error(`getSignedPartUrl not supported in ${this.name}`);
    }

    /** Complete a multipart upload */
    async completeMultipartUpload(params) {
        throw new Error(`completeMultipartUpload not supported in ${this.name}`);
    }

    /** Abort a multipart upload */
    async abortMultipartUpload(params) {
        throw new Error(`abortMultipartUpload not supported in ${this.name}`);
    }

    /** Check if adapter is operational and reachable */
    async healthCheck() {
        throw new Error(`healthCheck not implemented in ${this.name}`);
    }
}

module.exports = StorageProvider;
