/**
 * SmartReminderService — Sparkle Smart Local Engagement Notifications System.
 *
 * Provides offline-capable, personalized, thoughtful local engagement notifications.
 * Respects anti-spam limits, quiet hours, cooldowns, and resolves when conditions are met.
 */

import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { useUserStore } from '../../store/userStore';
import { useChatStore } from '../../store/chatStore';
import { listDrafts } from '../storyDrafts';
import { logger } from '../../utils/logger';
import { REMINDER_TEMPLATES } from './templates';
import { notificationIntelligenceEngine } from '../intelligence/NotificationIntelligenceEngine';
import { interactionTracker } from '../intelligence/InteractionTracker';
import { localMomentsScheduler } from './LocalMomentsScheduler';
import { seasonalMomentsEngine, DEFAULT_SEASONAL_SETTINGS } from './SeasonalMomentsEngine';
import { sparkleNotificationSoundManager } from '../SparkleNotificationSoundManager';
import { sparklePresenceEngine } from './SparklePresenceEngine';
import { sparkleNotificationIntelligence } from './SparkleNotificationIntelligence';
import { centralNotificationPolicy, type OptionalNotifDomain } from './CentralNotificationPolicy';
import type {
  ReminderCategory,
  ReminderFrequency,
  SmartReminderSettings,
  SmartReminderState,
  ReminderTemplate,
  ScheduledReminderRecord,
} from '../../types/smartReminders';

// Storage keys
const STORAGE_KEY_SETTINGS = 'sparkle_smart_reminder_settings_v1';
const STORAGE_KEY_STATE = 'sparkle_smart_reminder_state_v1';
const STORAGE_KEY_SCHEDULED = 'sparkle_smart_reminder_scheduled_v1';

// Base ID space for Smart Reminders (700_000 - 799_999)
export const SMART_NOTIF_BASE_ID = 700_000;
export const ID_PROFILE_REMINDER = 700_100;
export const ID_INACTIVITY_REMINDER = 700_200;
export const ID_GREETING_REMINDER = 700_300;
export const ID_DRAFT_REMINDER = 700_400;
export const ID_DISCOVERY_REMINDER = 700_500;
export const ID_MILESTONE_REMINDER = 700_600;

// Category cooldowns (in milliseconds)
const COOLDOWNS: Record<ReminderCategory, number> = {
  unanswered_messages: 6 * 3600 * 1000,    // 6 hours per reminder
  incomplete_profile: 7 * 86400 * 1000,     // 7 days (and suppressed permanently once complete)
  inactivity: 3 * 86400 * 1000,             // 3 days
  greetings: 20 * 3600 * 1000,              // 20 hours (at most once daily)
  discovery: 14 * 86400 * 1000,             // 14 days
  unfinished_activity: 2 * 86400 * 1000,    // 2 days
  milestones: 7 * 86400 * 1000,             // 7 days
};

// Daily limit based on frequency
const FREQUENCY_DAILY_LIMITS: Record<ReminderFrequency, number> = {
  low: 1,
  balanced: 2,
  active: 3,
};

// Minimum spacing between any two smart notifications (4 hours)
const MIN_NOTIFICATION_SPACING_MS = 4 * 3600 * 1000;

export const DEFAULT_SETTINGS: SmartReminderSettings = {
  enabled: true,
  frequency: 'balanced',
  quietHours: {
    enabled: true,
    start: '22:00', // 10 PM
    end: '08:00',   // 8 AM
  },
  categories: {
    unanswered_messages: true,
    incomplete_profile: true,
    inactivity: true,
    greetings: true,
    discovery: true,
    unfinished_activity: true,
    milestones: true,
  },
  seasonal: DEFAULT_SEASONAL_SETTINGS,
};

class SmartReminderService {
  private settings: SmartReminderSettings = { ...DEFAULT_SETTINGS };
  private state: SmartReminderState = {
    lastScheduledAt: null,
    lastDeliveredAt: null,
    categoryLastShown: {},
    recentTemplateIds: [],
    deliveredTodayCount: 0,
    deliveredTodayDate: '',
  };
  private scheduledRecords: Map<number, ScheduledReminderRecord> = new Map();
  private initialized = false;

