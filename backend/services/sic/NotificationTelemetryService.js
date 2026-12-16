const crypto = require('crypto');
const pool = require('../../config/database');
const logger = require('../../utils/logger');

const MIN_COHORT_SIZE = 5;
const RAW_RETENTION_DAYS = 30;
const DEVICE_CONTEXT_RETENTION_DAYS = 14;

const ALLOWED_INTERACTION_TYPES = new Set([
    'backend_created',
    'persisted',
    'fcm_accepted',
    'device_delivered',
    'android_posted',
    'dismissed',
    'tapped',
    'inline_reply',
    'app_opened_from_notification',
    'manual_app_open',
]);

const ALLOWED_SURFACES = new Set([
    'notification_shade',
    'in_app_centre',
    'lock_screen',
    'heads_up',
    'system',
    'unknown',
]);

const ALLOWED_APP_STATES = new Set(['FOREGROUND', 'BACKGROUND', 'COLD_START', 'UNKNOWN']);
const ALLOWED_SCREENS = new Set(['active_chat', 'messages_list', 'home', 'stories', 'marketplace', 'other', 'unknown']);
const ALLOWED_AUDIO_ROUTES = new Set(['BLUETOOTH_AUDIO', 'WIRED_HEADPHONES', 'BUILT_IN_SPEAKER', 'OTHER_AUDIO_ROUTE', 'UNKNOWN']);
const ALLOWED_VOLUMES = new Set(['MUTED', 'LOW', 'MEDIUM', 'HIGH', 'UNKNOWN']);
const ALLOWED_NETWORKS = new Set(['WIFI', 'MOBILE_DATA', 'OFFLINE', 'LOW_CONNECTIVITY', 'UNKNOWN']);
const ALLOWED_DELIVERY_METHODS = new Set(['fcm', 'socket_io', 'local_notification', 'in_app', 'unknown']);
const ALLOWED_DELIVERY_OUTCOMES = new Set(['accepted', 'posted', 'suppressed', 'failed', 'unknown']);
const ALLOWED_CONFIDENCE = new Set(['high', 'partial', 'low']);

let schemaEnsured = false;

async function ensureTelemetryTables() {
    if (schemaEnsured) return;
    try {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS sic_notification_interaction_events (
              event_id VARCHAR(64) NOT NULL PRIMARY KEY,
              schema_version SMALLINT NOT NULL DEFAULT 1,
              notification_id VARCHAR(64) NULL,
              notification_event_type VARCHAR(64) NOT NULL,
              notification_category VARCHAR(48) NOT NULL,
              interaction_type VARCHAR(40) NOT NULL,
              pseudonymous_user_id VARCHAR(64) NOT NULL,
              installation_id VARCHAR(64) NULL,
              app_version VARCHAR(32) NULL,
              android_version VARCHAR(32) NULL,
              event_timestamp_utc DATETIME(3) NOT NULL,
              timezone_offset SMALLINT NULL,
              notification_posted_timestamp DATETIME(3) NULL,
              interaction_latency_ms BIGINT NULL,
              interaction_surface VARCHAR(32) NULL,
              destination_type VARCHAR(64) NULL,
              app_state VARCHAR(16) NULL,
              screen_context VARCHAR(24) NULL,
              audio_route_category VARCHAR(24) NULL,
              notification_volume_category VARCHAR(16) NULL,
              network_category VARCHAR(24) NULL,
              delivery_method VARCHAR(24) NULL,
              delivery_outcome VARCHAR(16) NULL,
              context_confidence VARCHAR(16) NULL,
              created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
              INDEX idx_sic_notif_user_time (pseudonymous_user_id, event_timestamp_utc),
              INDEX idx_sic_notif_cat_type_time (notification_category, interaction_type, event_timestamp_utc),
              INDEX idx_sic_notif_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        await pool.query(`
            ALTER TABLE user_intelligence_identities
            ADD COLUMN consent_device_context TINYINT(1) NOT NULL DEFAULT 0
        `).catch(() => {});
        schemaEnsured = true;
    } catch (err) {
        logger.debug('[SicNotificationTelemetry] ensureTelemetryTables note:', err.message);
    }
}

function toMysqlDateTime(isoOrMs) {
    if (!isoOrMs) return null;
    const d = new Date(isoOrMs);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 23).replace('T', ' ');
}

