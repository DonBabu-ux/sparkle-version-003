import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { useUserStore } from '../store/userStore';
import { useChatStore } from '../store/chatStore';
import api from '../api/api';
import { logger } from '../utils/logger';
import { setupNativeNotificationChannels, channelForType } from './notificationChannels';
import { smartReminderService } from './smartReminders/SmartReminderService';
import { interactionTracker } from './intelligence/InteractionTracker';
import { isActivelyViewingChat } from '../utils/activeChatContext';

const FCM_TOKEN_KEY = 'sparkle_fcm_token';

let initialized = false;
let listenersReady = false;
let lastSyncKey: string | null = null;

/** Notification types that ALWAYS deserve a heads-up while the app is open:
 *  time-sensitive things (messages, marketplace contacts, calls). Social
 *  events (likes/follows/comments) still surface, but only when they carry
 *  a real title — a payload with neither a whitelisted type NOR displayable
 *  content would show an empty card, so those stay bell-only. This closes
 *  the gap where a queue notification missing `type` was silent. */
const ALWAYS_HEADS_UP = new Set(['message', 'marketplace_contact', 'call']);

const shouldHeadsUp = (n: { title?: string; body?: string; data?: unknown }): boolean => {
    const type = n.data ? String((n.data as Record<string, unknown>).type || '') : '';
    if (ALWAYS_HEADS_UP.has(type)) return true;
    // Whitelisted types are the rule; anything else must at least have
    // something to show, so the tray card is never blank.
    return Boolean((n.title && n.title.trim()) || (n.body && n.body.trim()));
};

// In-memory conversation aggregation for recent messages (Phase 3 & 4)
interface RecentMessageRecord {
  senderName: string;
  preview: string;
  timestamp: number;
}
const recentChatMessages = new Map<string, RecentMessageRecord[]>();
const seenNotificationKeys = new Set<string>();
const MAX_SEEN_NOTIF_KEYS = 300;

function markNotificationKeySeen(key: string): boolean {
  if (!key) return false;
  if (seenNotificationKeys.has(key)) return true;
  seenNotificationKeys.add(key);
  if (seenNotificationKeys.size > MAX_SEEN_NOTIF_KEYS) {
    const oldest = seenNotificationKeys.values().next().value;
    if (oldest) seenNotificationKeys.delete(oldest);
  }
  return false;
}

/**
 * Generate a deterministic, stable 31-bit positive integer ID for a chat notification.
 * Retries and consecutive messages from the same chat update the existing notification card.
 */
function getStableNotificationId(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash << 5) - hash + key.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % 2_000_000_000 || 1;
}

const SUMMARY_NOTIFICATION_ID = 999_999_001;

/**
 * Clear notification(s) for a specific conversation when the user opens or reads it.
 */
export async function clearNotificationForChat(chatId: string): Promise<void> {
    if (!Capacitor.isNativePlatform() || !chatId) return;
    try {
        recentChatMessages.delete(chatId);
        const notifId = getStableNotificationId(`chat_${chatId}`);
        await LocalNotifications.cancel({ notifications: [{ id: notifId }] }).catch(() => {});
        
        // Also cancel any pending smart engagement reminder for this conversation
        await smartReminderService.cancelChatReminder(chatId).catch(() => {});

        // If no more active chat messages, dismiss summary notification as well
        if (recentChatMessages.size === 0) {
            await LocalNotifications.cancel({ notifications: [{ id: SUMMARY_NOTIFICATION_ID }] }).catch(() => {});
        }
    } catch (err) {
        logger.warn('[Push] clearNotificationForChat failed:', err);
    }
}

/** Recently-delivered social keys (eventId) so reading the event in the app
 *  can dismiss its tray card. Capped to stay small. */
const SOCIAL_TRAY_KEYS = new Set<string>();
const SOCIAL_TRAY_LIMIT = 100;

