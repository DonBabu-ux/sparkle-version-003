'use strict';

const deviceOptimisation = require('./DeviceOptimisationEngine');
const predictionEval = require('./PredictionEvaluationEngine');
const { clamp, smoothedProb } = require('./math');

const FEATURE_PREFETCH_TARGETS = {
    messages: { endpoint: '/api/messages/chats?limit=12', type: 'metadata' },
    feed: { endpoint: '/api/posts/feed?limit=10', type: 'feed' },
    reels: { endpoint: '/api/moments/stream?limit=5', type: 'reels' },
    stories: { endpoint: '/api/posts/stories', type: 'stories' },
    discovery: { endpoint: '/api/discover?page=1&pageSize=10', type: 'discovery' },
    marketplace: { endpoint: '/api/marketplace/listings/recommended?limit=8', type: 'marketplace' },
};

/**
 * SessionIntelligenceEngine + AdaptivePrefetchEngine
 *
 * Predicts the user's next likely action from session context, historical feature
 * visits, and time-of-day patterns, and returns a device-aware prefetch plan.
 */
class SessionIntelligenceEngine {
    predictNextLikelyAction(userProfile = {}, sessionContext = {}, deviceContext = {}) {
        const policy = deviceOptimisation.getAdaptivePolicy(userProfile, deviceContext);
        const topFeatures = userProfile.topFeatures || {};
        const predFeatures = userProfile.predictions?.features || {};
        const currentScreen = String(sessionContext.currentScreen || 'home').toLowerCase();

        const totalVisits = Object.values(topFeatures).reduce((s, v) => s + (Number(v) || 0), 0);

        const candidates = [
            {
                action: 'open_messages',
                feature: 'messages',
                prob: smoothedProb(
                    Number(topFeatures.messages || 0),
                    Math.max(1, totalVisits),
                    sessionContext.unreadMessagesCount > 0 ? 0.58 : 0.24,
                    4
                ),
            },
            {
                action: 'watch_reels',
                feature: 'reels',
                prob: smoothedProb(
                    Number(topFeatures.reels || 0),
                    Math.max(1, totalVisits),
                    policy.allowVideoPreload ? 0.28 : 0.14,
                    5
                ),
            },
            {
                action: 'browse_stories',
                feature: 'stories',
                prob: clamp(predFeatures.storiesProb ?? 0.25, 0.05, 0.95),
            },
            {
                action: 'explore_discovery',
                feature: 'discovery',
                prob: clamp(predFeatures.discoveryProb ?? 0.2, 0.05, 0.95),
            },
            {
                action: 'browse_marketplace',
                feature: 'marketplace',
                prob: clamp(predFeatures.marketplaceProb ?? 0.12, 0.03, 0.9),
            },
            {
                action: 'scroll_feed',
                feature: 'feed',
                prob: smoothedProb(Number(topFeatures.home || 0), Math.max(1, totalVisits), 0.45, 4),
            },
        ]
            .filter((c) => c.feature !== currentScreen)
            .sort((a, b) => b.prob - a.prob);

        const top = candidates[0] || { action: 'scroll_feed', feature: 'feed', prob: 0.45 };

        const predictionId = predictionEval.logPrediction({
            domain: 'session',
            userIntelligenceId: userProfile.userIntelligenceId || null,
            targetRef: top.feature,
            predictedProb: top.prob,
            confidence: userProfile.predictions?.confidence || 0.15,
            deviceClass: deviceContext.perfClass || 'unknown',
            networkType: deviceContext.networkTransport || 'unknown',
            context: { currentScreen },
        });

        const prefetchTargets = [];
        if (policy.allowBackgroundPrefetch) {
            for (const c of candidates.slice(0, 2)) {
                if (c.prob < 0.22) continue;
                if (c.feature === 'reels' && !policy.allowVideoPreload) continue;
                const spec = FEATURE_PREFETCH_TARGETS[c.feature];
                if (spec) {
                    prefetchTargets.push({
                        feature: c.feature,
                        probability: c.prob,
                        endpoint: spec.endpoint,
                        payloadType: spec.type,
                    });
                }
            }
        }

        return {
            predictionId,
            nextLikelyAction: top.action,
            nextLikelyFeature: top.feature,
            probability: top.prob,
            rankedCandidates: candidates.slice(0, 4),
            prefetchPlan: {
                allowPrefetch: policy.allowBackgroundPrefetch && prefetchTargets.length > 0,
                maxPrefetchItems: policy.maxPrefetchItems,
                mediaQuality: policy.mediaQuality,
                targets: prefetchTargets,
            },
            devicePolicy: policy,
        };
    }
}

module.exports = new SessionIntelligenceEngine();
module.exports.SessionIntelligenceEngine = SessionIntelligenceEngine;