function clampEnum(val, set, fallback = 'unknown') {
    if (!val) return fallback;
    const s = String(val);
    return set.has(s) ? s : fallback;
}

class NotificationTelemetryService {
    async resolvePseudonymousIdentity(userId) {
        await ensureTelemetryTables();
        try {
            const [[row]] = await pool.query(
                `SELECT user_intelligence_id, consent_analytics, consent_device_context, deleted_at, retention_days
                 FROM user_intelligence_identities WHERE user_id = ? LIMIT 1`,
                [userId]
            );
            if (row) return row;

            // Auto-create pseudonymous intelligence identity if not yet registered
            const pseudoId = crypto.createHmac('sha256', process.env.JWT_SECRET || 'sparkle-sic-salt')
                .update(String(userId))
                .digest('hex')
                .slice(0, 32);
            await pool.query(
                `INSERT IGNORE INTO user_intelligence_identities
                 (user_id, user_intelligence_id, consent_analytics, consent_personalization, consent_cross_device_sync, consent_usage_awareness, consent_device_context)
                 VALUES (?, ?, 1, 1, 1, 0, 0)`,
                [userId, pseudoId]
            );
            return {
                user_intelligence_id: pseudoId,
                consent_analytics: 1,
                consent_device_context: 0,
                deleted_at: null,
                retention_days: RAW_RETENTION_DAYS,
            };
        } catch (err) {
            logger.debug('[SicNotificationTelemetry] resolvePseudonymousIdentity failed:', err.message);
            return null;
        }
    }

