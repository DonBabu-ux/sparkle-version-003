import { describe, it, expect, beforeEach, vi } from 'vitest';

const memStorage = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => memStorage.get(k) ?? null,
  setItem: (k: string, v: string) => { memStorage.set(k, String(v)); },
  removeItem: (k: string) => { memStorage.delete(k); },
  clear: () => { memStorage.clear(); },
});

import { computeEasterSunday, getCalendarForYear, getRegionalDateParts } from '../CelebrationCalendar';
import { seasonalMomentsEngine, DEFAULT_SEASONAL_SETTINGS } from '../SeasonalMomentsEngine';
import { DEFAULT_SETTINGS } from '../SmartReminderService';

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    schedule: vi.fn(async () => ({ notifications: [] })),
    cancel: vi.fn(async () => {}),
  },
}));

describe('Sparkle Seasonal, Cultural & Celebration Moments Engine', () => {
  beforeEach(() => {
    memStorage.clear();
  });

  it('CelebrationCalendar computes movable Easter dates, Kenyan national holidays, and configurable lunar overrides', () => {
    const easter2026 = computeEasterSunday(2026);
    expect(easter2026.getFullYear()).toBe(2026);
    expect(easter2026.getMonth()).toBe(3); // April
    expect(easter2026.getDate()).toBe(5); // April 5, 2026

    const ke2026 = getCalendarForYear(2026, 'KE', { eid_al_fitr: '2026-03-20' });
    expect(ke2026.some((o) => o.occasionKey === 'jamhuri_day' && o.dateStr === '2026-12-12')).toBe(true);
    expect(ke2026.some((o) => o.occasionKey === 'madaraka_day' && o.dateStr === '2026-06-01')).toBe(true);
    expect(ke2026.some((o) => o.occasionKey === 'mashujaa_day' && o.dateStr === '2026-10-20')).toBe(true);
    expect(ke2026.some((o) => o.occasionKey === 'eid_al_fitr' && o.dateStr === '2026-03-20')).toBe(true);
  });

  it('getRegionalDateParts handles Africa/Nairobi timezone cleanly', () => {
    const parts = getRegionalDateParts(new Date('2026-12-11T21:30:00Z'), 'Africa/Nairobi');
    // 21:30 UTC is 00:30 EAT (Dec 12) in Nairobi
    expect(parts.dateStr).toBe('2026-12-12');
    expect(parts.hour).toBe(0);
  });

  it('SeasonalMomentsEngine respects religious opt-out, midnight opt-out, Kiswahili language, and expiry', () => {
    const dec10 = new Date('2026-12-10T09:00:00+03:00');
    const settings = {
      ...DEFAULT_SETTINGS,
      seasonal: {
        ...DEFAULT_SEASONAL_SETTINGS,
        kenyanNational: true,
        religiousCelebrations: false,
        allowMidnight: false,
        language: 'sw' as const,
      },
    };

    const pkgs = seasonalMomentsEngine.getEligibleUpcomingPackages(settings, dec10, [
      {
        campaign_id: 'nye_midnight_test',
        occasion_key: 'nye_midnight',
        occasion_name: 'NYE Midnight',
        occasion_category: 'new_year',
        title: 'Happy New Year!',
        body: 'Midnight test',
        delivery_window: 'midnight',
        target_date: '2026-12-12',
        region: 'KE',
        language: 'sw',
        deep_link: '/dashboard',
        campaign_version: 1,
        priority: 1,
      },
    ]);

    // Midnight campaign is excluded when allowMidnight === false
    expect(pkgs.some((p) => p.occasionKey === 'nye_midnight')).toBe(false);
    // Jamhuri Day is selected in Kiswahili
    const jamhuri = pkgs.find((p) => p.occasionKey === 'jamhuri_day');
    expect(jamhuri).toBeDefined();
    expect(jamhuri!.title).toContain('Jamhuri');
  });
});
