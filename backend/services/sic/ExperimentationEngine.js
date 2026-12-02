'use strict';

const pool = require('../../config/database');
const logger = require('../../utils/logger');
const { deterministicVariantBucket } = require('./math');

/**
 * ExperimentationEngine
 *
 * Controlled A/B & multivariate experimentation with:
 *  - Deterministic sticky assignment per `(experiment_key, user_intelligence_id)`
 *  - Respect for privacy/consent opt-outs (opted-out users receive control behavior cleanly)
 *  - Daily exposure, conversion, and guardrail breach aggregation
 *  - Instant one-click rollback (`status = 'rolled_back'`)
 */
class ExperimentationEngine {
    async listExperiments() {
        try {
            const [rows] = await pool.query(
                `SELECT e.*,
                        COALESCE(SUM(m.exposures), 0) AS total_exposures,
                        COALESCE(SUM(m.conversions), 0) AS total_conversions,
                        COALESCE(SUM(m.guardrail_breaches), 0) AS total_guardrail_breaches
                 FROM sic_experiments e
                 LEFT JOIN sic_experiment_metrics m ON m.experiment_key = e.experiment_key
                 GROUP BY e.experiment_key
                 ORDER BY e.created_at DESC
                 LIMIT 50`
            );

            const [variantRows] = await pool.query(
                `SELECT experiment_key, variant_key,
                        SUM(exposures) AS exposures,
                        SUM(conversions) AS conversions,
                        SUM(guardrail_breaches) AS guardrail_breaches
                 FROM sic_experiment_metrics
                 GROUP BY experiment_key, variant_key`
            );

            const variantMap = new Map();
            for (const vr of variantRows) {
                if (!variantMap.has(vr.experiment_key)) variantMap.set(vr.experiment_key, []);
                variantMap.get(vr.experiment_key).push({
                    variantKey: vr.variant_key,
                    exposures: Number(vr.exposures) || 0,
                    conversions: Number(vr.conversions) || 0,
                    guardrailBreaches: Number(vr.guardrail_breaches) || 0,
                    conversionRate:
                        Number(vr.exposures) > 0
                            ? Number((Number(vr.conversions) / Number(vr.exposures)).toFixed(4))
                            : 0,
                });
            }

            return rows.map((r) => ({
                ...r,
                variants: this._safeParse(r.variants_json, []),
                secondaryMetrics: this._safeParse(r.secondary_metrics_json, []),
                guardrailMetrics: this._safeParse(r.guardrail_metrics_json, []),
                variantBreakdown: variantMap.get(r.experiment_key) || [],
            }));
        } catch (err) {
            logger.warn(`[SIC:Experiment] listExperiments failed: ${err.message}`);
            return [];
        }
    }

    async createExperiment({
        experimentKey,
        name,
        hypothesis,
        targetFeature,
        variants,
        primaryMetric,
        secondaryMetrics = [],
        guardrailMetrics = [],
        audienceFilter = {},
        activateNow = false,
        actorId = null,
    }) {
        const cleanKey = String(experimentKey || '')
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '_')
            .slice(0, 64);
        if (!cleanKey || !name || !hypothesis || !targetFeature || !primaryMetric) {
            const err = new Error('experimentKey, name, hypothesis, targetFeature, and primaryMetric are required');
            err.status = 400;
            throw err;
        }
        const safeVariants =
            Array.isArray(variants) && variants.length >= 2
                ? variants
                : [
                      { key: 'control', weight: 50, params: {} },
                      { key: 'treatment', weight: 50, params: {} },
                  ];

