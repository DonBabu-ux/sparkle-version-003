import { useEffect, useState, useRef, Suspense } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { OtaKit } from '@otakit/capacitor-updater';
import { useUserStore } from './store/userStore';
import { authApi } from './api/api';
import { lazyWithRetry } from './utils/lazyWithRetry';
const SparkleAIScreen = lazyWithRetry(() => import('./pages/ai/SparkleAIScreen'));
// import StudyAssistantScreen from './pages/ai/StudyAssistantScreen';
// import CaptionGeneratorScreen from './pages/ai/CaptionGeneratorScreen';
// import BioGeneratorScreen from './pages/ai/BioGeneratorScreen';
const SearchSparkleScreen = lazyWithRetry(() => import('./pages/ai/SearchSparkleScreen'));
const FriendDiscoveryScreen = lazyWithRetry(() => import('./pages/ai/FriendDiscoveryScreen'));
import { OTAUpdateProvider } from './components/OTAUpdateProvider';
import { MotionConfig } from 'framer-motion';
import { GlobalThemeProvider } from './components/GlobalThemeProvider';
const LearnMorePage = lazyWithRetry(() => import('./pages/LearnMorePage'));
import { CameraProvider } from './components/camera/CameraProvider';
import { NetworkStatusProvider } from './components/NetworkStatusProvider';
import { OfflineIndicator } from './components/OfflineIndicator';
import { DialogHost } from './components/ui/DialogHost';
import { CallProvider } from './components/CallProvider';
import { PermissionModalProvider } from './components/PermissionRequestModal';
import './context/SocketProvider';
import { SoundProvider, handleNotificationSound } from './context/SoundProvider';
import { CallOverlay } from './components/CallOverlay';
import { AppLockOverlay } from './components/security/AppLockOverlay';
import { UploadManager } from './services/UploadManager';
import { initPushNotifications, startPushAuthSync, showForegroundHeadsUp } from './services/PushService';
import { registerActiveChatLifecycleGuard } from './utils/activeChatContext';
import { ensureWebPushSubscription, startWebPushAuthSync } from './services/WebPushService';
import { smartReminderService } from './services/smartReminders/SmartReminderService';
import {
  initIntelligenceSystem,
  activityTracker,
  navigationIntelligenceService,
} from './services/intelligence';
import UploadNotificationCenter from './components/notifications/UploadNotificationCenter';
import { useSocket } from './hooks/useSocket';
import { useFeedStore } from './store/feedStore';
import { useNotificationStore } from './store/notificationStore';
import { useLiveStore } from './store/liveStore';
import api from './api/api';

// Phase 1 — Core
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard'));
const Login = lazyWithRetry(() => import('./pages/Login'));
const Profile = lazyWithRetry(() => import('./pages/Profile'));
const Marketplace = lazyWithRetry(() => import('./pages/Marketplace'));
const Groups = lazyWithRetry(() => import('./pages/Groups'));
const Messages = lazyWithRetry(() => import('./pages/Messages'));
const MessagesSettings = lazyWithRetry(() => import('./pages/MessagesSettings'));
const Settings = lazyWithRetry(() => import('./pages/Settings'));
const SecurityCentre = lazyWithRetry(() => import('./pages/SecurityCentre'));
const ChangePassword = lazyWithRetry(() => import('./pages/ChangePassword'));
import CrossDeviceSecurityAlertOverlay from './components/security/CrossDeviceSecurityAlertOverlay';
import { NotificationPermissionReminder } from './components/NotificationPermissionReminder';
const AdvancedSettings = lazyWithRetry(() => import('./pages/AdvancedSettings'));
const AdvancedSettingsDetail = lazyWithRetry(() => import('./pages/AdvancedSettingsDetail'));
const AppUpdates = lazyWithRetry(() => import('./pages/AppUpdates'));
const PermissionsPage = lazyWithRetry(() => import('./pages/PermissionsPage'));
const SmartRemindersSettings = lazyWithRetry(() => import('./pages/SmartRemindersSettings'));
const IntelligencePrivacySettings = lazyWithRetry(() => import('./pages/IntelligencePrivacySettings'));
const StorySettingsHub = lazyWithRetry(() => import('./pages/StorySettingsHub'));
const Notifications = lazyWithRetry(() => import('./pages/Notifications'));
const Search = lazyWithRetry(() => import('./pages/Search'));
const SearchHistory = lazyWithRetry(() => import('./pages/SearchHistory'));
const AdminDashboard = lazyWithRetry(() => import('./pages/AdminDashboard'));
const AdminIntelligenceDashboard = lazyWithRetry(() => import('./pages/admin/AdminIntelligenceDashboard'));
const AdminUnlock = lazyWithRetry(() => import('./pages/admin/AdminUnlock'));
import AdminLayout from './components/admin/AdminLayout';
import { clearAdminSession } from './api/api';
const StorageIntelligencePanel = lazyWithRetry(() => import('./pages/StorageIntelligencePanel'));
const PostDetail = lazyWithRetry(() => import('./pages/PostDetail'));
const StoryViewer = lazyWithRetry(() => import('./pages/StoryViewer'));
const SecurityFeatureInfoPage = lazyWithRetry(() => import('./pages/SecurityFeatureInfoPage'));
const GroupDetail = lazyWithRetry(() => import('./pages/GroupDetail'));
const CreateGroup = lazyWithRetry(() => import('./pages/CreateGroup'));
const GroupAdmin = lazyWithRetry(() => import('./pages/GroupAdmin'));
const Confessions = lazyWithRetry(() => import('./pages/Confessions'));
const ListingDetail = lazyWithRetry(() => import('./pages/ListingDetail'));
const SellItem = lazyWithRetry(() => import('./pages/SellItem'));
const SellerProfile = lazyWithRetry(() => import('./pages/SellerProfile'));
const Wishlist = lazyWithRetry(() => import('./pages/Wishlist'));
const SkillMarket = lazyWithRetry(() => import('./pages/SkillMarket'));
const SkillHub = lazyWithRetry(() => import('./pages/SkillHub'));
const Signup = lazyWithRetry(() => import('./pages/Signup'));
const ForgotPassword = lazyWithRetry(() => import('./pages/ForgotPassword'));
const ResetPassword = lazyWithRetry(() => import('./pages/ResetPassword'));
const VerifyEmail = lazyWithRetry(() => import('./pages/VerifyEmail'));
const Orders = lazyWithRetry(() => import('./pages/Orders'));
const OrderDetail = lazyWithRetry(() => import('./pages/OrderDetail'));
const MyListings = lazyWithRetry(() => import('./pages/MyListings'));
const ReportListing = lazyWithRetry(() => import('./pages/ReportListing'));
const MarketplaceOrder = lazyWithRetry(() => import('./pages/MarketplaceOrder'));
const MarketplaceSafety = lazyWithRetry(() => import('./pages/MarketplaceSafety'));
import MarketplaceModals from './components/modals/MarketplaceModals';
const MarketplaceChat = lazyWithRetry(() => import('./pages/MarketplaceChat'));
const MarketplaceSettings = lazyWithRetry(() => import('./pages/MarketplaceSettings'));
const Disputes = lazyWithRetry(() => import('./pages/Disputes'));
const SparklyBot = lazyWithRetry(() => import('./pages/SparklyBot'));

