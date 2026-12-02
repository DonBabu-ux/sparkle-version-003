'use strict';

const crypto = require('crypto');
const pool = require('../../config/database');
const logger = require('../../utils/logger');
const { clamp, computeEvaluationMetrics } = require('./math');

const DEFAULT_WEIGHTS = {
    priorStrength: 5,
    diversityPenaltyWeight: 0.22,
    lowDataVideoPenalty: 0.35,
    freshnessLambda: 0.1,
    discoveryExploreRate: 0.1,
    notifFatigueCutoff: 0.78,
};

/**
 * PredictionEvaluationEngine + IntelligenceFeedbackEngine
 *
 * Central ledger for:
 *  - Generating prediction IDs for every live recommendation/prediction
 *  - Recording actual user outcomes asynchronously (`reportPredictionOutcome`)
 *  - Computing accuracy, precision, recall, Brier score, calibration bins, and model drift
 *  - Managing model versions & instant rollbacks in `sic_model_registry`
 */
class PredictionEvaluationEngine {
    async getActiveModel(domain = 'global') {
        try {
            const [rows] = await pool.query(
                `SELECT model_id, domain, version, status, weights_json, baseline_brier, baseline_accuracy
                 FROM sic_model_registry
                 WHERE domain IN (?, 'global') AND status = 'active'
                 ORDER BY CASE WHEN domain = ? THEN 0 ELSE 1 END, activated_at DESC
                 LIMIT 1`,
                [domain, domain]
            );
            if (rows.length > 0) {
                let weights = DEFAULT_WEIGHTS;
                try {
                    weights = { ...DEFAULT_WEIGHTS, ...JSON.parse(rows[0].weights_json || '{}') };
                } catch {
                    weights = DEFAULT_WEIGHTS;
                }
                return {
                    modelId: rows[0].model_id,
                    version: rows[0].version,
                    weights,
                    baselineBrier: rows[0].baseline_brier !== null ? Number(rows[0].baseline_brier) : 0.21,
                };
            }
        } catch (err) {
            logger.warn(`[SIC:Evaluation] Active model fallback (${domain}): ${err.message}`);
        }
        return {
            modelId: 'sic-global-v1.0.0',
            version: 'sic-v1.0.0',
            weights: DEFAULT_WEIGHTS,
            baselineBrier: 0.21,
        };
    }

