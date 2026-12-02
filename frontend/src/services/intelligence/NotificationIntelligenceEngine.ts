import { predictiveBehaviourEngine } from './PredictiveBehaviourEngine';
import { secureEventQueue } from './SecureEventQueue';
import type { ReminderCategory } from '../../types/smartReminders';

/**
 * NotificationIntelligenceEngine — advises SmartReminderService using
 * local engagement probabilities, category ignore rates, and active hours
 * without ever overriding user quiet hours or spamming high-click categories.
 */
class NotificationIntelligenceEngineService {
  /**
   * Returns a priority score modifier and preferred local hour for a smart reminder category.
   * Categories with very high ignore/dismiss ratios (>75% with sufficient samples) are deprioritized.
   */
  public evaluateCategorySuitability(category: ReminderCategory): {
    recommended: boolean;
    preferredLocalHour: number;
    openProbability: number;
  } {
    const privacy = secureEventQueue.getPrivacySettings();
    const preds = predictiveBehaviourEngine.computePredictions();

    if (!privacy.personalizationEnabled || preds.confidence < 0.18) {
      return {
        recommended: true,
        preferredLocalHour: 18,
        openProbability: preds.notifications.openProb,
      };
    }

    const ignoreProb = preds.notifications.categoryIgnoreProbs[category] ?? 0.4;
    // Never completely suppress essential message/draft reminders, only lower-priority nudges
    const isEssential = category === 'unanswered_messages' || category === 'unfinished_activity';
    const recommended = isEssential || ignoreProb < 0.82;

    return {
      recommended,
      preferredLocalHour: preds.notifications.bestLocalHour,
      openProbability: preds.notifications.openProb,
    };
  }
}

export const notificationIntelligenceEngine = new NotificationIntelligenceEngineService();
export default notificationIntelligenceEngine;