// Phase 2 — Social & Community
const Clubs = lazyWithRetry(() => import('./pages/Clubs'));
const ClubDetail = lazyWithRetry(() => import('./pages/ClubDetail'));
const Events = lazyWithRetry(() => import('./pages/Events'));
const EventsAdmin = lazyWithRetry(() => import('./pages/EventsAdmin'));
const Connect = lazyWithRetry(() => import('./pages/Connect'));
const FollowRequests = lazyWithRetry(() => import('./pages/FollowRequests'));

// Phase 3 — Content & Discovery
const Polls = lazyWithRetry(() => import('./pages/Polls'));
const PollDetail = lazyWithRetry(() => import('./pages/PollDetail'));
const Hashtag = lazyWithRetry(() => import('./pages/Hashtag'));
const Explore = lazyWithRetry(() => import('./pages/Explore'));
const Moments = lazyWithRetry(() => import('./pages/Moments'));
const MomentStudio = lazyWithRetry(() => import('./pages/MomentStudio'));
const CreateReelFlow = lazyWithRetry(() => import('./features/reels/CreateReelFlow'));
const ReelDrafts = lazyWithRetry(() => import('./features/reels/components/DraftsPage'));
const CreateStickerPage = lazyWithRetry(() => import('./features/reels/components/CreateStickerPage'));
const CreateStory = lazyWithRetry(() => import('./pages/CreateStory'));
const StorySnapshot = lazyWithRetry(() => import('./pages/StorySnapshot'));
const Streams = lazyWithRetry(() => import('./pages/Streams'));
const ProfessionalDashboard = lazyWithRetry(() => import('./pages/ProfessionalDashboard'));
import GlobalEffects from './components/GlobalEffects';
import LoadingBar from './components/LoadingBar';
import { TikTokHearts } from './components/TikTokHearts';
import PresenceManager from './components/PresenceManager';

// Phase 4 — Utility
const LostFound = lazyWithRetry(() => import('./pages/LostFound'));
const Support = lazyWithRetry(() => import('./pages/Support'));
const TicketDetail = lazyWithRetry(() => import('./pages/Support/TicketDetail'));
const AccountsCenter = lazyWithRetry(() => import('./pages/AccountsCenter'));
const Memories = lazyWithRetry(() => import('./pages/Memories'));
const Gallery = lazyWithRetry(() => import('./pages/Gallery'));
const Verified = lazyWithRetry(() => import('./pages/Verified'));
const Invite = lazyWithRetry(() => import('./pages/Invite'));
const Help = lazyWithRetry(() => import('./pages/Help'));
const HelpCategory = lazyWithRetry(() => import('./pages/HelpCategory'));
const HelpArticle = lazyWithRetry(() => import('./pages/HelpArticle'));
const ReportIssue = lazyWithRetry(() => import('./pages/ReportIssue'));
const Onboarding = lazyWithRetry(() => import('./pages/Onboarding'));
import OnboardingSheet from './components/onboarding/OnboardingSheet';
const Developer = lazyWithRetry(() => import('./pages/Developer'));

const BlockedUsers = lazyWithRetry(() => import('./pages/BlockedUsers'));
import AudioDiagnostics from './audio/diagnostics/AudioDiagnostics';

// Phase 5 — Public & Static
const About = lazyWithRetry(() => import('./pages/About'));
const LegalViewer = lazyWithRetry(() => import('./pages/LegalViewer'));
const NotFound = lazyWithRetry(() => import('./pages/NotFound'));

// New Creator Dashboard Sub-Routes
const Ads = lazyWithRetry(() => import('./pages/Ads'));
const CreatorStudio = lazyWithRetry(() => import('./pages/CreatorStudio'));
const CreatorAnalytics = lazyWithRetry(() => import('./pages/CreatorAnalytics'));
const WalletHistory = lazyWithRetry(() => import('./pages/WalletHistory'));
import { getRoleFromToken } from './utils/tokenUtils';
import { getPostLoginRoute, resolveAdminAccess } from './utils/adminRoute';
import { ensureFreshAccessToken } from './services/tokenRefresh';
import { useSessionKeepAlive } from './hooks/useSessionKeepAlive';
import { useAppPermissions } from './hooks/useAppPermissions';