const trackSocialTrayKey = (eventId: string): number => {
    if (!SOCIAL_TRAY_KEYS.has(eventId)) {
        SOCIAL_TRAY_KEYS.add(eventId);
        if (SOCIAL_TRAY_KEYS.size > SOCIAL_TRAY_LIMIT) {
            const oldest = SOCIAL_TRAY_KEYS.values().next().value;
            if (oldest) SOCIAL_TRAY_KEYS.delete(oldest);
        }
    }
    return getStableNotificationId(`social_${eventId}`);
};

/**
 * Clear the tray card for a social notification once the user has handled it
 * in-app (read the post, opened the profile). Chat cards were already cleared
 * via clearNotificationForChat; social ones lingered until swiped away.
 */
export async function clearNotificationByEvent(eventId: string | null | undefined): Promise<void> {
    if (!Capacitor.isNativePlatform() || !eventId) return;
    try {
        const notifId = getStableNotificationId(`social_${eventId}`);
        await LocalNotifications.cancel({ notifications: [{ id: notifId }] }).catch(() => {});
        SOCIAL_TRAY_KEYS.delete(eventId);
    } catch (err) {
        logger.warn('[Push] clearNotificationByEvent failed:', err);
    }
}

/** Cancel every tray card we have delivered this session (used on logout). */
export async function clearAllLocalNotifications(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
        await LocalNotifications.cancel({
            notifications: [
                { id: SUMMARY_NOTIFICATION_ID },
                ...[...SOCIAL_TRAY_KEYS].map(k => ({ id: getStableNotificationId(`social_${k}`) })),
            ]
        }).catch(() => {});
        SOCIAL_TRAY_KEYS.clear();
        await smartReminderService.cancelAllSmartReminders().catch(() => {});
    } catch (err) {
        logger.warn('[Push] clearAllLocalNotifications failed:', err);
    }
}

/** Deep link target from an FCM/local notification data payload. */
function urlFromData(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;

  // Direct target URL property (e.g. url, action_url, link, targetUrl)
  if (typeof d.url === 'string' && d.url.startsWith('/')) return d.url;
  if (typeof d.action_url === 'string' && d.action_url.startsWith('/')) return d.action_url;
  if (typeof d.targetUrl === 'string' && d.targetUrl.startsWith('/')) return d.targetUrl;

  const type = String(d.type || '');
  const chatId = d.chatId || d.chat_id || d.conversationId || d.conversation_id;
  if ((type === 'message' || type === 'chat' || type === 'capture_attempt') && chatId) {
    return `/messages?chat=${String(chatId)}`;
  }
  if (d.conversationId) {
    return `/marketplace/messages/${String(d.conversationId)}`;
  }

  // Social / Post / Moments / Stories / Profile targets
  const postId = d.postId || d.post_id || d.related_id;
  if ((type === 'post' || type === 'like' || type === 'spark' || type === 'comment' || type === 'mention') && postId) {
    const commentId = d.commentId || d.comment_id;
    return `/post/${String(postId)}${commentId ? `?commentId=${String(commentId)}` : ''}`;
  }

  const momentId = d.momentId || d.moment_id;
  if ((type === 'moment' || type === 'moment_like' || type === 'moment_comment' || type === 'moment_spark') && (momentId || d.related_id)) {
    return `/moments/${String(momentId || d.related_id)}`;
  }

  const storyId = d.storyId || d.story_id;
  if ((type === 'story' || type === 'story_like' || type === 'story_reply' || type === 'story_share' || type === 'story_reaction') && (storyId || d.related_id)) {
    return `/story/${String(storyId || d.related_id)}`;
  }

  const userId = d.userId || d.user_id || d.actor_id || d.actor_username;
  if ((type === 'follow' || type === 'follower' || type === 'follow_request' || type === 'poke' || type === 'profile') && userId) {
    return `/profile/${String(userId)}`;
  }

  const listingId = d.listingId || d.listing_id || d.item_id;
  if ((type === 'marketplace' || type === 'marketplace_like' || type === 'marketplace_view' || type === 'marketplace_share' || type === 'marketplace_seller_alert' || type === 'listing' || type === 'wishlist') && (listingId || d.related_id)) {
    return `/marketplace/listings/${String(listingId || d.related_id)}`;
  }
  if (type === 'marketplace_contact' && d.conversationId) {
    return `/marketplace/messages/${String(d.conversationId)}`;
  }

  const orderId = d.orderId || d.order_id;
  if ((type === 'order' || type === 'offer' || type === 'sale') && (orderId || d.related_id)) {
    return `/marketplace/orders/${String(orderId || d.related_id)}`;
  }

  if (type === 'security' || type === 'security_alert' || type === 'password_changed' || type === 'login_alert' || type === 'verification') {
    return '/settings/security';
  }

  if (type === 'live_stream') {
    return '/streams';
  }

  if (type === 'announcement' || type === 'welcome' || type === 'feature_update' || type === 'BOOST_ACTIVATED' || type === 'system') {
    return '/notifications';
  }

  if (type === 'call' || type === 'missed_call') {
    return '/messages';
  }

  const groupId = d.groupId || d.group_id;
  if ((type === 'group' || type === 'group_invite') && (groupId || d.related_id)) {
    return `/groups/${String(groupId || d.related_id)}`;
  }

  const confessionId = d.confessionId || d.confession_id;
  if (type === 'confession' && (confessionId || d.related_id)) {
    return `/confessions?id=${String(confessionId || d.related_id)}`;
  }

  return null;
}

