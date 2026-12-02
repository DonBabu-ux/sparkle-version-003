import { activityTracker } from './ActivityTracker';
import { backgroundSyncManager } from './BackgroundSyncManager';
import { deviceContextService, networkIntelligenceService } from './DeviceContextService';
import { identityManager } from './IdentityManager';
import { localEncryptionService } from './LocalEncryptionService';
import { localBehaviourEngine } from './LocalBehaviourEngine';
import { predictiveBehaviourEngine } from './PredictiveBehaviourEngine';
import { adaptiveExperienceEngine } from './AdaptiveExperienceEngine';
import { notificationIntelligenceEngine } from './NotificationIntelligenceEngine';
import { navigationIntelligenceService } from './NavigationIntelligenceService';
import { interactionTracker } from './InteractionTracker';
import { appLifecycleTracker } from './AppLifecycleTracker';
import { optionalUsageAwarenessService } from './OptionalUsageAwarenessService';
import { secureEventQueue } from './SecureEventQueue';
import { sicClient } from './SicClient';

export {
  activityTracker,
  appLifecycleTracker,
  navigationIntelligenceService,
  interactionTracker,
  deviceContextService,
  networkIntelligenceService,
  optionalUsageAwarenessService,
  localBehaviourEngine,
  predictiveBehaviourEngine,
  adaptiveExperienceEngine,
  notificationIntelligenceEngine,
  localEncryptionService,
  secureEventQueue,
  backgroundSyncManager,
  identityManager,
  sicClient,
};

export async function initIntelligenceSystem(userId?: string | null): Promise<void> {
  backgroundSyncManager.init();
  await activityTracker.init({
    userId,
    onBackgroundSync: () => {
      void backgroundSyncManager.maybeSyncOpportunistically();
    },
    onForegroundResume: () => {
      void secureEventQueue.enforceRetentionAndBounds();
    },
  });
}
