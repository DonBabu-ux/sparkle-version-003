import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import { logger } from '../utils/logger';
import { sparkleNotificationSoundManager } from './SparkleNotificationSoundManager';

export interface SparkleChannel {
  id: string;
  name: string;
  importance: 1 | 2 | 3 | 4 | 5;
  sound?: string;
}

// Distinct Android notification channels with per-category sounds
// (sound files live in android/app/src/main/res/raw/*.mp3).
//
// Channel migration (v7):
//  - Android caches channel sound/importance per channel ID for the lifetime of
//    the install. Previously `messages` used `receive.mp3` (the in-chat sound),
//    so existing installs kept playing the in-chat sound for all messages.
//  - Migrating to versioned IDs (`messages_v2`, `social_v2`, etc.) and adding
//    dedicated `account_security` and `announcements` channels guarantees a
//    clean channel creation on existing devices without overriding future user
//    customizations.
export const SPARKLE_CHANNELS: SparkleChannel[] = [
  { id: 'messages_v2', name: 'Messages', importance: 5, sound: 'outchat' },
  { id: 'calls', name: 'Incoming Calls', importance: 5, sound: 'hangouts_ringtone' },
  { id: 'social_v2', name: 'Social Activity', importance: 4, sound: 'follow' },
  { id: 'stories_v2', name: 'Stories', importance: 4, sound: 'story' },
  { id: 'moments_v2', name: 'Moments', importance: 4, sound: 'like' },
  { id: 'marketplace_v2', name: 'Marketplace', importance: 4, sound: 'comment' },
  { id: 'sparkle_ai_v2', name: 'Sparkle AI Assistant', importance: 4, sound: 'comment' },
  { id: 'account_security', name: 'Account & Security', importance: 5, sound: 'notification' },
  { id: 'announcements', name: 'Sparkle Announcements', importance: 3 },
  { id: 'system', name: 'System Updates', importance: 3, sound: 'notification' },
  { id: 'reminders', name: 'Smart Reminders', importance: 3, sound: 'notification' },
  { id: 'reminders_default', name: 'Smart Reminders (Device Sound)', importance: 3 },
  { id: 'reminders_silent', name: 'Smart Reminders (Silent)', importance: 2 },
  { id: 'engagement', name: 'Sparkle Presence & Highlights', importance: 3, sound: 'notification' },
  { id: 'engagement_default', name: 'Sparkle Presence (Device Sound)', importance: 3 },
  { id: 'engagement_silent', name: 'Sparkle Presence (Silent)', importance: 2 },
];

const LEGACY_CHANNEL_IDS = [
  'messages',
  'marketplace',
  'stories',
  'moments',
  'social',
  'sparkle_ai',
];

/**
 * Bump whenever the channel list above changes (sound, importance, the set of
 * channels). On upgrade, legacy unversioned channels are removed once and new
 * versioned channels are created; existing versioned channels are NOT deleted
 * on subsequent boots so user customizations in Android Settings are preserved.
 */
const CHANNEL_SCHEMA_VERSION = 7;
const CHANNEL_VERSION_KEY = 'sparkle_channel_schema_version';

