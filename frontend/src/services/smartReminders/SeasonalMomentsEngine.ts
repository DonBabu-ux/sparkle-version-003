import api from '../../api/api';
import { LocalNotifications } from '@capacitor/local-notifications';
import {
  getCalendarForYear,
  getRegionalDateParts,
  type CelebrationOccasion,
  type CelebrationCategory,
} from './CelebrationCalendar';
import { localMediaPool, type MomentMediaCategory } from './LocalMediaPool';
import { smartMediaComposer } from './SmartMediaComposer';
import { localMomentsBridge } from './LocalMomentsBridge';
import { sparkleNotificationSoundManager } from '../SparkleNotificationSoundManager';
import { centralNotificationPolicy } from './CentralNotificationPolicy';
import type {
  SeasonalCelebrationSettings,
  SmartReminderSettings,
} from '../../types/smartReminders';

export const SEASONAL_NOTIF_BASE_ID = 700_800;
const STORAGE_KEY_SEASONAL_CACHE = 'sparkle_seasonal_campaigns_cache_v1';

export const DEFAULT_SEASONAL_SETTINGS: SeasonalCelebrationSettings = {
  enabled: true,
  christmas: true,
  newYear: true,
  kenyanNational: true,
  culturalMoments: true,
  religiousCelebrations: false, // Strict explicit opt-in — never inferred from name/location
  internationalCelebrations: true,
  allowMidnight: false,
  language: 'en',
  mediaMode: 'rich_images',
  lockScreenMedia: true,
  region: 'KE',
};

interface CachedRemoteCampaign {
  campaign_id: string;
  occasion_key: string;
  occasion_name: string;
  occasion_category: CelebrationCategory;
  title: string;
  body: string;
  secondary_caption?: string;
  delivery_window: 'morning' | 'afternoon' | 'evening' | 'midnight';
  target_date: string;
  expires_at?: string;
  region: string;
  language: string;
  deep_link: string;
  campaign_version: number;
  priority: number;
}

function isOccasionAllowedByPrefs(
  cat: CelebrationCategory,
  deliveryWindow: string,
  prefs: SeasonalCelebrationSettings
): boolean {
  if (!prefs.enabled) return false;
  if (deliveryWindow === 'midnight' && !prefs.allowMidnight) return false;

  switch (cat) {
    case 'christmas':
      return prefs.christmas;
    case 'new_year':
      return prefs.newYear;
    case 'national':
      return prefs.kenyanNational;
    case 'cultural':
      return prefs.culturalMoments;
    case 'religious':
      return prefs.religiousCelebrations;
    case 'international':
      return prefs.internationalCelebrations;
    case 'personal_milestone':
      return true;
    default:
      return false;
  }
}

function mapCategoryToMediaPool(cat: CelebrationCategory): MomentMediaCategory {
  if (cat === 'personal_milestone') return 'personal_milestones';
  return 'seasonal_occasions';
}

function stableHashOffset(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (h * 31 + key.charCodeAt(i)) % 95;
  }
  return h + 1;
}

/**
 * SeasonalMomentsEngine — prepares offline-ready seasonal, Kenyan national,
 * cultural, religious, and international celebration notifications on top of
 * LocalMomentsScheduler & SmartReminderService.
 */
class SeasonalMomentsEngineService {
  private scheduledVersions = new Map<string, number>();

