'use strict';

const crypto = require('crypto');
const pool = require('../../config/database');
const redisService = require('../redis.service');
const logger = require('../../utils/logger');

const PROFILE_CACHE_TTL_SEC = 120;

const COLD_START_SNAPSHOT = {
    confidence: 0.1,
    notifications: {
        openProb: 0.35,
        within5mProb: 0.18,
        laterProb: 0.17,
        dismissProb: 0.25,
        bestLocalHour: 18,
        categoryIgnoreProbs: {},
    },
    messages: {
        replyProb: 0.65,
        notificationOpenProb: 0.55,
        revisitConversationProb: 0.4,
    },
    posts: {
        openProb: 0.42,
        likeProb: 0.28,
        commentOpenProb: 0.22,
        commentProb: 0.18,
        shareProb: 0.08,
        creatorVisitProb: 0.14,
    },
    reels: {
        watchProb: 0.55,
        completeProb: 0.48,
        replayProb: 0.12,
        likeProb: 0.24,
        shareProb: 0.09,
        creatorVisitProb: 0.15,
    },
    features: {
        storiesProb: 0.25,
        marketplaceProb: 0.12,
        groupsProb: 0.14,
        discoveryProb: 0.2,
        sparklePayProb: 0.08,
    },
};

function safeJsonParse(raw, fallback = {}) {
    if (!raw) return fallback;
    if (typeof raw === 'object') return raw;
    try {
        return JSON.parse(raw);
    } catch {
        return fallback;
    }
}

/**
 * UserBehaviourEngine
 *
 * Central bridge consuming pseudonymous intelligence summaries
 * (`analytics_user_profiles_summary`) combined with ephemeral real-time SIV signals
 * (`user_signals_bridge`) and privacy consent settings (`user_intelligence_identities`).
 *
 * Strictly excludes seed accounts (`users.is_seed = 1`) from profile training
 * and fails open with cold-start priors if DB/Redis is temporarily unreachable.
 */
