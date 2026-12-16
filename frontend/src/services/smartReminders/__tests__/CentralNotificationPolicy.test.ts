// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { centralNotificationPolicy } from '../CentralNotificationPolicy';

describe('CentralNotificationPolicy', () => {
  beforeEach(() => {
    centralNotificationPolicy.resetForTests();
  });

  it('prevents simultaneous optional notifications within the 4-hour window', () => {
    const now = Date.now();
    const first = centralNotificationPolicy.evaluate({
      key: 'discovery_marketplace',
      domain: 'discovery',
      templateId: 'disc_mkt_1',
      targetTimeMs: now + 60_000,
      nowMs: now,
    });
    expect(first.allowed).toBe(true);

    centralNotificationPolicy.recordScheduled({
      key: 'discovery_marketplace',
      domain: 'discovery',
      templateId: 'disc_mkt_1',
      scheduledFor: now + 60_000,
    });

    // Second unrelated notification 30 minutes later is blocked
    const second = centralNotificationPolicy.evaluate({
      key: 'engagement_pulse',
      domain: 'engagement',
      templateId: 'eng_1',
      targetTimeMs: now + 30 * 60_000,
      nowMs: now,
    });
    expect(second.allowed).toBe(false);
    expect(second.reason).toBe('window_spacing_active');

    // Notification 5 hours later is allowed
    const third = centralNotificationPolicy.evaluate({
      key: 'engagement_pulse',
      domain: 'engagement',
      templateId: 'eng_1',
      targetTimeMs: now + 5 * 3600_000,
      nowMs: now,
    });
    expect(third.allowed).toBe(true);
  });

  it('enforces rolling 24h cap of 2 optional notifications', () => {
    const now = new Date('2026-12-17T08:00:00Z').getTime();

    centralNotificationPolicy.recordScheduled({
      key: 'k1',
      domain: 'greetings',
      templateId: 't1',
      scheduledFor: now + 1 * 3600_000,
    });
    centralNotificationPolicy.recordScheduled({
      key: 'k2',
      domain: 'engagement',
      templateId: 't2',
      scheduledFor: now + 6 * 3600_000,
    });

    const third = centralNotificationPolicy.evaluate({
      key: 'k3',
      domain: 'discovery',
      templateId: 't3',
      targetTimeMs: now + 11 * 3600_000,
      nowMs: now,
    });
    expect(third.allowed).toBe(false);
    expect(third.reason).toBe('rolling_24h_cap_reached');
  });

  it('permanently suppresses complete_profile once goal is marked completed', () => {
    const now = Date.now();
    centralNotificationPolicy.markGoalCompleted('complete_profile');

    const res = centralNotificationPolicy.evaluate({
      key: 'complete_profile',
      domain: 'incomplete_profile',
      templateId: 'prof_missing_bio',
      targetTimeMs: now + 30 * 86400_000,
      nowMs: now,
    });
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('goal_completed');
  });

  it('discards expired seasonal notifications and enforces dismissal backoff', () => {
    const now = Date.now();
    const expired = centralNotificationPolicy.evaluate({
      key: 'seasonal_jamhuri_2026',
      domain: 'seasonal',
      templateId: 'jamhuri',
      targetTimeMs: now + 3600_000,
      expiresAtMs: now + 1800_000,
      nowMs: now,
    });
    expect(expired.allowed).toBe(false);
    expect(expired.reason).toBe('expired');

    // Dismissal backoff
    centralNotificationPolicy.recordScheduled({
      key: 'eng_dismiss_test',
      domain: 'engagement',
      templateId: 'eng_dismiss_tpl',
      scheduledFor: now - 1000,
    });
    centralNotificationPolicy.recordInteraction('eng_dismiss_test', 'dismissed');

    const retryAfter4Days = centralNotificationPolicy.evaluate({
      key: 'eng_dismiss_test',
      domain: 'engagement',
      templateId: 'eng_dismiss_tpl',
      targetTimeMs: now + 4 * 86400_000,
      nowMs: now + 4 * 86400_000,
    });
    expect(retryAfter4Days.allowed).toBe(false);
    expect(retryAfter4Days.reason).toBe('dismiss_cooldown');
  });
});
