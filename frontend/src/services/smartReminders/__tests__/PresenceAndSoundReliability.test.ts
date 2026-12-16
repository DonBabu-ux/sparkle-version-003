import { describe, it, expect, beforeEach } from 'vitest';
import { sparkleNotificationSoundManager } from '../../SparkleNotificationSoundManager';
import { sparklePresenceEngine } from '../SparklePresenceEngine';
import { adaptiveFrequencyController, MIN_PRESENCE_SPACING_MS } from '../AdaptiveFrequencyController';
import { DEFAULT_SETTINGS } from '../SmartReminderService';
import type { SmartReminderSettings } from '../../../types/smartReminders';

const makeSettings = (overrides: Partial<SmartReminderSettings> = {}): SmartReminderSettings => ({
  ...DEFAULT_SETTINGS,
  quietHours: { enabled: false, start: '22:00', end: '08:00' },
  presenceEnabled: true,
  ...overrides,
});

describe('SparkleNotificationSoundManager', () => {
  beforeEach(() => {
    sparkleNotificationSoundManager.setNativeValidator(null);
    sparkleNotificationSoundManager.updatePreferences({
      soundEnabled: true,
      useCustomSparkleSound: true,
    });
  });

  it('uses Sparkle custom sound when bundled resource is valid', async () => {
    const res = await sparkleNotificationSoundManager.resolveNotificationSound({
      baseChannelId: 'reminders',
      preferredCustomSound: 'notification',
    });
    expect(res.mode).toBe('custom_sparkle');
    expect(res.soundName).toBe('notification');
    expect(res.useDefaultSound).toBe(false);
    expect(res.soundMuted).toBe(false);
  });

  it('falls back to device default sound when custom sound is missing or invalid', async () => {
    const res = await sparkleNotificationSoundManager.resolveNotificationSound({
      baseChannelId: 'reminders',
      preferredCustomSound: 'missing_sound_file',
    });
    expect(res.mode).toBe('device_default');
    expect(res.channelId).toBe('reminders_default');
    expect(res.useDefaultSound).toBe(true);
    expect(res.soundName).toBeUndefined();
    expect(res.fallbackReason).toBe('unregistered_sound_asset');
  });

  it('falls back to device default sound when native validator reports resource inaccessible', async () => {
    sparkleNotificationSoundManager.setNativeValidator(async (soundName) => ({
      soundName,
      customAvailable: false,
      defaultAvailable: true,
      deviceMuted: false,
      dndActive: false,
      resolvedMode: 'device_default',
    }));

    const res = await sparkleNotificationSoundManager.resolveNotificationSound({
      baseChannelId: 'engagement',
      preferredCustomSound: 'notification',
    });
    expect(res.mode).toBe('device_default');
    expect(res.channelId).toBe('engagement_default');
    expect(res.useDefaultSound).toBe(true);
  });

  it('respects user disabling custom sound and uses device default', async () => {
    sparkleNotificationSoundManager.updatePreferences({ useCustomSparkleSound: false });
    const res = await sparkleNotificationSoundManager.resolveNotificationSound({
      baseChannelId: 'reminders',
      preferredCustomSound: 'notification',
    });
    expect(res.mode).toBe('device_default');
    expect(res.channelId).toBe('reminders_default');
    expect(res.useDefaultSound).toBe(true);
  });

  it('respects user muting notification sound', async () => {
    sparkleNotificationSoundManager.updatePreferences({ soundEnabled: false });
    const res = await sparkleNotificationSoundManager.resolveNotificationSound({
      baseChannelId: 'engagement',
      preferredCustomSound: 'notification',
    });
    expect(res.mode).toBe('muted_by_user');
    expect(res.channelId).toBe('engagement_silent');
    expect(res.soundMuted).toBe(true);
  });
});

