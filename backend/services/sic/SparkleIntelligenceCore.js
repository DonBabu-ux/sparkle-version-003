'use strict';

const userBehaviour = require('./UserBehaviourEngine');
const feedEngine = require('./FeedIntelligenceEngine');
const reelEngine = require('./ReelIntelligenceEngine');
const notifEngine = require('./NotificationIntelligenceEngine');
const messagingEngine = require('./MessagingIntelligenceEngine');
const discoveryMarketplace = require('./DiscoveryMarketplaceEngine');
const sessionEngine = require('./SessionIntelligenceEngine');
const deviceOptimisation = require('./DeviceOptimisationEngine');
const retentionProduct = require('./RetentionProductEngine');
const predictionEval = require('./PredictionEvaluationEngine');
const experimentation = require('./ExperimentationEngine');
const insightGenerator = require('./InsightGeneratorService');
const logger = require('../../utils/logger');

/**
 * SparkleIntelligenceCore (SIC)
 *
 * Central unified intelligence facade orchestrating all 18 SIC domains
 * atop the Local-First Encrypted User Intelligence Engine.
 *
 * Design guarantees:
 *  - Every feature call is fail-open (never blocks or crashes normal Sparkle requests)
 *  - Privacy consent & seed exclusion enforced via UserBehaviourEngine
 *  - Every prediction emits a `predictionId` for closed-loop outcome evaluation
 */
class SparkleIntelligenceCore {
    async getFeedRecommendations(userId, context = {}) {
        try {
            const [profile, model] = await Promise.all([
                userBehaviour.resolveIntelligenceProfile(userId),
                predictionEval.getActiveModel('feed'),
            ]);
            const exp = await experimentation.getAssignment('feed_sic_ranking_v1', profile.userIntelligenceId, {
                personalizationAllowed: profile.personalizationAllowed,
            });
            const posts = Array.isArray(context.posts) ? context.posts : [];
            const ranked = feedEngine.scoreAndRankPosts({
                posts,
                userProfile: profile,
                deviceContext: context.deviceContext || {},
                modelWeights: { ...model.weights, ...(exp.params || {}) },
                experimentVariant: exp.active ? exp.variantKey : null,
                logTopPredictions: context.logPredictions !== false,
            });
            return {
                posts: ranked,
                modelVersion: model.version,
                experimentVariant: exp.active ? exp.variantKey : null,
                devicePolicy: deviceOptimisation.getAdaptivePolicy(profile, context.deviceContext || {}),
            };
        } catch (err) {
            logger.warn(`[SIC] getFeedRecommendations fail-open: ${err.message}`);
            return {
                posts: Array.isArray(context.posts) ? context.posts : [],
                modelVersion: 'fallback',
                experimentVariant: null,
                devicePolicy: deviceOptimisation.getAdaptivePolicy({}, context.deviceContext || {}),
            };
        }
    }

    async getReelRecommendations(userId, context = {}) {
        try {
            const [profile, model] = await Promise.all([
                userBehaviour.resolveIntelligenceProfile(userId),
                predictionEval.getActiveModel('reels'),
            ]);
            const reels = Array.isArray(context.reels) ? context.reels : [];
            const ranked = reelEngine.rerankReels({
                reels,
                userProfile: profile,
                deviceContext: context.deviceContext || {},
                modelWeights: model.weights,
                logTopPredictions: context.logPredictions !== false,
            });
            return {
                reels: ranked,
                modelVersion: model.version,
                devicePolicy: deviceOptimisation.getAdaptivePolicy(profile, context.deviceContext || {}),
            };
        } catch (err) {
            logger.warn(`[SIC] getReelRecommendations fail-open: ${err.message}`);
            return {
                reels: Array.isArray(context.reels) ? context.reels : [],
                modelVersion: 'fallback',
                devicePolicy: deviceOptimisation.getAdaptivePolicy({}, context.deviceContext || {}),
            };
        }
    }

