'use strict';

const crypto = require('crypto');
const pool = require('../../config/database');
const logger = require('../../utils/logger');

const SUPPORTED_ALGORITHM = 'RSA-OAEP-SHA256+AES-256-GCM';
const MAX_BATCH_BYTES = 1_500_000; // ~1.5 MB ciphertext cap per batch

/**
 * AdminAnalyticsIngestionService
 *
 * SECURITY BOUNDARY:
 *  - This ingestion layer handles ONLY authentication, ownership verification,
 *    metadata & replay validation, integrity hashing, and ciphertext persistence.
 *  - It NEVER holds, reads, or imports the administrative private decryption key
 *    and CANNOT decrypt uploaded behavioural batches.
 */
class AdminAnalyticsIngestionService {
    /**
     * Links authenticated userId to a stable, non-hardware User Intelligence ID and Device ID.
     */
    async registerIdentity({ userId, proposedUserIntelligenceId, deviceIntelligenceId, platform = 'web', deviceLabel = null }) {
        if (!userId || !deviceIntelligenceId) {
            const err = new Error('userId and deviceIntelligenceId are required');
            err.status = 400;
            throw err;
        }

        const [existing] = await pool.query(
            'SELECT user_intelligence_id, consent_analytics, consent_personalization, consent_cross_device_sync, consent_usage_awareness, retention_days, deleted_at FROM user_intelligence_identities WHERE user_id = ? LIMIT 1',
            [userId]
        );

        let userIntelligenceId;
        if (existing.length > 0 && !existing[0].deleted_at) {
            userIntelligenceId = existing[0].user_intelligence_id;
        } else {
            userIntelligenceId = proposedUserIntelligenceId && String(proposedUserIntelligenceId).length === 36
                ? proposedUserIntelligenceId
                : crypto.randomUUID();
            await pool.query(
                `INSERT INTO user_intelligence_identities (user_intelligence_id, user_id, deleted_at)
                 VALUES (?, ?, NULL)
                 ON DUPLICATE KEY UPDATE
                   user_intelligence_id = VALUES(user_intelligence_id),
                   deleted_at = NULL`,
                [userIntelligenceId, userId]
            );
        }

        await pool.query(
            `INSERT INTO device_intelligence_registrations
                (device_intelligence_id, user_intelligence_id, user_id, platform, device_label, revoked_at)
             VALUES (?, ?, ?, ?, ?, NULL)
             ON DUPLICATE KEY UPDATE
                user_intelligence_id = VALUES(user_intelligence_id),
                user_id = VALUES(user_id),
                platform = VALUES(platform),
                device_label = COALESCE(VALUES(device_label), device_label),
                revoked_at = NULL`,
            [deviceIntelligenceId, userIntelligenceId, userId, String(platform).slice(0, 32), deviceLabel ? String(deviceLabel).slice(0, 128) : null]
        );

        return { userIntelligenceId, deviceIntelligenceId };
    }