    /**
     * Logs a prediction for future calibration verification.
     * Fire-and-forget safe: returns predictionId immediately, never throws on DB failure.
     */
    logPrediction({
        domain,
        modelVersion = 'sic-v1.0.0',
        userIntelligenceId = null,
        targetRef = null,
        predictedProb,
        confidence = 0.15,
        deviceClass = 'unknown',
        networkType = 'unknown',
        experimentVariant = null,
        context = null,
    }) {
        const predictionId = crypto.randomUUID();
        const safeProb = clamp(Number(predictedProb) || 0.5, 0.01, 0.99);
        const safeConf = clamp(Number(confidence) || 0.15, 0.01, 0.99);

        // Non-blocking background persistence so live latency stays ~0ms
        pool.query(
            `INSERT INTO sic_prediction_logs
                (prediction_id, domain, model_version, user_intelligence_id, target_ref,
                 predicted_prob, confidence, device_class, network_type, experiment_variant, context_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                predictionId,
                domain,
                String(modelVersion).slice(0, 32),
                userIntelligenceId || null,
                targetRef ? String(targetRef).slice(0, 128) : null,
                safeProb,
                safeConf,
                String(deviceClass || 'unknown').slice(0, 32),
                String(networkType || 'unknown').slice(0, 32),
                experimentVariant ? String(experimentVariant).slice(0, 64) : null,
                context ? JSON.stringify(context).slice(0, 2000) : null,
            ]
        ).catch((err) => {
            logger.warn(`[SIC:Evaluation] logPrediction skipped: ${err.message}`);
        });

        return predictionId;
    }

    /**
     * Records an actual user outcome against an existing predictionId, OR matches recent prediction
     * by (userIntelligenceId, domain, targetRef) if caller didn't retain predictionId.
     */
    async reportPredictionOutcome({
        predictionId = null,
        userIntelligenceId = null,
        domain = null,
        targetRef = null,
        outcome,
        outcomeType = 'interaction',
        outcomeValue = null,
    }) {
        const binaryOutcome = outcome === true || Number(outcome) >= 1 ? 1 : 0;

        try {
            if (predictionId) {
                const [res] = await pool.query(
                    `UPDATE sic_prediction_logs
                     SET outcome = ?,
                         outcome_type = ?,
                         outcome_value = ?,
                         outcome_recorded_at = NOW()
                     WHERE prediction_id = ?`,
                    [binaryOutcome, String(outcomeType).slice(0, 48), outcomeValue, predictionId]
                );
                return { updated: res.affectedRows > 0, predictionId, outcome: binaryOutcome };
            }

            if (userIntelligenceId && domain && targetRef) {
                const [rows] = await pool.query(
                    `SELECT prediction_id FROM sic_prediction_logs
                     WHERE user_intelligence_id = ? AND domain = ? AND target_ref = ?
                       AND outcome IS NULL
                       AND created_at >= DATE_SUB(NOW(), INTERVAL 48 HOUR)
                     ORDER BY created_at DESC LIMIT 1`,
                    [userIntelligenceId, domain, String(targetRef).slice(0, 128)]
                );
                if (rows.length > 0) {
                    const matchedId = rows[0].prediction_id;
                    await pool.query(
                        `UPDATE sic_prediction_logs
                         SET outcome = ?, outcome_type = ?, outcome_value = ?, outcome_recorded_at = NOW()
                         WHERE prediction_id = ?`,
                        [binaryOutcome, String(outcomeType).slice(0, 48), outcomeValue, matchedId]
                    );
                    return { updated: true, predictionId: matchedId, outcome: binaryOutcome };
                }
            }
            return { updated: false, predictionId: null, outcome: binaryOutcome };
        } catch (err) {
            logger.warn(`[SIC:Evaluation] reportPredictionOutcome failed: ${err.message}`);
            return { updated: false, error: err.message };
        }
    }

    /**
     * Computes model performance, calibration, breakdown by domain & device class, and drift signal.
     */
    async getEvaluationReport({ days = 14, domain = null } = {}) {
        const safeDays = Math.min(90, Math.max(1, Number(days) || 14));
        try {
            const params = [safeDays];
            let domainClause = '';
            if (domain) {
                domainClause = ' AND domain = ?';
                params.push(domain);
            }

            const [rows] = await pool.query(
                `SELECT domain, model_version, predicted_prob, confidence, device_class, network_type, outcome, created_at
                 FROM sic_prediction_logs
                 WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) ${domainClause}
                 ORDER BY created_at DESC
                 LIMIT 5000`,
                params
            );

            const totalLogged = rows.length;
            const overall = computeEvaluationMetrics(rows);

            // Domain breakdown
            const byDomainMap = new Map();
            const byDeviceMap = new Map();
            for (const r of rows) {
                if (!byDomainMap.has(r.domain)) byDomainMap.set(r.domain, []);
                byDomainMap.get(r.domain).push(r);

                const dc = r.device_class || 'unknown';
                if (!byDeviceMap.has(dc)) byDeviceMap.set(dc, []);
                byDeviceMap.get(dc).push(r);
            }

            const byDomain = {};
            for (const [d, list] of byDomainMap.entries()) {
                byDomain[d] = {
                    totalLogged: list.length,
                    ...computeEvaluationMetrics(list),
                };
            }

            const byDeviceClass = {};
            for (const [dc, list] of byDeviceMap.entries()) {
                byDeviceClass[dc] = {
                    totalLogged: list.length,
                    ...computeEvaluationMetrics(list),
                };
            }

            // Drift check: compare recent 3 days Brier vs earlier window
            const threeDaysAgo = Date.now() - 3 * 86400 * 1000;
            const recentRows = rows.filter((r) => new Date(r.created_at).getTime() >= threeDaysAgo && r.outcome !== null);
            const priorRows = rows.filter((r) => new Date(r.created_at).getTime() < threeDaysAgo && r.outcome !== null);
            const recentBrier = computeEvaluationMetrics(recentRows).brierScore;
            const priorBrier = computeEvaluationMetrics(priorRows).brierScore;

            let driftStatus = 'insufficient_data';
            let brierDelta = null;
            if (recentBrier !== null && priorBrier !== null && recentRows.length >= 20 && priorRows.length >= 20) {
                brierDelta = Number((recentBrier - priorBrier).toFixed(4));
                driftStatus = brierDelta > 0.05 ? 'drift_warning' : brierDelta > 0.025 ? 'watch' : 'stable';
            } else if (overall.evaluatedCount > 0) {
                driftStatus = overall.brierScore <= 0.25 ? 'healthy_initial' : 'needs_calibration';
            }

            const [models] = await pool.query(
                'SELECT model_id, domain, version, status, baseline_brier, baseline_accuracy, notes, activated_at FROM sic_model_registry ORDER BY activated_at DESC LIMIT 15'
            );

            return {
                rangeDays: safeDays,
                totalLogged,
                overall,
                byDomain,
                byDeviceClass,
                drift: {
                    status: driftStatus,
                    recentBrier,
                    priorBrier,
                    brierDelta,
                },
                models,
            };
        } catch (err) {
            logger.warn(`[SIC:Evaluation] Report fallback: ${err.message}`);
            return {
                rangeDays: safeDays,
                totalLogged: 0,
                overall: computeEvaluationMetrics([]),
                byDomain: {},
                byDeviceClass: {},
                drift: { status: 'unavailable', recentBrier: null, priorBrier: null, brierDelta: null },
                models: [],
            };
        }
    }

    async rollbackModel({ modelId, actorId, reason = 'Manual admin rollback' }) {
        if (!modelId) throw new Error('modelId is required');
        const [[target]] = await pool.query('SELECT * FROM sic_model_registry WHERE model_id = ? LIMIT 1', [modelId]);
        if (!target) {
            const err = new Error('Target model version not found');
            err.status = 404;
            throw err;
        }
        await pool.query(
            `UPDATE sic_model_registry SET status = 'retired', notes = CONCAT(COALESCE(notes,''), ' [superseded]')
             WHERE domain = ? AND status = 'active' AND model_id != ?`,
            [target.domain, modelId]
        );
        await pool.query(
            `UPDATE sic_model_registry SET status = 'active', activated_by = ?, activated_at = NOW(), notes = ?
             WHERE model_id = ?`,
            [actorId || null, String(reason).slice(0, 255), modelId]
        );
        return { success: true, activatedModelId: modelId, domain: target.domain, version: target.version };
    }
}

module.exports = new PredictionEvaluationEngine();
module.exports.PredictionEvaluationEngine = PredictionEvaluationEngine;
module.exports.DEFAULT_WEIGHTS = DEFAULT_WEIGHTS;