/** Ask the app router (App.tsx listens for this) to navigate. */
function openUrl(url: string | null): void {
  if (!url || !url.startsWith('/')) return;
  window.dispatchEvent(new CustomEvent('sparkle:navigate', { detail: { url } }));
}

/** POST the cached device token for the CURRENT account (server reassigns
 *  the token to that account and detaches it from any other). */
async function registerToken(): Promise<void> {
  const authToken = useUserStore.getState().token;
  const fcmToken = typeof localStorage !== 'undefined' ? localStorage.getItem(FCM_TOKEN_KEY) : null;
  if (!authToken || !fcmToken) return;
  try {
    await api.post('/notifications/register-fcm-token', {
      token: fcmToken,
      deviceType: Capacitor.getPlatform(),
    });
    logger.log('[Push] FCM token registered for current account');
  } catch (err) {
    logger.warn('[Push] FCM token registration failed:', err);
  }
}

/** Detach this device's token from `authToken`'s account (best-effort).
 *  Called from userStore.logout with the OUTGOING session token captured
 *  before the store is cleared. */
export async function deregisterPushToken(authToken?: string | null): Promise<void> {
  const bearer = authToken ?? useUserStore.getState().token;
  let fcmToken: string | null = null;
  try {
    fcmToken = localStorage.getItem(FCM_TOKEN_KEY);
  } catch { /* storage unavailable */ }
  if (!bearer || !fcmToken) return;
  try {
    await api.post(
      '/notifications/deregister-fcm-token',
      { token: fcmToken },
      { headers: { Authorization: `Bearer ${bearer}` } }
    );
    logger.log('[Push] FCM token deregistered for outgoing session');
  } catch (err) {
    logger.warn('[Push] FCM token deregistration failed:', err);
  }
}

const MESSAGE_TYPES = new Set(['message', 'new_message', 'chat', 'chat_message', 'group_message']);

