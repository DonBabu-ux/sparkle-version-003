'use strict';

const deviceOptimisation = require('./DeviceOptimisationEngine');
const predictionEval = require('./PredictionEvaluationEngine');
const { clamp } = require('./math');

/**
 * ReelIntelligenceEngine (Moments / Reels)
 *
 * Refines candidate Reels ranking using:
 *  - User's watch / completion / replay probability from SIC profile
 *  - Device/network quality adaptation (disable aggressive preloading on low battery / 2G-3G / save-data)
 *  - Creator & category diversity guardrails
 *  - Logs predictions for completion feedback loop
 */
class ReelIntelligenceEngine {
    rerankReels({
        reels = [],
        userProfile = {},
        deviceContext = {},
        modelWeights = {},
        experimentVariant = null,
        logTopPredictions = true,
    }) {
        if (!Array.isArray(reels) || reels.length === 0) return [];

        const policy = deviceOptimisation.getAdaptivePolicy(userProfile, deviceContext);
        const personalized = Boolean(userProfile.personalizationAllowed);
        const reelPreds = userProfile.predictions?.reels || {};
        const userCompletePrior = clamp(reelPreds.completeProb ?? 0.48, 0.05, 0.98);
        const signals = userProfile.categorySignals || {};
        const diversityPenaltyWeight = Number(modelWeights.diversityPenaltyWeight ?? 0.22);

        const scored = reels.map((reel) => {
            const cat = String(reel.category || 'general').toLowerCase();
            const base = Number(reel.exploration_score ?? reel.base_score ?? 1.0);
            const sigBoost = personalized ? 1.0 + Math.min(0.45, (Number(signals[cat] || 0)) / 60) : 1.0;

            const views = Math.max(1, Number(reel.view_count) || 1);
            const likes = Number(reel.spark_count || reel.like_count || 0);
            const shares = Number(reel.share_count || 0);
            const qualitySignal = clamp((likes * 2 + shares * 4) / (views * 1.2), 0.1, 0.95);

            const predictedCompleteProb = clamp(userCompletePrior * 0.55 + qualitySignal * 0.45, 0.05, 0.97);
            const sicScore = Number((base * sigBoost * (0.65 + 0.35 * predictedCompleteProb)).toFixed(4));

            return {
                ...reel,
                _sic: {
                    score: sicScore,
                    predictedCompleteProb: Number(predictedCompleteProb.toFixed(4)),
                    mediaQuality: policy.mediaQuality,
                    allowVideoPreload: policy.allowVideoPreload,
                },
            };
        });

        scored.sort((a, b) => b._sic.score - a._sic.score);

        // Enforce creator diversity spacing
        const creatorHits = new Map();
        const diversified = scored.map((r) => {
            const cid = r.user_id || 'anon';
            const n = creatorHits.get(cid) || 0;
            creatorHits.set(cid, n + 1);
            const factor = Math.max(0.4, 1 - n * diversityPenaltyWeight);
            return {
                ...r,
                _sic: {
                    ...r._sic,
                    score: Number((r._sic.score * factor).toFixed(4)),
                },
            };
        });

        diversified.sort((a, b) => b._sic.score - a._sic.score);

        if (logTopPredictions) {
            const topN = Math.min(3, diversified.length);
            for (let i = 0; i < topN; i++) {
                const item = diversified[i];
                item._sic.predictionId = predictionEval.logPrediction({
                    domain: 'reels',
                    userIntelligenceId: userProfile.userIntelligenceId || null,
                    targetRef: item.moment_id || null,
                    predictedProb: item._sic.predictedCompleteProb,
                    confidence: userProfile.predictions?.confidence || 0.15,
                    deviceClass: deviceContext.perfClass || 'unknown',
                    networkType: deviceContext.networkTransport || 'unknown',
                    experimentVariant,
                    context: { category: item.category || 'general', rank: i },
                });
            }
        }

        return diversified;
    }
}

module.exports = new ReelIntelligenceEngine();
module.exports.ReelIntelligenceEngine = ReelIntelligenceEngine;