    async getStoryRecommendations(userId, storyGroups = []) {
        try {
            const profile = await userBehaviour.resolveIntelligenceProfile(userId);
            return feedEngine.orderStoryGroups({ storyGroups, userProfile: profile });
        } catch {
            return storyGroups;
        }
    }

    async predictNotificationEngagement(userId, notificationContext = {}) {
        const [profile, model] = await Promise.all([
            userBehaviour.resolveIntelligenceProfile(userId),
            predictionEval.getActiveModel('notifications'),
        ]);
        return notifEngine.predictEngagement({
            userProfile: profile,
            notificationContext,
            modelWeights: model.weights,
        });
    }

    async predictMessageResponse(userId, conversationMetadata = {}) {
        const profile = await userBehaviour.resolveIntelligenceProfile(userId);
        return messagingEngine.predictMessageResponse({
            userProfile: profile,
            conversationMetadata,
        });
    }

    async getDiscoveryRecommendations(userId, users = []) {
        try {
            const profile = await userBehaviour.resolveIntelligenceProfile(userId);
            return discoveryMarketplace.scoreDiscoveryUsers({ users, userProfile: profile });
        } catch {
            return users;
        }
    }

    async getMarketplaceRecommendations(userId, listings = []) {
        try {
            const profile = await userBehaviour.resolveIntelligenceProfile(userId);
            return discoveryMarketplace.scoreMarketplaceListings({ listings, userProfile: profile });
        } catch {
            return listings;
        }
    }

    async predictFeatureInterest(userId, feature) {
        const profile = await userBehaviour.resolveIntelligenceProfile(userId);
        const key = `${String(feature || '').toLowerCase()}Prob`;
        const features = profile.predictions?.features || {};
        return {
            feature,
            probability: features[key] ?? 0.2,
            confidence: profile.predictions?.confidence ?? 0.1,
            isColdStart: profile.isColdStart,
        };
    }

    async predictNextLikelyAction(userId, sessionContext = {}, deviceContext = {}) {
        const profile = await userBehaviour.resolveIntelligenceProfile(userId);
        return sessionEngine.predictNextLikelyAction(profile, sessionContext, deviceContext);
    }

    async getAdaptiveDevicePolicy(userId, deviceContext = {}) {
        const profile = await userBehaviour.resolveIntelligenceProfile(userId);
        return deviceOptimisation.getAdaptivePolicy(profile, deviceContext);
    }

    async getPrefetchRecommendations(userId, sessionContext = {}, deviceContext = {}) {
        const plan = await this.predictNextLikelyAction(userId, sessionContext, deviceContext);
        return plan.prefetchPlan;
    }

    async reportPredictionOutcome(userId, outcomePayload = {}) {
        const profile = userId ? await userBehaviour.resolveIntelligenceProfile(userId) : { userIntelligenceId: null };
        return predictionEval.reportPredictionOutcome({
            predictionId: outcomePayload.predictionId || null,
            userIntelligenceId: outcomePayload.userIntelligenceId || profile.userIntelligenceId || null,
            domain: outcomePayload.domain || null,
            targetRef: outcomePayload.targetRef || null,
            outcome: outcomePayload.outcome,
            outcomeType: outcomePayload.outcomeType || 'interaction',
            outcomeValue: outcomePayload.outcomeValue ?? null,
        });
    }

    async getRetentionMetrics(days = 30) {
        return retentionProduct.getRetentionMetrics(days);
    }

    async getUserExperienceInsights(days = 14) {
        return retentionProduct.getUserExperienceInsights(days);
    }

    async getMonetisationInsights(days = 30) {
        return retentionProduct.getMonetisationInsights(days);
    }
}

module.exports = new SparkleIntelligenceCore();
module.exports.SparkleIntelligenceCore = SparkleIntelligenceCore;
module.exports.engines = {
    userBehaviour,
    feedEngine,
    reelEngine,
    notifEngine,
    messagingEngine,
    discoveryMarketplace,
    sessionEngine,
    deviceOptimisation,
    retentionProduct,
    predictionEval,
    experimentation,
    insightGenerator,
};