export async function showForegroundHeadsUp(title: string | undefined, body: string | undefined, data: unknown): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const type = String(d.type || '');
  if (type === 'incoming_call') {
    void showIncomingCallNotification(d);
    return;
  }

  const chatId = String(d.chatId || d.chat_id || d.conversationId || d.conversation_id || '');
  const isChatMessage = MESSAGE_TYPES.has(type);

  // Batch 2A: Never create an Android notification when the user is actively viewing this exact chat.
  if (isChatMessage && chatId && isActivelyViewingChat(chatId)) {
    return;
  }

  // Respect conversation-level mute when in foreground.
  if (isChatMessage && chatId) {
    const conv = useChatStore.getState().conversations.find((c) => c.chat_id === chatId);
    if (conv?.is_muted) {
      return;
    }
  }

  // Deduplicate by messageId / eventId / notification_id so FCM + Socket.IO never stack duplicate cards.
  const dedupId = String(d.messageId || d.message_id || d.eventId || d.notification_id || d.id || '');
  if (dedupId && markNotificationKeySeen(`${isChatMessage ? 'msg' : (type || 'notif')}:${dedupId}`)) {
    return;
  }
  const extra: Record<string, unknown> = { ...d };
  extra.url = urlFromData(data) || '';

  const hidePreview = Boolean(useUserStore.getState().user?.auto_suppress_notifications);
  const senderName = String(d.senderName || title || 'Sparkle');
  const rawPreview = String(d.preview || body || '');
  const preview = isChatMessage && hidePreview ? 'New message' : rawPreview;
  const senderAvatar = typeof d.senderAvatar === 'string' ? d.senderAvatar : undefined;
  const mediaImage = !hidePreview && typeof d.image === 'string' ? d.image : undefined;

  // Track recent messages for this chat (keep up to 5)
  if (chatId) {
    const list = recentChatMessages.get(chatId) || [];
    list.push({ senderName, preview, timestamp: Date.now() });
    if (list.length > 5) list.shift();
    recentChatMessages.set(chatId, list);
  }

  const notificationId = chatId ? getStableNotificationId(`chat_${chatId}`) : Math.floor(Date.now() % 1_000_000);
  const unreadInChat = Number(d.unreadInChat) || (chatId && recentChatMessages.get(chatId)?.length) || 1;

  // Format inbox list preview lines for expanded Android layout
  const chatHistory = chatId ? recentChatMessages.get(chatId) || [] : [];
  const inboxList: string[] = chatHistory.map(m => `${m.senderName}: ${m.preview}`).slice(-5);

  let finalTitle = senderName;
  let finalBody = preview;
  if (unreadInChat > 1 && !finalBody.startsWith('(')) {
    finalBody = `(${unreadInChat}) ${preview}`;
  }

  // Social (non-chat) notifications get a stable, trackable id derived from
  // the event, so reading the event in-app can dismiss the exact card.
  const socialKey = !chatId ? String(d.eventId || d.id || '') : '';
  let socialNotifId: number | null = null;
  if (socialKey) socialNotifId = trackSocialTrayKey(socialKey);

  try {
    const isChatActionable = isChatMessage || !type;
    const notificationsToSchedule: any[] = [
      {
        id: socialNotifId ?? notificationId,
        title: finalTitle,
        body: finalBody,
        channelId: channelForType(type),
        smallIcon: 'ic_notification',
        iconColor: '#FF1493',
        largeIcon: senderAvatar || 'https://sparkleweb.app.vercel.app/logo.png',
        actionTypeId: isChatActionable ? 'SPARKLE_CHAT_ACTIONS' : undefined,
        group: isChatActionable ? 'sparkle_messages' : undefined,
        inboxList: inboxList.length > 1 ? inboxList : undefined,
        attachments: mediaImage ? [{ id: 'media_preview', url: mediaImage }] : undefined,
        extra: {
          ...extra,
          postedAtUtc: new Date().toISOString(),
        },
      }
    ];

    // If unread messages arrive across multiple chats, show/update the group summary notification
    if (recentChatMessages.size > 1) {
      const totalChats = recentChatMessages.size;
      let totalMsgs = 0;
      recentChatMessages.forEach(arr => { totalMsgs += arr.length; });
      notificationsToSchedule.push({
        id: SUMMARY_NOTIFICATION_ID,
        title: 'Sparkle Messages',
        body: `${totalMsgs} new messages from ${totalChats} chats`,
        channelId: 'messages_v2',
        smallIcon: 'ic_notification',
        iconColor: '#FF1493',
        group: 'sparkle_messages',
        groupSummary: true,
        extra: { url: '/messages' }
      });
    }

    const postedAtUtc = new Date().toISOString();
    await LocalNotifications.schedule({
      notifications: notificationsToSchedule
    });
    void interactionTracker.trackNotificationInteraction({
      notificationId: String(d.notification_id || d.eventId || d.messageId || notificationId),
      eventType: type || 'general',
      category: channelForType(type),
      interactionType: 'android_posted',
      interactionSurface: 'heads_up',
      destinationType: extra.url ? String(extra.url) : null,
      postedTimestampUtc: postedAtUtc,
      appState: 'FOREGROUND',
      deliveryMethod: 'local_notification',
      deliveryOutcome: 'posted',
    });
  } catch (err) {
    logger.warn('[Push] Foreground heads-up failed:', err);
  }
}

