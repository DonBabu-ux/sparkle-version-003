import { Capacitor } from '@capacitor/core';
import { localMomentsBridge, type SoundResourceValidationResult } from './smartReminders/LocalMomentsBridge';
import { logger } from '../utils/logger';

export interface NotificationSoundPreferences {
  soundEnabled: boolean;
  useCustomSparkleSound: boolean;
}

export type SoundResolutionMode =
  | 'custom_sparkle'
  | 'device_default'
  | 'muted_by_user'
  | 'os_muted';

export interface ResolvedNotificationSound {
  channelId: string;
  soundName: string | undefined;
  useDefaultSound: boolean;
  soundMuted: boolean;
  mode: SoundResolutionMode;
  fallbackReason?: string;
}

export type NativeSoundValidator = (soundName: string) => Promise<SoundResourceValidationResult | null>;

const STORAGE_KEY_SOUND_PREFS = 'sparkle_notification_sound_prefs_v1';

export const DEFAULT_SOUND_PREFERENCES: NotificationSoundPreferences = {
  soundEnabled: true,
  useCustomSparkleSound: true,
};

/**
 * Verified bundled Android raw sound resources in android/app/src/main/res/raw/*.mp3
 * (referenced without extension on Android NotificationChannel / LocalNotifications).
 */
export const BUNDLED_ANDROID_RAW_SOUNDS = new Set<string>([
  'comment',
  'follow',
  'hangouts_ringingtone',
  'hangouts_ringtone',
  'like',
  'notification',
  'outchat',
  'receive',
  'ringtone',
  'send',
  'story',
]);

const VALID_RESOURCE_NAME_RE = /^[a-z0-9_]+$/;

class SparkleNotificationSoundManagerService {
  private prefs: NotificationSoundPreferences = this.loadPrefs();
  private nativeValidator: NativeSoundValidator | null = null;
  private lastResolution: ResolvedNotificationSound | null = null;