    async ingestBatch(userId, events = []) {
        if (!Array.isArray(events) || events.length === 0) return { accepted: 0 };
        const identity = await this.resolvePseudonymousIdentity(userId);
        if (!identity || identity.deleted_at || identity.consent_analytics === 0) {
            return { accepted: 0, skipped: 'consent_disabled' };
        }

        const allowDeviceContext = identity.consent_device_context === 1;
        let accepted = 0;

        for (const raw of events.slice(0, 50)) {
            if (!raw || typeof raw !== 'object') continue;
            const interactionType = clampEnum(raw.interaction_type, ALLOWED_INTERACTION_TYPES, null);
            if (!interactionType) continue;

            const eventId = String(raw.event_id || crypto.randomUUID()).slice(0, 64);
            const eventTs = toMysqlDateTime(raw.event_timestamp_utc) || toMysqlDateTime(Date.now());
            const postedTs = toMysqlDateTime(raw.notification_posted_timestamp);

            let latencyMs = null;
            if (typeof raw.interaction_latency_ms === 'number' && Number.isFinite(raw.interaction_latency_ms) && raw.interaction_latency_ms >= 0) {
                latencyMs = Math.min(Math.round(raw.interaction_latency_ms), 7 * 24 * 3600 * 1000);
            } else if (postedTs && eventTs) {
                const diff = new Date(raw.event_timestamp_utc).getTime() - new Date(raw.notification_posted_timestamp).getTime();
                if (Number.isFinite(diff) && diff >= 0) latencyMs = Math.min(Math.round(diff), 7 * 24 * 3600 * 1000);
            }

            const audioRoute = allowDeviceContext ? clampEnum(raw.audio_route_category, ALLOWED_AUDIO_ROUTES, 'UNKNOWN') : 'UNKNOWN';
            const volumeCat = allowDeviceContext ? clampEnum(raw.notification_volume_category, ALLOWED_VOLUMES, 'UNKNOWN') : 'UNKNOWN';

            try {
                const [res] = await pool.query(
                    `INSERT IGNORE INTO sic_notification_interaction_events (
                        event_id, schema_version, notification_id, notification_event_type,
                        notification_category, interaction_type, pseudonymous_user_id,
                        installation_id, app_version, android_version,
                        event_timestamp_utc, timezone_offset, notification_posted_timestamp,
                        interaction_latency_ms, interaction_surface, destination_type,
                        app_state, screen_context, audio_route_category,
                        notification_volume_category, network_category,
                        delivery_method, delivery_outcome, context_confidence
                    ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        eventId,
                        raw.notification_id ? String(raw.notification_id).slice(0, 64) : null,
                        String(raw.notification_event_type || 'general').slice(0, 64),
                        String(raw.notification_category || 'system').slice(0, 48),
                        interactionType,
                        identity.user_intelligence_id,
                        raw.installation_id ? String(raw.installation_id).slice(0, 64) : null,
                        raw.app_version ? String(raw.app_version).slice(0, 32) : null,
                        raw.android_version ? String(raw.android_version).slice(0, 32) : null,
                        eventTs,
                        typeof raw.timezone_offset === 'number' ? Math.max(-720, Math.min(840, Math.round(raw.timezone_offset))) : null,
                        postedTs,
                        latencyMs,
                        clampEnum(raw.interaction_surface, ALLOWED_SURFACES, 'unknown'),
                        raw.destination_type ? String(raw.destination_type).slice(0, 64) : null,
                        clampEnum(raw.app_state, ALLOWED_APP_STATES, 'UNKNOWN'),
                        clampEnum(raw.screen_context, ALLOWED_SCREENS, 'unknown'),
                        audioRoute,
                        volumeCat,
                        clampEnum(raw.network_category, ALLOWED_NETWORKS, 'UNKNOWN'),
                        clampEnum(raw.delivery_method, ALLOWED_DELIVERY_METHODS, 'unknown'),
                        clampEnum(raw.delivery_outcome, ALLOWED_DELIVERY_OUTCOMES, 'unknown'),
                        clampEnum(raw.context_confidence, ALLOWED_CONFIDENCE, 'low'),
                    ]
                );
                if (res && res.affectedRows > 0) accepted += 1;
            } catch (err) {
                logger.debug('[SicNotificationTelemetry] insert event skipped:', err.message);
            }
        }
        return { accepted };
    }

    async eraseForPseudonymousUser(pseudonymousUserId) {
        if (!pseudonymousUserId) return;
        await ensureTelemetryTables();
        await pool.query('DELETE FROM sic_notification_interaction_events WHERE pseudonymous_user_id = ?', [pseudonymousUserId]).catch(() => {});
    }

    async purgeExpiredTelemetry() {
        await ensureTelemetryTables();
        try {
            // 1. Scrub optional device-context fields older than DEVICE_CONTEXT_RETENTION_DAYS (14d)
            await pool.query(
                `UPDATE sic_notification_interaction_events
                 SET audio_route_category = 'UNKNOWN', notification_volume_category = 'UNKNOWN'
                 WHERE created_at < DATE_SUB(NOW(), INTERVAL ? DAY)
                   AND (audio_route_category != 'UNKNOWN' OR notification_volume_category != 'UNKNOWN')`,
                [DEVICE_CONTEXT_RETENTION_DAYS]
            );
            // 2. Delete raw events older than RAW_RETENTION_DAYS (30d)
            const [delRes] = await pool.query(
                `DELETE FROM sic_notification_interaction_events
                 WHERE created_at < DATE_SUB(NOW(), INTERVAL ? DAY)`,
                [RAW_RETENTION_DAYS]
            );
            return { deletedRawEvents: delRes?.affectedRows || 0 };
        } catch (err) {
            logger.warn('[SicNotificationTelemetry] purgeExpiredTelemetry error:', err.message);
            return { deletedRawEvents: 0 };
        }
    }

    async getNotificationAnalyticsSummary({ days = 14 } = {}) {
        await ensureTelemetryTables();
        const lookbackDays = Math.max(1, Math.min(90, Number(days) || 14));

        const [categoryStats] = await pool.query(
            `SELECT notification_category,
                    COUNT(DISTINCT pseudonymous_user_id) AS cohort_users,
                    SUM(interaction_type IN ('android_posted', 'device_delivered', 'fcm_accepted')) AS delivered_count,
                    SUM(interaction_type = 'tapped') AS tapped_count,
                    SUM(interaction_type = 'dismissed') AS dismissed_count,
                    SUM(interaction_type = 'inline_reply') AS inline_reply_count,
                    SUM(interaction_type = 'app_opened_from_notification') AS app_open_count,
                    ROUND(AVG(CASE WHEN interaction_type IN ('tapped', 'dismissed', 'inline_reply') THEN interaction_latency_ms END)) AS avg_latency_ms
             FROM sic_notification_interaction_events
             WHERE event_timestamp_utc >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)
             GROUP BY notification_category
             HAVING cohort_users >= ?
             ORDER BY tapped_count DESC`,
            [lookbackDays, MIN_COHORT_SIZE]
        );

        const [contextCorrelations] = await pool.query(
            `SELECT audio_route_category,
                    notification_volume_category,
                    COUNT(DISTINCT pseudonymous_user_id) AS cohort_users,
                    SUM(interaction_type = 'tapped') AS tapped_count,
                    SUM(interaction_type = 'dismissed') AS dismissed_count,
                    ROUND(AVG(CASE WHEN interaction_type = 'tapped' THEN interaction_latency_ms END)) AS avg_tap_latency_ms
             FROM sic_notification_interaction_events
             WHERE event_timestamp_utc >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)
             GROUP BY audio_route_category, notification_volume_category
             HAVING cohort_users >= ?`,
            [lookbackDays, MIN_COHORT_SIZE]
        );

        const [deliveryReliability] = await pool.query(
            `SELECT delivery_method,
                    delivery_outcome,
                    network_category,
                    COUNT(*) AS event_count,
                    COUNT(DISTINCT pseudonymous_user_id) AS cohort_users
             FROM sic_notification_interaction_events
             WHERE event_timestamp_utc >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)
             GROUP BY delivery_method, delivery_outcome, network_category
             HAVING cohort_users >= ?`,
            [lookbackDays, MIN_COHORT_SIZE]
        );

        const [[quality]] = await pool.query(
            `SELECT COUNT(*) AS total_events,
                    COUNT(DISTINCT pseudonymous_user_id) AS unique_users,
                    SUM(interaction_type = 'app_opened_from_notification') AS notif_attributed_opens,
                    SUM(interaction_type = 'manual_app_open') AS manual_opens,
                    SUM(interaction_surface = 'notification_shade') AS shade_taps,
                    SUM(interaction_surface = 'in_app_centre') AS in_app_taps,
                    SUM(notification_volume_category = 'UNKNOWN') AS missing_volume_count,
                    SUM(audio_route_category = 'UNKNOWN') AS missing_audio_route_count,
                    SUM(network_category = 'UNKNOWN') AS missing_network_count
             FROM sic_notification_interaction_events
             WHERE event_timestamp_utc >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)`,
            [lookbackDays]
        );

        return {
            lookbackDays,
            minCohortSize: MIN_COHORT_SIZE,
            retentionPolicy: {
                rawEventsDays: RAW_RETENTION_DAYS,
                deviceContextDays: DEVICE_CONTEXT_RETENTION_DAYS,
            },
            disclaimer: 'Context correlations are statistical aggregates only and never infer physical or mental state.',
            categoryPerformance: categoryStats,
            soundAndAudioCorrelations: contextCorrelations,
            deliveryReliability,
            dataQualityAndConversions: quality || {},
        };
    }
}

module.exports = new NotificationTelemetryService();