/**
 * Called by useMessageSocket when a Socket.IO `new-message` arrives while the
 * app is in the foreground on native Android and the user is NOT actively
 * viewing that exact conversation (e.g. Messages list, Home, Stories, Settings).
 */
export async function showForegroundMessageNotification(msg: Record<string, any>, chatId: string): Promise<void> {
  if (!Capacitor.isNativePlatform() || !chatId) return;
  if (isActivelyViewingChat(chatId)) return;

  const senderName = String(msg.sender_name || msg.senderName || msg.username || 'Sparkle');
  const msgType = String(msg.type || 'text');
  let preview = String(msg.content || '');
  if (!preview) {
    if (msgType === 'image') preview = 'Sent a photo';
    else if (msgType === 'video') preview = 'Sent a video';
    else if (msgType === 'audio' || msgType === 'voice') preview = 'Sent a voice message';
    else preview = 'New message';
  }

  await showForegroundHeadsUp(senderName, preview, {
    type: 'message',
    chatId,
    messageId: msg.message_id || msg.id,
    senderId: msg.sender_id,
    senderName,
    senderAvatar: msg.sender_avatar || msg.avatar_url,
    preview,
    url: `/messages?chat=${chatId}`,
  });
}

async function showIncomingCallNotification(d: Record<string, unknown>): Promise<void> {
  const callId = String(d.callId || d.call_id || '');
  if (!callId) return;

  const callerName = String(d.callerName || d.title || 'Someone');
  const callMode = String(d.callMode || d.callType || 'voice');
  const callerAvatar = typeof d.callerAvatar === 'string' ? d.callerAvatar : undefined;
  const notifId = getStableNotificationId(`call_${callId}`);

  try {
    await LocalNotifications.schedule({
      notifications: [
        {
          id: notifId,
          title: `${callerName} is calling...`,
          body: callMode === 'video' ? 'Incoming video call' : 'Incoming voice call',
          channelId: 'calls',
          smallIcon: 'ic_notification',
          iconColor: '#22c55e',
          largeIcon: callerAvatar || 'https://sparkleweb.app.vercel.app/logo.png',
          actionTypeId: 'SPARKLE_CALL_ACTIONS',
          ongoing: true,
          autoCancel: false,
          extra: {
            ...d,
            type: 'incoming_call',
            callId,
            callMode,
            url: '/messages',
          },
        }
      ]
    });
  } catch (err) {
    logger.warn('[Push] Incoming call notification failed:', err);
  }
}

export async function cancelIncomingCallNotification(callId?: string | null): Promise<void> {
  if (!callId) return;
  const notifId = getStableNotificationId(`call_${callId}`);
  await LocalNotifications.cancel({ notifications: [{ id: notifId }] }).catch(() => {});
}

/**
 * Boot native push notifications (Android APK only):
 *  1. create the Sparkle notification channels,
 *  2. request POST_NOTIFICATIONS (Android 13+),
 *  3. wire foreground heads-up + tap-to-navigate listeners,
 *  4. obtain the FCM token and register it for the current account.
 *
 * Idempotent — safe to call from App's authenticated-boot effect.
 */
