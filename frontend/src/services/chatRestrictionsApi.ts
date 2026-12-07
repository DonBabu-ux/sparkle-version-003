import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import api from '../api/api';

export interface TimedRestrictionDto {
  restrictionId: string;
  conversationId: string;
  restrictedUserId: string;
  restrictedByUserId: string;
  restrictionType: 'messaging_timed';
  durationSeconds: number;
  startedAt: string;
  expiresAt: string;
  endedAt: string | null;
  status: 'ACTIVE' | 'EXPIRED' | 'CANCELLED';
  remainingSeconds: number;
}

export interface ChatRestrictionStatusDto {
  conversationId: string;
  serverTimeUtc: string;
  contentProtectionEnabled: boolean;
  isRestrictedForMe: boolean;
  myRestriction: TimedRestrictionDto | null;
  partnerRestriction: TimedRestrictionDto | null;
}

export interface PendingRestrictedForward {
  localId: string;
  targetChatId: string;
  sourceMessageId: string;
  previewText: string;
  messageType: string;
  createdAt: number;
  expiresAt: string;
}

const STORAGE_KEY_PENDING_FORWARDS = 'sparkle_pending_restricted_forwards_v1';
const STORAGE_KEY_NOTIF_MAP = 'sparkle_restriction_notif_map_v1';
const RESTRICTION_NOTIF_BASE = 750_000; // Transactional band inside Smart Reminders space, independent of promotional Moments

function notifIdFor(restrictionId: string, kind: 'start' | 'end'): number {
  let h = 0;
  for (let i = 0; i < restrictionId.length; i++) {
    h = (h * 31 + restrictionId.charCodeAt(i)) % 20_000;
  }
  return RESTRICTION_NOTIF_BASE + h * 2 + (kind === 'end' ? 1 : 0);
}

export const chatRestrictionsApi = {
  async getStatus(chatId: string): Promise<ChatRestrictionStatusDto> {
    const { data } = await api.get<{ status: string; data: ChatRestrictionStatusDto }>(
      `/messages/chat/${encodeURIComponent(chatId)}/restriction`
    );
    return data.data;
  },

  async setContentProtection(chatId: string, enabled: boolean): Promise<{ contentProtectionEnabled: boolean }> {
    const { data } = await api.put<{ status: string; data: { contentProtectionEnabled: boolean } }>(
      `/messages/chat/${encodeURIComponent(chatId)}/content-protection`,
      { enabled }
    );
    return data.data;
  },

  async createRestriction(chatId: string, durationSeconds: number, restrictedUserId?: string): Promise<TimedRestrictionDto> {
    const { data } = await api.post<{ status: string; data: TimedRestrictionDto }>(
      `/messages/chat/${encodeURIComponent(chatId)}/restrict`,
      { durationSeconds, restrictedUserId }
    );
    return data.data;
  },

  async cancelRestriction(chatId: string): Promise<void> {
    await api.delete(`/messages/chat/${encodeURIComponent(chatId)}/restrict`);
  },

  async getHistory(chatId: string): Promise<TimedRestrictionDto[]> {
    const { data } = await api.get<{ status: string; data: TimedRestrictionDto[] }>(
      `/messages/chat/${encodeURIComponent(chatId)}/restriction/history`
    );
    return data.data || [];
  },

  // ── Pending Restricted Forwards (Sender Local Store — Never Auto-Sent) ──
  getPendingForwards(chatId?: string): PendingRestrictedForward[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_PENDING_FORWARDS);
      const list: PendingRestrictedForward[] = raw ? JSON.parse(raw) : [];
      return chatId ? list.filter((p) => p.targetChatId === chatId) : list;
    } catch {
      return [];
    }
  },

  addPendingForward(item: PendingRestrictedForward): PendingRestrictedForward[] {
    const all = this.getPendingForwards();
    const next = [...all.filter((p) => p.localId !== item.localId), item];
    try {
      localStorage.setItem(STORAGE_KEY_PENDING_FORWARDS, JSON.stringify(next));
    } catch {
      // ignore
    }
    return next.filter((p) => p.targetChatId === item.targetChatId);
  },

  removePendingForward(localId: string, targetChatId: string): PendingRestrictedForward[] {
    const next = this.getPendingForwards().filter((p) => p.localId !== localId);
    try {
      localStorage.setItem(STORAGE_KEY_PENDING_FORWARDS, JSON.stringify(next));
    } catch {
      // ignore
    }
    return next.filter((p) => p.targetChatId === targetChatId);
  },

  // ── Local Notification Pool Integration (Transactional Restriction Alerts) ──
  async syncLocalExpiryNotification(restriction: TimedRestrictionDto | null): Promise<void> {
    try {
      const rawMap = localStorage.getItem(STORAGE_KEY_NOTIF_MAP);
      const map: Record<string, boolean> = rawMap ? JSON.parse(rawMap) : {};

      if (!restriction || restriction.status !== 'ACTIVE') return;

      const endId = notifIdFor(restriction.restrictionId, 'end');
      if (map[restriction.restrictionId]) return; // Already scheduled for this restrictionId

      const expiresMs = new Date(restriction.expiresAt).getTime();
      if (expiresMs <= Date.now() + 2000) return;

      if (Capacitor.isNativePlatform()) {
        await LocalNotifications.schedule({
          notifications: [
            {
              id: endId,
              title: 'Messaging restriction ended',
              body: 'You can now send messages in this conversation.',
              channelId: 'reminders',
              schedule: { at: new Date(expiresMs) },
              extra: {
                chatId: restriction.conversationId,
                url: `/messages?chatId=${encodeURIComponent(restriction.conversationId)}`,
                restrictionId: restriction.restrictionId,
              },
            },
          ],
        }).catch(() => {});
      }

      map[restriction.restrictionId] = true;
      localStorage.setItem(STORAGE_KEY_NOTIF_MAP, JSON.stringify(map));
    } catch {
      // fail open
    }
  },

  async cancelLocalExpiryNotification(restrictionId: string): Promise<void> {
    if (!restrictionId || !Capacitor.isNativePlatform()) return;
    try {
      const endId = notifIdFor(restrictionId, 'end');
      await LocalNotifications.cancel({ notifications: [{ id: endId }] }).catch(() => {});
    } catch {
      // ignore
    }
  },
};

export function formatCountdown(remainingSeconds: number): string {
  const s = Math.max(0, Math.floor(remainingSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}