describe('SparklePresenceEngine & AdaptiveFrequencyController', () => {
  beforeEach(() => {
    sparklePresenceEngine.resetForTest();
  });

  it('never notifies when there is no valid reason even after 2+ hours idle', () => {
    const settings = makeSettings();
    const t0 = new Date(2026, 5, 10, 14, 0, 0).getTime();
    sparklePresenceEngine.recordActivity(false, t0 - 3 * 3600 * 1000);

    const { presenceState, decision } = sparklePresenceEngine.evaluateOpportunity({
      nowMs: t0,
      settings,
      candidateCategory: 'personalised_presence',
      candidateDedupKey: 'k1',
      hasValidReason: false,
    });

    expect(presenceState).toBe('IDLE');
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('no_valid_reason');
  });

  it('suppresses engagement notifications when user is ACTIVE or RECENTLY_ACTIVE', () => {
    const settings = makeSettings();
    const now = new Date(2026, 5, 10, 15, 0, 0).getTime();
    sparklePresenceEngine.recordActivity(true, now - 60_000);

    const activeEval = sparklePresenceEngine.evaluateOpportunity({
      nowMs: now,
      settings,
      candidateCategory: 'social_awareness',
      candidateDedupKey: 'unread_1',
      hasValidReason: true,
    });
    expect(activeEval.presenceState).toBe('ACTIVE');
    expect(activeEval.decision.allowed).toBe(false);

    sparklePresenceEngine.setForeground(false);
    sparklePresenceEngine.recordActivity(false, now - 10 * 60_000);
    const recentEval = sparklePresenceEngine.evaluateOpportunity({
      nowMs: now,
      settings,
      candidateCategory: 'social_awareness',
      candidateDedupKey: 'unread_1',
      hasValidReason: true,
    });
    expect(recentEval.presenceState).toBe('RECENTLY_ACTIVE');
    expect(recentEval.decision.allowed).toBe(false);
  });

  it('enforces quiet hours and disabled states', () => {
    const quietSettings = makeSettings({
      quietHours: { enabled: true, start: '22:00', end: '08:00' },
    });
    const lateNight = new Date(2026, 5, 10, 23, 30, 0).getTime();

    const quietRes = sparklePresenceEngine.evaluateOpportunity({
      nowMs: lateNight,
      settings: quietSettings,
      candidateCategory: 'discovery',
      candidateDedupKey: 'disc_1',
      hasValidReason: true,
    });
    expect(quietRes.presenceState).toBe('QUIET');
    expect(quietRes.decision.allowed).toBe(false);

    const offRes = sparklePresenceEngine.evaluateOpportunity({
      nowMs: lateNight,
      settings: makeSettings({ presenceEnabled: false }),
      candidateCategory: 'discovery',
      candidateDedupKey: 'disc_1',
      hasValidReason: true,
    });
    expect(offRes.presenceState).toBe('DISABLED');
    expect(offRes.decision.allowed).toBe(false);
  });

  it('allows up to 2 distinct high-value notifications per 2-hour window and blocks a 3rd', () => {
    const settings = makeSettings({ frequency: 'balanced', dailyMaxLimit: 6 });
    const base = new Date(2026, 5, 10, 12, 0, 0).getTime();
    sparklePresenceEngine.recordActivity(false, base - 4 * 3600 * 1000);

    const first = sparklePresenceEngine.evaluateOpportunity({
      nowMs: base,
      settings,
      candidateCategory: 'social_awareness',
      candidateDedupKey: 'social_1',
      hasValidReason: true,
      hasDistinctHighValueReason: true,
    });
    expect(first.decision.allowed).toBe(true);
    sparklePresenceEngine.recordDeliveredPresence({
      timestamp: base,
      category: 'social_awareness',
      dedupKey: 'social_1',
    });

    // Too close (< 35 min)
    const tooSoon = sparklePresenceEngine.evaluateOpportunity({
      nowMs: base + 10 * 60 * 1000,
      settings,
      candidateCategory: 'unfinished_activities',
      candidateDedupKey: 'draft_1',
      hasValidReason: true,
      hasDistinctHighValueReason: true,
    });
    expect(tooSoon.decision.allowed).toBe(false);
    expect(tooSoon.decision.reason).toBe('minimum_spacing_cooldown');

    // After spacing, distinct category allowed as 2nd in 2-hour window
    const t2 = base + MIN_PRESENCE_SPACING_MS + 60_000;
    const second = sparklePresenceEngine.evaluateOpportunity({
      nowMs: t2,
      settings,
      candidateCategory: 'unfinished_activities',
      candidateDedupKey: 'draft_1',
      hasValidReason: true,
      hasDistinctHighValueReason: true,
    });
    expect(second.decision.allowed).toBe(true);
    sparklePresenceEngine.recordDeliveredPresence({
      timestamp: t2,
      category: 'unfinished_activities',
      dedupKey: 'draft_1',
    });

    // 3rd inside same 2-hour window blocked
    const third = sparklePresenceEngine.evaluateOpportunity({
      nowMs: t2 + MIN_PRESENCE_SPACING_MS + 60_000,
      settings,
      candidateCategory: 'discovery',
      candidateDedupKey: 'disc_1',
      hasValidReason: true,
      hasDistinctHighValueReason: true,
    });
    expect(third.decision.allowed).toBe(false);
  });

  it('enforces daily limit cleanly', () => {
    const settings = makeSettings({ dailyMaxLimit: 1 });
    const t0 = new Date(2026, 5, 10, 14, 0, 0).getTime();
    const res = adaptiveFrequencyController.evaluateWindow({
      nowMs: t0,
      presenceState: 'IDLE',
      settings,
      history: [
        { timestamp: t0 - 3 * 3600 * 1000, category: 'discovery', dedupKey: 'd1' },
      ],
      candidateCategory: 'social_awareness',
      candidateDedupKey: 's1',
      hasDistinctHighValueReason: true,
    });
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('daily_limit_reached');
  });
});
