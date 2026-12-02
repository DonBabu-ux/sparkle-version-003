'use strict';

const crypto = require('crypto');
const pool = require('../../config/database');
const logger = require('../../utils/logger');

const SUPPORTED_ALGORITHM = 'RSA-OAEP-SHA256+AES-256-GCM';

/**
 * Isolated KMS / Keyring Adapter.
 * Strictly isolated inside AuthorisedAnalyticsDecryptionService — never exposed to
 * public API controllers, ordinary DB tables, or client bundles.
 */
class IsolatedKmsAdapter {
    static loadKeyring(overrideKeyring = null) {
        if (overrideKeyring) return overrideKeyring;
        const b64 = process.env.ANALYTICS_ADMIN_KEYRING_B64 || '';
        if (!b64) return {};
        try {
            return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
        } catch {
            return {};
        }
    }

    static getPrivateKey(keyId, overrideKeyring = null) {
        const keyring = IsolatedKmsAdapter.loadKeyring(overrideKeyring);
        const entry = keyring[keyId];
        return entry?.privateKeyPem || null;
    }

    static unwrapDek(wrappedDekB64, privateKeyPem) {
        const wrapped = Buffer.from(wrappedDekB64, 'base64');
        return crypto.privateDecrypt(
            {
                key: privateKeyPem,
                padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
                oaepHash: 'sha256',
            },
            wrapped
        );
    }

    static decryptAesGcm(ciphertextB64, dek, nonceB64, authTagB64) {
        const iv = Buffer.from(nonceB64, 'base64');
        const authTag = Buffer.from(authTagB64, 'base64');
        const ciphertext = Buffer.from(ciphertextB64, 'base64');
        if (iv.length !== 12 || authTag.length !== 16) {
            throw new Error('Malformed AES-256-GCM nonce or authentication tag');
        }
        const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv);
        decipher.setAuthTag(authTag);
        const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        return JSON.parse(plain.toString('utf8'));
    }
}

/**
 * AuthorisedAnalyticsDecryptionService
 *
 * The ONLY backend service authorised to decrypt Layer-2 administrative packages.
 * Enforces:
 *  - Timing-safe service-to-service credential check (`ANALYTICS_DECRYPT_SERVICE_SECRET`)
 *  - Mandatory role & audit logging for every decryption attempt (allowed / denied / failed)
 *  - Integrity + GCM authentication tag verification (rejects any tampering)
 *  - Multi-version key rotation support (`active` + `rotate_decrypt_only`)
 */
class AuthorisedAnalyticsDecryptionService {
    constructor() {
        // Track sliding-window decrypt rate limit (max 200 decrypt calls / min)
        this.windowCalls = [];
    }

    assertRateLimit() {
        const now = Date.now();
        this.windowCalls = this.windowCalls.filter((t) => now - t < 60_000);
        if (this.windowCalls.length >= 200) {
            const err = new Error('Decryption rate limit exceeded');
            err.status = 429;
            throw err;
        }
        this.windowCalls.push(now);
    }

    assertServiceAuthorization(serviceSecret, overrideExpectedSecret = null) {
        const expected = overrideExpectedSecret ?? process.env.ANALYTICS_DECRYPT_SERVICE_SECRET;
        if (!expected || !serviceSecret || typeof serviceSecret !== 'string') {
            return false;
        }
        const a = Buffer.from(expected, 'utf8');
        const b = Buffer.from(serviceSecret, 'utf8');
        if (a.length !== b.length) return false;
        return crypto.timingSafeEqual(a, b);
    }