// Maps backend notification `type` (createNotification / worker / FCM data
// payload) onto one of the channels above. Unknown types land on `system`.
const CHANNEL_BY_TYPE: Record<string, string> = {
  message: 'messages_v2',
  new_message: 'messages_v2',
  chat: 'messages_v2',
  chat_message: 'messages_v2',
  group_message: 'messages_v2',
  capture_attempt: 'messages_v2',
  marketplace_contact: 'marketplace_v2',
  marketplace_seller_alert: 'marketplace_v2',
  marketplace_like: 'marketplace_v2',
  marketplace_view: 'marketplace_v2',
  marketplace_share: 'marketplace_v2',
  marketplace: 'marketplace_v2',
  listing: 'marketplace_v2',
  offer: 'marketplace_v2',
  order: 'marketplace_v2',
  sale: 'marketplace_v2',
  wishlist: 'marketplace_v2',
  story: 'stories_v2',
  story_like: 'stories_v2',
  story_share: 'stories_v2',
  story_reply: 'stories_v2',
  story_reaction: 'stories_v2',
  moment: 'moments_v2',
  moment_like: 'moments_v2',
  moment_comment: 'moments_v2',
  moment_spark: 'moments_v2',
  like: 'moments_v2',
  spark: 'moments_v2',
  spark_post: 'moments_v2',
  follow: 'social_v2',
  follower: 'social_v2',
  follow_request: 'social_v2',
  comment: 'social_v2',
  reply: 'social_v2',
  mention: 'social_v2',
  reshare: 'social_v2',
  share: 'social_v2',
  poke: 'social_v2',
  confession: 'social_v2',
  anonymous: 'social_v2',
  group: 'social_v2',
  group_invite: 'social_v2',
  request: 'social_v2',
  tag: 'social_v2',
  live_stream: 'social_v2',
  call: 'calls',
  incoming_call: 'calls',
  missed_call: 'calls',
  sparkle_ai: 'sparkle_ai_v2',
  ai: 'sparkle_ai_v2',
  assistant: 'sparkle_ai_v2',
  security: 'account_security',
  security_alert: 'account_security',
  password_changed: 'account_security',
  login_alert: 'account_security',
  verification: 'account_security',
  announcement: 'announcements',
  welcome: 'announcements',
  feature_update: 'announcements',
  BOOST_ACTIVATED: 'announcements',
  system: 'system',
  reminder: 'reminders',
  smart_reminder: 'reminders',
  smart_reminders: 'reminders',
  engagement: 'engagement',
  presence: 'engagement',
};

export function channelForType(type?: string): string {
  if (!type) return 'system';
  return CHANNEL_BY_TYPE[type] || 'system';
}

const channelPayload = async (c: SparkleChannel) => {
  let resolvedSound: string | undefined;
  if (c.sound) {
    const check = await sparkleNotificationSoundManager.validateCustomSound(c.sound);
    if (check.valid) {
      resolvedSound = c.sound;
    } else {
      logger.warn(`[Channels] Sound "${c.sound}" unavailable for ${c.id} (${check.reason}); using device default.`);
    }
  }
  return {
    id: c.id,
    name: c.name,
    description: `Sparkle ${c.name} channel`,
    importance: c.importance,
    ...(resolvedSound ? { sound: resolvedSound } : {}),
    visibility: 1 as const,
    vibration: c.importance > 2,
  };
};

/**
 * Create the Sparkle notification channels on both the local- and push-
 * notification plugins (Android O+). Channels persist system-wide once
 * created, so this only needs to run once per install — calling it on
 * every app boot is idempotent and cheap.
 *
 * Native-only: on web the plugins are no-ops and channels don't exist.
 */
export async function setupNativeNotificationChannels(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    return;
  }
  try {
    const { value } = await Preferences.get({ key: CHANNEL_VERSION_KEY });

    if (value !== String(CHANNEL_SCHEMA_VERSION)) {
      // Remove legacy unversioned channels once during migration so users do not
      // see duplicate categories in Android Settings. Do NOT delete current
      // versioned channels on subsequent runs so user preferences persist.
      for (const legacyId of LEGACY_CHANNEL_IDS) {
        await LocalNotifications.deleteChannel({ id: legacyId }).catch(() => { });
        await PushNotifications.deleteChannel({ id: legacyId }).catch(() => { });
      }
      await Preferences.set({ key: CHANNEL_VERSION_KEY, value: String(CHANNEL_SCHEMA_VERSION) });
      logger.log(`[Channels] Channel schema migrated to v${CHANNEL_SCHEMA_VERSION}.`);
    }

    for (const c of SPARKLE_CHANNELS) {
      const ch = await channelPayload(c);
      await LocalNotifications.createChannel(ch).catch((err) => {
        logger.warn(`[Channels] local createChannel(${c.id}) failed:`, err);
      });
      await PushNotifications.createChannel(ch).catch((err) => {
        logger.warn(`[Channels] push createChannel(${c.id}) failed:`, err);
      });
    }
    logger.log('[Channels] Native notification channels registered.');
  } catch (err) {
    logger.warn('[Channels] Native notification channel setup bypassed:', err);
  }
}