  private loadPrefs(): NotificationSoundPreferences {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_SOUND_PREFS);
      if (raw) {
        return { ...DEFAULT_SOUND_PREFERENCES, ...JSON.parse(raw) };
      }
    } catch {
      // ignore storage errors
    }
    return { ...DEFAULT_SOUND_PREFERENCES };
  }

  private persistPrefs(): void {
    try {
      localStorage.setItem(STORAGE_KEY_SOUND_PREFS, JSON.stringify(this.prefs));
    } catch {
      // ignore storage errors
    }
  }

  public getPreferences(): NotificationSoundPreferences {
    return { ...this.prefs };
  }

  public updatePreferences(patch: Partial<NotificationSoundPreferences>): NotificationSoundPreferences {
    this.prefs = { ...this.prefs, ...patch };
    this.persistPrefs();
    return this.getPreferences();
  }

  /**
   * Allows tests or native bridges to inject a custom sound resource validator.
   */
  public setNativeValidator(validator: NativeSoundValidator | null): void {
    this.nativeValidator = validator;
  }

  public getLastResolution(): ResolvedNotificationSound | null {
    return this.lastResolution;
  }

  /**
   * Validates whether a custom sound name is syntactically valid and accessible.
   */
  public async validateCustomSound(soundName?: string): Promise<{
    valid: boolean;
    reason?: string;
    nativeResult?: SoundResourceValidationResult | null;
  }> {
    if (!soundName || typeof soundName !== 'string') {
      return { valid: false, reason: 'missing_sound_name' };
    }
    const trimmed = soundName.trim();
    if (!VALID_RESOURCE_NAME_RE.test(trimmed)) {
      return { valid: false, reason: 'invalid_sound_resource_format' };
    }

    if (this.nativeValidator) {
      const nativeResult = await this.nativeValidator(trimmed);
      if (!nativeResult) {
        return { valid: false, reason: 'native_validation_unavailable', nativeResult: null };
      }
      if (!nativeResult.customAvailable) {
        return { valid: false, reason: 'native_resource_missing_or_inaccessible', nativeResult };
      }
      return { valid: true, nativeResult };
    }

    if (localMomentsBridge.isNativeAndroid()) {
      const nativeResult = await localMomentsBridge.validateSoundResource(trimmed);
      if (nativeResult && !nativeResult.customAvailable) {
        return { valid: false, reason: 'native_resource_missing_or_inaccessible', nativeResult };
      }
      if (nativeResult) {
        return { valid: true, nativeResult };
      }
    }

    if (!BUNDLED_ANDROID_RAW_SOUNDS.has(trimmed)) {
      return { valid: false, reason: 'unregistered_sound_asset' };
    }

    return { valid: true };
  }

  /**
   * Resolves the exact channel and sound configuration for a local notification.
   * Priority:
   *  1. Respect user mute & OS mute/DND/channel settings (never bypass).
   *  2. User-approved Sparkle custom notification sound (if valid & accessible).
   *  3. Device default notification sound as automatic fallback.
   */
  public async resolveNotificationSound(options: {
    baseChannelId?: string;
    preferredCustomSound?: string;
  } = {}): Promise<ResolvedNotificationSound> {
    const baseChannel = options.baseChannelId || 'reminders';
    const preferredSound = options.preferredCustomSound ?? 'notification';

    if (!this.prefs.soundEnabled) {
      const muted: ResolvedNotificationSound = {
        channelId: this.silentChannelFor(baseChannel),
        soundName: undefined,
        useDefaultSound: false,
        soundMuted: true,
        mode: 'muted_by_user',
        fallbackReason: 'user_disabled_notification_sound',
      };
      this.lastResolution = muted;
      return muted;
    }

    // Check if Android channel itself is blocked/silent when diagnostics are available
    if (Capacitor.isNativePlatform() && localMomentsBridge.isNativeAndroid()) {
      const diag = await localMomentsBridge.getDeliveryDiagnostics(baseChannel);
      if (diag && (diag.channelBlocked || diag.channelImportance <= 2)) {
        const osMuted: ResolvedNotificationSound = {
          channelId: baseChannel,
          soundName: undefined,
          useDefaultSound: false,
          soundMuted: true,
          mode: 'os_muted',
          fallbackReason: 'android_channel_muted_or_low_importance',
        };
        this.lastResolution = osMuted;
        return osMuted;
      }
    }

    if (!this.prefs.useCustomSparkleSound) {
      const def: ResolvedNotificationSound = {
        channelId: this.defaultSoundChannelFor(baseChannel),
        soundName: undefined,
        useDefaultSound: true,
        soundMuted: false,
        mode: 'device_default',
        fallbackReason: 'user_selected_device_default_sound',
      };
      this.lastResolution = def;
      return def;
    }

    const validation = await this.validateCustomSound(preferredSound);
    if (validation.nativeResult && (validation.nativeResult.deviceMuted || validation.nativeResult.dndActive)) {
      logger.log('[SoundManager] Device silent/DND active; OS controls audio playback.');
    }

    if (validation.valid) {
      const custom: ResolvedNotificationSound = {
        channelId: baseChannel,
        soundName: preferredSound.trim(),
        useDefaultSound: false,
        soundMuted: false,
        mode: 'custom_sparkle',
      };
      this.lastResolution = custom;
      return custom;
    }

    logger.warn(
      `[SoundManager] Custom sound "${preferredSound}" unavailable (${validation.reason}); falling back to device default sound.`
    );
    const fallback: ResolvedNotificationSound = {
      channelId: this.defaultSoundChannelFor(baseChannel),
      soundName: undefined,
      useDefaultSound: true,
      soundMuted: false,
      mode: 'device_default',
      fallbackReason: validation.reason || 'custom_sound_unavailable',
    };
    this.lastResolution = fallback;
    return fallback;
  }

  private defaultSoundChannelFor(baseChannel: string): string {
    if (baseChannel === 'engagement') return 'engagement_default';
    if (baseChannel === 'reminders') return 'reminders_default';
    return baseChannel;
  }

  private silentChannelFor(baseChannel: string): string {
    if (baseChannel === 'engagement') return 'engagement_silent';
    if (baseChannel === 'reminders') return 'reminders_silent';
    return baseChannel;
  }
}

export const sparkleNotificationSoundManager = new SparkleNotificationSoundManagerService();
export default sparkleNotificationSoundManager;