    /**
     * Validates and persists an encrypted Layer-2 envelope WITHOUT decrypting it.
     */
    async ingestEncryptedBatch({ userId, envelope }) {
        if (!envelope || typeof envelope !== 'object') {
            const err = new Error('Malformed encrypted batch payload');
            err.status = 400;
            throw err;
        }

        const {
            batchId,
            idempotencyKey,
            userIntelligenceId,
            deviceIntelligenceId,
            batchSeqNo,
            algorithm,
            keyId,
            encryptionVersion,
            nonceB64,
            authTagB64,
            wrappedDekB64,
            ciphertextB64,
            payloadSha256,
            priority = 'recent',
            eventCount = 0,
            schemaVersion = '1.0',
        } = envelope;

        // 1. Structural & cryptographic parameter checks
        if (!batchId || !idempotencyKey || !userIntelligenceId || !deviceIntelligenceId ||
            batchSeqNo === undefined || !keyId || !nonceB64 || !authTagB64 ||
            !wrappedDekB64 || !ciphertextB64 || !payloadSha256) {
            const err = new Error('Missing required encryption envelope metadata');
            err.status = 400;
            throw err;
        }

        if (algorithm !== SUPPORTED_ALGORITHM) {
            const err = new Error(`Unsupported encryption algorithm: ${algorithm}`);
            err.status = 400;
            throw err;
        }

        if (Buffer.byteLength(String(ciphertextB64), 'utf8') > MAX_BATCH_BYTES) {
            const err = new Error('Encrypted batch exceeds maximum allowed size');
            err.status = 413;
            throw err;
        }

        const nonceBuf = Buffer.from(String(nonceB64), 'base64');
        const tagBuf = Buffer.from(String(authTagB64), 'base64');
        if (nonceBuf.length !== 12 || tagBuf.length !== 16) {
            const err = new Error('Invalid AES-GCM nonce or authentication tag length');
            err.status = 400;
            throw err;
        }

        // 2. Verify payload integrity hash matches claimed metadata + ciphertext
        const computedSha = crypto
            .createHash('sha256')
            .update(`${batchId}|${userIntelligenceId}|${deviceIntelligenceId}|${batchSeqNo}|${keyId}|${nonceB64}|${authTagB64}|${ciphertextB64}`)
            .digest('hex');

        if (computedSha !== payloadSha256) {
            const err = new Error('Envelope integrity checksum mismatch');
            err.status = 400;
            throw err;
        }

        // 3. Verify authenticated ownership of intelligence identity & non-revoked device
        const [identRows] = await pool.query(
            'SELECT user_id, consent_analytics, consent_cross_device_sync, deleted_at FROM user_intelligence_identities WHERE user_intelligence_id = ? LIMIT 1',
            [userIntelligenceId]
        );
        if (!identRows.length || identRows[0].user_id !== userId || identRows[0].deleted_at) {
            const err = new Error('Unauthorized intelligence identity');
            err.status = 403;
            throw err;
        }
        if (!identRows[0].consent_analytics || !identRows[0].consent_cross_device_sync) {
            const err = new Error('Synchronisation disabled by user privacy consent');
            err.status = 403;
            throw err;
        }

        const [devRows] = await pool.query(
            'SELECT device_intelligence_id, revoked_at FROM device_intelligence_registrations WHERE device_intelligence_id = ? AND user_id = ? LIMIT 1',
            [deviceIntelligenceId, userId]
        );
        if (!devRows.length || devRows[0].revoked_at) {
            const err = new Error('Unregistered or revoked intelligence device');
            err.status = 403;
            throw err;
        }

        // 4. Reject unknown or retired key IDs
        const [keyRows] = await pool.query(
            "SELECT key_id, status FROM analytics_key_registry WHERE key_id = ? AND status IN ('active', 'rotate_decrypt_only') LIMIT 1",
            [keyId]
        );
        if (!keyRows.length) {
            const err = new Error(`Rejected unknown or retired encryption keyId: ${keyId}`);
            err.status = 400;
            throw err;
        }

        // 5. Idempotency & replay check
        const [dupRows] = await pool.query(
            'SELECT batch_id, payload_sha256 FROM analytics_encrypted_batches WHERE idempotency_key = ? OR (device_intelligence_id = ? AND batch_seq_no = ?) LIMIT 1',
            [idempotencyKey, deviceIntelligenceId, Number(batchSeqNo)]
        );
        if (dupRows.length > 0) {
            if (dupRows[0].payload_sha256 === payloadSha256) {
                return {
                    acknowledged: true,
                    duplicate: true,
                    batchId: dupRows[0].batch_id,
                    payloadSha256,
                };
            }
            const err = new Error('Conflicting sequence replay detected');
            err.status = 409;
            throw err;
        }

        // 6. Store CIPHERTEXT ONLY (never decrypts here)
        const safePriority = ['health', 'summary', 'recent', 'archive'].includes(priority) ? priority : 'recent';
        await pool.query(
            `INSERT INTO analytics_encrypted_batches (
                batch_id, idempotency_key, user_intelligence_id, device_intelligence_id,
                batch_seq_no, key_id, encryption_version, algorithm, nonce_b64, auth_tag_b64,
                wrapped_dek_b64, ciphertext_blob, payload_sha256, event_count_hint, priority,
                schema_version, ingestion_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued')`,
            [
                batchId,
                idempotencyKey,
                userIntelligenceId,
                deviceIntelligenceId,
                Number(batchSeqNo),
                keyId,
                Number(encryptionVersion) || 1,
                algorithm,
                nonceB64,
                authTagB64,
                wrappedDekB64,
                ciphertextB64,
                payloadSha256,
                Number(eventCount) || 0,
                safePriority,
                String(schemaVersion).slice(0, 16),
            ]
        );

        await pool.query(
            'UPDATE device_intelligence_registrations SET last_seq_no = GREATEST(last_seq_no, ?), last_sync_at = NOW() WHERE device_intelligence_id = ?',
            [Number(batchSeqNo), deviceIntelligenceId]
        );
        await pool.query(
            'UPDATE user_intelligence_identities SET last_sync_at = NOW() WHERE user_intelligence_id = ?',
            [userIntelligenceId]
        );

        return {
            acknowledged: true,
            duplicate: false,
            batchId,
            payloadSha256,
        };
    }

    async getActivePublicKey() {
        const [rows] = await pool.query(
            "SELECT key_id, key_version, algorithm, public_key_pem FROM analytics_key_registry WHERE status = 'active' ORDER BY key_version DESC LIMIT 1"
        );
        return rows[0] || null;
    }

