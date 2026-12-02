import { deviceContextService } from './DeviceContextService';
import { localBehaviourEngine } from './LocalBehaviourEngine';
import { predictiveBehaviourEngine } from './PredictiveBehaviourEngine';
import { secureEventQueue } from './SecureEventQueue';

export interface FeedRankingHints {
  preferredFormats: Array<'photo' | 'video' | 'reel' | 'story' | 'text' | 'marketplace'>;
  shouldDownrankSkippedMedia: boolean;
  preferLightweightPreviews: boolean;
  allowVideoAutoplay: boolean;
  mediaQuality: 'low' | 'standard' | 'high';
}

export interface PrefetchPlan {
  allowPrefetch: boolean;
  likelyNextFeatures: string[];
  allowVideoPreload: boolean;
}

/**
 * AdaptiveExperienceEngine — translates local behavioral probabilities and
 * real-time device/network context into non-disruptive UX optimizations:
 *  - Network/battery-aware prefetching & media quality adaptation
 *  - Feed format affinity ranking hints
 *  - Identifying UI friction (dismissed modals, slow screens, failed flows)
 */
class AdaptiveExperienceEngineService {
  public getFeedRankingHints(): FeedRankingHints {
    const privacy = secureEventQueue.getPrivacySettings();
    const policy = deviceContextService.getAdaptiveDataPolicy();

    if (!privacy.personalizationEnabled) {
      return {
        preferredFormats: ['photo', 'video', 'reel', 'story'],
        shouldDownrankSkippedMedia: false,
        preferLightweightPreviews: policy.preferLightweightPreviews,
        allowVideoAutoplay: policy.allowVideoPreload,
        mediaQuality: policy.preferredMediaQuality,
      };
    }

    const profile = localBehaviourEngine.getProfile();
    const sorted = (Object.entries(profile.contentFormatAffinity) as Array<
      ['photo' | 'video' | 'reel' | 'story' | 'text' | 'marketplace', number]
    >)
      .sort((a, b) => b[1] - a[1])
      .map(([fmt]) => fmt);

    return {
      preferredFormats: sorted.length ? sorted : ['photo', 'video', 'reel', 'story'],
      shouldDownrankSkippedMedia: true,
      preferLightweightPreviews: policy.preferLightweightPreviews,
      allowVideoAutoplay: policy.allowVideoPreload,
      mediaQuality: policy.preferredMediaQuality,
    };
  }

  public getPrefetchPlan(currentScreen: string): PrefetchPlan {
    const policy = deviceContextService.getAdaptiveDataPolicy();
    if (!policy.allowOptionalPrefetch) {
      return {
        allowPrefetch: false,
        likelyNextFeatures: [],
        allowVideoPreload: false,
      };
    }

    const profile = localBehaviourEngine.getProfile();
    const preds = predictiveBehaviourEngine.getLastPredictions();

    // Rank transitions from currentScreen -> target
    const transitions = Object.entries(profile.navigationTransitions)
      .filter(([key]) => key.startsWith(`${currentScreen}->`))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([key]) => key.split('->')[1]);

    if (transitions.length === 0 && preds.confidence >= 0.2) {
      const featureRanking = [
        { name: 'stories', p: preds.features.storiesProb },
        { name: 'discovery', p: preds.features.discoveryProb },
        { name: 'marketplace', p: preds.features.marketplaceProb },
        { name: 'groups', p: preds.features.groupsProb },
      ].sort((a, b) => b.p - a.p);
      transitions.push(featureRanking[0].name);
    }

    return {
      allowPrefetch: true,
      likelyNextFeatures: transitions,
      allowVideoPreload: policy.allowVideoPreload,
    };
  }

  public getUiFrictionReport() {
    const p = localBehaviourEngine.getProfile();
    return {
      abandonedWorkflows: p.abandonedWorkflows,
      frequentlyDismissedModals: p.usabilitySignals.dismissedModals,
      slowScreens: p.usabilitySignals.slowScreens,
      failedInteractions: p.usabilitySignals.failedInteractions,
    };
  }
}

export const adaptiveExperienceEngine = new AdaptiveExperienceEngineService();
export default adaptiveExperienceEngine;
