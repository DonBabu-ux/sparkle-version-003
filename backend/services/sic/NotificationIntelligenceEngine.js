'use strict';

const predictionEval = require('./PredictionEvaluationEngine');
const { clamp } = require('./math');

const CRITICAL_CATEGORIES = new Set(['security', 'call', 'direct_message', 'message']);

/**
 * Server-side NotificationIntelligenceEngine
 *
 * Evaluates notification engagement probability, optimal local hour, and
 * fatigue suppression without ever suppressing critical user/security alerts.
 */
class ServerNotificationIntelligenceEngine {
    predictEngagement({ userProfile = {}, notificationContext = {}, modelWeights = {} }) {
        const category = String(notificationContext.category || 'general').toLowerCase();
        const isCritical = CRITICAL_CATEGORIES.has(category) || notificationContext.priority === 'critical';

        const nPreds = userProfile.predictions?.notifications || {};
        const baseOpen = clamp(nPreds.openProb ?? 0.35, 0.02, 0.98);
        const within5mProb = clamp(nPreds.within5mProb ?? 0.18, 0.01, 0.95);
        const dismissProb = clamp(nPreds.dismissProb ?? 0.25, 0.01, 0.95);
        const ignoreMap = nPreds.categoryIgnoreProbs || {};
        const catIgnore = clamp(ignoreMap[category] ?? 0.4, 0.02, 0.98);

        const fatigueCutoff = Number(modelWeights.notifFatigueCutoff ?? 0.78);
        const adjustedOpenProb = clamp(baseOpen * (1 - catIgnore * 0.45), 0.02, 0.98);

        const shouldSuppressForFatigue =
            !isCritical &&
            Boolean(userProfile.autoSuppressNotifications) &&
            catIgnore >= fatigueCutoff &&
            adjustedOpenProb < 0.16;

        const predictionId = predictionEval.logPrediction({
            domain: 'notifications',
            userIntelligenceId: userProfile.userIntelligenceId || null,
            targetRef: category,
            predictedProb: adjustedOpenProb,
            confidence: userProfile.predictions?.confidence || 0.15,
            context: { category, isCritical },
        });

        return {
            predictionId,
            category,
            isCritical,
            openProb: Number(adjustedOpenProb.toFixed(4)),
            within5mProb: Number(within5mProb.toFixed(4)),
            dismissProb: Number(dismissProb.toFixed(4)),
            categoryIgnoreProb: Number(catIgnore.toFixed(4)),
            bestDeliveryHourUtc: userProfile.preferredHourUtc ?? 18,
            bestLocalHour: nPreds.bestLocalHour ?? 18,
            shouldSuppressForFatigue,
        };
    }
}

module.exports = new ServerNotificationIntelligenceEngine();
module.exports.ServerNotificationIntelligenceEngine = ServerNotificationIntelligenceEngine;