  constructor() {
    this.loadPersistedData();
  }

  // ──────────────────────────────────────────────────────────────────────────
  // INITIALIZATION & PERSISTENCE
  // ──────────────────────────────────────────────────────────────────────────

  public async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    this.loadPersistedData();
    this.refreshDailyCounter();

    logger.log('[SmartReminders] Initialized. Enabled:', this.settings.enabled);

    if (typeof window !== 'undefined') {
      window.addEventListener('sparkle:profile_updated', () => {
        void this.reconcileState();
      });
    }

    // Initial reconciliation against current application state
    await this.reconcileState();
  }

  private loadPersistedData(): void {
    centralNotificationPolicy.load();
    try {
      const rawSettings = localStorage.getItem(STORAGE_KEY_SETTINGS);
      if (rawSettings) {
        this.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(rawSettings) };
      }

      const rawState = localStorage.getItem(STORAGE_KEY_STATE);
      if (rawState) {
        this.state = { ...this.state, ...JSON.parse(rawState) };
      }

      const rawScheduled = localStorage.getItem(STORAGE_KEY_SCHEDULED);
      if (rawScheduled) {
        const arr = JSON.parse(rawScheduled) as ScheduledReminderRecord[];
        this.scheduledRecords = new Map(arr.map((r) => [r.id, r]));
      }
    } catch (e) {
      logger.warn('[SmartReminders] Failed to load persisted state:', e);
    }
  }

  private persistData(): void {
    try {
      localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(this.settings));
      localStorage.setItem(STORAGE_KEY_STATE, JSON.stringify(this.state));
      localStorage.setItem(
        STORAGE_KEY_SCHEDULED,
        JSON.stringify(Array.from(this.scheduledRecords.values()))
      );
    } catch (e) {
      logger.warn('[SmartReminders] Failed to persist data:', e);
    }
  }

  private refreshDailyCounter(): void {
    const today = new Date().toISOString().slice(0, 10);
    if (this.state.deliveredTodayDate !== today) {
      this.state.deliveredTodayDate = today;
      this.state.deliveredTodayCount = 0;
    }

    // Prune expired scheduled records and count any that fired today
    const now = Date.now();
    let changed = false;
    for (const [id, rec] of this.scheduledRecords.entries()) {
      if (rec.scheduledTime <= now) {
        const recDate = new Date(rec.scheduledTime).toISOString().slice(0, 10);
        if (recDate === today) {
          this.state.deliveredTodayCount += 1;
          this.state.lastDeliveredAt = Math.max(this.state.lastDeliveredAt || 0, rec.scheduledTime);
        }
        this.scheduledRecords.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.persistData();
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SETTINGS MANAGEMENT
  // ──────────────────────────────────────────────────────────────────────────

  public getSettings(): SmartReminderSettings {
    return { ...this.settings };
  }

  public async updateSettings(newSettings: Partial<SmartReminderSettings>): Promise<void> {
    this.settings = {
      ...this.settings,
      ...newSettings,
      categories: {
        ...this.settings.categories,
        ...(newSettings.categories || {}),
      },
      quietHours: {
        ...this.settings.quietHours,
        ...(newSettings.quietHours || {}),
      },
      seasonal: {
        ...DEFAULT_SEASONAL_SETTINGS,
        ...(this.settings.seasonal || {}),
        ...(newSettings.seasonal || {}),
      },
    };
    this.persistData();

    if (!this.settings.enabled) {
      await this.cancelAllSmartReminders();
    } else {
      await this.reconcileState();
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // LIFECYCLE HOOKS (Triggered on App Open / Resume / Background)
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Called when the app enters the foreground.
   * Cancels inactivity reminders and reconciles resolved conditions.
   */
  public async onAppForeground(): Promise<void> {
    sparklePresenceEngine.recordActivity(true);
    if (!this.settings.enabled) return;
    this.refreshDailyCounter();

    logger.log('[SmartReminders] App foregrounded — cancelling inactivity reminders');
    await this.cancelReminder(ID_INACTIVITY_REMINDER);
    await localMomentsScheduler.reconcileFeedback().catch(() => {});

    await this.reconcileState();
  }

  /**
   * Called when the app is backgrounded or closed.
   * Coordinates all optional local notification engines through CentralNotificationPolicy
   * so at most ONE eligible notification is scheduled per delivery window (no bursts).
   */
  public async onAppBackground(): Promise<void> {
    sparklePresenceEngine.setForeground(false);
    if (!this.settings.enabled) return;
    this.refreshDailyCounter();

    // 1. Seasonal campaigns only when relevant & allowed by global 4h/24h policy
    await seasonalMomentsEngine.scheduleUpcomingCelebrations(this.settings).catch(() => 0);

    // 2. Selective ranked SmartReminder / Presence / Moment scheduling (max 1 per window)
    logger.log('[SmartReminders] App backgrounded — running coordinated schedule cycle');
    await this.runScheduleCycle();

    // 3. Only evaluate Presence/Moment if no optional notification was placed in the current window
    const scheduledPresence = await this.schedulePresenceOpportunity().catch(() => false);
    if (!scheduledPresence) {
      await localMomentsScheduler.scheduleNextRichMoment(this.settings).catch(() => false);
    }
  }

  /**
   * Evaluates adaptive presence opportunities (1-2 per 2-hour window) using
   * SparklePresenceEngine & SparkleNotificationIntelligence, only scheduling
   * when a genuinely relevant reason exists.
   */
  public async schedulePresenceOpportunity(): Promise<boolean> {
    if (!this.settings.enabled || this.settings.presenceEnabled === false) return false;
    if (!Capacitor.isNativePlatform()) return false;

    const nowMs = Date.now();
    const recentDedupKeys = sparklePresenceEngine.getHistory().map((h) => h.dedupKey);
    const candidates = await sparkleNotificationIntelligence.gatherCandidates({
      nowMs,
      settings: this.settings,
      recentDedupKeys,
    });

    if (candidates.length === 0) return false;

    const chosen = candidates[0];
    const hasDistinctHighValue = candidates.some(
      (c, idx) => idx > 0 && c.category !== chosen.category && c.isDistinctHighValue
    );

    const { decision } = sparklePresenceEngine.evaluateOpportunity({
      nowMs,
      settings: this.settings,
      candidateCategory: chosen.category,
      candidateDedupKey: chosen.dedupKey,
      hasValidReason: true,
      hasDistinctHighValueReason: hasDistinctHighValue || chosen.isDistinctHighValue,
    });

    if (!decision.allowed) return false;

    const targetDate = this.adjustForQuietHours(new Date(nowMs + chosen.suggestedDelayMs));
    const policyCheck = centralNotificationPolicy.evaluate({
      key: chosen.dedupKey,
      domain: 'engagement',
      templateId: chosen.dedupKey,
      targetTimeMs: targetDate.getTime(),
      nowMs,
      expiresAtMs: nowMs + chosen.expiresInMs,
      maxPer24h: FREQUENCY_DAILY_LIMITS[this.settings.frequency] || 2,
    });
    if (!policyCheck.allowed) return false;

    const soundCfg = await sparkleNotificationSoundManager.resolveNotificationSound({
      baseChannelId: 'engagement',
      preferredCustomSound: 'notification',
    });

    const notifId = SMART_NOTIF_BASE_ID + 900 + chosen.idOffset;
    try {
      await LocalNotifications.schedule({
        notifications: [
          {
            id: notifId,
            title: chosen.title,
            body: chosen.body,
            schedule: { at: targetDate, allowWhileIdle: true },
            channelId: soundCfg.channelId,
            ...(soundCfg.soundName ? { sound: soundCfg.soundName } : {}),
            smallIcon: 'ic_notification',
            iconColor: '#FF1493',
            extra: {
              url: chosen.deepLink,
              category: chosen.category,
              dedupKey: chosen.dedupKey,
              soundMode: soundCfg.mode,
              isPresenceNotification: true,
            },
          },
        ],
      });

      sparklePresenceEngine.recordDeliveredPresence({
        timestamp: targetDate.getTime(),
        category: chosen.category,
        dedupKey: chosen.dedupKey,
      });
      centralNotificationPolicy.recordScheduled({
        key: chosen.dedupKey,
        domain: 'engagement',
        templateId: chosen.dedupKey,
        scheduledFor: targetDate.getTime(),
        expiresAt: nowMs + chosen.expiresInMs,
      });
      interactionTracker.trackNotificationOutcome('notif_delivered', chosen.category);
      return true;
    } catch (err) {
      logger.warn('[SmartReminders] schedulePresenceOpportunity failed:', err);
      return false;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CONDITION EVALUATION & SCHEDULE CYCLE
  // ──────────────────────────────────────────────────────────────────────────

  public async reconcileState(): Promise<void> {
    if (!this.settings.enabled) return;

    // 1. If profile is now complete (and user is loaded), permanently suppress & cancel pending profile reminder
    const currentUser = useUserStore.getState().user;
    if (currentUser && this.isProfileComplete()) {
      centralNotificationPolicy.markGoalCompleted('complete_profile');
      await this.cancelReminder(ID_PROFILE_REMINDER);
    }

    // 2. Check unread conversations: if none, cancel any chat reminders
    const conversations = useChatStore.getState().conversations || [];
    const hasUnread = conversations.some((c) => (c.unread_count || 0) > 0);
    if (!hasUnread) {
      await this.cancelAllChatReminders();
    }

    // 3. Check drafts: if no drafts exist, cancel draft reminder
    try {
      const drafts = await listDrafts().catch(() => []);
      if (!drafts || drafts.length === 0) {
        await this.cancelReminder(ID_DRAFT_REMINDER);
      }
    } catch {
      // ignore
    }
  }

  public async runScheduleCycle(): Promise<void> {
    if (!this.settings.enabled) return;
    if (!Capacitor.isNativePlatform()) {
      // In web browser, local push scheduling is unsupported/no-op, but we keep state consistent
      return;
    }

    this.refreshDailyCounter();
    const maxDaily = FREQUENCY_DAILY_LIMITS[this.settings.frequency] || 2;
    if (this.state.deliveredTodayCount >= maxDaily) {
      logger.log('[SmartReminders] Daily limit reached:', this.state.deliveredTodayCount, '/', maxDaily);
      return;
    }

    const now = Date.now();

    // ── 1. Unanswered messages ──
    if (this.isCategoryEligible('unanswered_messages')) {
      await this.evaluateUnansweredMessages(now);
    }

    // ── 2. Incomplete profile ──
    if (this.isCategoryEligible('incomplete_profile') && !this.isProfileComplete()) {
      await this.evaluateIncompleteProfile(now);
    }

    // ── 3. Unfinished drafts ──
    if (this.isCategoryEligible('unfinished_activity')) {
      await this.evaluateUnfinishedDrafts(now);
    }

    // ── 4. Inactivity & Welcome back ──
    if (this.isCategoryEligible('inactivity')) {
      await this.scheduleInactivityReminder(now);
    }

    // ── 5. Greetings (local morning / weekend / monday) ──
    if (this.isCategoryEligible('greetings')) {
      await this.scheduleGreetingReminder(now);
    }

    // ── 6. Discovery & Feature exploration ──
    if (this.isCategoryEligible('discovery')) {
      await this.evaluateDiscovery(now);
    }

    // ── 7. Milestones & Community appreciation ──
    if (this.isCategoryEligible('milestones')) {
      await this.evaluateMilestones(now);
    }

    this.persistData();
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CATEGORY-SPECIFIC EVALUATORS
  // ──────────────────────────────────────────────────────────────────────────

  private async evaluateUnansweredMessages(now: number): Promise<void> {
    const conversations = useChatStore.getState().conversations || [];
    // Find first conversation with unread incoming message
    const unreadConv = conversations.find(
      (c) => (c.unread_count || 0) > 0 && c.chat_id
    );

    if (!unreadConv || !unreadConv.chat_id) return;

    const notifId = this.getChatReminderId(unreadConv.chat_id);
    if (this.scheduledRecords.has(notifId)) return; // Already scheduled

    // Schedule 3.5 hours from now, adjusted for quiet hours
    const targetTime = this.adjustForQuietHours(new Date(now + 3.5 * 3600 * 1000));
    const template = this.pickTemplate('unanswered_messages');
    if (!template) return;

    const title = this.pickOne(template.titles);
    const body = this.pickOne(template.messages);

    await this.scheduleNotification({
      id: notifId,
      templateId: template.id,
      category: 'unanswered_messages',
      title,
      body,
      scheduledTime: targetTime.getTime(),
      deepLink: `/messages?chat=${unreadConv.chat_id}`,
      extra: { chatId: unreadConv.chat_id },
    });
  }

  private async evaluateIncompleteProfile(now: number): Promise<void> {
    const user = useUserStore.getState().user;
    if (!user) return;

    if (this.scheduledRecords.has(ID_PROFILE_REMINDER)) return;

    let subType = 'general';
    if (!user.avatar && !user.avatar_url) subType = 'avatar_missing';
    else if (!user.bio || user.bio.trim().length === 0) subType = 'bio_missing';
    else if (!user.campus && !user.major) subType = 'campus_missing';

    const template = this.pickTemplate('incomplete_profile', subType);
    if (!template) return;

    // Schedule for tomorrow afternoon (~22 hours from now)
    const targetTime = this.adjustForQuietHours(new Date(now + 22 * 3600 * 1000));
    const title = this.pickOne(template.titles);
    const body = this.pickOne(template.messages);

    await this.scheduleNotification({
      id: ID_PROFILE_REMINDER,
      templateId: template.id,
      category: 'incomplete_profile',
      title,
      body,
      scheduledTime: targetTime.getTime(),
      deepLink: user.username ? `/profile/${user.username}` : '/settings',
    });
  }

  private async evaluateUnfinishedDrafts(now: number): Promise<void> {
    try {
      const drafts = await listDrafts().catch(() => []);
      if (!drafts || drafts.length === 0) return;
      if (this.scheduledRecords.has(ID_DRAFT_REMINDER)) return;

      const template = this.pickTemplate('unfinished_activity');
      if (!template) return;

      // Schedule for 6 hours from now
      const targetTime = this.adjustForQuietHours(new Date(now + 6 * 3600 * 1000));
      const title = this.pickOne(template.titles);
      const body = this.pickOne(template.messages);

      await this.scheduleNotification({
        id: ID_DRAFT_REMINDER,
        templateId: template.id,
        category: 'unfinished_activity',
        title,
        body,
        scheduledTime: targetTime.getTime(),
        deepLink: '/afterglow/create',
      });
    } catch {
      // ignore
    }
  }

  private async scheduleInactivityReminder(now: number): Promise<void> {
    if (this.scheduledRecords.has(ID_INACTIVITY_REMINDER)) return;

    // Schedule 48 hours of inactivity
    const targetTime = this.adjustForQuietHours(new Date(now + 48 * 3600 * 1000));
    const template = this.pickTemplate('inactivity', '24h');
    if (!template) return;

    const title = this.pickOne(template.titles);
    const body = this.pickOne(template.messages);

    await this.scheduleNotification({
      id: ID_INACTIVITY_REMINDER,
      templateId: template.id,
      category: 'inactivity',
      title,
      body,
      scheduledTime: targetTime.getTime(),
      deepLink: '/dashboard',
    });
  }

  private async scheduleGreetingReminder(now: number): Promise<void> {
    if (this.scheduledRecords.has(ID_GREETING_REMINDER)) return;

    const date = new Date(now);
    const dayOfWeek = date.getDay(); // 0 is Sunday, 1 is Monday, 6 is Saturday
    const isFirstOfMonth = date.getDate() === 1;

    let subType = 'morning';
    if (isFirstOfMonth) {
      subType = 'month_start';
    } else if (dayOfWeek === 1) {
      subType = 'monday';
    } else if (dayOfWeek === 0 || dayOfWeek === 6) {
      subType = 'weekend';
    }

    const template = this.pickTemplate('greetings', subType) || this.pickTemplate('greetings', 'morning');
    if (!template) return;

    // Calculate tomorrow 09:15 AM local time
    const nextMorning = new Date(now);
    nextMorning.setDate(nextMorning.getDate() + 1);
    nextMorning.setHours(9, 15, 0, 0);

    const targetTime = this.adjustForQuietHours(nextMorning);
    const title = this.pickOne(template.titles);
    const body = this.pickOne(template.messages);

    await this.scheduleNotification({
      id: ID_GREETING_REMINDER,
      templateId: template.id,
      category: 'greetings',
      title,
      body,
      scheduledTime: targetTime.getTime(),
      deepLink: '/dashboard',
    });
  }

  private async evaluateDiscovery(now: number): Promise<void> {
    if (this.scheduledRecords.has(ID_DISCOVERY_REMINDER)) return;

    // Rotate discovery options (marketplace, groups, explore)
    const options = ['marketplace', 'groups', 'explore'];
    const chosen = options[Math.floor(Math.random() * options.length)];
    const template = this.pickTemplate('discovery', chosen);
    if (!template) return;

    // Schedule 3 days from now at 14:30
    const target = new Date(now + 3 * 86400 * 1000);
    target.setHours(14, 30, 0, 0);
    const targetTime = this.adjustForQuietHours(target);

    const title = this.pickOne(template.titles);
    const body = this.pickOne(template.messages);

    await this.scheduleNotification({
      id: ID_DISCOVERY_REMINDER,
      templateId: template.id,
      category: 'discovery',
      title,
      body,
      scheduledTime: targetTime.getTime(),
      deepLink: template.defaultUrl,
    });
  }

  private async evaluateMilestones(now: number): Promise<void> {
    if (this.scheduledRecords.has(ID_MILESTONE_REMINDER)) return;

    const template = this.pickTemplate('milestones');
    if (!template) return;

    // Schedule 6 days from now at 18:00
    const target = new Date(now + 6 * 86400 * 1000);
    target.setHours(18, 0, 0, 0);
    const targetTime = this.adjustForQuietHours(target);

    const title = this.pickOne(template.titles);
    const body = this.pickOne(template.messages);

    await this.scheduleNotification({
      id: ID_MILESTONE_REMINDER,
      templateId: template.id,
      category: 'milestones',
      title,
      body,
      scheduledTime: targetTime.getTime(),
      deepLink: '/dashboard',
    });
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SCHEDULING ENGINE (Calls Capacitor LocalNotifications plugin)
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Enforces daily frequency limit and minimum 4-hour spacing between smart notifications
   * on the target calendar day.
   */
  public canScheduleAt(targetMs: number): boolean {
    const maxDaily = FREQUENCY_DAILY_LIMITS[this.settings.frequency] || 2;
    const targetDate = new Date(targetMs).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);

    let countOnDate = targetDate === today ? this.state.deliveredTodayCount : 0;
    for (const existing of this.scheduledRecords.values()) {
      const existingDate = new Date(existing.scheduledTime).toISOString().slice(0, 10);
      if (existingDate === targetDate) {
        countOnDate += 1;
      }
      if (Math.abs(existing.scheduledTime - targetMs) < MIN_NOTIFICATION_SPACING_MS) {
        return false;
      }
    }

    return countOnDate < maxDaily;
  }

  public getScheduledReminders(): ScheduledReminderRecord[] {
    return Array.from(this.scheduledRecords.values()).sort(
      (a, b) => a.scheduledTime - b.scheduledTime
    );
  }

  private async scheduleNotification(rec: ScheduledReminderRecord): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    if (!this.canScheduleAt(rec.scheduledTime)) {
      logger.log(`[SmartReminders] Skipped ${rec.category} due to daily limit or 4h spacing`);
      return;
    }

    const domainKey = rec.category === 'incomplete_profile' ? 'complete_profile' : `${rec.category}_${rec.id}`;
    const policy = centralNotificationPolicy.evaluate({
      key: domainKey,
      domain: rec.category as OptionalNotifDomain,
      templateId: rec.templateId,
      targetTimeMs: rec.scheduledTime,
      maxPer24h: FREQUENCY_DAILY_LIMITS[this.settings.frequency] || 2,
    });
    if (!policy.allowed) {
      logger.log(`[SmartReminders] Policy blocked ${rec.category}: ${policy.reason}`);
      return;
    }

    try {
      const soundCfg = await sparkleNotificationSoundManager.resolveNotificationSound({
        baseChannelId: 'reminders',
        preferredCustomSound: 'notification',
      });
      await LocalNotifications.schedule({
        notifications: [
          {
            id: rec.id,
            title: rec.title,
            body: rec.body,
            schedule: { at: new Date(rec.scheduledTime), allowWhileIdle: true },
            channelId: soundCfg.channelId,
            ...(soundCfg.soundName ? { sound: soundCfg.soundName } : {}),
            smallIcon: 'ic_notification',
            iconColor: '#FF1493',
            extra: {
              url: rec.deepLink,
              category: rec.category,
              templateId: rec.templateId,
              soundMode: soundCfg.mode,
              isSmartReminder: true,
              ...(rec.extra || {}),
            },
          },
        ],
      });

      this.scheduledRecords.set(rec.id, rec);
      centralNotificationPolicy.recordScheduled({
        key: domainKey,
        domain: rec.category as OptionalNotifDomain,
        templateId: rec.templateId,
        scheduledFor: rec.scheduledTime,
      });
      this.state.categoryLastShown[rec.category] = Date.now();
      this.state.lastScheduledAt = Date.now();

      // Track recent template to avoid repetition
      this.state.recentTemplateIds.push(rec.templateId);
      if (this.state.recentTemplateIds.length > 20) {
        this.state.recentTemplateIds.shift();
      }
      interactionTracker.trackNotificationOutcome('notif_delivered', rec.category);

      logger.log(`[SmartReminders] Scheduled notification ${rec.id} (${rec.category}) at`, new Date(rec.scheduledTime).toLocaleString());
    } catch (err) {
      logger.warn('[SmartReminders] scheduleNotification failed:', err);
    }
  }

  public async cancelReminder(id: number): Promise<void> {
    const rec = this.scheduledRecords.get(id);
    if (rec) {
      const domainKey = rec.category === 'incomplete_profile' ? 'complete_profile' : `${rec.category}_${rec.id}`;
      centralNotificationPolicy.removeScheduledByKey(domainKey);
    }
    if (!Capacitor.isNativePlatform()) {
      this.scheduledRecords.delete(id);
      return;
    }
    try {
      await LocalNotifications.cancel({ notifications: [{ id }] }).catch(() => {});
      this.scheduledRecords.delete(id);
      this.persistData();
      logger.log(`[SmartReminders] Cancelled reminder ${id}`);
    } catch (err) {
      logger.warn(`[SmartReminders] Failed to cancel reminder ${id}:`, err);
    }
  }

  public async cancelChatReminder(chatId: string): Promise<void> {
    const id = this.getChatReminderId(chatId);
    await this.cancelReminder(id);
  }

  public async cancelAllChatReminders(): Promise<void> {
    const chatIds = Array.from(this.scheduledRecords.keys()).filter(
      (id) => id >= SMART_NOTIF_BASE_ID && id < ID_PROFILE_REMINDER
    );
    for (const id of chatIds) {
      await this.cancelReminder(id);
    }
  }

  public async cancelAllSmartReminders(): Promise<void> {
    const ids = Array.from(this.scheduledRecords.keys());
    if (Capacitor.isNativePlatform() && ids.length > 0) {
      try {
        await LocalNotifications.cancel({
          notifications: ids.map((id) => ({ id })),
        }).catch(() => {});
      } catch (err) {
        logger.warn('[SmartReminders] cancelAllSmartReminders failed:', err);
      }
    }
    await localMomentsScheduler.cancelAll().catch(() => {});
    await seasonalMomentsEngine.cancelAll().catch(() => {});
    centralNotificationPolicy.clearAllScheduled();
    this.scheduledRecords.clear();
    this.persistData();
    logger.log('[SmartReminders] All smart reminders cleared.');
  }

  // ──────────────────────────────────────────────────────────────────────────
  // HELPER UTILITIES
  // ──────────────────────────────────────────────────────────────────────────

  private isCategoryEligible(category: ReminderCategory): boolean {
    if (!this.settings.categories[category]) return false;

    const last = this.state.categoryLastShown[category] || 0;
    const cooldown = COOLDOWNS[category] || 24 * 3600 * 1000;
    if (Date.now() - last < cooldown) return false;

    const advisory = notificationIntelligenceEngine.evaluateCategorySuitability(category);
    return advisory.recommended;
  }

  private isProfileComplete(): boolean {
    const user = useUserStore.getState().user;
    if (!user) return true; // Can't evaluate
    const hasAvatar = Boolean(user.avatar || user.avatar_url);
    const hasBio = Boolean(user.bio && user.bio.trim().length > 0);
    const hasCampus = Boolean(user.campus || user.major);
    return hasAvatar && hasBio && hasCampus;
  }

  private getChatReminderId(chatId: string): number {
    let hash = 0;
    for (let i = 0; i < chatId.length; i++) {
      hash = (hash << 5) - hash + chatId.charCodeAt(i);
      hash |= 0;
    }
    return SMART_NOTIF_BASE_ID + (Math.abs(hash) % 50) + 1; // 700_001 to 700_050
  }

  /**
   * Adjusts a target date so it falls outside the user's quiet hours.
   */
  public adjustForQuietHours(target: Date): Date {
    if (!this.settings.quietHours.enabled) return target;

    const [startH, startM] = this.settings.quietHours.start.split(':').map(Number);
    const [endH, endM] = this.settings.quietHours.end.split(':').map(Number);

    const h = target.getHours();
    const m = target.getMinutes();
    const currentMins = h * 60 + m;
    const startMins = (startH || 22) * 60 + (startM || 0);
    const endMins = (endH || 8) * 60 + (endM || 0);

    let inQuietHours = false;
    if (startMins > endMins) {
      // Crosses midnight (e.g. 22:00 to 08:00)
      inQuietHours = currentMins >= startMins || currentMins < endMins;
    } else {
      inQuietHours = currentMins >= startMins && currentMins < endMins;
    }

    if (inQuietHours) {
      const adjusted = new Date(target);
      if (currentMins >= startMins) {
        adjusted.setDate(adjusted.getDate() + 1);
      }
      adjusted.setHours(endH || 8, (endM || 0) + 15, 0, 0); // 15 mins after quiet hours end
      return adjusted;
    }

    return target;
  }

  private pickTemplate(category: ReminderCategory, subType?: string): ReminderTemplate | undefined {
    let list = REMINDER_TEMPLATES.filter((t) => t.category === category);
    if (subType) {
      const sub = list.filter((t) => t.subType === subType);
      if (sub.length > 0) list = sub;
    }

    if (list.length === 0) return undefined;

    // Filter out recently used templates if possible
    const available = list.filter((t) => !this.state.recentTemplateIds.includes(t.id));
    const pool = available.length > 0 ? available : list;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private pickOne(items: string[]): string {
    if (!items || items.length === 0) return 'A little reminder from Sparkle ✨';
    return items[Math.floor(Math.random() * items.length)];
  }

  /**
   * Diagnostic test trigger — schedules a reminder 5 seconds from now.
   * Useful for user/developer verification in Settings.
   */
  public async sendTestReminder(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      alert('Local smart notifications require native Android/iOS environment.');
      return;
    }

    const testId = 700_999;
    const testTime = new Date(Date.now() + 5000); // in 5 seconds

    const randomTemplate = REMINDER_TEMPLATES[Math.floor(Math.random() * REMINDER_TEMPLATES.length)];
    const title = this.pickOne(randomTemplate.titles);
    const body = this.pickOne(randomTemplate.messages);

    const soundCfg = await sparkleNotificationSoundManager.resolveNotificationSound({
      baseChannelId: 'reminders',
      preferredCustomSound: 'notification',
    });

    await LocalNotifications.schedule({
      notifications: [
        {
          id: testId,
          title,
          body,
          schedule: { at: testTime, allowWhileIdle: true },
          channelId: soundCfg.channelId,
          ...(soundCfg.soundName ? { sound: soundCfg.soundName } : {}),
          smallIcon: 'ic_notification',
          iconColor: '#FF1493',
          extra: {
            url: randomTemplate.defaultUrl,
            soundMode: soundCfg.mode,
            isSmartReminder: true,
            isTest: true,
          },
        },
      ],
    });

    logger.log('[SmartReminders] Test reminder scheduled for 5 seconds from now');
  }
}

export { SmartReminderService };
export const smartReminderService = new SmartReminderService();
export default smartReminderService;
