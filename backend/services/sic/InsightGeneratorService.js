'use strict';

const crypto = require('crypto');
const pool = require('../../config/database');
const logger = require('../../utils/logger');
const retentionProduct = require('./RetentionProductEngine');
const predictionEval = require('./PredictionEvaluationEngine');

/**
 * InsightGeneratorService (Automated Actionable Insights Engine)
 *
 * Scans real aggregated telemetry, UX friction, notification performance,
 * device conditions, and model calibration to surface structured, reviewable
 * recommendations in `sic_insights`.
 *
 * SAFETY GUARDRAIL:
 *  - Insights NEVER modify production rankings, thresholds, or prices automatically.
 *  - Every insight enters `status = 'pending'` and requires explicit admin approval.
 */
class InsightGeneratorService {
    async generateInsights({ days = 14 } = {}) {
        const created = [];
        try {
            const [ux, retention, evalReport, [rollups]] = await Promise.all([
                retentionProduct.getUserExperienceInsights(days),
                retentionProduct.getRetentionMetrics(days),
                predictionEval.getEvaluationReport({ days }),
                pool.query(
                    `SELECT SUM(notif_delivered) AS delivered,
                            SUM(notif_opened) AS opened,
                            SUM(offline_events) AS offline_events,
                            SUM(wifi_events) AS wifi_events,
                            SUM(mobile_events) AS mobile_events,
                            SUM(low_battery_events) AS low_battery_events,
                            SUM(total_events) AS total_events
                     FROM analytics_daily_rollups
                     WHERE rollup_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)`,
                    [days]
                ),
            ]);

            const agg = rollups[0] || {};

            // 1. High UX failure / abandonment alert
            for (const f of ux.flaggedFriction.slice(0, 3)) {
                if (f.severity === 'high' || f.failRate >= 0.1) {
                    const saved = await this._upsertPendingInsight({
                        category: 'ux_friction',
                        affectedFeature: f.featureName,
                        observation: `Feature "${f.featureName}" recorded ${(f.failRate * 100).toFixed(1)}% failed interactions and ${(f.abandonRate * 100).toFixed(1)}% workflow abandonment across ${f.visits} visits.`,
                        supportingData: f,
                        confidenceScore: Math.min(0.95, 0.5 + Math.min(0.45, f.visits / 100)),
                        recommendedAction: `Inspect "${f.featureName}" API/UI error handlers and simplify multi-step transitions.`,
                        expectedBenefit: 'Reduced drop-off and higher task completion rate',
                        guardrailRisks: 'Avoid removing required validation or security confirmations.',
                    });
                    if (saved) created.push(saved);
                }
            }

            // 2. Notification open rate optimisation
            const delivered = Number(agg.delivered) || 0;
            const opened = Number(agg.opened) || 0;
            if (delivered >= 20) {
                const openRate = opened / delivered;
                if (openRate < 0.2) {
                    const saved = await this._upsertPendingInsight({
                        category: 'notifications',
                        affectedFeature: 'notifications',
                        observation: `Notification open rate over ${days}d is ${(openRate * 100).toFixed(1)}% (${opened}/${delivered} opened).`,
                        supportingData: { delivered, opened, openRate: Number(openRate.toFixed(4)) },
                        confidenceScore: Math.min(0.92, 0.55 + Math.min(0.37, delivered / 500)),
                        recommendedAction: 'Lower non-critical notification frequency cutoff or tighten preferred-hour delivery window via an A/B experiment.',
                        expectedBenefit: 'Fewer ignored notifications and reduced user notification fatigue',
                        guardrailRisks: 'Must never suppress security, call, or direct message alerts.',
                    });
                    if (saved) created.push(saved);
                }
            }

            // 3. Constrained network / low-battery adaptation signal
            const totalEvents = Number(agg.total_events) || 0;
            const mobilePlusOffline = (Number(agg.mobile_events) || 0) + (Number(agg.offline_events) || 0);
            if (totalEvents >= 30 && mobilePlusOffline / totalEvents >= 0.45) {
                const ratio = Number((mobilePlusOffline / totalEvents).toFixed(3));
                const saved = await this._upsertPendingInsight({
                    category: 'device_performance',
                    affectedFeature: 'media_delivery',
                    observation: `${(ratio * 100).toFixed(1)}% of recent telemetry occurred on cellular or offline connections.`,
                    supportingData: { totalEvents, mobileEvents: Number(agg.mobile_events) || 0, offlineEvents: Number(agg.offline_events) || 0, ratio },
                    confidenceScore: 0.8,
                    recommendedAction: 'Test defaulting mobile/low-battery users to lightweight thumbnail previews and deferred reel preloading.',
                    expectedBenefit: 'Lower mobile data usage and faster perceived feed load',
                    guardrailRisks: 'Monitor feed depth and reel watch completion on Wi-Fi vs cellular.',
                });
                if (saved) created.push(saved);
            }

            // 4. Onboarding / retention drop-off insight
            if ((retention.cohorts?.totalRealUsers || 0) >= 10 && (retention.cohorts?.onboardingCompletionRate || 1) < 0.7) {
                const saved = await this._upsertPendingInsight({
                    category: 'retention',
                    affectedFeature: 'onboarding',
                    observation: `Onboarding completion is ${(retention.cohorts.onboardingCompletionRate * 100).toFixed(1)}% across ${retention.cohorts.totalRealUsers} real accounts.`,
                    supportingData: retention.cohorts,
                    confidenceScore: 0.78,
                    recommendedAction: 'Run a controlled onboarding friction experiment reducing optional steps before first feed exposure.',
                    expectedBenefit: 'Higher Day-7 retention for newly joined accounts',
                    guardrailRisks: 'Ensure campus/privacy defaults remain explicit and transparent.',
                });
                if (saved) created.push(saved);
            }

            // 5. Prediction model drift insight
            if (evalReport.drift?.status === 'drift_warning') {
                const saved = await this._upsertPendingInsight({
                    category: 'model_calibration',
                    affectedFeature: 'sic_models',
                    observation: `Recent 3-day Brier error (${evalReport.drift.recentBrier}) drifted +${evalReport.drift.brierDelta} vs prior baseline (${evalReport.drift.priorBrier}).`,
                    supportingData: evalReport.drift,
                    confidenceScore: 0.85,
                    recommendedAction: 'Review domain calibration bins in Model Performance and rollback or retune scoring priors if error persists.',
                    expectedBenefit: 'Restored prediction calibration accuracy',
                    guardrailRisks: 'Verify change via shadow/experiment before promoting new weights.',
                });
                if (saved) created.push(saved);
            }

            return { generated: created.length, insights: created };
        } catch (err) {
            logger.warn(`[SIC:Insights] generateInsights failed: ${err.message}`);
            return { generated: 0, insights: [] };
        }
    }

