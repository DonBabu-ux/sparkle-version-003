import { useEffect } from 'react';
import { useUserStore } from '../store/userStore';
import { ensureFreshAccessToken } from '../services/tokenRefresh';

/**
 * Keep a signed-in session alive without the user ever re-authenticating.
 *
 * The access token is deliberately short-lived, so a long session depends on it
 * being renewed continuously. `ensureFreshAccessToken` is otherwise only called
 * at boot and by the socket layer, which means an idle tab renews only when it
 * happens to fire its next request — and that request eats a 401 first.
 *
 * This renews ahead of expiry instead:
 *   - when the tab becomes visible again (the common case: user returns)
 *   - when the window regains focus
 *   - when the device comes back online
 *   - on a slow interval as a backstop for a tab that never blurs
 *
 * It does nothing when signed out, and never ships a token on its own - only
 * renewing an existing one.
 */
export function useSessionKeepAlive(): void {
    useEffect(() => {
        if (typeof window === 'undefined') return;
        if (!useUserStore.getState().isAuthenticated) return;

        let cancelled = false;

        // Renew well inside the access-token lifetime rather than right at the
        // edge, so a slow response cannot land after the token has expired.
        const renew = () => {
            if (cancelled) return;
            if (!useUserStore.getState().isAuthenticated) return;
            void ensureFreshAccessToken(120_000).catch(() => {
                /* refreshTokenOnce already handles the definitive-failure path */
            });
        };

        const onVisible = () => { if (document.visibilityState === 'visible') renew(); };
        const onFocus = () => renew();
        const onOnline = () => renew();

        // Backstop: 10 minutes is comfortably inside a 15-minute access token.
        const timer = window.setInterval(renew, 10 * 60 * 1000);

        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onFocus);
        window.addEventListener('online', onOnline);

        return () => {
            cancelled = true;
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onFocus);
            window.removeEventListener('online', onOnline);
        };
    }, []);
}

export default useSessionKeepAlive;