class UserBehaviourEngine {
    async resolveIntelligenceProfile(userId) {
        if (!userId) {
            return this._buildColdStartProfile(null);
        }

        const cacheKey = `sic:profile:${userId}`;
        try {
            const cached = await redisService.get(cacheKey);
            if (cached && typeof cached === 'object') return cached;
        } catch {
            // fail open if Redis is unavailable
        }

        try {
            const [[identityRows], [signalRows], [userRows]] = await Promise.all([
                pool.query(
                    `SELECT i.user_intelligence_id, i.consent_analytics, i.consent_personalization,
                            i.consent_usage_awareness, i.deleted_at,
                            s.avg_session_sec, s.total_sessions, s.preferred_hour_utc,
                            s.top_features_json, s.prediction_snapshot_json,
                            s.battery_low_ratio, s.wifi_ratio, s.last_active_at
                     FROM user_intelligence_identities i
                     LEFT JOIN analytics_user_profiles_summary s
                       ON s.user_intelligence_id = i.user_intelligence_id
                     WHERE i.user_id = ?
                     LIMIT 1`,
                    [userId]
                ),
                pool.query(
                    `SELECT category, signal_strength
                     FROM user_signals_bridge
                     WHERE user_id = ?
                     ORDER BY signal_strength DESC
                     LIMIT 25`,
                    [userId]
                ),
                pool.query(
                    `SELECT is_seed, recommendation_personalization, data_saving_mode, cellular_low_data,
                            auto_suppress_notifications, campus, major, onboarding_step
                     FROM users
                     WHERE user_id = ?
                     LIMIT 1`,
                    [userId]
                ),
            ]);

            const identity = identityRows[0] || null;
            const userRow = userRows[0] || {};
            const isSeed = Number(userRow.is_seed) === 1;

            // Respect account consent and erasure flags
            const erasedOrRevoked = Boolean(identity?.deleted_at);
            const personalizationAllowed =
                !erasedOrRevoked &&
                userRow.recommendation_personalization !== 0 &&
                (identity ? Number(identity.consent_personalization) !== 0 : true);

            const analyticsAllowed =
                !erasedOrRevoked &&
                !isSeed &&
                (identity ? Number(identity.consent_analytics) !== 0 : true);

            const topFeatures = personalizationAllowed
                ? safeJsonParse(identity?.top_features_json, {})
                : {};
            const predSnapshot = personalizationAllowed
                ? safeJsonParse(identity?.prediction_snapshot_json, {})
                : {};

            const signals = {};
            if (personalizationAllowed && Array.isArray(signalRows)) {
                for (const s of signalRows) {
                    if (s.category) signals[String(s.category).toLowerCase()] = Number(s.signal_strength) || 0;
                }
            }

            const profile = {
                userIntelligenceId: identity?.user_intelligence_id || this._ephemeralPseudoId(userId),
                hasPersistedIdentity: Boolean(identity && !erasedOrRevoked),
                isSeed,
                analyticsAllowed,
                personalizationAllowed,
                avgSessionSec: Number(identity?.avg_session_sec) || 0,
                totalSessions: Number(identity?.total_sessions) || 0,
                preferredHourUtc:
                    identity?.preferred_hour_utc !== null && identity?.preferred_hour_utc !== undefined
                        ? Number(identity.preferred_hour_utc)
                        : null,
                batteryLowRatio: Number(identity?.battery_low_ratio) || 0,
                wifiRatio: Number(identity?.wifi_ratio) || 0,
                dataSavingMode: Boolean(userRow.data_saving_mode || userRow.cellular_low_data),
                autoSuppressNotifications: Boolean(userRow.auto_suppress_notifications),
                campus: userRow.campus || null,
                major: userRow.major || null,
                onboardingStep: Number(userRow.onboarding_step) || 0,
                topFeatures,
                predictions: {
                    ...COLD_START_SNAPSHOT,
                    ...predSnapshot,
                    notifications: { ...COLD_START_SNAPSHOT.notifications, ...(predSnapshot.notifications || {}) },
                    messages: { ...COLD_START_SNAPSHOT.messages, ...(predSnapshot.messages || {}) },
                    posts: { ...COLD_START_SNAPSHOT.posts, ...(predSnapshot.posts || {}) },
                    reels: { ...COLD_START_SNAPSHOT.reels, ...(predSnapshot.reels || {}) },
                    features: { ...COLD_START_SNAPSHOT.features, ...(predSnapshot.features || {}) },
                },
                categorySignals: signals,
                isColdStart: !identity || Number(identity.total_sessions || 0) < 3,
            };

            try {
                await redisService.set(cacheKey, profile, PROFILE_CACHE_TTL_SEC);
            } catch {
                // ignore cache write failure
            }

            return profile;
        } catch (err) {
            logger.warn(`[SIC:UserBehaviourEngine] Profile fallback for ${userId}: ${err.message}`);
            return this._buildColdStartProfile(userId);
        }
    }

    async invalidateUserCache(userId) {
        if (!userId) return;
        try {
            await redisService.del(`sic:profile:${userId}`);
        } catch {
            // ignore
        }
    }

    _ephemeralPseudoId(userId) {
        return crypto
            .createHash('sha256')
            .update(`sic-ephemeral:${String(userId)}`)
            .digest('hex')
            .slice(0, 36);
    }

    _buildColdStartProfile(userId) {
        return {
            userIntelligenceId: userId ? this._ephemeralPseudoId(userId) : null,
            hasPersistedIdentity: false,
            isSeed: false,
            analyticsAllowed: false,
            personalizationAllowed: false,
            avgSessionSec: 0,
            totalSessions: 0,
            preferredHourUtc: null,
            batteryLowRatio: 0,
            wifiRatio: 0,
            dataSavingMode: false,
            autoSuppressNotifications: false,
            campus: null,
            major: null,
            onboardingStep: 0,
            topFeatures: {},
            predictions: COLD_START_SNAPSHOT,
            categorySignals: {},
            isColdStart: true,
        };
    }
}

module.exports = new UserBehaviourEngine();
module.exports.UserBehaviourEngine = UserBehaviourEngine;
module.exports.COLD_START_SNAPSHOT = COLD_START_SNAPSHOT;
