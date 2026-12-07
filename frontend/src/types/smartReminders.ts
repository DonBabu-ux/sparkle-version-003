/**
 * Types for Sparkle's Smart Local Engagement Notifications System.
 * Locally scheduled, offline-capable, personalized nudges and check-ins.
 */

export type ReminderCategory =
  | 'unanswered_messages'
  | 'incomplete_profile'
  | 'inactivity'
  | 'greetings'
  | 'discovery'
  | 'unfinished_activity'
  | 'milestones';

export type ReminderFrequency = 'low' | 'balanced' | 'active';

export interface QuietHoursConfig {
  enabled: boolean;
  start: string; // "22:00"
  end: string;   // "08:00"
}

export type SeasonalLanguage = 'en' | 'sw';
export type SeasonalMediaMode = 'rich_images' | 'text_only';

export interface SeasonalCelebrationSettings {
  enabled: boolean;
  christmas: boolean;
  newYear: boolean;
  kenyanNational: boolean;
  culturalMoments: boolean;
  religiousCelebrations: boolean;
  internationalCelebrations: boolean;
  allowMidnight: boolean;
  language: SeasonalLanguage;
  mediaMode: SeasonalMediaMode;
  lockScreenMedia: boolean;
  region: string;
}

export interface SmartReminderSettings {
  enabled: boolean;
  frequency: ReminderFrequency; // low = 1/day, balanced = 2/day, active = 3/day
  quietHours: QuietHoursConfig;
  categories: Record<ReminderCategory, boolean>;
  seasonal?: SeasonalCelebrationSettings;
}

export interface ReminderTemplate {
  id: string;
  category: ReminderCategory;
  titles: string[];
  messages: string[];
  defaultUrl: string;
  priority: number; // 1 (highest) to 10 (lowest)
  subType?: string; // e.g. 'morning', 'weekend', '24h', '3d', 'avatar_missing', etc.
}

export interface ScheduledReminderRecord {
  id: number;
  templateId: string;
  category: ReminderCategory;
  title: string;
  body: string;
  scheduledTime: number; // epoch ms
  deepLink: string;
  extra?: Record<string, unknown>;
}

export interface SmartReminderState {
  lastScheduledAt: number | null;
  lastDeliveredAt: number | null;
  categoryLastShown: Partial<Record<ReminderCategory, number>>;
  recentTemplateIds: string[];
  deliveredTodayCount: number;
  deliveredTodayDate: string; // YYYY-MM-DD
}
