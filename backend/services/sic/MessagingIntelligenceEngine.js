'use strict';

const predictionEval = require('./PredictionEvaluationEngine');
const { clamp } = require('./math');

/**
 * MessagingIntelligenceEngine
 *
 * STRICT PRIVACY GUARANTEE:
 *  Operates EXCLUSIVELY on conversation metadata (response cadence, unread age,
 *  hour of day, device availability). NEVER reads, parses, or stores message bodies.
 */
class MessagingIntelligenceEngine {
    predictMessageResponse({ userProfile = {}, conversationMetadata = {} }) {
        const msgPreds = userProfile.predictions?.messages || {};
        const baseReply = clamp(msgPreds.replyProb ?? 0.65, 0.05, 0.98);
        const notifOpen = clamp(msgPreds.notificationOpenProb ?? 0.55, 0.05, 0.98);
        const revisitProb = clamp(msgPreds.revisitConversationProb ?? 0.4, 0.05, 0.95);

        const unreadCount = Math.max(0, Number(conversationMetadata.unreadCount) || 0);
        const ageHours = Math.max(0, Number(conversationMetadata.oldestUnreadAgeHours) || 0);

        // Fresh messages have higher reply likelihood; very stale (>48h) gently decay
        const recencyFactor = ageHours <= 2 ? 1.1 : ageHours <= 12 ? 1.0 : ageHours <= 48 ? 0.88 : 0.72;
        const replyProb = clamp(baseReply * recencyFactor, 0.05, 0.98);

        // Suggest when a gentle consolidated reminder is appropriate (never spam)
        const optimalReminderDelayHours = unreadCount >= 3 ? 6 : 12;

        const predictionId = predictionEval.logPrediction({
            domain: 'messaging',
            userIntelligenceId: userProfile.userIntelligenceId || null,
            targetRef: conversationMetadata.conversationRef || 'meta',
            predictedProb: replyProb,
            confidence: userProfile.predictions?.confidence || 0.15,
            context: {
                unreadBucket: unreadCount === 0 ? '0' : unreadCount <= 2 ? '1-2' : '3+',
                ageBucket: ageHours <= 2 ? 'fresh' : ageHours <= 12 ? 'medium' : 'stale',
            },
        });

        return {
            predictionId,
            replyProb: Number(replyProb.toFixed(4)),
            notificationOpenProb: Number(notifOpen.toFixed(4)),
            revisitConversationProb: Number(revisitProb.toFixed(4)),
            optimalReminderDelayHours,
            shouldPrepareMetadataPrefetch: replyProb >= 0.45 && unreadCount > 0,
        };
    }
}

module.exports = new MessagingIntelligenceEngine();
module.exports.MessagingIntelligenceEngine = MessagingIntelligenceEngine;