    async writeAudit({ actorId, actorRole, operation, targetId = null, keyId = null, purpose = null, status, reason = null }) {
        try {
            await pool.query(
                `INSERT INTO analytics_decryption_audit_log
                    (audit_id, actor_id, actor_role, operation, target_id, key_id, purpose, status, reason)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    crypto.randomUUID(),
                    String(actorId || 'unknown').slice(0, 64),
                    String(actorRole || 'unknown').slice(0, 64),
                    operation,
                    targetId ? String(targetId).slice(0, 64) : null,
                    keyId ? String(keyId).slice(0, 64) : null,
                    purpose ? String(purpose).slice(0, 255) : null,
                    status,
                    reason ? String(reason).slice(0, 255) : null,
                ]
            );
        } catch (err) {
            logger.warn('[DecryptionService] Failed to persist audit record:', err.message);
        }
    }

    /**
     * Pure cryptographic envelope decryptor (zero DB coupling; used both in production
     * and in standalone security unit tests).
     */
    decryptEnvelope(envelope, { serviceSecret, expectedServiceSecret = null, keyring = null } = {}) {
        if (!this.assertServiceAuthorization(serviceSecret, expectedServiceSecret)) {
            const err = new Error('Unauthorized: invalid decryption service identity credential');
            err.status = 403;
            throw err;
        }
        this.assertRateLimit();

        const {
            batchId,
            userIntelligenceId,
            deviceIntelligenceId,
            batchSeqNo,
            algorithm,
            keyId,
            nonceB64,
            authTagB64,
            wrappedDekB64,
            ciphertextB64,
            payloadSha256,
        } = envelope || {};

        if (!batchId || !keyId || !nonceB64 || !authTagB64 || !wrappedDekB64 || !ciphertextB64 || !payloadSha256) {
            const err = new Error('Malformed encrypted envelope');
            err.status = 400;
            throw err;
        }
        if (algorithm !== SUPPORTED_ALGORITHM) {
            const err = new Error(`Unsupported algorithm: ${algorithm}`);
            err.status = 400;
            throw err;
        }

        // Verify SHA-256 package binding before touching private key
        const expectedSha = crypto
            .createHash('sha256')
            .update(`${batchId}|${userIntelligenceId}|${deviceIntelligenceId}|${batchSeqNo}|${keyId}|${nonceB64}|${authTagB64}|${ciphertextB64}`)
            .digest('hex');

        if (expectedSha !== payloadSha256) {
            const err = new Error('Envelope checksum validation failed');
            err.status = 400;
            throw err;
        }

        const privateKeyPem = IsolatedKmsAdapter.getPrivateKey(keyId, keyring);
        if (!privateKeyPem) {
            const err = new Error(`Rejected unknown or unavailable keyId: ${keyId}`);
            err.status = 400;
            throw err;
        }

        const dek = IsolatedKmsAdapter.unwrapDek(wrappedDekB64, privateKeyPem);
        try {
            const decryptedPayload = IsolatedKmsAdapter.decryptAesGcm(ciphertextB64, dek, nonceB64, authTagB64);
            if (!decryptedPayload || !Array.isArray(decryptedPayload.events)) {
                throw new Error('Decrypted payload missing events schema');
            }
            return decryptedPayload;
        } finally {
            dek.fill(0);
        }
    }

    /**
     * Decrypt queued encrypted batches, project normalized metrics into the
     * analytics warehouse, scrub raw batch ciphertext once processed, and audit every op.
     */
    async processPendingBatches({
        serviceSecret,
        actorId = 'worker:intelligence-decrypt',
        actorRole = 'decrypt_service',
        limit = 20,
    } = {}) {
        if (!this.assertServiceAuthorization(serviceSecret)) {
            await this.writeAudit({
                actorId,
                actorRole,
                operation: 'batch_decrypt',
                status: 'denied',
                reason: 'Invalid or missing decryption service credential',
            });
            const err = new Error('Unauthorized decryption service invocation');
            err.status = 403;
            throw err;
        }

        const [batches] = await pool.query(
            `SELECT b.*, k.status AS key_status
             FROM analytics_encrypted_batches b
             LEFT JOIN analytics_key_registry k ON b.key_id = k.key_id
             WHERE b.ingestion_status = 'queued'
             ORDER BY FIELD(b.priority, 'health', 'summary', 'recent', 'archive'), b.created_at ASC
             LIMIT ?`,
            [Math.min(50, Math.max(1, Number(limit) || 20))]
        );

        let decryptedCount = 0;
        let failedCount = 0;

        for (const row of batches) {
            const envelope = {
                batchId: row.batch_id,
                userIntelligenceId: row.user_intelligence_id,
                deviceIntelligenceId: row.device_intelligence_id,
                batchSeqNo: row.batch_seq_no,
                algorithm: row.algorithm,
                keyId: row.key_id,
                nonceB64: row.nonce_b64,
                authTagB64: row.auth_tag_b64,
                wrappedDekB64: row.wrapped_dek_b64,
                ciphertextB64: row.ciphertext_blob,
                payloadSha256: row.payload_sha256,
            };

            if (!row.key_status || row.key_status === 'retired') {
                await pool.query(
                    "UPDATE analytics_encrypted_batches SET ingestion_status = 'failed', failure_reason = 'Retired or unknown key' WHERE batch_id = ?",
                    [row.batch_id]
                );
                await this.writeAudit({
                    actorId,
                    actorRole,
                    operation: 'batch_decrypt',
                    targetId: row.batch_id,
                    keyId: row.key_id,
                    status: 'denied',
                    reason: 'Retired or unknown key status',
                });
                failedCount++;
                continue;
            }

            try {
                const payload = this.decryptEnvelope(envelope, { serviceSecret });
                await this.projectNormalizedAnalytics(row.user_intelligence_id, payload);

                // Mark decrypted and clear heavy ciphertext after projection
                await pool.query(
                    `UPDATE analytics_encrypted_batches
                     SET ingestion_status = 'decrypted',
                         decrypted_at = NOW(),
                         ciphertext_blob = '[PROCESSED_AND_SCRUBBED]',
                         wrapped_dek_b64 = ''
                     WHERE batch_id = ?`,
                    [row.batch_id]
                );

                await this.writeAudit({
                    actorId,
                    actorRole,
                    operation: 'batch_decrypt',
                    targetId: row.batch_id,
                    keyId: row.key_id,
                    purpose: 'Normalised administrative analytics aggregation',
                    status: 'allowed',
                });
                decryptedCount++;
            } catch (err) {
                failedCount++;
                await pool.query(
                    "UPDATE analytics_encrypted_batches SET ingestion_status = 'failed', failure_reason = ? WHERE batch_id = ?",
                    [String(err.message).slice(0, 250), row.batch_id]
                );
                await this.writeAudit({
                    actorId,
                    actorRole,
                    operation: 'batch_decrypt',
                    targetId: row.batch_id,
                    keyId: row.key_id,
                    status: 'failed',
                    reason: String(err.message).slice(0, 250),
                });
            }
        }

        return { scanned: batches.length, decrypted: decryptedCount, failed: failedCount };
    }

    async projectNormalizedAnalytics(userIntelligenceId, payload) {
        const events = Array.isArray(payload.events) ? payload.events : [];
        const summary = payload.summary || {};
        const today = new Date().toISOString().slice(0, 10);

        let sessions = 0;
        let notifDel = 0;
        let notifOpen = 0;
        let msgReplies = 0;
        let postOpens = 0;
        let postLikes = 0;
        let postComments = 0;
        let postShares = 0;
        let reelViews = 0;
        let reelCompletes = 0;
        let storyViews = 0;
        let storyCompletes = 0;
        let offlineEvents = 0;
        let wifiEvents = 0;
        let mobileEvents = 0;
        let chargingEvents = 0;
        let lowBatteryEvents = 0;

        const featureRollup = new Map();
        const transitionRollup = new Map();
        const deviceBuckets = new Map();
        const uxBuckets = new Map();

        for (const ev of events) {
            const evDate = ev.timestamp ? new Date(ev.timestamp).toISOString().slice(0, 10) : today;
            const feature = String(ev.feature || 'other').slice(0, 64);

            if (ev.eventType === 'session_start') sessions++;
            if (ev.eventType === 'notif_delivered') notifDel++;
            if (ev.eventType === 'notif_opened') notifOpen++;
            if (ev.eventType === 'message_sent_meta') msgReplies++;
            if (ev.eventType === 'post_open') postOpens++;
            if (ev.eventType === 'post_like') postLikes++;
            if (ev.eventType === 'comment_submit') postComments++;
            if (ev.eventType === 'post_share') postShares++;
            if (ev.eventType === 'reel_play') reelViews++;
            if (ev.eventType === 'reel_complete') reelCompletes++;
            if (ev.eventType === 'story_view') storyViews++;
            if (ev.eventType === 'story_complete') storyCompletes++;

            const ctx = ev.context || {};
            if (ctx.networkTransport === 'offline' || ctx.networkQuality === 'offline') offlineEvents++;
            else if (ctx.networkTransport === 'wifi' || ctx.networkTransport === 'ethernet') wifiEvents++;
            else if (ctx.networkTransport === 'cellular') mobileEvents++;
            if (ctx.isCharging) chargingEvents++;
            if (typeof ctx.batteryLevel === 'number' && ctx.batteryLevel >= 0 && ctx.batteryLevel <= 15) {
                lowBatteryEvents++;
            }

            // Feature rollup
            const fKey = `${evDate}|${feature}`;
            if (!featureRollup.has(fKey)) {
                featureRollup.set(fKey, { evDate, feature, visits: 0, durSec: 0, comp: 0, aban: 0, fail: 0 });
            }
            const fObj = featureRollup.get(fKey);
            if (ev.eventType === 'screen_enter') fObj.visits++;
            if (ev.eventType === 'screen_exit' && ev.durationMs) fObj.durSec += Math.round(ev.durationMs / 1000);
            if (ev.eventType === 'workflow_completed') fObj.comp++;
            if (ev.eventType === 'workflow_abandoned') fObj.aban++;
            if (ev.success === false) fObj.fail++;

            // Navigation transition
            const prev = ev.metadata?.previousScreen;
            if (ev.eventType === 'screen_enter' && typeof prev === 'string' && prev && prev !== feature) {
                const tKey = `${evDate}|${prev}|${feature}`;
                transitionRollup.set(tKey, (transitionRollup.get(tKey) || 0) + 1);
            }

            // Device telemetry distribution
            const bat = typeof ctx.batteryLevel === 'number'
                ? ctx.batteryLevel <= 5 ? 'critical'
                : ctx.batteryLevel <= 15 ? 'low'
                : ctx.batteryLevel <= 50 ? 'medium' : 'high'
                : 'unknown';
            const net = String(ctx.networkTransport || 'unknown').slice(0, 32);
            const perf = String(ctx.perfClass || 'unknown').slice(0, 32);
            const chg = ctx.isCharging ? 1 : 0;
            const dKey = `${evDate}|${perf}|${net}|${bat}|${chg}`;
            if (!deviceBuckets.has(dKey)) {
                deviceBuckets.set(dKey, { evDate, perf, net, bat, chg, count: 0 });
            }
            deviceBuckets.get(dKey).count++;

            // UX Friction vs Benign Dismissal tracking (for SIC UX Intelligence)
            let uxType = null;
            if (ev.success === false || ev.eventType === 'failed_interaction') uxType = 'technical_failure';
            else if (ev.eventType === 'slow_screen') uxType = 'slow_screen';
            else if (ev.eventType === 'workflow_abandoned') uxType = 'workflow_abandonment';
            else if (ev.eventType === 'modal_dismissed') uxType = 'benign_dismissal';

            if (uxType) {
                const uKey = `${evDate}|${feature}|${uxType}|${perf}|${net}`;
                if (!uxBuckets.has(uKey)) {
                    uxBuckets.set(uKey, {
                        evDate,
                        feature,
                        uxType,
                        perf,
                        net,
                        count: 0,
                        durSum: 0,
                    });
                }
                const uObj = uxBuckets.get(uKey);
                uObj.count++;
                uObj.durSum += Number(ev.durationMs) || 0;
            }
        }

        // 1. Update Daily Rollups
        await pool.query(
            `INSERT INTO analytics_daily_rollups (
                rollup_date, dau, total_sessions, total_events,
                notif_delivered, notif_opened, msg_responses,
                post_opens, post_likes, post_comments, post_shares,
                reel_views, reel_completions, story_views, story_completions,
                offline_events, wifi_events, mobile_events, charging_events, low_battery_events
            ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
                dau = dau + IF(VALUES(total_sessions) > 0, 1, 0),
                total_sessions = total_sessions + VALUES(total_sessions),
                total_events = total_events + VALUES(total_events),
                notif_delivered = notif_delivered + VALUES(notif_delivered),
                notif_opened = notif_opened + VALUES(notif_opened),
                msg_responses = msg_responses + VALUES(msg_responses),
                post_opens = post_opens + VALUES(post_opens),
                post_likes = post_likes + VALUES(post_likes),
                post_comments = post_comments + VALUES(post_comments),
                post_shares = post_shares + VALUES(post_shares),
                reel_views = reel_views + VALUES(reel_views),
                reel_completions = reel_completions + VALUES(reel_completions),
                story_views = story_views + VALUES(story_views),
                story_completions = story_completions + VALUES(story_completions),
                offline_events = offline_events + VALUES(offline_events),
                wifi_events = wifi_events + VALUES(wifi_events),
                mobile_events = mobile_events + VALUES(mobile_events),
                charging_events = charging_events + VALUES(charging_events),
                low_battery_events = low_battery_events + VALUES(low_battery_events)`,
            [
                today, sessions, events.length,
                notifDel, notifOpen, msgReplies,
                postOpens, postLikes, postComments, postShares,
                reelViews, reelCompletes, storyViews, storyCompletes,
                offlineEvents, wifiEvents, mobileEvents, chargingEvents, lowBatteryEvents,
            ]
        );

        // 2. Feature metrics
        for (const f of featureRollup.values()) {
            await pool.query(
                `INSERT INTO analytics_feature_metrics
                    (metric_date, feature_name, visits, total_duration_sec, completions, abandonments, failed_interactions)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    visits = visits + VALUES(visits),
                    total_duration_sec = total_duration_sec + VALUES(total_duration_sec),
                    completions = completions + VALUES(completions),
                    abandonments = abandonments + VALUES(abandonments),
                    failed_interactions = failed_interactions + VALUES(failed_interactions)`,
                [f.evDate, f.feature, f.visits, f.durSec, f.comp, f.aban, f.fail]
            );
        }

        // 3. Navigation transitions
        for (const [k, count] of transitionRollup.entries()) {
            const [d, fromS, toS] = k.split('|');
            await pool.query(
                `INSERT INTO analytics_navigation_transitions (metric_date, from_screen, to_screen, transition_count)
                 VALUES (?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE transition_count = transition_count + VALUES(transition_count)`,
                [d, fromS.slice(0, 64), toS.slice(0, 64), count]
            );
        }

        // 4. Device telemetry
        for (const b of deviceBuckets.values()) {
            await pool.query(
                `INSERT INTO analytics_device_telemetry (metric_date, perf_class, network_type, battery_bucket, is_charging, sample_count)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE sample_count = sample_count + VALUES(sample_count)`,
                [b.evDate, b.perf, b.net, b.bat, b.chg, b.count]
            );
        }

        // 4b. UX Issues aggregation (separating technical/UX friction from benign dismissals)
        for (const u of uxBuckets.values()) {
            const avgDur = u.count > 0 ? Math.round(u.durSum / u.count) : 0;
            const severity =
                u.uxType === 'benign_dismissal'
                    ? 'low'
                    : u.uxType === 'technical_failure' && u.count >= 5
                      ? 'high'
                      : u.uxType === 'slow_screen' || u.uxType === 'workflow_abandonment'
                        ? 'medium'
                        : 'low';
            await pool.query(
                `INSERT INTO sic_ux_issues (issue_date, feature_name, issue_type, device_class, network_type, occurrence_count, avg_duration_ms, severity)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    occurrence_count = occurrence_count + VALUES(occurrence_count),
                    avg_duration_ms = ROUND((avg_duration_ms + VALUES(avg_duration_ms)) / 2)`,
                [u.evDate, u.feature, u.uxType, u.perf, u.net, u.count, avgDur, severity]
            ).catch(() => {});
        }

        // 5. Encrypted-origin User Profile Summary (accessible only to authorised roles with audit)
        const hist = Array.isArray(summary.hourlyActivityHistogram) ? summary.hourlyActivityHistogram : [];
        let prefHour = null;
        if (hist.length === 24) {
            prefHour = hist.indexOf(Math.max(...hist));
        }

        const totalNet = wifiEvents + mobileEvents + offlineEvents;
        const wifiRatio = totalNet > 0 ? Number((wifiEvents / totalNet).toFixed(3)) : 0;
        const lowBatRatio = events.length > 0 ? Number((lowBatteryEvents / events.length).toFixed(3)) : 0;

        await pool.query(
            `INSERT INTO analytics_user_profiles_summary (
                user_intelligence_id, avg_session_sec, total_sessions, preferred_hour_utc,
                top_features_json, prediction_snapshot_json, battery_low_ratio, wifi_ratio, last_active_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
            ON DUPLICATE KEY UPDATE
                avg_session_sec = VALUES(avg_session_sec),
                total_sessions = GREATEST(total_sessions, VALUES(total_sessions)),
                preferred_hour_utc = COALESCE(VALUES(preferred_hour_utc), preferred_hour_utc),
                top_features_json = VALUES(top_features_json),
                prediction_snapshot_json = VALUES(prediction_snapshot_json),
                battery_low_ratio = VALUES(battery_low_ratio),
                wifi_ratio = VALUES(wifi_ratio),
                last_active_at = NOW()`,
            [
                userIntelligenceId,
                Math.round((summary.avgSessionDurationMs || 0) / 1000),
                Number(summary.totalSessions) || 0,
                prefHour,
                JSON.stringify(summary.featureVisits || {}),
                JSON.stringify(summary.predictions || {}),
                lowBatRatio,
                wifiRatio,
            ]
        );
    }

    /**
     * Rotates the active RSA-4096 envelope keypair safely:
     * marks older active keys `rotate_decrypt_only` (so in-flight historical batches
     * remain decryptable), provisions new active public key in registry, and updates keyring.
     */
    async rotateEnvelopeKey({ serviceSecret, actorId, actorRole }) {
        if (!this.assertServiceAuthorization(serviceSecret)) {
            await this.writeAudit({
                actorId,
                actorRole,
                operation: 'key_rotate',
                status: 'denied',
                reason: 'Invalid decryption service credential',
            });
            const err = new Error('Unauthorized key rotation attempt');
            err.status = 403;
            throw err;
        }

        const [curRows] = await pool.query(
            "SELECT key_id, key_version FROM analytics_key_registry WHERE status = 'active' ORDER BY key_version DESC LIMIT 1"
        );
        const nextVersion = (curRows[0]?.key_version || 0) + 1;
        const newKeyId = `sparkle-intel-k${nextVersion}`;

        const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
            modulusLength: 4096,
            publicKeyEncoding: { type: 'spki', format: 'pem' },
            privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        });

        const keyring = IsolatedKmsAdapter.loadKeyring();
        keyring[newKeyId] = {
            keyVersion: nextVersion,
            algorithm: SUPPORTED_ALGORITHM,
            privateKeyPem: privateKey,
            createdAt: new Date().toISOString(),
        };
        process.env.ANALYTICS_ADMIN_KEYRING_B64 = Buffer.from(JSON.stringify(keyring), 'utf8').toString('base64');
        process.env.ANALYTICS_ACTIVE_KEY_ID = newKeyId;
        process.env.ANALYTICS_ACTIVE_KEY_VERSION = String(nextVersion);

        await pool.query("UPDATE analytics_key_registry SET status = 'rotate_decrypt_only', rotated_at = NOW() WHERE status = 'active'");
        await pool.query(
            "INSERT INTO analytics_key_registry (key_id, key_version, algorithm, public_key_pem, status) VALUES (?, ?, ?, ?, 'active')",
            [newKeyId, nextVersion, SUPPORTED_ALGORITHM, publicKey]
        );

        await this.writeAudit({
            actorId,
            actorRole,
            operation: 'key_rotate',
            keyId: newKeyId,
            purpose: `Rotated active envelope key to version ${nextVersion}`,
            status: 'allowed',
        });

        return { keyId: newKeyId, keyVersion: nextVersion, publicKeyPem: publicKey };
    }
}

module.exports = new AuthorisedAnalyticsDecryptionService();
module.exports.AuthorisedAnalyticsDecryptionService = AuthorisedAnalyticsDecryptionService;
module.exports.IsolatedKmsAdapter = IsolatedKmsAdapter;
