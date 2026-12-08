import { describe, it, expect, beforeEach, vi } from 'vitest';

const memStorage = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => memStorage.get(k) ?? null,
  setItem: (k: string, v: string) => { memStorage.set(k, String(v)); },
  removeItem: (k: string) => { memStorage.delete(k); },
  clear: () => { memStorage.clear(); },
});

import { smartMediaComposer } from '../SmartMediaComposer';
import { wakePredictionService } from '../WakePredictionService';
import { localMomentsScheduler } from '../LocalMomentsScheduler';
import { DEFAULT_SETTINGS } from '../SmartReminderService';
import { deviceContextService } from '../../intelligence/DeviceContextService';

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    schedule: vi.fn(async () => ({ notifications: [] })),
    cancel: vi.fn(async () => {}),
    checkPermissions: vi.fn(async () => ({ display: 'granted' })),
  },
}));

describe('Sparkle Local Rich Notification & Media Card Engine', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('SmartMediaComposer selects big_picture / typography_card when cached asset exists and falls back to compact_text on low battery or missing media', () => {
    vi.spyOn(deviceContextService, 'getSnapshot').mockReturnValue({
      timestamp: Date.now(),
      batteryLevel: 80,
      isCharging: false,
      chargingSource: 'none',
      batterySaver: false,
      isLowBattery: false,
      isCriticalBattery: false,
      thermalState: 'nominal',
      networkTransport: 'wifi',
      isMetered: false,
      effectiveType: '4g',
      saveData: false,
      networkQuality: 'strong',
      estimatedBandwidthMbps: 20,
      avgLatencyMs: 30,
      failedRequestsCount: 0,
      failedUploadsCount: 0,
      perfClass: 'high',
      totalMemoryMb: 4096,
      availableMemoryMb: 2048,
      isLowMemory: false,
    });

    const rich = smartMediaComposer.compose({
      id: 700701,
      category: 'personal_milestones',
      title: 'First 100 Sparks!',
      body: 'Your campus posts reached 100 sparks.',
      deepLink: '/profile',
      cachedMedia: {
        id: 'card_1',
        category: 'personal_milestones',
        localPath: '/data/user/0/com.sparkleapp/files/sparkle_local_moments/card_1.png',
        mimeType: 'image/png',
        bytes: 12000,
        sha256: 'abc',
        cachedAt: Date.now(),
      },
      lockScreenPrivate: true,
    });
    expect(rich.format).toBe('big_picture');
    expect(rich.imagePath).toContain('card_1.png');
    expect(rich.lockScreenPrivate).toBe(true);
    expect(rich.actions.length).toBeLessThanOrEqual(2);

    // Low battery fallback -> compact_text without heavy image attachment
    vi.spyOn(deviceContextService, 'getSnapshot').mockReturnValue({
      timestamp: Date.now(),
      batteryLevel: 10,
      isCharging: false,
      chargingSource: 'none',
      batterySaver: true,
      isLowBattery: true,
      isCriticalBattery: false,
      thermalState: 'nominal',
      networkTransport: 'cellular',
      isMetered: true,
      effectiveType: '3g',
      saveData: false,
      networkQuality: 'weak',
      estimatedBandwidthMbps: 1,
      avgLatencyMs: 180,
      failedRequestsCount: 0,
      failedUploadsCount: 0,
      perfClass: 'low',
      totalMemoryMb: 2048,
      availableMemoryMb: 512,
      isLowMemory: true,
    });

    const lowBat = smartMediaComposer.compose({
      id: 700702,
      category: 'morning_greetings',
      title: 'Good morning',
      body: 'Start your day with Sparkle.',
      deepLink: '/dashboard',
      cachedMedia: {
        id: 'card_2',
        category: 'morning_greetings',
        localPath: '/data/card_2.png',
        mimeType: 'image/png',
        bytes: 12000,
        sha256: 'def',
        cachedAt: Date.now(),
      },
    });
    expect(lowBat.format).toBe('compact_text');
    expect(lowBat.imagePath).toBeUndefined();
  });

  it('WakePredictionService estimates probabilistic waking windows from unlock signals and SIC priors', () => {
    const cold = wakePredictionService.estimateWakeWindows();
    expect(cold.source).toBe('cold_start_prior');
    expect(cold.morningHour).toBe(8);

    const morningTs = new Date().setHours(9, 15, 0, 0);
    for (let i = 0; i < 10; i++) {
      wakePredictionService.recordUnlockTimestamp(morningTs);
    }
    const warm = wakePredictionService.estimateWakeWindows();
    expect(warm.source).toBe('sic_histogram_and_unlocks');
    expect(warm.morningHour).toBe(9);
  });

  it('LocalMomentsScheduler enforces duplicate prevention and respects master disable toggle', async () => {
    await localMomentsScheduler.cancelAll();
    const disabled = { ...DEFAULT_SETTINGS, enabled: false };
    const skipped = await localMomentsScheduler.scheduleNextRichMoment(disabled);
    expect(skipped).toBe(false);

    const enabled = { ...DEFAULT_SETTINGS, enabled: true };
    const first = await localMomentsScheduler.scheduleNextRichMoment(enabled);
    expect(first).toBe(true);

    // Duplicate immediate re-schedule for same window is prevented
    const duplicate = await localMomentsScheduler.scheduleNextRichMoment(enabled);
    expect(duplicate).toBe(false);
  });
});