  public async refreshRemoteCampaigns(region = 'KE', language = 'en'): Promise<CachedRemoteCampaign[]> {
    try {
      const { data } = await api.get<{ success: boolean; campaigns: CachedRemoteCampaign[] }>(
        `/intelligence/sic/seasonal-campaigns?region=${encodeURIComponent(region)}&lang=${encodeURIComponent(language)}`
      );
      if (Array.isArray(data?.campaigns)) {
        try {
          localStorage.setItem(STORAGE_KEY_SEASONAL_CACHE, JSON.stringify(data.campaigns));
        } catch {
          // ignore
        }
        return data.campaigns;
      }
    } catch {
      // Offline: return cached campaigns
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY_SEASONAL_CACHE);
      return raw ? (JSON.parse(raw) as CachedRemoteCampaign[]) : [];
    } catch {
      return [];
    }
  }

  public getEligibleUpcomingPackages(
    settings: SmartReminderSettings,
    now = new Date(),
    remoteCampaigns: CachedRemoteCampaign[] = []
  ): Array<{
    id: number;
    occasionKey: string;
    category: CelebrationCategory;
    title: string;
    body: string;
    subline: string;
    triggerAt: Date;
    expiresAt: Date;
    deepLink: string;
    version: number;
    priority: number;
  }> {
    const seasonal: SeasonalCelebrationSettings = {
      ...DEFAULT_SEASONAL_SETTINGS,
      ...(settings.seasonal || {}),
    };
    if (!settings.enabled || !seasonal.enabled) return [];

    const tz = seasonal.region === 'KE' ? 'Africa/Nairobi' : Intl.DateTimeFormat().resolvedOptions().timeZone;
    const today = getRegionalDateParts(now, tz);
    const lookaheadMs = 14 * 86400 * 1000;
    const out: Array<{
      id: number;
      occasionKey: string;
      category: CelebrationCategory;
      title: string;
      body: string;
      subline: string;
      triggerAt: Date;
      expiresAt: Date;
      deepLink: string;
      version: number;
      priority: number;
    }> = [];

    const seenKeys = new Set<string>();

    // 1. Prefer admin-managed remote campaigns (supports dynamic lunar/official updates)
    for (const c of remoteCampaigns) {
      if (!c.target_date) continue;
      if (!isOccasionAllowedByPrefs(c.occasion_category, c.delivery_window, seasonal)) continue;
      const triggerAt = this.resolveWindowDate(c.target_date, c.delivery_window);
      const expiresAt = c.expires_at ? new Date(c.expires_at) : new Date(triggerAt.getTime() + 18 * 3600 * 1000);
      if (expiresAt.getTime() <= now.getTime()) continue;
      if (triggerAt.getTime() - now.getTime() > lookaheadMs) continue;

      seenKeys.add(`${c.occasion_key}:${c.target_date}`);
      out.push({
        id: SEASONAL_NOTIF_BASE_ID + stableHashOffset(c.campaign_id),
        occasionKey: c.occasion_key,
        category: c.occasion_category,
        title: c.title,
        body: c.body,
        subline: c.secondary_caption || c.occasion_name,
        triggerAt,
        expiresAt,
        deepLink: c.deep_link || '/dashboard',
        version: c.campaign_version || 1,
        priority: c.priority || 50,
      });
    }

    // 2. Fill from extensible recurring CelebrationCalendar (current year + next year for Jan 1)
    const calendar: CelebrationOccasion[] = [
      ...getCalendarForYear(today.year, seasonal.region),
      ...getCalendarForYear(today.year + 1, seasonal.region),
    ];

    for (const occ of calendar) {
      const dedupeKey = `${occ.occasionKey}:${occ.dateStr}`;
      if (seenKeys.has(dedupeKey)) continue;
      if (!isOccasionAllowedByPrefs(occ.category, occ.deliveryWindow, seasonal)) continue;

      const triggerAt = this.resolveWindowDate(occ.dateStr, occ.deliveryWindow);
      const expiresAt = new Date(triggerAt.getTime() + 18 * 3600 * 1000);
      if (expiresAt.getTime() <= now.getTime()) continue;
      if (triggerAt.getTime() - now.getTime() > lookaheadMs) continue;

      const useSw = seasonal.language === 'sw' && occ.titleSw && occ.bodySw;
      out.push({
        id: SEASONAL_NOTIF_BASE_ID + stableHashOffset(dedupeKey),
        occasionKey: occ.occasionKey,
        category: occ.category,
        title: useSw ? occ.titleSw! : occ.titleEn,
        body: useSw ? occ.bodySw! : occ.bodyEn,
        subline: occ.name,
        triggerAt,
        expiresAt,
        deepLink: occ.deepLink,
        version: 1,
        priority: occ.priority,
      });
    }

    return out.sort((a, b) => a.triggerAt.getTime() - b.triggerAt.getTime() || a.priority - b.priority);
  }

  public async scheduleUpcomingCelebrations(settings: SmartReminderSettings): Promise<number> {
    const seasonal: SeasonalCelebrationSettings = {
      ...DEFAULT_SEASONAL_SETTINGS,
      ...(settings.seasonal || {}),
    };
    if (!settings.enabled || !seasonal.enabled) {
      await this.cancelAll();
      return 0;
    }

    const remote = await this.refreshRemoteCampaigns(seasonal.region, seasonal.language);
    const packages = this.getEligibleUpcomingPackages(settings, new Date(), remote).slice(0, 3);
    let scheduledCount = 0;

    for (const pkg of packages) {
      const prevVer = this.scheduledVersions.get(pkg.occasionKey);
      if (prevVer === pkg.version) continue;

      // Replace outdated campaign version if updated
      if (prevVer !== undefined && prevVer !== pkg.version) {
        await localMomentsBridge.cancelMoment(pkg.id);
      }

      const cachedMedia =
        seasonal.mediaMode === 'rich_images'
          ? await localMediaPool.prepareTypographyCard({
              id: `seasonal_${pkg.occasionKey}_v${pkg.version}`,
              category: mapCategoryToMediaPool(pkg.category),
              headline: pkg.title,
              subline: pkg.subline,
            })
          : null;

      const composed = smartMediaComposer.compose({
        id: pkg.id,
        category: mapCategoryToMediaPool(pkg.category),
        title: pkg.title,
        body: pkg.body,
        deepLink: pkg.deepLink,
        cachedMedia,
        lockScreenPrivate: !seasonal.lockScreenMedia,
      });

      const soundCfg = await sparkleNotificationSoundManager.resolveNotificationSound({
        baseChannelId: 'reminders',
        preferredCustomSound: 'notification',
      });

      if (localMomentsBridge.isNativeAndroid()) {
        const policy = centralNotificationPolicy.evaluate({
          key: `seasonal_${pkg.occasionKey}_v${pkg.version}`,
          domain: 'seasonal',
          templateId: pkg.occasionKey,
          targetTimeMs: pkg.triggerAt.getTime(),
          expiresAtMs: pkg.expiresAt.getTime(),
        });
        if (!policy.allowed) continue;

        const ok = await localMomentsBridge.scheduleMoment({
          id: composed.id,
          title: composed.title,
          body: composed.body,
          triggerAtMs: pkg.triggerAt.getTime(),
          expiresAtMs: pkg.expiresAt.getTime(),
          imagePath: seasonal.mediaMode === 'rich_images' ? composed.imagePath : undefined,
          deepLink: composed.deepLink,
          category: pkg.occasionKey,
          channelId: soundCfg.channelId,
          soundName: soundCfg.soundName,
          useDefaultSound: soundCfg.useDefaultSound,
          soundMuted: soundCfg.soundMuted,
          lockScreenPrivate: composed.lockScreenPrivate,
          actions: composed.actions,
        });
        if (ok) {
          this.scheduledVersions.set(pkg.occasionKey, pkg.version);
          centralNotificationPolicy.recordScheduled({
            key: `seasonal_${pkg.occasionKey}_v${pkg.version}`,
            domain: 'seasonal',
            templateId: pkg.occasionKey,
            scheduledFor: pkg.triggerAt.getTime(),
            expiresAt: pkg.expiresAt.getTime(),
          });
          scheduledCount++;
        }
      } else {
        try {
          await LocalNotifications.schedule({
            notifications: [
              {
                id: composed.id,
                title: composed.title,
                body: composed.body,
                channelId: soundCfg.channelId,
                ...(soundCfg.soundName ? { sound: soundCfg.soundName } : {}),
                schedule: { at: pkg.triggerAt },
                extra: {
                  occasionKey: pkg.occasionKey,
                  deepLink: composed.deepLink,
                  soundMode: soundCfg.mode,
                  expiresAtMs: pkg.expiresAt.getTime(),
                },
              },
            ],
          });
          this.scheduledVersions.set(pkg.occasionKey, pkg.version);
          scheduledCount++;
        } catch {
          // ignore
        }
      }
    }

    return scheduledCount;
  }

  public async cancelAll(): Promise<void> {
    for (let i = 1; i <= 95; i++) {
      await localMomentsBridge.cancelMoment(SEASONAL_NOTIF_BASE_ID + i);
    }
    this.scheduledVersions.clear();
  }

  private resolveWindowDate(dateStr: string, window: string): Date {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1, 8, 30, 0, 0);
    if (window === 'afternoon') dt.setHours(13, 30, 0, 0);
    else if (window === 'evening') dt.setHours(19, 30, 0, 0);
    else if (window === 'midnight') dt.setHours(23, 59, 0, 0);
    return dt;
  }
}

export const seasonalMomentsEngine = new SeasonalMomentsEngineService();