import { SplashScreen } from './components/ui/SplashScreen';
import { isDefinitiveAuthFailure } from './utils/startupAuth';
import { installGlobalImageFallback } from './utils/imageFallback';
import { logger } from './utils/logger';
import PageShell from './components/PageShell';
import SparkleHubPage from './pages/SparkleHubPage';
import InviteLandingPage from './pages/InviteLandingPage';
const DataCentre = lazyWithRetry(() => import('./pages/DataCentre'));
const AccountRecoveryPortal = lazyWithRetry(() => import('./pages/AccountRecoveryPortal'));

function App() {
  const { isAuthenticated, token, user } = useUserStore();

  // The admin elevation session lives only while you are inside /admin:
  // leaving the admin area drops it, so the next visit re-asks for the admin
  // password (the account session above is untouched by this).
  const location = useLocation();
  useEffect(() => {
    if (!location.pathname.startsWith('/admin')) clearAdminSession();
    navigationIntelligenceService.onRouteChange(location.pathname);
  }, [location.pathname]);

  // Zustand persist hydrates synchronously from localStorage on subsequent
  // loads — check immediately so the splash NEVER appears on SPA navigation
  // or page reloads where the user is already logged in.
  const [hydrated, setHydrated] = useState(() => {
    try { return useUserStore.persist.hasHydrated(); } catch { return false; }
  });
  const [navigationCompleted, setNavigationCompleted] = useState(() => {
    try { return useUserStore.persist.hasHydrated(); } catch { return false; }
  });

  // Initialize Local-First Encrypted User Intelligence System safely
  useEffect(() => {
    if (!hydrated) return;
    const uid = user?.user_id || user?.id || null;
    void initIntelligenceSystem(uid);
  }, [hydrated]);

  useEffect(() => {
    const uid = user?.user_id || user?.id || null;
    activityTracker.setAuthenticatedUser(uid);
  }, [user?.user_id, user?.id]);
  const navigate = useNavigate();
  const uploadManagerInitRef = useRef(false);
  const pushInitRef = useRef(false);
  const socket = useSocket();
  const { setStories } = useFeedStore();

  // Any <img> whose load fails (dead CDN/link) swaps to the no-image placeholder
  useEffect(() => installGlobalImageFallback(), []);

  // Helper function to manage safe navigation decision
  const performStartupNavigation = (target: string) => {
    if (navigationCompleted) return;

    const currentPath = window.location.pathname;
    const isPublic = [
      '/login',
      '/signup',
      '/forgot-password',
      '/reset-password',
      '/verify-email',
      '/about',
      '/ai',
      '/legal',
      '/onboarding',
      '/onboarding/about',
      '/onboarding/sheets',
      '/onboarding/sheet',
      '/get-started',
    ].some(
      p => currentPath.startsWith(p)
    ) || Boolean(currentPath.match(/^\/invite\/.+/));

    logger.log(`[Navigation] Target: ${target}, Current: ${currentPath}, isPublic: ${isPublic}`);

    // Ensure hydration state is set
    setHydrated(true);

    if (isPublic) {
      logger.log(`[Navigation] Preserving public path: ${currentPath}`);
      if (currentPath.startsWith('/signup')) {
        logger.log('NAVIGATING TO SIGNUP');
      }
      setNavigationCompleted(true);
      return;
    }

    if (target === '/dashboard') {
      // Preserve deep links across full reloads (e.g. /messages?chat=X,
      // /profile/username) — only force /dashboard from root or auth-flow pages.
      const isAuthFlow = currentPath.startsWith('/login');
      if (!isAuthFlow && currentPath !== '/' && currentPath !== '/dashboard') {
        logger.log(`NAVIGATING TO PRESERVED DEEP LINK: ${currentPath}${window.location.search}`);
        navigate(`${currentPath}${window.location.search}`);
      } else {
        logger.log('NAVIGATING TO DASHBOARD');
        navigate('/dashboard');
      }
    } else {
      let seenOnboarding = false;
      try {
        seenOnboarding = localStorage.getItem('sparkle_onboarding_seen') === '1';
      } catch { /* storage blocked */ }
      if (seenOnboarding) {
        logger.log('NAVIGATING TO LOGIN');
        navigate('/login');
      } else {
        logger.log('NAVIGATING TO GET STARTED');
        navigate('/onboarding');
      }
    }
    setNavigationCompleted(true);
  };

  // 1️⃣ Splash Mounted Log
  useEffect(() => {
    logger.log('SPLASH MOUNTED');
  }, []);

  // One-time app-open permission pass (notifications, camera, microphone) —
  // runs after the first authenticated boot, never blocks startup.
  useAppPermissions();

  // 2️⃣ Hard Fail-safe Watchdog Timer
  useEffect(() => {
    logger.log('[Failsafe] Starting 5s startup watchdog');
    const watchdog = setTimeout(() => {
      if (!navigationCompleted) {
        // H24: a slow boot (DB blip → 5s+ validate) must not bounce a valid
        // session to /login — navigate by the session we actually have.
        logger.warn("Startup timeout reached — navigating by session state");
        performStartupNavigation(useUserStore.getState().isAuthenticated ? '/dashboard' : '/login');
      }
    }, 5000);
    return () => clearTimeout(watchdog);
  }, [navigationCompleted]);

  // 3️⃣ Unified Startup Initialization Sequence
  useEffect(() => {
    logger.log('[Startup] Beginning unified init');
    const runInit = async () => {
      // 1. Hydration Phase
      try {
        if (useUserStore.persist.hasHydrated()) {
          logger.log('[Startup] Persist already hydrated');
          setHydrated(true);
        } else {
          logger.log('[Startup] Waiting for persist hydration');
          await Promise.race([
            new Promise<void>((resolve) => {
              useUserStore.persist.onFinishHydration(() => {
                logger.log('[Startup] Persist hydration finished');
                setHydrated(true);
                resolve();
              });
            }),
            new Promise<void>((_, reject) =>
              setTimeout(() => reject(new Error('Zustand hydration timeout')), 2000)
            )
          ]);
        }
      } catch (hydrationError) {
        logger.warn('❌ Hydration validation failed (falling back):', hydrationError);
        setHydrated(true);
      }

      // Read current values directly from store state to ensure we have post-hydration values
      const currentStoreState = useUserStore.getState();
      const currentToken = currentStoreState.token;
      const currentRefreshToken = currentStoreState.refreshToken;

      // 2. Authentication Check Phase
      logger.log('AUTH CHECK STARTED');
      if (currentToken || currentRefreshToken) {
        logger.log('TOKEN FOUND');
        try {
          logger.log('API REQUEST STARTED');
          // H21: rotate the token BEFORE validate + mount effects fire, so a
          // stale session doesn't produce a 401 burst (and a slow refresh can't
          // trip the validation timeout → login bounce while still authenticated).
          await ensureFreshAccessToken(8_000);
          async function runWithTimeout<T>(p: Promise<T>, timeoutMs: number): Promise<T> {
            return Promise.race([
              p,
              new Promise<T>((_, reject) =>
                setTimeout(() => reject(new Error('Auth validation timeout')), timeoutMs)
              ),
            ]);
          }
          await runWithTimeout(authApi.validateToken(), 5000);
          logger.log('API REQUEST COMPLETED');
          
          performStartupNavigation('/dashboard');
        } catch (err) {
          // H23: only a definitive rejection ends the session. A timeout,
          // 503 (DB outage) or network failure must NOT bounce a valid
          // session to the login screen — boot optimistically instead;
          // later 401s run the normal refresh → logout flow.
          if (isDefinitiveAuthFailure(err) || !useUserStore.getState().isAuthenticated) {
            logger.warn('❌ Initial auth validation failed (fallback to Login):', err);
            logger.log('TOKEN NOT FOUND');
            performStartupNavigation('/login');
          } else {
            logger.warn('❌ Initial auth validation transient failure (continuing boot):', err);
            performStartupNavigation('/dashboard');
          }
        }
      } else {
        logger.log('TOKEN NOT FOUND');
        performStartupNavigation('/login');
      }
    };

    runInit().catch(err => {
      logger.error('Fatal initialization exception:', err);
      performStartupNavigation('/login');
    });
  }, []); // Run exactly once on component mount

  // OtaKit: confirm the booted bundle is healthy so a newly activated update
  // is kept (auto-rollback if this never fires). OtaKit itself checks silently
  // on its launch/resume policies — no manual update check needed here.
  useEffect(() => {
    if (!hydrated) return;
    if (!Capacitor.isNativePlatform()) return;
    OtaKit.notifyAppReady().catch(err => {
      logger.warn('[OtaKit] notifyAppReady failed:', err);
    });
  }, [hydrated]);

  // ── Android back button: navigate back in-app instead of exiting ──
  // Guarded: APKs older than the @capacitor/app plugin lack the native
  // implementation — the call rejects and must not break the session.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const ROOT_PATHS = ['/dashboard', '/login', '/'];
    let handle: { remove(): Promise<void> } | null = null;
    CapApp.addListener('backButton', ({ canGoBack }) => {
      const path = window.location.pathname;
      const isRoot = ROOT_PATHS.some(p => path === p || path.startsWith(p + '/'));
      if (!isRoot && canGoBack) {
        window.history.back();
      } else {
        // On root screen: minimize instead of killing the process
        CapApp.minimizeApp().catch(() => { });
      }
    }).then(h => { handle = h; }).catch(err => {
      logger.warn('[BackButton] plugin unavailable (old APK?):', err);
    });
    return () => { handle?.remove().catch(() => { }); };
  }, []);

  // ── Upload Manager: Initialize once after hydration ──
  useEffect(() => {
    if (!hydrated || !isAuthenticated || uploadManagerInitRef.current) return;
    uploadManagerInitRef.current = true;
    logger.log('[App] Initializing UploadManager...');
    UploadManager.init();
  }, [hydrated, isAuthenticated]);

  // ── Native push (APK): channels + permission + FCM token registration ──
  useEffect(() => {
    if (!hydrated || !isAuthenticated || pushInitRef.current) return;
    pushInitRef.current = true;
    logger.log('[App] Initializing native push notifications...');
    initPushNotifications().catch(err => logger.warn('[App] Push init error:', err));
    // Smart Local Engagement Notifications (offline-ready, device-local)
    smartReminderService.init().catch(err => logger.warn('[App] SmartReminders init error:', err));
    // Web push (browser/PWA): same auth state as FCM, different transport
    ensureWebPushSubscription().catch(err => logger.warn('[App] Web push ensure error:', err));
  }, [hydrated, isAuthenticated]);

  // ── Smart Local Engagement Reminders: foreground/background lifecycle ──
  useEffect(() => {
    if (!hydrated || !isAuthenticated) return;
    let listenerHandle: { remove: () => Promise<void> } | null = null;

    if (Capacitor.isNativePlatform()) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          smartReminderService.onAppForeground().catch(err => logger.warn('[App] SmartReminders foreground error:', err));
        } else {
          smartReminderService.onAppBackground().catch(err => logger.warn('[App] SmartReminders background error:', err));
        }
      }).then((handle) => {
        listenerHandle = handle;
      }).catch(() => {});
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        smartReminderService.onAppForeground().catch(() => {});
      } else {
        smartReminderService.onAppBackground().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (listenerHandle) {
        listenerHandle.remove().catch(() => {});
      }
    };
  }, [hydrated, isAuthenticated]);

  // ── Native push: re-sync the device token on login/account switch ──
  useEffect(() => {
    const unsubscribe = startPushAuthSync();
    const unsubscribeWeb = startWebPushAuthSync();
    const unsubscribeChatGuard = registerActiveChatLifecycleGuard();
    return () => {
      unsubscribe();
      unsubscribeWeb();
      unsubscribeChatGuard();
    };
  }, []);

  // ── Native push: notification taps navigate in-app (PushService dispatches) ──
  useEffect(() => {
    const onSparkleNavigate = (e: Event) => {
      const url = (e as CustomEvent<{ url?: string }>).detail?.url;
      if (url && url.startsWith('/')) {
        logger.log('[App] Opening notification deep link:', url);
        navigate(url);
      }
    };
    window.addEventListener('sparkle:navigate', onSparkleNavigate);
    return () => window.removeEventListener('sparkle:navigate', onSparkleNavigate);
  }, [navigate]);

  // ── Socket: Listen for story:published to auto-refresh stories bar ──
  useEffect(() => {
    if (!socket) return;
    const handleStoryPublished = (data: any) => {
      logger.log('[App] story:published received, refreshing stories...', data);
      
      // Re-fetch active stories to reflect the newly published story
      api.get('/stories/active').then((res: any) => {
        if (Array.isArray(res.data)) {
          setStories(res.data);
        }
      }).catch((err: any) => {
        logger.warn('[App] Failed to refresh stories after publish event:', err);
      });

      // If the current user published the story, reload notifications to show the top success notification
      const currentUserId = useUserStore.getState().user?.id || useUserStore.getState().user?.user_id;
      if (data && data.user_id === currentUserId) {
        useNotificationStore.getState().fetchNotifications(true);
      }
    };
    socket.on('story:published', handleStoryPublished);
    return () => {
      socket.off('story:published', handleStoryPublished);
    };
  }, [socket, setStories]);

  // ── Socket: Route incoming notifications to the audio engine / native shade ──
  useEffect(() => {
    if (!socket) return;
    const onNotification = (data: any) => {
      handleNotificationSound(data);
      if (Capacitor.isNativePlatform() && data) {
        void showForegroundHeadsUp(
          data.title || 'Sparkle',
          data.content || data.body || '',
          { ...data, eventId: data.notification_id || data.id || data.eventId }
        );
      }
    };
    socket.on('new-notification', onNotification);
    return () => {
      socket.off('new-notification', onNotification);
    };
  }, [socket]);

  // ── Global Live Stream Presence Synchronization ──
  useEffect(() => {
    if (!isAuthenticated) return;
    useLiveStore.getState().fetchActiveStreams();
    const interval = setInterval(() => {
      useLiveStore.getState().fetchActiveStreams();
    }, 30000);
    return () => clearInterval(interval);
  }, [isAuthenticated]);

  // Renew the access token ahead of expiry so a signed-in account stays signed in.
  useSessionKeepAlive();

  useEffect(() => {
    if (!socket) return;
    const onStreamStarted = (data: any) => {
      useLiveStore.getState().addOrUpdateStream({
        stream_id: data.streamId,
        streamer_id: data.streamerId,
        title: data.title || 'Live Broadcast',
        category: data.category || 'general',
        viewer_count: 0,
        started_at: new Date().toISOString(),
        username: data.username || 'User',
        avatar_url: data.avatar_url
      });
    };
    const onStreamEnded = (data: any) => {
      useLiveStore.getState().removeStream(data.streamId, data.streamerId);
    };

    socket.on('global:stream-started', onStreamStarted);
    socket.on('global:stream-ended', onStreamEnded);
    const onSocketReconnect = () => {
      useLiveStore.getState().fetchActiveStreams();
    };
    socket.on('connect', onSocketReconnect);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        useLiveStore.getState().fetchActiveStreams();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      socket.off('global:stream-started', onStreamStarted);
      socket.off('global:stream-ended', onStreamEnded);
      socket.off('connect', onSocketReconnect);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [socket]);

  const theme = useUserStore(state => state.theme);

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  // Cross-device appearance: the Settings toggle writes dark_mode_enabled to the
  // server (users.dark_mode_enabled). Hydrate it from there once per session so
  // the preference follows the user to a new device / cleared storage instead of
  // falling back to the local default. Falls back to the local value on error.
  const themeHydrated = useRef(false);
  useEffect(() => {
    if (!isAuthenticated || themeHydrated.current) return;
    themeHydrated.current = true;
    (async () => {
      try {
        // The local (persisted) choice always wins: only adopt the server
        // value when this device has no stored theme yet (new device /
        // cleared storage). Otherwise a stale server row would flip a
        // dark-mode user back to light on every boot.
        let hasLocalChoice = false;
        try {
          hasLocalChoice = Boolean(JSON.parse(localStorage.getItem('user-storage') || 'null')?.state?.theme);
        } catch { /* storage blocked - fall through to the server value */ }
        if (hasLocalChoice) return;
        const res = await api.get('/users/advanced-settings');
        const settings = res.data?.data?.settings || res.data?.settings;
        if (settings && typeof settings.dark_mode_enabled === 'boolean') {
          useUserStore.getState().setTheme(settings.dark_mode_enabled ? 'dark' : 'light');
        }
      } catch (err) {
        logger.warn('Theme hydration failed; keeping local preference');
      }
    })();
  }, [isAuthenticated]);

  // Show a calm, on-brand splash while the store rehydrates AND the startup
  // navigation target is still being resolved. Reads the stored theme directly
  // rather than a dark: class (the effect below only runs after this renders),
  // so a dark-mode user never sees a light flash. `hydrated` alone fired too
  // early — it flips true the moment persist hydration finishes, before the
  // auth validation API calls resolve — so we also gate on `navigationCompleted`
  // which performStartupNavigation() only sets once the boot target is known.
  useEffect(() => {
    if (!isAuthenticated) return;
    const warmChunks = () => {
      void import('./pages/Dashboard');
      void import('./pages/Messages');
      void import('./pages/Notifications');
      void import('./pages/Marketplace');
      void import('./pages/Profile');
      void import('./pages/Settings');
    };
    const w = window as any;
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(warmChunks, { timeout: 2500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = setTimeout(warmChunks, 800);
    return () => clearTimeout(t);
  }, [isAuthenticated]);

  if (!hydrated || !navigationCompleted) {
    // Branded logo splash (theme-gated, min-hold) until the boot target is known
    return <SplashScreen theme={theme === 'dark' ? 'dark' : 'light'} />;
  }

  return (
    <OTAUpdateProvider>
      <MotionConfig reducedMotion="user">
      <SoundProvider>
      <CameraProvider>
        <NetworkStatusProvider>
          <OfflineIndicator />
          <DialogHost />
          <GlobalThemeProvider>
            <PermissionModalProvider>
              <CallProvider>
                <div className="app no-scrollbar">
                  <LoadingBar />
                  <GlobalEffects />
                  <MarketplaceModals />
                  <TikTokHearts />
                  {/* PresenceManager — mounted once globally. Keeps the socket alive and
                      updates online/offline state regardless of which page is active. */}
                  <PresenceManager />
                  <CallOverlay />
                  <AppLockOverlay />
                  <CrossDeviceSecurityAlertOverlay />
                  <NotificationPermissionReminder />
                  <UploadNotificationCenter />
                  <Suspense fallback={
                        <div className="fixed top-0 left-0 right-0 z-[999] h-0.5 bg-transparent overflow-hidden pointer-events-none">
                          <div className="h-full w-1/3 bg-[#ff1493] animate-pulse rounded-r-full" />
                        </div>
                      }>
                    <Routes>
                    {/* ── Phase 1: Auth & Core ── */}
                    <Route path="/" element={<Navigate to={isAuthenticated ? "/dashboard" : (typeof window !== 'undefined' && localStorage.getItem('sparkle_onboarding_seen') === '1' ? "/login" : "/onboarding")} replace />} />
                    <Route path="/login" element={!isAuthenticated ? <Login /> : <Navigate to={getPostLoginRoute(getRoleFromToken(token))} />} />
                    <Route path="/signup" element={!isAuthenticated ? <Signup /> : <Navigate to={getPostLoginRoute(getRoleFromToken(token))} />} />
                    <Route path="/forgot-password" element={<ForgotPassword />} />
                    <Route path="/reset-password" element={<ResetPassword />} />
                    <Route path="/verify-email" element={<VerifyEmail />} />
                    <Route path="/recovery" element={<AccountRecoveryPortal />} />
                    <Route path="/dashboard" element={isAuthenticated ? <Dashboard /> : <Navigate to="/login" />} />
                    <Route path="/home" element={<Navigate to="/dashboard" replace />} />
                    <Route path="/messages" element={isAuthenticated ? <Messages /> : <Navigate to="/login" />} />
                    <Route path="/messages/:targetId" element={isAuthenticated ? <Messages /> : <Navigate to="/login" />} />
                    <Route path="/messages/settings" element={isAuthenticated ? <MessagesSettings /> : <Navigate to="/login" />} />
                    <Route path="/messages/security-info/:topic" element={isAuthenticated ? <SecurityFeatureInfoPage /> : <Navigate to="/login" />} />
                    <Route path="/stories/:userId" element={isAuthenticated ? <StoryViewer /> : <Navigate to="/login" />} />


                    {/* ── Phase 2: Social & Community ── */}

                    {/* ── Phase 3: Content & Discovery ── */}
                    <Route path="/moments" element={isAuthenticated ? <Moments /> : <Navigate to="/login" />} />
                    {/* MUST stay above '/moments/:id' — React Router matches in
                        order, so ':id' would otherwise capture 'studio'. */}
                    <Route path="/moments/studio" element={isAuthenticated ? <MomentStudio /> : <Navigate to="/login" />} />
<Route path="/moments/drafts" element={isAuthenticated ? <ReelDrafts /> : <Navigate to="/login" />} />
<Route path="/moments/:id/sticker" element={isAuthenticated ? <CreateStickerPage /> : <Navigate to="/login" />} />
<Route path="/moments/:id" element={isAuthenticated ? <Moments /> : <Navigate to="/login" />} />
                    <Route path="/story/:storyId" element={isAuthenticated ? <StorySnapshot /> : <Navigate to="/login" />} />
                    <Route path="/afterglow/create" element={isAuthenticated ? <CreateStory /> : <Navigate to="/login" />} />
                    <Route path="/moments/create" element={isAuthenticated ? <CreateReelFlow /> : <Navigate to="/login" />} />
                    <Route path="/streams" element={isAuthenticated ? <Streams /> : <Navigate to="/login" />} />
                    {/* Convenience alias routes */}
                    <Route path="/live" element={<Navigate to="/streams" replace />} />
                    <Route path="/upload" element={<Navigate to="/moments/create" replace />} />
                    <Route path="/shop" element={<Navigate to="/marketplace/my-shop" replace />} />

                    {/* ── Phase 4: Utility & Features ── */}
                    <Route path="/onboarding" element={<OnboardingSheet />} />
                    <Route path="/onboarding/setup" element={isAuthenticated ? <Onboarding /> : <Navigate to="/login" />} />
                    <Route path="/onboarding/about" element={<OnboardingSheet />} />
                    <Route path="/onboarding/sheets" element={<OnboardingSheet />} />
                    <Route path="/onboarding/sheet" element={<OnboardingSheet />} />
                    <Route path="/onboarding-sheet" element={<Navigate to="/onboarding" replace />} />
                    <Route path="/get-started" element={<OnboardingSheet />} />

                    {/* ── Phase 5: Public & Static ── */}
                    <Route path="/about" element={<About />} />
                    <Route path="/legal" element={<LegalViewer />} />
                    <Route path="/legal/:documentId" element={<LegalViewer />} />
                    <Route path="/ai" element={<SparkleAIScreen />} />
                    <Route path="/sparkly-bot" element={isAuthenticated ? <SparklyBot /> : <Navigate to="/login" />} />
                    <Route path="/sparkly-bot/*" element={isAuthenticated ? <SparklyBot /> : <Navigate to="/login" />} />
                    <Route path="/sparkly" element={isAuthenticated ? <SparklyBot /> : <Navigate to="/login" />} />
                    <Route path="/sparkly/*" element={isAuthenticated ? <SparklyBot /> : <Navigate to="/login" />} />
                    <Route path="/sparklybot" element={isAuthenticated ? <SparklyBot /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/sparkly" element={isAuthenticated ? <SparklyBot /> : <Navigate to="/login" />} />
                    <Route path="/ai/sparkly" element={isAuthenticated ? <SparklyBot /> : <Navigate to="/login" />} />
                    <Route path="/ai/sparkly-bot" element={isAuthenticated ? <SparklyBot /> : <Navigate to="/login" />} />
                    {/* <Route path="/ai/study" element={<StudyAssistantScreen />} /> */}
                    {/* <Route path="/ai/caption" element={<CaptionGeneratorScreen />} /> */}
                    {/* <Route path="/ai/bio" element={<BioGeneratorScreen />} /> */}
                    <Route path="/ai/search" element={<SearchSparkleScreen />} />
                    <Route path="/ai/friend" element={<FriendDiscoveryScreen />} />
                    <Route path="*" element={<NotFound />} />

                    {/* ── Shell-routed pages: PageShell owns Navbar/sidebar + header/rail offsets (S1 / §3 P2-1) ── */}
                    <Route element={<PageShell />}>
                    <Route path="/profile/:username" element={isAuthenticated ? <Profile /> : <Navigate to="/login" />} />
                    <Route path="/marketplace" element={isAuthenticated ? <Marketplace /> : <Navigate to="/login" />} />
                    <Route path="/groups" element={isAuthenticated ? <Groups /> : <Navigate to="/login" />} />
                    <Route path="/settings" element={isAuthenticated ? <Settings /> : <Navigate to="/login" />} />
                    <Route path="/settings/smart-reminders" element={isAuthenticated ? <SmartRemindersSettings /> : <Navigate to="/login" />} />
                    <Route path="/settings/intelligence-privacy" element={isAuthenticated ? <IntelligencePrivacySettings /> : <Navigate to="/login" />} />
                    <Route path="/settings/stories" element={isAuthenticated ? <StorySettingsHub /> : <Navigate to="/login" />} />
                    <Route path="/settings/permissions" element={isAuthenticated ? <PermissionsPage /> : <Navigate to="/login" />} />
                    <Route path="/settings/data-centre" element={isAuthenticated ? <DataCentre /> : <Navigate to="/login" />} />
                    <Route path="/settings/security" element={isAuthenticated ? <SecurityCentre /> : <Navigate to="/login" />} />
                    <Route path="/settings/account/verify-email" element={isAuthenticated ? <VerifyEmail /> : <Navigate to="/login" />} />
                    <Route path="/settings/change-password" element={isAuthenticated ? <ChangePassword /> : <Navigate to="/login" />} />
                    <Route path="/settings/advanced" element={isAuthenticated ? <AdvancedSettings /> : <Navigate to="/login" />} />
                    <Route path="/settings/advanced/:section" element={isAuthenticated ? <AdvancedSettingsDetail /> : <Navigate to="/login" />} />
                    <Route path="/settings/blocked" element={isAuthenticated ? <BlockedUsers /> : <Navigate to="/login" />} />
                    <Route path="/settings/audio-diagnostics" element={isAuthenticated ? <AudioDiagnostics /> : <Navigate to="/login" />} />
                    <Route path="/settings/app-updates" element={isAuthenticated ? <AppUpdates /> : <Navigate to="/login" />} />
                    <Route path="/notifications" element={isAuthenticated ? <Notifications /> : <Navigate to="/login" />} />
                    <Route path="/search" element={isAuthenticated ? <Search /> : <Navigate to="/login" />} />
                    <Route path="/search/history" element={isAuthenticated ? <SearchHistory /> : <Navigate to="/login" />} />
                    <Route path="/admin/login" element={isAuthenticated ? <AdminUnlock /> : <Navigate to="/login" />} />
                    <Route path="/admin" element={isAuthenticated ? (resolveAdminAccess(getRoleFromToken(token)) === 'deny' ? <Navigate to="/dashboard" replace /> : <AdminLayout />) : <Navigate to="/login" />}>
                      <Route index element={isAuthenticated ? <AdminDashboard /> : <Navigate to="/login" />} />
                      <Route path="storage" element={isAuthenticated ? <StorageIntelligencePanel /> : <Navigate to="/login" />} />
                      <Route path="intelligence" element={isAuthenticated ? <AdminIntelligenceDashboard /> : <Navigate to="/login" />} />
                    </Route>
                    <Route path="/post/:id" element={isAuthenticated ? <PostDetail /> : <Navigate to="/login" />} />
                    <Route path="/groups/create" element={isAuthenticated ? <CreateGroup /> : <Navigate to="/login" />} />
                    <Route path="/groups/:id/settings" element={isAuthenticated ? <GroupAdmin /> : <Navigate to="/login" />} />
                    <Route path="/groups/:id" element={isAuthenticated ? <GroupDetail /> : <Navigate to="/login" />} />
                    <Route path="/confessions" element={isAuthenticated ? <Confessions /> : <Navigate to="/login" />} />
                    <Route path="/confessions/:id" element={isAuthenticated ? <Confessions /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/category/:categoryId" element={isAuthenticated ? <Marketplace /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/inbox" element={isAuthenticated ? <Marketplace /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/sell" element={isAuthenticated ? <SellItem /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/report/:id" element={isAuthenticated ? <ReportListing /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/my-shop" element={isAuthenticated ? <SellerProfile /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/orders" element={isAuthenticated ? <Orders /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/orders/:orderId" element={isAuthenticated ? <OrderDetail /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/disputes" element={isAuthenticated ? <Disputes /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/my-listings" element={isAuthenticated ? <MyListings /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/listings/:id" element={isAuthenticated ? <ListingDetail /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/order" element={isAuthenticated ? <MarketplaceOrder /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/safety" element={isAuthenticated ? <MarketplaceSafety /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/seller/:id" element={isAuthenticated ? <SellerProfile /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/messages/:conversationId" element={isAuthenticated ? <MarketplaceChat /> : <Navigate to="/login" />} />
                    <Route path="/marketplace/settings" element={isAuthenticated ? <MarketplaceSettings /> : <Navigate to="/login" />} />
                    <Route path="/wishlist" element={isAuthenticated ? <Wishlist /> : <Navigate to="/login" />} />
                    <Route path="/skill-market" element={isAuthenticated ? <SkillMarket /> : <Navigate to="/login" />} />
                    <Route path="/skill-market/hub" element={isAuthenticated ? <SkillHub /> : <Navigate to="/login" />} />
                    <Route path="/clubs" element={isAuthenticated ? <Clubs /> : <Navigate to="/login" />} />
                    <Route path="/clubs/:id" element={isAuthenticated ? <ClubDetail /> : <Navigate to="/login" />} />
                    <Route
                      path="/learn-more"
                      element={
                        isAuthenticated ? (
                          <Suspense
                            fallback={
                        <SplashScreen theme={theme === 'dark' ? 'dark' : 'light'} autoRelease={false} />
                            }
                          >
                            <LearnMorePage />
                          </Suspense>
                        ) : (
                          <Navigate to="/login" />
                        )
                      }
                    />
                    <Route path="/events" element={isAuthenticated ? <Events /> : <Navigate to="/login" />} />
                    <Route path="/events/admin" element={isAuthenticated ? <EventsAdmin /> : <Navigate to="/login" />} />
                    <Route path="/connect" element={isAuthenticated ? <Connect /> : <Navigate to="/login" />} />
                    <Route path="/follow-requests" element={isAuthenticated ? <FollowRequests /> : <Navigate to="/login" />} />
                    <Route path="/polls" element={isAuthenticated ? <Polls /> : <Navigate to="/login" />} />
                    <Route path="/polls/:id" element={isAuthenticated ? <PollDetail /> : <Navigate to="/login" />} />
                    <Route path="/hashtag/:tag" element={isAuthenticated ? <Hashtag /> : <Navigate to="/login" />} />
                    <Route path="/explore" element={isAuthenticated ? <Explore /> : <Navigate to="/login" />} />
                    <Route path="/professional-dashboard" element={isAuthenticated ? <ProfessionalDashboard /> : <Navigate to="/login" />} />
                    <Route path="/ads" element={isAuthenticated ? <Ads /> : <Navigate to="/login" />} />
                    <Route path="/studio" element={isAuthenticated ? <CreatorStudio /> : <Navigate to="/login" />} />
                    <Route path="/analytics" element={isAuthenticated ? <CreatorAnalytics /> : <Navigate to="/login" />} />
                    <Route path="/wallet/history" element={isAuthenticated ? <WalletHistory /> : <Navigate to="/login" />} />

                    {/* ── Phase 4: Utility & Features ── */}
                    <Route path="/hub" element={isAuthenticated ? <SparkleHubPage /> : <Navigate to="/login" />} />
                    <Route path="/developer" element={isAuthenticated ? <Developer /> : <Navigate to="/login" />} />
                    <Route path="/lost-found" element={isAuthenticated ? <LostFound /> : <Navigate to="/login" />} />
                    <Route path="/support" element={isAuthenticated ? <Support /> : <Navigate to="/login" />} />
                    <Route path="/support/ticket/:ticketId" element={isAuthenticated ? <TicketDetail /> : <Navigate to="/login" />} />
                    <Route path="/settings/accounts" element={isAuthenticated ? <AccountsCenter /> : <Navigate to="/login" />} />
                    <Route path="/memories" element={isAuthenticated ? <Memories /> : <Navigate to="/login" />} />
                    <Route path="/gallery" element={isAuthenticated ? <Gallery /> : <Navigate to="/login" />} />
                    <Route path="/verified" element={isAuthenticated ? <Verified /> : <Navigate to="/login" />} />
                    <Route path="/invite" element={isAuthenticated ? <Invite /> : <Navigate to="/login" />} />
                    <Route path="/invite/:code" element={<InviteLandingPage />} />
                    <Route path="/help" element={isAuthenticated ? <Help /> : <Navigate to="/login" />} />
                    <Route path="/help/category/:categoryId" element={isAuthenticated ? <HelpCategory /> : <Navigate to="/login" />} />
                    <Route path="/help/article/:articleId" element={isAuthenticated ? <HelpArticle /> : <Navigate to="/login" />} />
                    <Route path="/report-issue" element={isAuthenticated ? <ReportIssue /> : <Navigate to="/login" />} />
                    </Route>

                    </Routes>
                  </Suspense>
                </div>
            </CallProvider>
            </PermissionModalProvider>
          </GlobalThemeProvider>
        </NetworkStatusProvider>
      </CameraProvider>
      </SoundProvider>
    </MotionConfig>
    </OTAUpdateProvider>

  );
}

export default App;
