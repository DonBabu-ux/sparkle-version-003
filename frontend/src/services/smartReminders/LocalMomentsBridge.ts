import { Capacitor } from '@capacitor/core';
import { registerPluginOnce } from '../../utils/pluginRegistry';

export interface LocalMomentAction {
  id: string;
  title: string;
  route: string;
}

export interface LocalMomentSchedulePayload {
  id: number;
  title: string;
  body: string;
  triggerAtMs: number;
  expiresAtMs?: number;
  imagePath?: string;
  deepLink: string;
  category: string;
  channelId?: string;
  soundName?: string;
  useDefaultSound?: boolean;
  soundMuted?: boolean;
  lockScreenPrivate?: boolean;
  actions?: LocalMomentAction[];
}

export interface LocalMomentFeedbackEvent {
  type:
    | 'scheduled'
    | 'delivered'
    | 'opened'
    | 'dismissed'
    | 'action_selected'
    | 'expired'
    | 'cancelled'
    | 'permission_denied'
    | 'blocked_by_os_setting'
    | 'channel_disabled'
    | 'delivery_error'
    | 'device_unlock';
  id: number;
  detail?: string;
  timestamp: number;
}

export interface LocalMomentsDeliveryDiagnostics {
  notificationsEnabled: boolean;
  postPermissionGranted: boolean;
  canScheduleExactAlarms: boolean;
  ignoringBatteryOptimizations: boolean;
  channelBlocked: boolean;
  channelImportance: number;
  pendingScheduleCount: number;
}

export interface SoundResourceValidationResult {
  soundName: string;
  customAvailable: boolean;
  defaultAvailable: boolean;
  deviceMuted: boolean;
  dndActive: boolean;
  resolvedMode: 'custom' | 'device_default' | 'silent';
}

interface SparkleLocalMomentsNative {
  saveMediaAsset(opts: { id: string; base64Data: string; mimeType: string }): Promise<{
    path: string;
    bytes: number;
    sha256: string;
  }>;
  scheduleMoment(opts: LocalMomentSchedulePayload): Promise<{ scheduled: boolean; id: number }>;
  cancelMoment(opts: { id: number }): Promise<{ cancelled: boolean }>;
  getDeliveryDiagnostics(opts?: { channelId?: string }): Promise<LocalMomentsDeliveryDiagnostics>;
  validateSoundResource(opts: { soundName: string }): Promise<SoundResourceValidationResult>;
  consumeFeedbackEvents(): Promise<{ events: LocalMomentFeedbackEvent[] }>;
}

const nativePlugin = registerPluginOnce<SparkleLocalMomentsNative>('SparkleLocalMoments');

export const localMomentsBridge = {
  isNativeAndroid(): boolean {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  },

  async saveMediaAsset(opts: { id: string; base64Data: string; mimeType: string }): Promise<{
    path: string;
    bytes: number;
    sha256: string;
  } | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      return await nativePlugin.saveMediaAsset(opts);
    } catch {
      return null;
    }
  },

  async scheduleMoment(payload: LocalMomentSchedulePayload): Promise<boolean> {
    if (!this.isNativeAndroid()) return false;
    try {
      const res = await nativePlugin.scheduleMoment(payload);
      return Boolean(res?.scheduled);
    } catch {
      return false;
    }
  },

  async cancelMoment(id: number): Promise<void> {
    if (!this.isNativeAndroid()) return;
    try {
      await nativePlugin.cancelMoment({ id });
    } catch {
      // ignore
    }
  },

  async getDeliveryDiagnostics(channelId = 'reminders'): Promise<LocalMomentsDeliveryDiagnostics | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      return await nativePlugin.getDeliveryDiagnostics({ channelId });
    } catch {
      return null;
    }
  },

  async validateSoundResource(soundName = 'notification'): Promise<SoundResourceValidationResult | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      return await nativePlugin.validateSoundResource({ soundName });
    } catch {
      return null;
    }
  },

  async consumeFeedbackEvents(): Promise<LocalMomentFeedbackEvent[]> {
    if (!this.isNativeAndroid()) return [];
    try {
      const res = await nativePlugin.consumeFeedbackEvents();
      return Array.isArray(res?.events) ? res.events : [];
    } catch {
      return [];
    }
  },
};
