'use strict';

const pool = require('../../config/database');
const logger = require('../../utils/logger');

/**
 * RetentionIntelligenceEngine + UserExperienceIntelligenceEngine + MonetisationIntelligenceEngine
 *
 * Produces real-data product health, onboarding drop-off, technical vs benign UX friction,
 * and ethical aggregate monetisation intelligence (STRICTLY NO dynamic pricing or device/battery wealth inference).
 */
class RetentionProductEngine {
    async getRetentionMetrics(days = 30) {
        const safeDays = Math.min(90, Math.max(7, Number(days) || 30));
        try {
            const [[userCohorts], [onboardingFunnel], [inactiveBuckets]] = await Promise.all([
                pool.query(
                    `SELECT
                        COUNT(*) AS total_real_users,
                        SUM(CASE WHEN joined_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) AS new_users_7d,
                        SUM(CASE WHEN last_seen_at >= DATE_SUB(NOW(), INTERVAL 1 DAY) THEN 1 ELSE 0 END) AS active_1d,
                        SUM(CASE WHEN last_seen_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) AS active_7d,
                        SUM(CASE WHEN last_seen_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN 1 ELSE 0 END) AS active_30d,
                        SUM(CASE WHEN onboarding_step >= 3 THEN 1 ELSE 0 END) AS onboarded_users
                     FROM users
                     WHERE is_seed = 0 AND is_system_account = 0 AND deleted_at IS NULL`
                ),
                pool.query(
                    `SELECT event_type, COUNT(DISTINCT user_id) AS unique_users, COUNT(*) AS events
                     FROM onboarding_events
                     WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
                     GROUP BY event_type
                     ORDER BY unique_users DESC`,
                    [safeDays]
                ),
                pool.query(
                    `SELECT
                        SUM(CASE WHEN last_seen_at < DATE_SUB(NOW(), INTERVAL 7 DAY) AND last_seen_at >= DATE_SUB(NOW(), INTERVAL 14 DAY) THEN 1 ELSE 0 END) AS dormant_7_14d,
                        SUM(CASE WHEN last_seen_at < DATE_SUB(NOW(), INTERVAL 14 DAY) AND last_seen_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN 1 ELSE 0 END) AS dormant_14_30d,
                        SUM(CASE WHEN last_seen_at < DATE_SUB(NOW(), INTERVAL 30 DAY) OR last_seen_at IS NULL THEN 1 ELSE 0 END) AS churned_30d_plus
                     FROM users
                     WHERE is_seed = 0 AND is_system_account = 0 AND deleted_at IS NULL`
                ),
            ]);

            const cohort = userCohorts[0] || {};
            const totalReal = Math.max(1, Number(cohort.total_real_users) || 0);
            return {
                rangeDays: safeDays,
                cohorts: {
                    totalRealUsers: Number(cohort.total_real_users) || 0,
                    newUsers7d: Number(cohort.new_users_7d) || 0,
                    active1d: Number(cohort.active_1d) || 0,
                    active7d: Number(cohort.active_7d) || 0,
                    active30d: Number(cohort.active_30d) || 0,
                    retention7dRate: Number(((Number(cohort.active_7d) || 0) / totalReal).toFixed(4)),
                    retention30dRate: Number(((Number(cohort.active_30d) || 0) / totalReal).toFixed(4)),
                    onboardingCompletionRate: Number(((Number(cohort.onboarded_users) || 0) / totalReal).toFixed(4)),
                },
                dormancyRisk: inactiveBuckets[0] || { dormant_7_14d: 0, dormant_14_30d: 0, churned_30d_plus: 0 },
                onboardingFunnel: onboardingFunnel || [],
            };
        } catch (err) {
            logger.warn(`[SIC:Retention] getRetentionMetrics failed: ${err.message}`);
            return { rangeDays: safeDays, cohorts: {}, dormancyRisk: {}, onboardingFunnel: [] };
        }
    }

