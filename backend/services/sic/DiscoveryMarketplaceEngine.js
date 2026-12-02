'use strict';

const predictionEval = require('./PredictionEvaluationEngine');
const { clamp } = require('./math');

/**
 * DiscoveryIntelligenceEngine + MarketplaceIntelligenceEngine
 *
 * Ranks Discovery creators/posts (`/connect`) and Marketplace listings
 * using shared behavioural signals + cold-start-safe priors + diversity guardrails.
 */
class DiscoveryMarketplaceEngine {
    scoreDiscoveryUsers({ users = [], userProfile = {}, logTopPredictions = true }) {
        if (!Array.isArray(users) || users.length === 0) return [];
        const baseDiscoveryProb = clamp(userProfile.predictions?.features?.discoveryProb ?? 0.2, 0.05, 0.95);
        const userCampus = String(userProfile.campus || '').toLowerCase();
        const userMajor = String(userProfile.major || '').toLowerCase();
        const personalized = Boolean(userProfile.personalizationAllowed);

        const ranked = users
            .map((u) => {
                const sameCampus = personalized && userCampus && String(u.campus || '').toLowerCase() === userCampus ? 1.25 : 1.0;
                const sameMajor = personalized && userMajor && String(u.major || '').toLowerCase() === userMajor ? 1.2 : 1.0;
                const rep = clamp(Number(u.creator_reputation || 0.5), 0.1, 2.0);
                const mutuals = Math.min(1.5, 1 + (Number(u.mutual_followers || 0) * 0.08));
                const prob = clamp(baseDiscoveryProb * sameCampus * sameMajor * mutuals * (0.7 + 0.3 * Math.min(1, rep)), 0.05, 0.95);

                return {
                    ...u,
                    _sicScore: Number(prob.toFixed(4)),
                    _predictedFollowProb: Number(prob.toFixed(4)),
                };
            })
            .sort((a, b) => b._sicScore - a._sicScore);

        if (logTopPredictions && ranked[0]?.user_id) {
            ranked[0]._predictionId = predictionEval.logPrediction({
                domain: 'discovery',
                userIntelligenceId: userProfile.userIntelligenceId || null,
                targetRef: ranked[0].user_id,
                predictedProb: ranked[0]._predictedFollowProb,
                confidence: userProfile.predictions?.confidence || 0.15,
            });
        }
        return ranked;
    }

    scoreMarketplaceListings({ listings = [], userProfile = {}, logTopPredictions = true }) {
        if (!Array.isArray(listings) || listings.length === 0) return [];
        const baseMktProb = clamp(userProfile.predictions?.features?.marketplaceProb ?? 0.12, 0.04, 0.92);
        const personalized = Boolean(userProfile.personalizationAllowed);
        const userCampus = String(userProfile.campus || '').toLowerCase();
        const signals = userProfile.categorySignals || {};

        const scored = listings.map((item) => {
            const cat = String(item.category || '').toLowerCase();
            const baseScore = Number(item.recommendation_score || 1);
            const campusMatch = personalized && userCampus && String(item.campus || '').toLowerCase() === userCampus ? 1.25 : 1.0;
            const catSignal = personalized && signals[cat] ? 1 + Math.min(0.5, signals[cat] / 40) : 1.0;

            const prob = clamp(baseMktProb * campusMatch * catSignal * (0.6 + Math.min(0.6, baseScore / 20)), 0.04, 0.95);
            return {
                ...item,
                _sicScore: Number((baseScore * campusMatch * catSignal * (0.6 + 0.4 * prob)).toFixed(4)),
                _predictedContactProb: Number(prob.toFixed(4)),
            };
        });

        scored.sort((a, b) => b._sicScore - a._sicScore);

        // Category diversity penalty so one listing category doesn't crowd the whole shelf
        const catCounts = new Map();
        const diversified = scored
            .map((item) => {
                const cat = String(item.category || 'other').toLowerCase();
                const seen = catCounts.get(cat) || 0;
                catCounts.set(cat, seen + 1);
                const pen = Math.max(0.5, 1 - seen * 0.15);
                return { ...item, _sicScore: Number((item._sicScore * pen).toFixed(4)) };
            })
            .sort((a, b) => b._sicScore - a._sicScore);

        if (logTopPredictions && diversified[0]?.listing_id) {
            diversified[0]._predictionId = predictionEval.logPrediction({
                domain: 'marketplace',
                userIntelligenceId: userProfile.userIntelligenceId || null,
                targetRef: diversified[0].listing_id,
                predictedProb: diversified[0]._predictedContactProb,
                confidence: userProfile.predictions?.confidence || 0.15,
            });
        }
        return diversified;
    }
}

module.exports = new DiscoveryMarketplaceEngine();
module.exports.DiscoveryMarketplaceEngine = DiscoveryMarketplaceEngine;
