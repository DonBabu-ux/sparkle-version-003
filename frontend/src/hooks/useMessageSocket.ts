import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { useSocket } from './useSocket';
import { useChatStore } from '../store/chatStore';
import { useUserStore } from '../store/userStore';
import { useThemeStore } from '../store/themeStore';
import AudioSessionManager from '../audio/managers/AudioSessionManager';
import api from '../api/api';
import PersistentOfflineQueue from '../services/PersistentOfflineQueue';
import { reconcilePrivacySettings } from '../services/privacyReconcile';
import { transmitMessage } from '../services/chatSendTransport';
import { showForegroundMessageNotification } from '../services/PushService';
import { isActivelyViewingChat } from '../utils/activeChatContext';
import { logger } from '../utils/logger';

let isSyncInProgress = false;

export const useMessageSocket = () => {
  const socket = useSocket();

  useEffect(() => {
    if (!socket) return;
    logger.log('[TRACE] Registering enterprise message socket listeners');

    const getChatStore  = () => useChatStore.getState();

    const runReconnectSyncSequence = async () => {
      if (isSyncInProgress || !socket.connected) return;
      isSyncInProgress = true;
      logger.log('🔄 [SyncCoordinator:SYNC_START] Outbox & delta sync sequence initiated');
      getChatStore().setSocketStatus('connecting');

      try {
        // Step 1: Outbox Sync (Flush pending outgoing messages)
        const pending = PersistentOfflineQueue.getPendingMessagesImmediate();
        if (pending.length > 0) {
          logger.log(`📤 [SyncCoordinator:OUTBOX_RECONCILED] Flushing ${pending.length} pending outbox messages...`);
          const batchSize = 3;
          for (let i = 0; i < pending.length; i += batchSize) {
            const batch = pending.slice(i, i + batchSize);
            await Promise.all(
              batch.map((item) => {
                return new Promise<void>((resolve) => {
                  logger.log(`🚀 [SyncCoordinator:MESSAGE_SEND_ATTEMPT] Attempting send for messageId=${item.messageId}`);

                  // The 10s window, the acknowledge, the failure reconciliation
                  // and the blocked case all live in the shared transport. What
                  // is specific to a flush is the per-item logging and the sync
                  // event that re-renders the open chat list.
                  //
                  // onSettled, not the ack callback, is what releases the batch
                  // slot. Resolving only from the ack left this whole sequence
                  // pinned forever whenever socket.io dropped an acknowledgement:
                  // isSyncInProgress was never cleared, so every later reconnect,
                  // focus and visibilitychange returned early at the top and the
                  // app stopped syncing until a reload.
                  transmitMessage(socket, item, {
                    clientMessageId: item.messageId,
                    chatId: item.chatId,
                    onSettled: () => resolve(),
                    onTimeout: () => {
                      logger.warn(`⏰ [SyncCoordinator:MESSAGE_SYNC_TIMEOUT] 10s timeout for messageId=${item.messageId}`);
                      window.dispatchEvent(new CustomEvent('sparkle_messages_synced', { detail: { chatId: item.chatId } }));
                    },
                    onAck: () => {
                      logger.log(`✅ [SyncCoordinator:MESSAGE_SERVER_ACK] Message ACKed: ${item.messageId}`);
                      window.dispatchEvent(new CustomEvent('sparkle_messages_synced', { detail: { chatId: item.chatId } }));
                    },
                    onBlocked: () => {
                      logger.log(`⛔ [SyncCoordinator] Outbox message permanently BLOCKED: ${item.messageId}`);
                      window.dispatchEvent(new CustomEvent('sparkle_messages_synced', { detail: { chatId: item.chatId } }));
                    },
                    onFailure: () => {
                      logger.warn(`⚠️ [SyncCoordinator] Outbox message ACK failed for ${item.messageId}`);
                    },
                  });
                });
              })
            );
          }
        }

        // Step 2: Incoming Delta Sync (use durable lastServerSequence cursor)
        let maxCursor = getChatStore().lastServerSequence || 0;
        Object.values(getChatStore().messagesByConversation).forEach((msgs: any) => {
          msgs.forEach((m: any) => {
            if (m.server_sequence && m.server_sequence > maxCursor) {
              maxCursor = m.server_sequence;
            }
          });
        });

        const affectedChatIds = new Set<string>();
        const myId = useUserStore.getState().user?.user_id || useUserStore.getState().user?.id;

        await new Promise<void>((resolve) => {
          socket.emit('cursor-sync-request', { lastCursor: maxCursor }, (res: any) => {
            if (res && res.success && Array.isArray(res.messages)) {
              logger.log(`📥 [SyncCoordinator:SYNC_MESSAGES_RECEIVED] ${res.messages.length} messages from cursor ${maxCursor}`);
              res.messages.forEach((msg: any) => {
                const chatId = msg.conversation_id || msg.chat_id;
                if (chatId) {
                  getChatStore().addMessage(chatId, msg);
                  affectedChatIds.add(chatId);
                  // Acknowledge delivery for missed incoming messages synced on reconnect
                  const msgId = msg.message_id || msg.id;
                  if (
                    msgId &&
                    msg.sender_id &&
                    myId &&
                    String(msg.sender_id) !== String(myId) &&
                    msg.status !== 'delivered' &&
                    msg.status !== 'read'
                  ) {
                    socket.emit('message-delivered-ack', {
                      messageId: msgId,
                      sessionId: (socket as any).sessionId || null,
                    });
                  }
                }
              });
            }
            resolve();
          });
        });

        // Notify active chat views of newly synced messages
        affectedChatIds.forEach((chatId) => {
          logger.log(`⚡ [SyncCoordinator:ACTIVE_CHAT_UPDATED] Dispatching sync re-render for chatId: ${chatId}`);
          window.dispatchEvent(new CustomEvent('sparkle_messages_synced', { detail: { chatId } }));
        });

        // Step 3: Flush persistent offline interaction queue
        const dueInteractions = PersistentOfflineQueue.getDueInteractions();
        dueInteractions.forEach((item) => {
          socket.emit(item.type, item);
        });

        getChatStore().setSocketStatus('connected');
        logger.log('✅ [SyncCoordinator:SYNC_COMPLETE] Normal Realtime Mode restored');
      } catch (err) {
        logger.error('❌ [SyncCoordinator] Reconnection sync error:', err);
        getChatStore().setSocketStatus('connected');
      } finally {
        isSyncInProgress = false;
      }
    };

    const handleConnect = () => {
      logger.log('⚡ Socket connected, triggering delta sync & privacy reconciliation');
      runReconnectSyncSequence();
      const activeChatId = getChatStore().activeConversationId;
      if (activeChatId && !activeChatId.startsWith('temp_')) {
        reconcilePrivacySettings(activeChatId);
      }
    };

    const handleDisconnect = (reason: string) => {
      logger.warn('🔌 Socket disconnected:', reason);
      getChatStore().setSocketStatus('disconnected');
    };

    const handleNewMessage = (msg: any) => {
      const chatStore = getChatStore();
      const chatId = msg.conversation_id || msg.chat_id || null;
      const myId = useUserStore.getState().user?.user_id || useUserStore.getState().user?.id;
      const activelyViewing = Boolean(chatId && isActivelyViewingChat(chatId));

      if (chatId) {
        chatStore.addMessage(chatId, msg);
      }

      // Live unread badge: standby counters rise only from real incoming
      // messages, and never for the chat the user is actively reading.
      if (msg.sender_id && msg.sender_id !== myId && chatId && !activelyViewing) {
        chatStore.incrementUnreadCount(chatId);
      }

      // If message is from someone else, immediately send Enterprise Session Delivery ACK
      if (msg.sender_id && msg.sender_id !== myId) {
        const messageId = msg.message_id || msg.id;
        if (messageId) {
          socket.emit('message-delivered-ack', {
            messageId,
            sessionId: (socket as any).sessionId || null,
          });
        }
      }

      // ── Sparkle Audio & Foreground Android Notification ──
      // Never play a sound or notify for the user's own outgoing message.
      if (msg.sender_id && msg.sender_id !== myId) {
        const conv = chatId ? chatStore.conversations.find((c) => c.chat_id === chatId) : undefined;
        const userPrefs = useUserStore.getState().user;
        const messagesNotifEnabled = userPrefs?.notifications_messages !== 0;

        if (!conv?.is_muted && messagesNotifEnabled) {
          if (activelyViewing) {
            // Batch 2A: User is actively inside this exact chat.
            // Play dedicated in-chat sound only; do NOT create an Android notification.
            const customSound = chatId ? useThemeStore.getState().getNotificationSound(chatId) : 'default';
            if (customSound && customSound !== 'default' && customSound !== 'system') {
              AudioSessionManager.playSound(customSound as any);
            } else {
              AudioSessionManager.playSound('receive');
            }
          } else if (Capacitor.isNativePlatform() && chatId) {
            // Batch 2B & 2C: User is on Messages list or any other Sparkle screen on Android.
            // Create a normal Android notification (which plays the `messages_v2` channel's
            // normal notification sound natively) and do NOT double-play JS `outchat`.
            void showForegroundMessageNotification(msg, chatId);
          } else {
            // Web / non-native fallback: play normal out-of-chat sound in JS.
            AudioSessionManager.playSound('outchat');
          }
        }
      }
    };

    // Enterprise session-aware delivery update handler
    const handleMessageDeliveredUpdate = (data: { messageId: string; chatId: string; deliveredAt: string; recipientUserId: string }) => {
      const chatStore = getChatStore();
      chatStore.updateMessage(data.chatId, data.messageId, {
        delivered_at: data.deliveredAt,
        status: 'delivered',
      });
      // Advance the chat-list status ratchet so the tick updates without a refresh
      chatStore.updateConversationReceipt(data.chatId, 'delivered', data.deliveredAt);
    };

    // Enterprise tri-condition read update handler
    const handleMessageReadUpdate = (data: { chatId: string; messageIds?: string[]; readAt?: string; readerUserId?: string; userId?: string }) => {
      const myId = useUserStore.getState().user?.user_id || useUserStore.getState().user?.id;
      const readerId = data.readerUserId || data.userId;
      
      // If the read event came from another user, mark ALL our sent messages in this chat as READ (blue ticks)
      if (readerId && myId && String(readerId).toLowerCase() === String(myId).toLowerCase()) {
        return;
      }

      const readTime = data.readAt || new Date().toISOString();
      const chatStore = getChatStore();
      const msgs = chatStore.messagesByConversation[data.chatId] || [];

      msgs.forEach((m) => {
        const msgSenderId = m.sender_id || (m as any).senderId;
        const isFromMe = msgSenderId && myId && String(msgSenderId).toLowerCase() === String(myId).toLowerCase();

        if (isFromMe) {
          const msgId = m.message_id || (m as any).id;
          if (!data.messageIds || data.messageIds.length === 0 || data.messageIds.includes(msgId)) {
            chatStore.updateMessage(data.chatId, msgId, {
              read_at: readTime,
              delivered_at: m.delivered_at || readTime,
              status: 'read',
              is_read: true,
            });
          }
        }
      });

      // Advance the chat-list status ratchet so blue ticks appear without a page refresh
      chatStore.updateConversationReceipt(data.chatId, 'read', readTime);
    };

    // NOTE: legacy 'messages-delivered'/'messages-read' listeners removed —
    // the server now emits only the canonical 'message-delivered-update' /
    // 'message-read-update' events (identical payloads, single broadcast).

    const handleMessagePinned = (data: { messageId: string; chatId: string; pinnedBy: string }) => {
      getChatStore().updateMessage(data.chatId, data.messageId, { pinned: true, pinned_by: data.pinnedBy, pinned_at: new Date().toISOString() });
    };

    const handleMessageUnpinned = (data: { messageId: string; chatId: string }) => {
      getChatStore().updateMessage(data.chatId, data.messageId, { pinned: false, pinned_by: null, pinned_at: undefined });
    };

    const handleMessageEdited = (data: { messageId: string; chatId: string; content: string; editedAt?: string; edited_at?: string; is_edited?: boolean }) => {
      getChatStore().editMessage(data.chatId, data.messageId, data.content);
      window.dispatchEvent(new CustomEvent('sparkle_message_edited', { detail: data }));
    };

    const handleMessageDeletedEveryone = (data: { messageId: string; chatId: string }) => {
      getChatStore().deleteMessageForEveryone(data.chatId, data.messageId, 'This message was deleted');
    };

    const handleMessageDeletedMe = (data: { messageId: string; chatId: string }) => {
      getChatStore().deleteMessageLocal(data.chatId, data.messageId);
    };

    const handleDeleteRejected = (data: { messageId: string; chatId: string; originalContent?: string; reason?: string }) => {
      logger.warn(`[DeleteRejected] Deletion rejected by server for msg ${data.messageId}: ${data.reason}`);
      if (data.originalContent && data.chatId) {
        getChatStore().editMessage(data.chatId, data.messageId, data.originalContent);
      }
    };

    const handleNewReaction = (data: { messageId: string; chatId: string; userId: string; emoji: string }) => {
      getChatStore().addReaction(data.chatId, data.messageId, data.userId, data.emoji);
    };

    const handleReactionRemoved = (data: { messageId: string; chatId: string; userId: string; emoji: string }) => {
      getChatStore().removeReaction(data.chatId, data.messageId, data.userId, data.emoji);
    };

    const handleNewGroupCreated = async (_data: { chatId: string }) => {
      try {
        const res = await api.get('/messages/inbox');
        const list = Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? res.data : [];
        getChatStore().setConversations(list);
      } catch (err) {
        logger.error('Failed to update conversations on group creation event:', err);
      }
    };

    const handleOperationConfirmed = (data: { operationId?: string; event_id?: string; sequence_no?: number; type?: string }) => {
      if (data.operationId) {
        PersistentOfflineQueue.acknowledgeInteraction(data.operationId);
      }
    };

    const handleOperationFailed = (data: { operationId?: string; error?: string }) => {
      if (data.operationId) {
        PersistentOfflineQueue.acknowledgeInteraction(data.operationId);
      }
      logger.warn('[MessageSocket] Interaction failed on server:', data.error);
    };

    const handleOnboardingStatusChanged = (data: { status: string; showOnboarding: boolean; completedAt?: string }) => {
      logger.log('⚡ [Socket] Official onboarding status updated:', data);
      window.dispatchEvent(new CustomEvent('sparkle_onboarding_status_changed', { detail: data }));
    };

    const handleConversationPrivacyUpdated = (data: any) => {
      logger.log('🔒 [Socket] conversation_privacy_updated received:', data);
      const chatId = data.chatId || data.chat_id;
      const senderId = data.senderId || data.sender_id || data.setterId;
      const privacyVersion = data.privacyVersion || data.privacy_version;

      const canCopy = data.permissions?.canCopy !== undefined
        ? (data.permissions.canCopy === true || data.permissions.canCopy === 1)
        : (data.privacySettings
            ? (data.privacySettings.allow_copy !== 0 && data.privacySettings.allow_copy !== false && data.privacySettings.allow_copy !== '0' && data.privacySettings.allow_copy !== 'false' && !data.privacySettings.copyProtection)
            : false);

      const canForward = data.permissions?.canForward !== undefined
        ? (data.permissions.canForward === true || data.permissions.canForward === 1)
        : (data.privacySettings
            ? (data.privacySettings.allow_forward !== 0 && data.privacySettings.allow_forward !== false && data.privacySettings.allow_forward !== '0' && data.privacySettings.allow_forward !== 'false' && !data.privacySettings.forwardProtection)
            : false);

      if (chatId && senderId) {
        getChatStore().updateSenderMessagePermissions(chatId, senderId, { canCopy, canForward }, privacyVersion);
      }

      window.dispatchEvent(new CustomEvent('sparkle_privacy_updated', { detail: data }));
    };

    const handleMessagePinnedUpdated = (data: { messageId: string; chatId: string; pinned: boolean }) => {
      getChatStore().updateMessage(data.chatId, data.messageId, { pinned: data.pinned });
    };

    const handleSyncResponse = (data: { chatId: string; events?: any[] }) => {
      if (Array.isArray(data.events)) {
        const chatStore = getChatStore();
        data.events.forEach(evt => {
          let payload = evt.payload;
          if (typeof payload === 'string') {
            try { payload = JSON.parse(payload); } catch {}
          }
          if (evt.event_type === 'reaction_added') {
            chatStore.addReaction(data.chatId, payload.messageId, payload.userId, payload.emoji);
          } else if (evt.event_type === 'reaction_removed') {
            chatStore.removeReaction(data.chatId, payload.messageId, payload.userId, payload.emoji || '');
          } else if (evt.event_type === 'message_edited') {
            chatStore.editMessage(data.chatId, payload.messageId, payload.content);
          } else if (evt.event_type === 'message_deleted') {
            chatStore.deleteMessageForEveryone(data.chatId, payload.messageId, '[This message was deleted]');
          } else if (evt.event_type === 'message_pinned') {
            chatStore.updateMessage(data.chatId, payload.messageId, { pinned: true });
          } else if (evt.event_type === 'message_unpinned') {
            chatStore.updateMessage(data.chatId, payload.messageId, { pinned: false });
          }
        });
      }
    };

    const handleConversationUpdated = (data: { chatId: string; action: string; userId?: string; [key: string]: any }) => {
      const chatStore = getChatStore();
      
      // We process this even if it's from us, in case it's a different tab syncing
      if (data.action === 'archived' || data.action === 'unarchived') {
        chatStore.toggleArchive(data.chatId, data.action === 'archived');
      } else if (data.action === 'deleted') {
        chatStore.toggleDelete(data.chatId);
      } else if (data.action === 'pinned' || data.action === 'unpinned') {
        chatStore.togglePin(data.chatId, data.action === 'pinned');
      } else if (data.action === 'favorited' || data.action === 'unfavorited') {
        chatStore.toggleFavorite(data.chatId, data.action === 'favorited');
      } else if (data.action === 'priority_on' || data.action === 'priority_off') {
        chatStore.togglePriority(data.chatId, data.action === 'priority_on');
      }
    };

    const handleSparklyStreamChunk = (data: { chatId: string; messageId: string; text: string; fullContent: string }) => {
      getChatStore().updateMessage(data.chatId, data.messageId, {
        content: data.fullContent,
        is_sparkly_bot: true
      });
    };

    const handleSparklyStreamCards = (data: { chatId: string; messageId: string; cards: any[] }) => {
      getChatStore().updateMessage(data.chatId, data.messageId, {
        structured_data: { cards: data.cards } as any,
        is_sparkly_bot: true
      });
    };

    const handleSparklyStreamComplete = (data: { chatId: string; messageId: string; finalMessage: any }) => {
      getChatStore().updateMessage(data.chatId, data.messageId, {
        ...data.finalMessage,
        is_sparkly_bot: true
      });
      window.dispatchEvent(new CustomEvent('sparkle_messages_synced', { detail: { chatId: data.chatId } }));
    };

    const handleOnlineOrFocus = () => {
      if (socket.connected) {
        logger.log('⚡ Connection/Focus trigger detected, running SyncCoordinator sequence');
        runReconnectSyncSequence();
      }
    };

    window.addEventListener('online', handleOnlineOrFocus);
    window.addEventListener('focus', handleOnlineOrFocus);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') handleOnlineOrFocus();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // If socket is already connected when hook runs, trigger sync immediately
    if (socket.connected) {
      runReconnectSyncSequence();
    }

    const handleConversationBlocked = (data: { chatId?: string; partnerId?: string; isBlockedByMe?: boolean; amIBlocked?: boolean }) => {
      logger.log('⛔ [Socket] conversation_blocked event received:', data);
      const chatStore = getChatStore();
      const targetId = data.chatId || data.partnerId;
      if (targetId) {
        chatStore.setConversationBlockState(targetId, {
          is_blocked: true,
          is_blocked_by_me: !!data.isBlockedByMe,
          am_i_blocked: !!data.amIBlocked,
          conversation_status: 'blocked',
          can_send_messages: false
        });
      }
      window.dispatchEvent(new CustomEvent('sparkle_conversation_blocked', { detail: data }));
    };

    const handleConversationUnblocked = (data: { chatId?: string; partnerId?: string }) => {
      logger.log('🟢 [Socket] conversation_unblocked event received:', data);
      const chatStore = getChatStore();
      const targetId = data.chatId || data.partnerId;
      if (targetId) {
        chatStore.setConversationBlockState(targetId, {
          is_blocked: false,
          is_blocked_by_me: false,
          am_i_blocked: false,
          conversation_status: 'active',
          can_send_messages: true
        });
      }
      window.dispatchEvent(new CustomEvent('sparkle_conversation_unblocked', { detail: data }));
    };

    const handleMessageError = (data: { error?: string; code?: string; isBlocked?: boolean; chatId?: string; clientMessageId?: string }) => {
      logger.warn('⚠️ [Socket] message-error received:', data);
      if (data.isBlocked || data.code === 'MESSAGE_BLOCKED' || data.error?.includes('blocked')) {
        if (data.clientMessageId) {
          PersistentOfflineQueue.markBlocked(data.clientMessageId);
        }
        if (data.chatId && data.clientMessageId) {
          getChatStore().updateMessage(data.chatId, data.clientMessageId, { status: 'blocked' });
          getChatStore().setConversationBlockState(data.chatId, {
            is_blocked: true,
            conversation_status: 'blocked',
            can_send_messages: false
          });
        }
      }
    };

    const handleMessagesExpired = (data: { chatId: string; messageIds: string[] }) => {
      if (data?.chatId && Array.isArray(data.messageIds)) {
        getChatStore().removeExpiredMessages(data.chatId, data.messageIds);
      }
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    if (socket.connected) {
      void runReconnectSyncSequence();
    }
    socket.on('new-message', handleNewMessage);
    socket.on('receive_message', handleNewMessage);
    socket.on('message-delivered-update', handleMessageDeliveredUpdate);
    socket.on('message-read-update', handleMessageReadUpdate);
    socket.on('messages_expired', handleMessagesExpired);
    socket.on('message-pinned', handleMessagePinned);
    socket.on('message-unpinned', handleMessageUnpinned);
    socket.on('message-pinned-updated', handleMessagePinnedUpdated);
    socket.on('message-edited', handleMessageEdited);
    socket.on('message-deleted-everyone', handleMessageDeletedEveryone);
    socket.on('message-deleted-me', handleMessageDeletedMe);
    socket.on('delete-rejected', handleDeleteRejected);
    socket.on('new-reaction', handleNewReaction);
    socket.on('reaction-removed', handleReactionRemoved);
    socket.on('new_group_created', handleNewGroupCreated);
    socket.on('operation-confirmed', handleOperationConfirmed);
    socket.on('operation-failed', handleOperationFailed);
    socket.on('sync-response', handleSyncResponse);
    socket.on('official_onboarding_status_changed', handleOnboardingStatusChanged);
    socket.on('conversation_privacy_updated', handleConversationPrivacyUpdated);
    socket.on('conversation_updated', handleConversationUpdated);
    socket.on('sparkly-stream-chunk', handleSparklyStreamChunk);
    socket.on('sparkly-stream-cards', handleSparklyStreamCards);
    socket.on('sparkly-stream-complete', handleSparklyStreamComplete);
    socket.on('conversation_blocked', handleConversationBlocked);
    socket.on('conversation_unblocked', handleConversationUnblocked);
    socket.on('message-error', handleMessageError);

    // Live Location Listeners
    const handleLiveLocationStarted = (data: any) => {
      window.dispatchEvent(new CustomEvent('sparkle_live_location_started', { detail: data }));
    };
    const handleLiveLocationUpdate = (data: any) => {
      window.dispatchEvent(new CustomEvent('sparkle_live_location_update', { detail: data }));
    };
    const handleLiveLocationStopped = (data: any) => {
      window.dispatchEvent(new CustomEvent('sparkle_live_location_stopped', { detail: data }));
    };

    const handleDisappearingMessagesUpdate = (data: { chatId: string; duration: number; version?: number; systemMessage?: any }) => {
      if (data?.chatId) {
        getChatStore().setDisappearingDuration(data.chatId, data.duration, data.version);
        window.dispatchEvent(new CustomEvent('sparkle_disappearing_update', { detail: data }));
      }
    };

    const handleNicknameUpdated = (data: { chatId: string; targetUserId: string; nickname?: string | null; version?: number }) => {
      if (data?.chatId && data?.targetUserId) {
        getChatStore().setChatNickname(data.chatId, data.targetUserId, data.nickname || null);
        window.dispatchEvent(new CustomEvent('sparkle_nickname_updated', { detail: data }));
      }
    };

    socket.on('live_location_started', handleLiveLocationStarted);
    socket.on('live_location_update', handleLiveLocationUpdate);
    socket.on('live_location_stopped', handleLiveLocationStopped);
    socket.on('disappearing_messages_update', handleDisappearingMessagesUpdate);
    socket.on('chat:nickname_updated', handleNicknameUpdated);
    socket.on('nickname_updated', handleNicknameUpdated);

    return () => {
      window.removeEventListener('online', handleOnlineOrFocus);
      window.removeEventListener('focus', handleOnlineOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);

      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('new-message', handleNewMessage);
      socket.off('receive_message', handleNewMessage);
      socket.off('message-delivered-update', handleMessageDeliveredUpdate);
      socket.off('message-read-update', handleMessageReadUpdate);
      socket.off('messages_expired', handleMessagesExpired);
      socket.off('message-pinned', handleMessagePinned);
      socket.off('message-unpinned', handleMessageUnpinned);
      socket.off('message-pinned-updated', handleMessagePinnedUpdated);
      socket.off('message-edited', handleMessageEdited);
      socket.off('message-deleted-everyone', handleMessageDeletedEveryone);
      socket.off('message-deleted-me', handleMessageDeletedMe);
      socket.off('delete-rejected', handleDeleteRejected);
      socket.off('new-reaction', handleNewReaction);
      socket.off('reaction-removed', handleReactionRemoved);
      socket.off('new_group_created', handleNewGroupCreated);
      socket.off('operation-confirmed', handleOperationConfirmed);
      socket.off('operation-failed', handleOperationFailed);
      socket.off('sync-response', handleSyncResponse);
      socket.off('official_onboarding_status_changed', handleOnboardingStatusChanged);
      socket.off('conversation_privacy_updated', handleConversationPrivacyUpdated);
      socket.off('conversation_updated', handleConversationUpdated);
      socket.off('sparkly-stream-chunk', handleSparklyStreamChunk);
      socket.off('sparkly-stream-cards', handleSparklyStreamCards);
      socket.off('sparkly-stream-complete', handleSparklyStreamComplete);
      socket.off('conversation_blocked', handleConversationBlocked);
      socket.off('conversation_unblocked', handleConversationUnblocked);
      socket.off('message-error', handleMessageError);
      socket.off('live_location_started', handleLiveLocationStarted);
      socket.off('live_location_update', handleLiveLocationUpdate);
      socket.off('live_location_stopped', handleLiveLocationStopped);
      socket.off('disappearing_messages_update', handleDisappearingMessagesUpdate);
      socket.off('chat:nickname_updated', handleNicknameUpdated);
      socket.off('nickname_updated', handleNicknameUpdated);
    };
  }, [socket]);
};