    /**
     * Distinguishes real UX/technical friction (API/interaction errors, high abandonment, slow screens)
     * from benign dismissals (e.g. closing an optional modal once).
     */
    async getUserExperienceInsights(days = 14) {
        const safeDays = Math.min(90, Math.max(1, Number(days) || 14));
        try {
            const [featureHealth] = await pool.query(
                `SELECT feature_name,
                        SUM(visits) AS visits,
                        SUM(completions) AS completions,
                        SUM(abandonments) AS abandonments,
                        SUM(failed_interactions) AS failed_interactions,
                        SUM(total_duration_sec) AS total_duration_sec
                 FROM analytics_feature_metrics
                 WHERE metric_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
                 GROUP BY feature_name
                 ORDER BY (SUM(failed_interactions) + SUM(abandonments)) DESC, visits DESC
                 LIMIT 25`,
                [safeDays]
            );

            const [uxIssues] = await pool.query(
                `SELECT feature_name, issue_type, device_class, network_type,
                        SUM(occurrence_count) AS occurrences,
                        AVG(avg_duration_ms) AS avg_duration_ms,
                        MAX(severity) AS max_severity
                 FROM sic_ux_issues
                 WHERE issue_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
                   AND issue_type != 'benign_dismissal'
                 GROUP BY feature_name, issue_type, device_class, network_type
                 ORDER BY occurrences DESC
                 LIMIT 25`,
                [safeDays]
            );

            const flaggedFriction = featureHealth
                .map((f) => {
                    const visits = Math.max(1, Number(f.visits) || 0);
                    const fails = Number(f.failed_interactions) || 0;
                    const abans = Number(f.abandonments) || 0;
                    const failRate = Number((fails / visits).toFixed(4));
                    const abandonRate = Number((abans / visits).toFixed(4));
                    return {
                        featureName: f.feature_name,
                        visits: Number(f.visits) || 0,
                        completions: Number(f.completions) || 0,
                        abandonments: abans,
                        failedInteractions: fails,
                        failRate,
                        abandonRate,
                        severity:
                            failRate >= 0.15 || abandonRate >= 0.4
                                ? 'high'
                                : failRate >= 0.05 || abandonRate >= 0.2
                                  ? 'medium'
                                  : 'low',
                    };
                })
                .filter((x) => x.failedInteractions > 0 || x.abandonments > 0);

            return {
                rangeDays: safeDays,
                flaggedFriction,
                deviceCorrelatedIssues: uxIssues || [],
            };
        } catch (err) {
            logger.warn(`[SIC:UX] getUserExperienceInsights failed: ${err.message}`);
            return { rangeDays: safeDays, flaggedFriction: [], deviceCorrelatedIssues: [] };
        }
    }

    /**
     * Aggregate voluntary monetisation adoption & repeat usage metrics.
     * Ethical safeguard: ZERO individual wealth inference, ZERO battery/device price discrimination.
     */
    async getMonetisationInsights(days = 30) {
        const safeDays = Math.min(90, Math.max(7, Number(days) || 30));
        try {
            const [[boostStats], [giftStats], [walletStats]] = await Promise.all([
                pool.query(
                    `SELECT COUNT(*) AS total_boosts,
                            COUNT(DISTINCT user_id) AS unique_boost_users,
                            COALESCE(SUM(budget_kes), 0) AS total_budget_kes,
                            SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_boosts
                     FROM user_boosts
                     WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
                    [safeDays]
                ),
                pool.query(
                    `SELECT COUNT(*) AS total_gifts,
                            COUNT(DISTINCT sender_id) AS unique_senders,
                            COUNT(DISTINCT recipient_id) AS unique_recipients,
                            COALESCE(SUM(coins), 0) AS total_coins
                     FROM live_stream_gifts
                     WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
                    [safeDays]
                ),
                pool.query(
                    `SELECT type,
                            COUNT(*) AS tx_count,
                            COALESCE(SUM(amount), 0) AS total_amount
                     FROM wallet_transactions
                     WHERE status = 'Completed'
                       AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
                     GROUP BY type
                     ORDER BY tx_count DESC`,
                    [safeDays]
                ),
            ]);

            return {
                rangeDays: safeDays,
                policyGuardrail: 'Aggregate voluntary feature adoption only — zero dynamic pricing or device/battery wealth inference.',
                boosts: boostStats[0] || { total_boosts: 0, unique_boost_users: 0, total_budget_kes: 0, active_boosts: 0 },
                liveGifts: giftStats[0] || { total_gifts: 0, unique_senders: 0, unique_recipients: 0, total_coins: 0 },
                walletBreakdown: walletStats || [],
            };
        } catch (err) {
            logger.warn(`[SIC:Monetisation] getMonetisationInsights failed: ${err.message}`);
            return { rangeDays: safeDays, boosts: {}, liveGifts: {}, walletBreakdown: [] };
        }
    }
}

module.exports = new RetentionProductEngine();
module.exports.RetentionProductEngine = RetentionProductEngine;