    async listInsights({ status = null, limit = 30 } = {}) {
        try {
            const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
            const params = [];
            let where = '';
            if (status && ['pending', 'approved', 'dismissed', 'implemented'].includes(status)) {
                where = 'WHERE status = ?';
                params.push(status);
            }
            params.push(safeLimit);
            const [rows] = await pool.query(
                `SELECT * FROM sic_insights ${where} ORDER BY created_at DESC LIMIT ?`,
                params
            );
            return rows.map((r) => ({
                ...r,
                supportingData: this._safeParse(r.supporting_data_json),
            }));
        } catch (err) {
            logger.warn(`[SIC:Insights] listInsights failed: ${err.message}`);
            return [];
        }
    }

    async reviewInsight({ insightId, status, actorId, note = null }) {
        if (!['approved', 'dismissed', 'implemented'].includes(status)) {
            const err = new Error('Status must be approved, dismissed, or implemented');
            err.status = 400;
            throw err;
        }
        const [res] = await pool.query(
            `UPDATE sic_insights
             SET status = ?, reviewed_by = ?, reviewed_at = NOW(), review_note = ?
             WHERE insight_id = ?`,
            [status, actorId || null, note ? String(note).slice(0, 255) : null, insightId]
        );
        if (res.affectedRows === 0) {
            const err = new Error('Insight not found');
            err.status = 404;
            throw err;
        }
        return { insightId, status };
    }

    async _upsertPendingInsight({
        category,
        affectedFeature,
        observation,
        supportingData,
        confidenceScore,
        recommendedAction,
        expectedBenefit,
        guardrailRisks,
    }) {
        // Avoid duplicating an identical pending insight within the last 24h
        const [existing] = await pool.query(
            `SELECT insight_id FROM sic_insights
             WHERE category = ? AND affected_feature = ? AND status = 'pending'
               AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
             LIMIT 1`,
            [category, affectedFeature]
        );
        if (existing.length > 0) return null;

        const insightId = crypto.randomUUID();
        await pool.query(
            `INSERT INTO sic_insights (
                insight_id, category, affected_feature, observation, supporting_data_json,
                confidence_score, recommended_action, expected_benefit, guardrail_risks, status
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
            [
                insightId,
                category,
                affectedFeature,
                observation,
                JSON.stringify(supportingData || {}),
                confidenceScore,
                recommendedAction,
                expectedBenefit || null,
                guardrailRisks || null,
            ]
        );
        return { insightId, category, affectedFeature, observation, status: 'pending' };
    }

    _safeParse(raw) {
        try {
            return JSON.parse(raw || '{}');
        } catch {
            return {};
        }
    }
}

module.exports = new InsightGeneratorService();
module.exports.InsightGeneratorService = InsightGeneratorService;
