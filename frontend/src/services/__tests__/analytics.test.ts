// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { analytics } from '../analytics';

describe('analytics (local event bus)', () => {
  beforeEach(() => {
    localStorage.clear();
    analytics.clear();
  });

  afterEach(() => {
    analytics.clear();
  });

  it('queues an event with its timestamp and props', () => {
    const ok = analytics.track('login_succeeded', { role: 'student' });

    expect(ok).toBe(true);
    const queued = analytics.getQueuedEvents();
    expect(queued).toHaveLength(1);
    expect(queued[0].name).toBe('login_succeeded');
    expect(queued[0].props).toEqual({ role: 'student' });
    expect(Number.isNaN(Date.parse(queued[0].at))).toBe(false);
  });

  it('persists the queue so it survives a reload', () => {
    analytics.track('session_connected', { namespace: '/' });

    const persisted = JSON.parse(localStorage.getItem('sparkle_analytics_queue_v1') || '[]');
    expect(persisted).toHaveLength(1);
    expect(persisted[0].name).toBe('session_connected');
  });

  it('drops a corrupt persisted queue instead of throwing', () => {
    localStorage.setItem('sparkle_analytics_queue_v1', 'not json');

    expect(() => analytics.getQueuedEvents()).not.toThrow();
    expect(analytics.getQueuedEvents()).toEqual([]);
  });

  it('identifies the user as a funnel event', () => {
    analytics.identify(42);

    expect(analytics.getQueuedEvents()[0]).toMatchObject({
      name: 'session_identified',
      props: { userId: '42' },
    });
  });

  it('keeps a stable anonymous id', () => {
    const first = analytics.getAnonymousId();

    expect(first).toMatch(/^anon-/);
    expect(analytics.getAnonymousId()).toBe(first);
  });

  it('caps the queue length', () => {
    for (let i = 0; i < 210; i += 1) analytics.track('app_started', { i });

    expect(analytics.getQueuedEvents()).toHaveLength(200);
  });
});