export async function initPushNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform() || initialized) return;
  initialized = true;

  try {
    await setupNativeNotificationChannels();

    const perm = await PushNotifications.requestPermissions();
    if (perm.receive !== 'granted') {
      logger.warn('[Push] Notification permission denied — push disabled for this session');
      return;
    }
    // Local heads-ups (foreground display) share POST_NOTIFICATIONS; ask so
    // the local plugin's own permission state is granted on Android 13+.
    await LocalNotifications.requestPermissions().catch(() => {});

    await LocalNotifications.registerActionTypes({
      types: [
        {
          id: 'SPARKLE_CHAT_ACTIONS',
          actions: [
            {
              id: 'reply',
              title: 'Reply',
              input: true,
              inputButtonTitle: 'Send',
              inputPlaceholder: 'Type a message...',
            },
            {
              id: 'mark_read',
              title: 'Mark as read',
            },
          ],
        },
        {
          id: 'SPARKLE_CALL_ACTIONS',
          actions: [
            {
              id: 'answer_call',
              title: 'Accept',
            },
            {
              id: 'decline_call',
              title: 'Decline',
              destructive: true,
            },
          ],
        },
      ],
    }).catch(err => {
      logger.warn('[Push] Failed to register action types:', err);
    });

    if (!listenersReady) {
      listenersReady = true;

      await PushNotifications.addListener('registration', (t) => {
        if (!t?.value) return;
        try {
          localStorage.setItem(FCM_TOKEN_KEY, t.value);
        } catch { /* storage unavailable */ }
        void registerToken();
      });

      await PushNotifications.addListener('registrationError', (err) => {
        logger.warn('[Push] registrationError:', err);
      });

      // Foreground: system does NOT auto-display notification payloads —
      // surface message-ish events as a native heads-up ourselves.
      await PushNotifications.addListener('pushNotificationReceived', (n) => {
        const type = n.data ? String((n.data as Record<string, unknown>).type || '') : '';
        interactionTracker.trackNotificationOutcome('notif_delivered', type || 'general');
        if (type === 'incoming_call') {
          void showIncomingCallNotification(n.data as Record<string, unknown>);
          return;
        }
        if (!shouldHeadsUp(n)) return;
        void showForegroundHeadsUp(n.title, n.body, n.data);
      });

      // Tap or action on a system-tray push (background → app).
      await PushNotifications.addListener('pushNotificationActionPerformed', async (n) => {
        const data = (n.notification?.data || {}) as Record<string, unknown>;
        const actionId = (n as any).actionId;
        const inputValue = (n as any).inputValue;
        const chatId = String(data.chatId || data.conversationId || '');
        const callId = String(data.callId || data.call_id || '');
        const callType = String(data.type || '');
        const postedAtUtc = typeof data.postedAtUtc === 'string' ? data.postedAtUtc : null;
        interactionTracker.trackNotificationOutcome('notif_opened', callType || 'general');
        void interactionTracker.trackNotificationInteraction({
          notificationId: String(data.notification_id || data.eventId || data.messageId || ''),
          eventType: callType || 'general',
          category: channelForType(callType),
          interactionType: actionId === 'reply' ? 'inline_reply' : 'tapped',
          interactionSurface: 'notification_shade',
          destinationType: urlFromData(data),
          postedTimestampUtc: postedAtUtc,
          appState: 'BACKGROUND',
          deliveryMethod: 'fcm',
          deliveryOutcome: 'posted',
        });
        if (chatId) {
          interactionTracker.trackMessageMetadata('message_notif_open', chatId);
        }

        if (callType === 'incoming_call' && callId) {
          const callAction = actionId === 'answer_call' ? 'answer' : actionId === 'decline_call' ? 'decline' : 'ring';
          if (callAction === 'decline') {
            api.post(`/calls/${encodeURIComponent(callId)}/decline`).catch(() => {});
          }
          cancelIncomingCallNotification(callId).catch(() => {});
          window.dispatchEvent(new CustomEvent('sparkle:incoming_call', { detail: { callId, action: callAction, mode: data.callMode } }));
          return;
        }

        if (actionId === 'mark_read' && chatId) {
          try {
            await api.post(`/messages/read/${chatId}`);
          } catch (e) {
            logger.warn('[Push] Failed to mark as read from push notification:', e);
          }
          return;
        }

        if (actionId === 'reply' && chatId && inputValue?.trim()) {
          try {
            await api.post('/messages/send', {
              chatId,
              content: inputValue.trim(),
              type: 'text',
              partnerId: data.partnerId || data.senderId
            });
          } catch (e) {
            logger.warn('[Push] Failed to send quick reply from push notification:', e);
          }
          return;
        }

        openUrl(urlFromData(n.notification?.data));
      });

      // Tap or action on a heads-up / local notification.
      await LocalNotifications.addListener('localNotificationActionPerformed', async (n) => {
        const extra = (n.notification?.extra || {}) as Record<string, unknown>;
        const actionId = n.actionId;
        const inputValue = (n as any).inputValue;
        const chatId = String(extra.chatId || extra.conversationId || '');
        const notifType = String(extra.category || extra.type || 'local');
        const postedAtUtc = typeof extra.postedAtUtc === 'string' ? extra.postedAtUtc : null;
        interactionTracker.trackNotificationOutcome(
          'notif_opened',
          notifType
        );
        void interactionTracker.trackNotificationInteraction({
          notificationId: String(extra.notification_id || extra.eventId || extra.messageId || ''),
          eventType: String(extra.type || 'local'),
          category: channelForType(String(extra.type || '')),
          interactionType: actionId === 'reply' ? 'inline_reply' : 'tapped',
          interactionSurface: 'heads_up',
          destinationType: urlFromData(extra),
          postedTimestampUtc: postedAtUtc,
          appState: 'FOREGROUND',
          deliveryMethod: 'local_notification',
          deliveryOutcome: 'posted',
        });

        if (extra.type === 'incoming_call' && extra.callId) {
          const callId = String(extra.callId);
          const callAction = actionId === 'answer_call' ? 'answer' : actionId === 'decline_call' ? 'decline' : 'ring';
          if (callAction === 'decline') {
            api.post(`/calls/${encodeURIComponent(callId)}/decline`).catch(() => {});
          }
          cancelIncomingCallNotification(callId).catch(() => {});
          window.dispatchEvent(new CustomEvent('sparkle:incoming_call', { detail: { callId, action: callAction, mode: extra.callMode } }));
          return;
        }

        if (actionId === 'mark_read' && chatId) {
          try {
            await api.post(`/messages/read/${chatId}`);
            recentChatMessages.delete(chatId);
            const notifId = getStableNotificationId(`chat_${chatId}`);
            await LocalNotifications.cancel({ notifications: [{ id: notifId }] }).catch(() => {});
          } catch (e) {
            logger.warn('[Push] Failed to mark as read from local notification action:', e);
          }
          return;
        }

        if (actionId === 'reply' && chatId && inputValue?.trim()) {
          try {
            await api.post('/messages/send', {
              chatId,
              content: inputValue.trim(),
              type: 'text',
              partnerId: extra.partnerId || extra.senderId
            });
            const list = recentChatMessages.get(chatId) || [];
            list.push({ senderName: 'You', preview: inputValue.trim(), timestamp: Date.now() });
            recentChatMessages.set(chatId, list);
            const notifId = getStableNotificationId(`chat_${chatId}`);
            await LocalNotifications.cancel({ notifications: [{ id: notifId }] }).catch(() => {});
          } catch (e) {
            logger.warn('[Push] Failed to quick reply from local notification action:', e);
          }
          return;
        }

        openUrl(urlFromData(extra));
      });
    }

    // Resolves the (possibly cached) device token → `registration` event.
    await PushNotifications.register();
    // Belt: also POST immediately when a token is already cached from a
    // previous run and the registration event coalesces.
    await registerToken();
  } catch (err) {
    logger.warn('[Push] Native push initialization failed:', err);
  }
}

/**
 * Re-sync the device token whenever the authenticated account changes
 * (login, account switch, token rotation). Logout deregistration is handled
 * explicitly in userStore.logout/removeAccount. Returns an unsubscribe fn.
 */
export function startPushAuthSync(): () => void {
  lastSyncKey = null;
  return useUserStore.subscribe((state) => {
    const key = `${state.token || ''}|${state.activeAccountId || ''}`;
    if (key === lastSyncKey) return;
    lastSyncKey = key;
    // Only act when there is a live session (server upserts the token onto
    // this account and detaches it from any other — covers login + switch).
    if (!state.token || !state.isAuthenticated) return;
    void registerToken();
  });
}
