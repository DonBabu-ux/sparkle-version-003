import { LocalNotifications } from '@capacitor/local-notifications';
import { localMediaPool, type MomentMediaCategory } from './LocalMediaPool';
import { smartMediaComposer } from './SmartMediaComposer';
import { wakePredictionService } from './WakePredictionService';
import { localMomentsBridge } from './LocalMomentsBridge';
import { interactionTracker } from '../intelligence/InteractionTracker';
import { sicClient } from '../intelligence/SicClient';
import { sparkleNotificationSoundManager } from '../SparkleNotificationSoundManager';
import { centralNotificationPolicy } from './CentralNotificationPolicy';
import { logger } from '../../utils/logger';
import type { SmartReminderSettings } from '../../types/smartReminders';

export const LOCAL_MOMENT_BASE_ID = 700_700;

interface MomentSeedItem {
  idOffset: number;
  category: MomentMediaCategory;
  title: string;
  body: string;
  subline: string;
  deepLink: string;
  window: 'morning' | 'afternoon' | 'evening';
}

const LOCAL_MOMENT_LIBRARY: MomentSeedItem[] = [
  {
    idOffset: 1,
    category: 'morning_greetings',
    title: 'Good morning on Sparkle',
    body: 'A fresh day is starting — see what your campus circle is up to.',
    subline: 'Your daily Sparkle check-in',
    deepLink: '/dashboard',
    window: 'morning',
  },
  {
    idOffset: 2,
    category: 'motivation',
    title: 'Keep your momentum going',
    body: 'Small steps today build something big tomorrow.',
    subline: 'Sparkle Daily Motivation',
    deepLink: '/dashboard',
    window: 'morning',
  },
  {
    idOffset: 3,
    category: 'afternoon_engagement',
    title: 'Midday campus pulse',
    body: 'Take a quick break and catch new Moments & Stories.',
    subline: 'Curated locally for you',
    deepLink: '/moments',
    window: 'afternoon',
  },
  {
    idOffset: 4,
    category: 'evening_reflections',
    title: 'Evening reflection',
    body: 'How did your day go? Share a quiet thought or Story tonight.',
    subline: 'Sparkle Evening Reflection',
    deepLink: '/afterglow/create',
    window: 'evening',
  },
  {
    idOffset: 5,
    category: 'interactive_challenges',
    title: 'Daily Sparkle Prompt',
    body: 'What is one win or lesson you had this week?',
    subline: 'Tap to answer or post a Story',
    deepLink: '/afterglow/create',
    window: 'evening',
  },
];

function isInQuietHours(hour: number, minute: number, q: SmartReminderSettings['quietHours']): boolean {
  if (!q.enabled) return false;
  const [sh, sm] = q.start.split(':').map(Number);
  const [eh, em] = q.end.split(':').map(Number);
  const nowMin = hour * 60 + minute;
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (startMin <= endMin) return nowMin >= startMin && nowMin < endMin;
  return nowMin >= startMin || nowMin < endMin;
}

/**
 * LocalMomentsScheduler — extends SmartReminderService with offline-capable
 * rich media card scheduling, probabilistic wake-window alignment, and SIC feedback.
 */
class LocalMomentsSchedulerService {
  private scheduledIds = new Set<number>();

  public async reconcileFeedback(): Promise<void> {
    const events = await localMomentsBridge.consumeFeedbackEvents();
    for (const ev of events) {
      if (ev.type === 'device_unlock') {
        wakePredictionService.recordUnlockTimestamp(ev.timestamp);
        continue;
      }
      if (ev.type === 'opened' || ev.type === 'action_selected') {
        interactionTracker.trackNotificationOutcome(
          'notif_opened',
          ev.detail || 'local_moments'
        );
        void sicClient.reportOutcome({
          domain: 'notifications',
          targetRef: ev.detail || 'local_moments',
          outcome: true,
          outcomeType: ev.type,
        });
      } else if (ev.type === 'dismissed') {
        interactionTracker.trackNotificationOutcome(
          'notif_dismissed',
          'local_moments'
        );
      }
    }
  }

