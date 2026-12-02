'use strict';

const deviceOptimisation = require('./DeviceOptimisationEngine');
const predictionEval = require('./PredictionEvaluationEngine');
const { clamp, timeDecay } = require('./math');

/**
 * FeedIntelligenceEngine (Home Feed + Stories)
 *
 * Applies personalised SIC scoring on top of existing Post/Story candidate pools:
 *  - Predicts open / engage probability from user profile & category signals
 *  - Adapts video-heavy posts under constrained network/battery conditions
 *  - Enforces creator + category diversity penalties so no single topic/creator dominates
 *  - Respects user opt-outs (`personalizationAllowed === false`) by falling back to non-personalized freshness + diversity
 *  - Emits `_predictionId` for top items so actual opens/likes/skips close the feedback loop
 */
class FeedIntelligenceEngine {
    scoreAndRankPosts({
        posts = [],
        userProfile = {},
        deviceContext = {},
        modelWeights = {},
        experimentVariant = null,
        logTopPredictions = true,
    }) {
        if (!Array.isArray(posts) || posts.length === 0) return [];

        const policy = deviceOptimisation.getAdaptivePolicy(userProfile, deviceContext);
        const personalized = Boolean(userProfile.personalizationAllowed);
        const postPreds = userProfile.predictions?.posts || {};
        const signals = userProfile.categorySignals || {};

        const diversityPenaltyWeight = Number(modelWeights.diversityPenaltyWeight ?? 0.22);
        const lowDataVideoPenalty = Number(modelWeights.lowDataVideoPenalty ?? 0.35);
        const freshnessLambda = Number(modelWeights.freshnessLambda ?? 0.1);

        const scored = posts.map((post) => {
            const cat = String(post.category || 'general').toLowerCase();
            const isVideo =
                post.media_type === 'video' ||
                (Array.isArray(post.media_files) && post.media_files.some((m) => m.type === 'video'));

            const baseScore = Number(post.final_score ?? post.discovery_score ?? 0.35);
            const ageHours = post.created_at
                ? Math.max(0, (Date.now() - new Date(post.created_at).getTime()) / 3600000)
                : 12;
            const freshness = timeDecay(ageHours, freshnessLambda, 0.1);

            let interestBoost = 1.0;
            if (personalized) {
                const sig = Number(signals[cat] || 0);
                interestBoost = 1.0 + Math.min(0.6, sig / 50);
                if (post.is_followed) interestBoost += 0.18;
            }

            // Network/battery adaptation: de-emphasize heavy video posts on constrained connections
            const mediaPenalty =
                isVideo && policy.preferLightweightPreviews ? 1 - lowDataVideoPenalty : 1.0;

            const engagementRate = clamp(
                ((Number(post.sparks) || 0) * 2 + (Number(post.comments) || 0) * 3 + (Number(post.shares) || 0) * 4) /
                    (Math.max(10, Number(post.views) || 10) * 1.5),
                0.05,
                0.95
            );

            const predictedOpenProb = clamp(
                (Number(postPreds.openProb) || 0.42) * 0.5 + engagementRate * 0.3 + (interestBoost - 1) * 0.4,
                0.05,
                0.97
            );

            const sicScore = Number(
                (baseScore * 0.55 + predictedOpenProb * 0.45) * interestBoost * mediaPenalty * (0.7 + 0.3 * freshness)
            );

            return {
                ...post,
                _sic: {
                    score: Number(sicScore.toFixed(4)),
                    predictedOpenProb: Number(predictedOpenProb.toFixed(4)),
                    mediaQuality: policy.mediaQuality,
                    allowAutoplay: policy.allowVideoAutoplay,
                    personalized,
                },
            };
        });

        // Sort descending before diversity re-ranking
        scored.sort((a, b) => b._sic.score - a._sic.score);

        // Diversity pass: penalize repeated creators & categories in adjacent slots
        const creatorCounts = new Map();
        const categoryCounts = new Map();
        const diversified = scored.map((item) => {
            const cId = item.user_id || 'anon';
            const cat = String(item.category || 'general').toLowerCase();
            const cSeen = creatorCounts.get(cId) || 0;
            const catSeen = categoryCounts.get(cat) || 0;
            creatorCounts.set(cId, cSeen + 1);
            categoryCounts.set(cat, catSeen + 1);

            const penalty = Math.max(0.45, 1 - cSeen * diversityPenaltyWeight - catSeen * (diversityPenaltyWeight * 0.45));
            return {
                ...item,
                _sic: {
                    ...item._sic,
                    score: Number((item._sic.score * penalty).toFixed(4)),
                },
            };
        });

        diversified.sort((a, b) => b._sic.score - a._sic.score);

        if (logTopPredictions) {
            const topN = Math.min(5, diversified.length);
            for (let i = 0; i < topN; i++) {
                const item = diversified[i];
                item._sic.predictionId = predictionEval.logPrediction({
                    domain: 'feed',
                    userIntelligenceId: userProfile.userIntelligenceId || null,
                    targetRef: item.post_id || null,
                    predictedProb: item._sic.predictedOpenProb,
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

    /**
     * Ranks story buckets by close relationship affinity & historical story completion prob.
     */
    orderStoryGroups({ storyGroups = [], userProfile = {}, logTopPredictions = true }) {
        if (!Array.isArray(storyGroups) || storyGroups.length === 0) return [];
        const storyProb = clamp(userProfile.predictions?.features?.storiesProb ?? 0.25, 0.05, 0.95);

        const ranked = storyGroups
            .map((group) => {
                const unviewedBoost = group.has_unviewed ? 1.4 : 0.85;
                const closeFriendBoost = group.is_close_friend ? 1.25 : 1.0;
                const recency = group.latest_created_at
                    ? timeDecay((Date.now() - new Date(group.latest_created_at).getTime()) / 3600000, 0.12, 0.2)
                    : 0.7;
                const score = Number((storyProb * unviewedBoost * closeFriendBoost * recency).toFixed(4));
                return {
                    ...group,
                    _sicScore: score,
                };
            })
            .sort((a, b) => b._sicScore - a._sicScore);

        if (logTopPredictions && ranked[0]?.user_id) {
            ranked[0]._predictionId = predictionEval.logPrediction({
                domain: 'stories',
                userIntelligenceId: userProfile.userIntelligenceId || null,
                targetRef: ranked[0].user_id,
                predictedProb: storyProb,
                confidence: userProfile.predictions?.confidence || 0.15,
            });
        }
        return ranked;
    }
}

module.exports = new FeedIntelligenceEngine();
module.exports.FeedIntelligenceEngine = FeedIntelligenceEngine;
