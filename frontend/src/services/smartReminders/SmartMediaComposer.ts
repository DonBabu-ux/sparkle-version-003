import { deviceContextService } from '../intelligence/DeviceContextService';
import type { MomentMediaCategory, CachedMomentMedia } from './LocalMediaPool';
import type { LocalMomentAction } from './LocalMomentsBridge';

export type NotificationPresentationFormat =
  | 'big_picture'
  | 'typography_card'
  | 'compact_text'
  | 'interactive_actions'
  | 'in_app_audio';

export interface ComposedMomentPackage {
  id: number;
  category: MomentMediaCategory;
  format: NotificationPresentationFormat;
  title: string;
  body: string;
  imagePath?: string;
  deepLink: string;
  lockScreenPrivate: boolean;
  actions: LocalMomentAction[];
}

/**
 * SmartMediaComposer — selects the optimal native notification presentation
 * based on category, cached local asset availability, battery/network context,
 * and privacy rules. Never attempts unsupported animated notifications or auto-plays audio.
 */
class SmartMediaComposerService {
  public compose(params: {
    id: number;
    category: MomentMediaCategory;
    title: string;
    body: string;
    deepLink: string;
    cachedMedia?: CachedMomentMedia | null;
    lockScreenPrivate?: boolean;
    preferAudioExperience?: boolean;
  }): ComposedMomentPackage {
    const snap = deviceContextService.getSnapshot();
    const lowBattery =
      typeof snap.batteryLevel === 'number' && snap.batteryLevel >= 0 && snap.batteryLevel <= 15 && !snap.isCharging;

    let format: NotificationPresentationFormat = 'compact_text';
    let imagePath: string | undefined;

    if (params.preferAudioExperience) {
      format = 'in_app_audio';
    } else if (!lowBattery && params.cachedMedia?.localPath) {
      format = params.category === 'personal_milestones' || params.category === 'seasonal_occasions'
        ? 'big_picture'
        : 'typography_card';
      imagePath = params.cachedMedia.localPath;
    } else if (params.category === 'interactive_challenges') {
      format = 'interactive_actions';
    }

    const actions: LocalMomentAction[] = [{ id: 'open', title: 'Open Sparkle', route: params.deepLink }];
    if (params.category === 'interactive_challenges') {
      actions.push({ id: 'answer', title: 'Answer Prompt', route: params.deepLink });
    } else if (params.category === 'personal_milestones') {
      actions.push({ id: 'milestone', title: 'View Milestone', route: '/profile' });
    } else if (format === 'in_app_audio') {
      actions.push({ id: 'listen', title: 'Open Audio', route: params.deepLink });
    }

    return {
      id: params.id,
      category: params.category,
      format,
      title: params.title,
      body: params.body,
      imagePath,
      deepLink: params.deepLink,
      lockScreenPrivate: params.lockScreenPrivate !== false,
      actions: actions.slice(0, 2),
    };
  }
}

export const smartMediaComposer = new SmartMediaComposerService();