        const status = activateNow ? 'active' : 'draft';
        await pool.query(
            `INSERT INTO sic_experiments (
                experiment_key, name, hypothesis, target_feature, audience_filter_json,
                variants_json, primary_metric, secondary_metrics_json, guardrail_metrics_json,
                status, created_by, started_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                cleanKey,
                String(name).slice(0, 120),
                String(hypothesis),
                String(targetFeature).slice(0, 64),
                JSON.stringify(audienceFilter || {}),
                JSON.stringify(safeVariants),
                String(primaryMetric).slice(0, 64),
                JSON.stringify(secondaryMetrics || []),
                JSON.stringify(guardrailMetrics || []),
                status,
                actorId,
                activateNow ? new Date() : null,
            ]
        );
        return { experimentKey: cleanKey, status };
    }

    async updateExperimentStatus({ experimentKey, status, rollbackReason = null, actorId = null }) {
        const allowed = new Set(['draft', 'active', 'paused', 'rolled_back', 'completed']);
        if (!allowed.has(status)) {
            const err = new Error('Invalid experiment status');
            err.status = 400;
            throw err;
        }
        const [res] = await pool.query(
            `UPDATE sic_experiments
             SET status = ?,
                 rollback_reason = COALESCE(?, rollback_reason),
                 updated_by = ?,
                 started_at = CASE WHEN ? = 'active' AND started_at IS NULL THEN NOW() ELSE started_at END,
                 ended_at = CASE WHEN ? IN ('rolled_back', 'completed') THEN NOW() ELSE ended_at END
             WHERE experiment_key = ?`,
            [status, rollbackReason ? String(rollbackReason).slice(0, 255) : null, actorId, status, status, experimentKey]
        );
        if (res.affectedRows === 0) {
            const err = new Error('Experiment not found');
            err.status = 404;
            throw err;
        }
        return { experimentKey, status, rollbackReason };
    }

    /**
     * Resolves sticky variant assignment for a user.
     * Opted-out or unauthenticated users receive `{ variantKey: 'control', active: false }`.
     */
    async getAssignment(experimentKey, userIntelligenceId, { personalizationAllowed = true } = {}) {
        if (!experimentKey || !userIntelligenceId || !personalizationAllowed) {
            return { experimentKey, variantKey: 'control', params: {}, active: false };
        }
        try {
            const [expRows] = await pool.query(
                `SELECT experiment_key, variants_json, status
                 FROM sic_experiments
                 WHERE experiment_key = ? AND status = 'active'
                 LIMIT 1`,
                [experimentKey]
            );
            if (!expRows.length) {
                return { experimentKey, variantKey: 'control', params: {}, active: false };
            }
            const variants = this._safeParse(expRows[0].variants_json, [{ key: 'control', weight: 100 }]);

            const [existing] = await pool.query(
                `SELECT variant_key FROM sic_experiment_assignments
                 WHERE experiment_key = ? AND user_intelligence_id = ? LIMIT 1`,
                [experimentKey, userIntelligenceId]
            );

            let variantObj;
            if (existing.length > 0) {
                const match = variants.find((v) => v.key === existing[0].variant_key);
                variantObj = match || variants[0];
            } else {
                variantObj = deterministicVariantBucket(experimentKey, userIntelligenceId, variants);
                await pool.query(
                    `INSERT IGNORE INTO sic_experiment_assignments (experiment_key, user_intelligence_id, variant_key)
                     VALUES (?, ?, ?)`,
                    [experimentKey, userIntelligenceId, variantObj.key]
                );
            }

            // Record daily exposure async (best effort)
            const today = new Date().toISOString().slice(0, 10);
            pool.query(
                `INSERT INTO sic_experiment_metrics (metric_date, experiment_key, variant_key, exposures)
                 VALUES (?, ?, ?, 1)
                 ON DUPLICATE KEY UPDATE exposures = exposures + 1`,
                [today, experimentKey, variantObj.key]
            ).catch(() => {});

            return {
                experimentKey,
                variantKey: variantObj.key,
                params: variantObj.params || {},
                active: true,
            };
        } catch (err) {
            logger.warn(`[SIC:Experiment] getAssignment fail-open: ${err.message}`);
            return { experimentKey, variantKey: 'control', params: {}, active: false };
        }
    }

    async recordMetricEvent({ experimentKey, variantKey, converted = false, guardrailBreach = false }) {
        if (!experimentKey || !variantKey) return { recorded: false };
        const today = new Date().toISOString().slice(0, 10);
        try {
            await pool.query(
                `INSERT INTO sic_experiment_metrics (metric_date, experiment_key, variant_key, conversions, guardrail_breaches)
                 VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    conversions = conversions + VALUES(conversions),
                    guardrail_breaches = guardrail_breaches + VALUES(guardrail_breaches)`,
                [today, experimentKey, variantKey, converted ? 1 : 0, guardrailBreach ? 1 : 0]
            );
            return { recorded: true };
        } catch {
            return { recorded: false };
        }
    }

    _safeParse(raw, fallback) {
        if (typeof raw === 'object' && raw !== null) return raw;
        try {
            return JSON.parse(raw);
        } catch {
            return fallback;
        }
    }
}

module.exports = new ExperimentationEngine();
module.exports.ExperimentationEngine = ExperimentationEngine;