    async getPrivacySettings(userId) {
        const [rows] = await pool.query(
            'SELECT user_intelligence_id, consent_analytics, consent_personalization, consent_cross_device_sync, consent_usage_awareness, retention_days, last_sync_at FROM user_intelligence_identities WHERE user_id = ? AND deleted_at IS NULL LIMIT 1',
            [userId]
        );
        if (!rows.length) {
            return {
                analyticsEnabled: true,
                personalizationEnabled: true,
                crossDeviceSyncEnabled: true,
                usageAwarenessOptIn: false,
                retentionDays: 90,
                lastSyncAt: null,
            };
        }
        const r = rows[0];
        return {
            userIntelligenceId: r.user_intelligence_id,
            analyticsEnabled: Boolean(r.consent_analytics),
            personalizationEnabled: Boolean(r.consent_personalization),
            crossDeviceSyncEnabled: Boolean(r.consent_cross_device_sync),
            usageAwarenessOptIn: Boolean(r.consent_usage_awareness),
            retentionDays: r.retention_days,
            lastSyncAt: r.last_sync_at,
        };
    }

    async updatePrivacySettings(userId, patch = {}) {
        const [existing] = await pool.query(
            'SELECT user_intelligence_id FROM user_intelligence_identities WHERE user_id = ? LIMIT 1',
            [userId]
        );
        if (!existing.length) {
            await this.registerIdentity({ userId, deviceIntelligenceId: `web-${crypto.randomUUID()}` });
        }

        const updates = [];
        const params = [];
        if (patch.analyticsEnabled !== undefined) {
            updates.push('consent_analytics = ?');
            params.push(patch.analyticsEnabled ? 1 : 0);
        }
        if (patch.personalizationEnabled !== undefined) {
            updates.push('consent_personalization = ?');
            params.push(patch.personalizationEnabled ? 1 : 0);
        }
        if (patch.crossDeviceSyncEnabled !== undefined) {
            updates.push('consent_cross_device_sync = ?');
            params.push(patch.crossDeviceSyncEnabled ? 1 : 0);
        }
        if (patch.usageAwarenessOptIn !== undefined) {
            updates.push('consent_usage_awareness = ?');
            params.push(patch.usageAwarenessOptIn ? 1 : 0);
        }
        if (patch.deviceContextEnabled !== undefined) {
            updates.push('consent_device_context = ?');
            params.push(patch.deviceContextEnabled ? 1 : 0);
        }
        if (patch.retentionDays !== undefined) {
            const clamped = Math.max(7, Math.min(365, Number(patch.retentionDays) || 90));
            updates.push('retention_days = ?');
            params.push(clamped);
        }

        if (updates.length > 0) {
            params.push(userId);
            await pool.query(`UPDATE user_intelligence_identities SET ${updates.join(', ')} WHERE user_id = ?`, params);
        }

        return this.getPrivacySettings(userId);
    }

    async eraseUserIntelligenceData({ userId, actorId }) {
        const [rows] = await pool.query(
            'SELECT user_intelligence_id FROM user_intelligence_identities WHERE user_id = ? LIMIT 1',
            [userId]
        );
        const uii = rows[0]?.user_intelligence_id;

        if (uii) {
            await pool.query('DELETE FROM analytics_encrypted_batches WHERE user_intelligence_id = ?', [uii]);
            await pool.query('DELETE FROM analytics_user_profiles_summary WHERE user_intelligence_id = ?', [uii]);
            await pool.query('DELETE FROM sic_notification_interaction_events WHERE pseudonymous_user_id = ?', [uii]).catch(() => {});
            await pool.query('UPDATE device_intelligence_registrations SET revoked_at = NOW() WHERE user_id = ?', [userId]);
            await pool.query(
                'UPDATE user_intelligence_identities SET consent_analytics = 0, consent_personalization = 0, consent_cross_device_sync = 0, consent_usage_awareness = 0, consent_device_context = 0, deleted_at = NOW() WHERE user_id = ?',
                [userId]
            ).catch(async () => {
                await pool.query(
                    'UPDATE user_intelligence_identities SET consent_analytics = 0, consent_personalization = 0, consent_cross_device_sync = 0, consent_usage_awareness = 0, deleted_at = NOW() WHERE user_id = ?',
                    [userId]
                );
            });
            await pool.query(
                `INSERT INTO analytics_decryption_audit_log (audit_id, actor_id, actor_role, operation, target_id, purpose, status, reason)
                 VALUES (?, ?, 'user_self_or_lifecycle', 'consent_erasure', ?, 'User requested intelligence erasure', 'allowed', 'All queued batches & profile summary purged')`,
                [crypto.randomUUID(), String(actorId || userId), uii]
            ).catch((e) => logger.warn('[Ingestion] erasure audit skipped:', e.message));
        }

        return { erased: true, userIntelligenceId: uii || null };
    }
}

module.exports = new AdminAnalyticsIngestionService();
module.exports.AdminAnalyticsIngestionService = AdminAnalyticsIngestionService;
