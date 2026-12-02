import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock Capacitor, LocalNotifications & localStorage before importing service
const { scheduleMock, cancelMock, mockListDrafts } = vi.hoisted(() => {
  if (typeof globalThis.localStorage === 'undefined') {
    const store = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    };
  }
  return {
    scheduleMock: vi.fn().mockResolvedValue({}),
    cancelMock: vi.fn().mockResolvedValue({}),
    mockListDrafts: vi.fn().mockResolvedValue([]),
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
  },
  registerPlugin: () => ({}),
}));

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    schedule: scheduleMock,
    cancel: cancelMock,
  },
}));

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn().mockResolvedValue({ value: null }),
    set: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../../storyDrafts', () => ({
  listDrafts: (...args: unknown[]) => mockListDrafts(...args),
}));

import {
  SmartReminderService,
  ID_PROFILE_REMINDER,
  ID_INACTIVITY_REMINDER,
  ID_GREETING_REMINDER,
  ID_DRAFT_REMINDER,
} from '../SmartReminderService';
import { useUserStore } from '../../../store/userStore';
import { useChatStore } from '../../../store/chatStore';

describe('SmartReminderService', () => {
  let service: SmartReminderService;

  beforeEach(() => {
    localStorage.clear();
    scheduleMock.mockClear();
    cancelMock.mockClear();
    mockListDrafts.mockReset().mockResolvedValue([]);

    // Reset stores
    useUserStore.setState({
      user: {
        user_id: 'u1',
        username: 'sparkler',
        avatar: 'https://example.com/a.jpg',
        bio: 'CS major',
        campus: 'Main Campus',
      },
      isAuthenticated: true,
    } as any);

    useChatStore.setState({
      conversations: [],
    } as any);

    service = new SmartReminderService();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('schedules an unanswered-message reminder without exposing private message content', async () => {
    useChatStore.setState({
      conversations: [
        {
          chat_id: 'chat_123',
          unread_count: 2,
          last_message: 'Secret private message text!',
        },
      ],
    } as any);

    await service.runScheduleCycle();

    expect(scheduleMock).toHaveBeenCalled();
    const calls = scheduleMock.mock.calls.flatMap((c) => c[0].notifications);
    const msgNotif = calls.find((n: any) => n.extra?.category === 'unanswered_messages');
    expect(msgNotif).toBeDefined();
    expect(msgNotif.body).not.toContain('Secret private message text!');
    expect(msgNotif.extra.url).toBe('/messages?chat=chat_123');
    expect(msgNotif.channelId).toBe('reminders');
  });

  it('cancels unanswered-message reminder when conversation is opened or read', async () => {
    useChatStore.setState({
      conversations: [{ chat_id: 'chat_123', unread_count: 1 }],
    } as any);

    await service.runScheduleCycle();
    expect(service.getScheduledReminders().some((r) => r.category === 'unanswered_messages')).toBe(true);

    // User opens chat -> clear chat reminder
    await service.cancelChatReminder('chat_123');
    expect(cancelMock).toHaveBeenCalled();
    expect(service.getScheduledReminders().some((r) => r.category === 'unanswered_messages')).toBe(false);
  });

  it('schedules incomplete profile reminder when bio/avatar/campus is missing and cancels when completed', async () => {
    useUserStore.setState({
      user: {
        user_id: 'u1',
        username: 'sparkler',
        avatar: '',
        bio: '',
        campus: '',
      },
    } as any);

    await service.runScheduleCycle();
    const scheduled = service.getScheduledReminders();
    const prof = scheduled.find((r) => r.id === ID_PROFILE_REMINDER);
    expect(prof).toBeDefined();
    expect(prof?.deepLink).toBe('/profile/sparkler');

    // User completes profile
    useUserStore.setState({
      user: {
        user_id: 'u1',
        username: 'sparkler',
        avatar: 'https://example.com/a.jpg',
        bio: 'Updated bio',
        campus: 'Main',
      },
    } as any);

    await service.reconcileState();
    expect(cancelMock).toHaveBeenCalledWith({ notifications: [{ id: ID_PROFILE_REMINDER }] });
    expect(service.getScheduledReminders().find((r) => r.id === ID_PROFILE_REMINDER)).toBeUndefined();
  });

  it('schedules inactivity and local-time greeting reminders, and cancels inactivity on foreground', async () => {
    await service.updateSettings({ frequency: 'active' }); // allow 3/day
    await service.runScheduleCycle();

    const scheduled = service.getScheduledReminders();
    expect(scheduled.some((r) => r.id === ID_INACTIVITY_REMINDER)).toBe(true);
    expect(scheduled.some((r) => r.id === ID_GREETING_REMINDER)).toBe(true);

    await service.onAppForeground();
    expect(cancelMock).toHaveBeenCalledWith({ notifications: [{ id: ID_INACTIVITY_REMINDER }] });
  });

  it('does not duplicate scheduled notifications on repeated runScheduleCycle calls', async () => {
    useChatStore.setState({
      conversations: [{ chat_id: 'chat_99', unread_count: 1 }],
    } as any);

    await service.runScheduleCycle();
    const firstCount = scheduleMock.mock.calls.length;

    await service.runScheduleCycle();
    expect(scheduleMock.mock.calls.length).toBe(firstCount);
  });

  it('respects quiet hours (22:00 - 08:00) by shifting notifications to 08:15 local time', () => {
    const lateNight = new Date(2026, 10, 30, 23, 30, 0, 0); // 23:30 local
    const adjusted = service.adjustForQuietHours(lateNight);
    expect(adjusted.getHours()).toBe(8);
    expect(adjusted.getMinutes()).toBe(15);
    expect(adjusted.getDate()).toBe(1); // Dec 1
  });

  it('enforces daily frequency limits and 4-hour minimum spacing', async () => {
    await service.updateSettings({ frequency: 'low' }); // max 1/day
    const base = new Date(2026, 10, 30, 10, 0, 0, 0).getTime();

    expect(service.canScheduleAt(base)).toBe(true);

    // Schedule one via unfinished draft at ~6h from now
    mockListDrafts.mockResolvedValue([{ draft_id: 'd1' }]);
    await service.runScheduleCycle();

    const scheduled = service.getScheduledReminders();
    expect(scheduled.length).toBeGreaterThan(0);

    // Check 4-hour spacing against the first scheduled reminder
    const firstTime = scheduled[0].scheduledTime;
    expect(service.canScheduleAt(firstTime + 60 * 60 * 1000)).toBe(false); // 1h later -> blocked
  });

  it('schedules draft reminder when a local story draft exists and cancels when removed', async () => {
    mockListDrafts.mockResolvedValue([{ draft_id: 'draft_1', title: 'Test' }]);
    await service.runScheduleCycle();

    const draftRec = service.getScheduledReminders().find((r) => r.id === ID_DRAFT_REMINDER);
    expect(draftRec).toBeDefined();
    expect(draftRec?.deepLink).toBe('/afterglow/create');

    // Draft published/deleted
    mockListDrafts.mockResolvedValue([]);
    await service.reconcileState();
    expect(cancelMock).toHaveBeenCalledWith({ notifications: [{ id: ID_DRAFT_REMINDER }] });
  });

  it('persists settings and scheduled reminders across instance restarts', async () => {
    await service.updateSettings({
      frequency: 'active',
      categories: { ...service.getSettings().categories, discovery: false },
    });
    useChatStore.setState({
      conversations: [{ chat_id: 'chat_persist', unread_count: 1 }],
    } as any);
    await service.runScheduleCycle();

    // Simulate app restart with a fresh instance
    const restarted = new SmartReminderService();
    expect(restarted.getSettings().frequency).toBe('active');
    expect(restarted.getSettings().categories.discovery).toBe(false);
    expect(restarted.getScheduledReminders().length).toBeGreaterThan(0);
  });

  it('cancels all smart reminders when master toggle is disabled', async () => {
    useChatStore.setState({
      conversations: [{ chat_id: 'chat_1', unread_count: 1 }],
    } as any);
    await service.runScheduleCycle();
    expect(service.getScheduledReminders().length).toBeGreaterThan(0);

    await service.updateSettings({ enabled: false });
    expect(cancelMock).toHaveBeenCalled();
    expect(service.getScheduledReminders().length).toBe(0);
  });
});