  public async scheduleNextRichMoment(settings: SmartReminderSettings): Promise<boolean> {
    if (!settings.enabled || !settings.categories.greetings) {
      await this.cancelAll();
      return false;
    }

    await this.reconcileFeedback();

    const wake = wakePredictionService.estimateWakeWindows();
    const now = new Date();
    const currentHour = now.getHours();

    // Pick next upcoming window from wake prediction
    let targetItem = LOCAL_MOMENT_LIBRARY[0];
    let targetHour = wake.morningHour;
    if (currentHour < wake.morningHour) {
      targetItem = LOCAL_MOMENT_LIBRARY[0];
      targetHour = wake.morningHour;
    } else if (currentHour < wake.afternoonHour) {
      targetItem = LOCAL_MOMENT_LIBRARY[2];
      targetHour = wake.afternoonHour;
    } else if (currentHour < wake.eveningHour) {
      targetItem = LOCAL_MOMENT_LIBRARY[3];
      targetHour = wake.eveningHour;
    } else {
      targetItem = LOCAL_MOMENT_LIBRARY[1];
      targetHour = wake.morningHour;
    }

    const triggerDate = new Date(now);
    triggerDate.setHours(targetHour, 15, 0, 0);
    if (triggerDate.getTime() <= now.getTime() + 60_000) {
      triggerDate.setDate(triggerDate.getDate() + 1);
    }

    if (isInQuietHours(triggerDate.getHours(), triggerDate.getMinutes(), settings.quietHours)) {
      const [eh, em] = settings.quietHours.end.split(':').map(Number);
      triggerDate.setHours(eh, em + 5, 0, 0);
      if (triggerDate.getTime() <= now.getTime()) triggerDate.setDate(triggerDate.getDate() + 1);
    }

    const id = LOCAL_MOMENT_BASE_ID + targetItem.idOffset;
    if (this.scheduledIds.has(id)) {
      return false; // Duplicate schedule prevention
    }

    const momentKey = `local_moment_${targetItem.category}_${targetItem.idOffset}`;
    const policy = centralNotificationPolicy.evaluate({
      key: momentKey,
      domain: 'greetings',
      templateId: momentKey,
      targetTimeMs: triggerDate.getTime(),
      nowMs: now.getTime(),
    });
    if (!policy.allowed) {
      return false;
    }

    const useRichMedia = settings.richMediaEnabled !== false;
    const cachedMedia = useRichMedia
      ? await localMediaPool.prepareTypographyCard({
          id: `moment_card_${targetItem.category}_${targetItem.idOffset}`,
          category: targetItem.category,
          headline: targetItem.title,
          subline: targetItem.subline,
        }).catch(() => null)
      : null;

    const composed = smartMediaComposer.compose({
      id,
      category: targetItem.category,
      title: targetItem.title,
      body: targetItem.body,
      deepLink: targetItem.deepLink,
      cachedMedia,
      lockScreenPrivate: settings.lockScreenPreviews === false ? true : false,
    });

    const expiresAtMs = triggerDate.getTime() + 18 * 3600 * 1000;
    const soundCfg = await sparkleNotificationSoundManager.resolveNotificationSound({
      baseChannelId: 'reminders',
      preferredCustomSound: 'notification',
    });

    if (localMomentsBridge.isNativeAndroid()) {
      const ok = await localMomentsBridge.scheduleMoment({
        id: composed.id,
        title: composed.title,
        body: composed.body,
        triggerAtMs: triggerDate.getTime(),
        expiresAtMs,
        imagePath: composed.imagePath,
        deepLink: composed.deepLink,
        category: composed.category,
        channelId: soundCfg.channelId,
        soundName: soundCfg.soundName,
        useDefaultSound: soundCfg.useDefaultSound,
        soundMuted: soundCfg.soundMuted,
        lockScreenPrivate: composed.lockScreenPrivate,
        actions: composed.actions,
      });
      if (ok) {
        this.scheduledIds.add(id);
        centralNotificationPolicy.recordScheduled({
          key: momentKey,
          domain: 'greetings',
          templateId: momentKey,
          scheduledFor: triggerDate.getTime(),
          expiresAt: expiresAtMs,
        });
        return true;
      }
    }

    // Fallback: Capacitor LocalNotifications (text + deep link) when not on native Android
    try {
      await LocalNotifications.schedule({
        notifications: [
          {
            id: composed.id,
            title: composed.title,
            body: composed.body,
            channelId: soundCfg.channelId,
            ...(soundCfg.soundName ? { sound: soundCfg.soundName } : {}),
            schedule: { at: triggerDate },
            extra: {
              category: composed.category,
              deepLink: composed.deepLink,
              format: composed.format,
              soundMode: soundCfg.mode,
              expiresAtMs,
            },
          },
        ],
      });
      this.scheduledIds.add(id);
      centralNotificationPolicy.recordScheduled({
        key: momentKey,
        domain: 'greetings',
        templateId: momentKey,
        scheduledFor: triggerDate.getTime(),
        expiresAt: expiresAtMs,
      });
      return true;
    } catch (err) {
      logger.warn('[LocalMomentsScheduler] Fallback schedule skipped:', err);
      return false;
    }
  }

  public async cancelAll(): Promise<void> {
    for (const item of LOCAL_MOMENT_LIBRARY) {
      const id = LOCAL_MOMENT_BASE_ID + item.idOffset;
      await localMomentsBridge.cancelMoment(id);
    }
    this.scheduledIds.clear();
  }
}

export const localMomentsScheduler = new LocalMomentsSchedulerService();
