import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { useChatStore } from '../store/chatStore';
import { useUserStore } from '../store/userStore';

let isAppForegrounded = typeof document === 'undefined' ? true : document.visibilityState === 'visible';

/**
 * Authoritative check for whether the user is actively viewing `chatId` right now.
 * Requires an authenticated session, foregrounded app, visible document, and matching
 * `activeConversationId` in chatStore.
 */
export function isActivelyViewingChat(chatId?: string | null): boolean {
  if (!chatId) return false;
  const { isAuthenticated, user } = useUserStore.getState();
  if (!isAuthenticated || !(user?.user_id || user?.id)) return false;
  if (!isAppForegrounded) return false;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
    return false;
  }
  const activeId = useChatStore.getState().activeConversationId;
  return Boolean(activeId && String(activeId) === String(chatId));
}

export function isAppCurrentlyForegrounded(): boolean {
  if (!isAppForegrounded) return false;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
    return false;
  }
  return true;
}

/**
 * Clears activeConversationId when the app leaves the foreground, locks, or
 * switches/logs out of an account so incoming messages trigger normal Android
 * notifications & sounds.
 */
export function registerActiveChatLifecycleGuard(): () => void {
  const clearActiveChat = () => {
    const store = useChatStore.getState();
    if (store.activeConversationId) {
      store.setActiveConversationId(null);
    }
  };

  const onVisibilityChange = () => {
    if (typeof document === 'undefined') return;
    isAppForegrounded = document.visibilityState === 'visible';
    if (!isAppForegrounded) {
      clearActiveChat();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  let appStateHandle: { remove: () => Promise<void> } | null = null;
  if (Capacitor.isNativePlatform()) {
    CapApp.addListener('appStateChange', ({ isActive }) => {
      isAppForegrounded = isActive;
      if (!isActive) {
        clearActiveChat();
      }
    }).then((h) => {
      appStateHandle = h;
    }).catch(() => {});
  }

  let prevAuthKey = `${useUserStore.getState().isAuthenticated}|${useUserStore.getState().activeAccountId || ''}|${useUserStore.getState().user?.user_id || useUserStore.getState().user?.id || ''}`;
  const unsubUser = useUserStore.subscribe((state) => {
    const nextKey = `${state.isAuthenticated}|${state.activeAccountId || ''}|${state.user?.user_id || state.user?.id || ''}`;
    if (nextKey !== prevAuthKey) {
      prevAuthKey = nextKey;
      clearActiveChat();
    }
  });

  return () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (appStateHandle) {
      appStateHandle.remove().catch(() => {});
    }
    unsubUser();
  };
}
