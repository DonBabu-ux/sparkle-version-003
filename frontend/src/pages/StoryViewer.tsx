import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { showSuccess, showError } from '../utils/toast';
import { confirmDialog } from '../store/dialogStore';
import { storyCache } from '../utils/storyCache';
import { motion, AnimatePresence } from 'framer-motion';
import api from '../api/api';
import { X, Send, Heart, MessageCircle, MoreHorizontal, ChevronRight, Share2, User, Eye, Repeat, Search, Trash2, Link as LinkIcon, Download, Bookmark, MessageSquare, Archive, Settings, MessageCircleOff, UserMinus, Ban, EyeOff, Check, ChevronLeft, Music3, Volume2, VolumeX, BarChart3 } from 'lucide-react';
import StickerRenderer from '../components/stories/StickerRenderer';
import '../store/storyStore';
import { useUserStore } from '../store/userStore';
import { getAvatarUrl, getMediaUrl } from '../utils/imageUtils';
import { emitHeart } from '../components/TikTokHearts';
import Spinner from '../components/ui/Spinner';
import StoryAudioManager from '../audio/managers/StoryAudioManager';
import AudioReactiveVisualizer from '../components/stories/AudioReactiveVisualizer';
import { App as CapacitorApp } from '@capacitor/app';
import { formatStoryRelativeTime } from '../utils/format';
import { logger } from '../utils/logger';

// REAL LOGOS SVGS
const FB_LOGO = (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.103 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.103 24 12.073z" fill="#1877F2"/>
  </svg>
);

const WA_LOGO = (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M17.472 14.382c-.301-.15-1.767-.872-2.04-.971-.272-.1-.47-.15-.667.15-.198.3-.763.971-.935 1.17-.172.2-.344.225-.645.075-.3-.15-1.265-.467-2.41-1.487-.893-.797-1.496-1.78-1.673-2.08-.177-.3-.019-.462.131-.611.135-.134.3-.35.45-.525.15-.175.2-.3.3-.5.1-.2.05-.375-.025-.525-.075-.15-.667-1.607-.914-2.207-.241-.585-.483-.506-.667-.515-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.3-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.768-.721 2.016-1.418.247-.697.247-1.296.172-1.418-.074-.122-.272-.198-.57-.348zm-5.441 7.443h-.016c-1.779 0-3.522-.48-5.035-1.384l-.362-.214-3.741.983.998-3.648-.235-.374c-.99-1.574-1.513-3.39-1.513-5.251 0-5.42 4.408-9.828 9.829-9.828 2.63 0 5.103 1.023 6.963 2.883 1.86 1.86 2.883 4.333 2.883 6.963 0 5.421-4.408 9.829-9.829 9.829z" fill="#25D366"/>
  </svg>
);

interface Story {
  story_id: string;
  media_url: string;
  media_type: string;
  caption?: string;
  background?: string;
  audience?: 'public' | 'followers' | 'close_friends';
  music_info?: any;
  audio_url?: string;
  audio_source?: string;
  audio_start?: number;
  audio_duration?: number;
  created_at: string;
  stickers?: any[];
  story_layers?: any[];
  story_duration?: number;
  duration?: number;
  thumbnail_url?: string | null;
  like_count?: number;
  is_liked?: boolean;
  comments_enabled?: boolean;
  is_archived?: boolean;
  reply_privacy?: 'everyone' | 'followers' | 'off';
  comment_privacy?: 'everyone' | 'followers' | 'off';
  allow_sharing?: boolean;
  allow_message_sharing?: boolean;
  auto_share_fb?: boolean;
  auto_share_wa?: boolean;
  save_to_gallery?: boolean;
  save_to_archive?: boolean;
  collage_data?: any;
}

interface UserStoryGroup {
  user_id: string;
  user_name: string;
  avatar_url?: string;
  stories: Story[];
}

export interface StoryViewerPreviewData {
  group: UserStoryGroup;
  viewers: any[];
  isOwner: boolean;
  comments?: any[];
}

export default function StoryViewer({ previewData }: { previewData?: StoryViewerPreviewData } = {}) {
  const { userId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user: currentUser } = useUserStore();

  const closeViewer = useCallback(() => {
    StoryAudioManager.getInstance().stopImmediate();
    if (videoRef.current) {
      videoRef.current.pause();
    }
    const st = location.state as any;
    if (st?.returnTo) {
      navigate(st.returnTo, {
        replace: true,
        state: { restoreScrollTop: st.restoreScrollTop },
      });
      return;
    }
    if (window.history.length > 1) {
      navigate(-1);
      return;
    }
    navigate('/dashboard');
  }, [navigate, location.state]);

  const advanceToNextUserOrClose = useCallback(() => {
    const st = location.state as any;
    const seq: string[] = Array.isArray(st?.storySequenceIds) ? st.storySequenceIds : [];
    const idx = userId ? seq.indexOf(String(userId)) : -1;
    if (idx >= 0 && idx + 1 < seq.length) {
      StoryAudioManager.getInstance().stopImmediate();
      navigate(`/stories/${seq[idx + 1]}`, { replace: true, state: st });
      return;
    }
    closeViewer();
  }, [navigate, location.state, userId, closeViewer]);

  // Pre-populate from previewData, Router state, or in-memory cache for instant open
  const preloaded: UserStoryGroup | null =
    previewData?.group ?? location.state?.userStoryGroup ?? storyCache.get(userId || '') ?? null;
  
  const [userStories, setUserStories] = useState<UserStoryGroup | null>(preloaded);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(!preloaded); // no spinner if preloaded
  const [playbackState, setPlaybackState] = useState<'Idle' | 'LoadingMedia' | 'LoadingAudio' | 'Ready' | 'Playing' | 'Paused' | 'Completed' | 'Disposed'>('Idle');
  const [mediaLoaded, setMediaLoaded] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [videoError, setVideoError] = useState(false);
  const [replySent, setReplySent] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Story video starts muted so autoplay is allowed; the viewer can un-mute
  // to hear audio baked into the clip (previously it was hard-muted forever).
  const [videoMuted, setVideoMuted] = useState(true);

  // Only story music is routed through the Web Audio graph, so it is safe to
  // un-mute the story video without leaking its audio into the visualizer.
  const toggleVideoMute = () => {
    const next = !videoMuted;
    setVideoMuted(next);
    StoryAudioManager.getInstance().setMuted(next);
    const vid = videoRef.current;
    if (vid) {
      vid.muted = next || Boolean(userStories?.stories[currentIndex]?.audio_url);
      // Un-muting is a user gesture, so nudge playback if it stalled.
      if (!next && vid.paused && playbackState === 'Playing') {
        vid.play().catch(() => {});
      }
    }
  };

  const requestRef = useRef<number | null>(null);
  const previousTimeRef = useRef<number | null>(null);
  const elapsedMsRef = useRef<number>(0);
  
  // States
  const [ isPaused,  ] = useState(false);
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [isLongPressing, setIsLongPressing] = useState(false);

  // Owner detection: setUser replacements (profile/avatar edits) may keep only `id`,
  // so fall back like chatStore does. Declared before the viewers derived state.
  const myId = currentUser?.user_id || currentUser?.id;
  const isOwner = previewData
    ? previewData.isOwner
    : !!myId && !!userStories && String(myId) === String(userStories.user_id);
  
  // Sheet & Modal States
  const [showViewersSheet, setShowViewersSheet] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0); 
  const [showShareModal, setShowShareModal] = useState(false);
  const [showOptionsSheet, setShowOptionsSheet] = useState(false);
  const [showViewerOptions, setShowViewerOptions] = useState<any>(null);
  const [showStorySettings, setShowStorySettings] = useState(false);
  const [showHideFromModal, setShowHideFromModal] = useState(false);
  const [showCommentModal, setShowCommentModal] = useState(false);
  // "Save to Highlight" — owner-only action over their own live story.
  const [showSaveToHighlight, setShowSaveToHighlight] = useState(false);
  const [ownerHighlights, setOwnerHighlights] = useState<{ id: string; title: string; cover_url: string; story_count: number }[]>([]);
  const [highlightsLoading, setHighlightsLoading] = useState(false);
  const [newHighlightTitle, setNewHighlightTitle] = useState('');
  const [highlightSaving, setHighlightSaving] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  
  // Real Data States
  const [rawViewers, setViewers] = useState<any[]>([]);
  // Exclude the owner's own rows (legacy self-views) so you never appear
  // in your own "View Activity" list.
  const viewers = rawViewers.filter(v => !isOwner || String(v?.user_id) !== String(myId));
  const [shareContacts, setShareContacts] = useState<any[]>([]);
  const [contactSearch, setContactSearch] = useState('');
  const filteredContacts = shareContacts.filter((c) => {
    const q = contactSearch.trim().toLowerCase();
    return !q || (c.username || '').toLowerCase().includes(q) || (c.name || '').toLowerCase().includes(q);
  });
  const [selectedMentions, setSelectedMentions] = useState<string[]>([]);
  const [viewerSheetTab, setViewerSheetTab] = useState<'viewers' | 'insights'>('viewers');
  const [activeViewerFilter, setActiveViewerFilter] = useState<'all' | 'views' | 'likes' | 'shares'>('all');
  const [storyComments, setStoryComments] = useState<any[]>([]);
  const [activeCommentIndex, setActiveCommentIndex] = useState(0);

  const longPressTimer = useRef<any>(null);
  const lastTap = useRef<number>(0);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const hasSwiped = useRef<boolean>(false);

  const formatStoryTimeAgo = (dateStr?: string) => formatStoryRelativeTime(dateStr);

  // First paint is served from the router state / story cache. Those values can
  // be stale (24h expiry, or an author hiding their story from this viewer), so
  // the snapshot is captured once and only used as an instant paint: the fetch
  // below reconciles it. Capturing it (instead of reading the cache inline)
  // keeps this module's effect deps stable — storyCache.populate swaps the
  // cached object for a fresh one, which would otherwise re-fire the fetch
  // forever.
  const [preloadedGroup] = useState<UserStoryGroup | null>(preloaded);

  // Guards against a slow response landing after the viewer navigated away
  // (or re-mounted for another userId) and clobbering the new screen's state.
  const storyFetchSeq = useRef(0);

  // Fetches /stories/active and reconciles it into the displayed group.
  // Returns the live group for :userId, or null when the server has none
  // (expired, deleted, or the author hid the story from this viewer) — the
  // caller decides what an absent group means.
  const loadActiveStories = useCallback(async (): Promise<UserStoryGroup | null> => {
    const seq = ++storyFetchSeq.current;
    let group: UserStoryGroup | null = null;
    try {
      const response = await api.get('/stories/active');
      // A newer fetch (or a fresh mount for another userId) superseded this one.
      if (seq !== storyFetchSeq.current) return null;
      const groups: UserStoryGroup[] = response.data;
      // Populate cache with fresh data for all users
      storyCache.populate(groups);
      const userGroup = groups.find((g: UserStoryGroup) => String(g.user_id) === String(userId));
      group = userGroup && userGroup.stories.length > 0 ? userGroup : null;

      // The preloaded group is only kept while the server still reports live
      // stories for this exact user. Anything else is stale data, so it is
      // dropped to the existing empty state instead of playing dead stories.
      setUserStories(group);

      // A fresh group may have lost stories since the preloaded snapshot was
      // cached, so never leave currentIndex past the end of the new list.
      setCurrentIndex(prev => (group && prev < group.stories.length ? prev : 0));
    } catch (err) {
      // Offline/5xx: keep whatever we already had painted.
      group = preloadedGroup;
    }

    // view-marking is handled by the currentIndex effect below (no double-post)
    return group;
  }, [userId, preloadedGroup]);

  useEffect(() => {
    if (previewData) {
      setUserStories(previewData.group);
      setLoading(false);
      return;
    }
    let cancelled = false;
    const fetchStories = async () => {
      const userGroup = await loadActiveStories();
      if (cancelled) return;

      setLoading(false);

      if (userGroup) return;

      // Nothing live for this user. When the group came from the router/cache
      // snapshot it was stale by definition — expired, deleted, or hidden from
      // this viewer — and the story_id resolution below would only bounce the
      // viewer back into this same dead screen, so go straight to the feed.
      if (preloadedGroup) {
        closeViewer();
        return;
      }

      // The :userId param may actually be a story_id (legacy share links,
      // notification taps). Resolve it: active story -> open its owner's
      // group; expired -> the /story/:storyId memorial snapshot.
      try {
        const single = await api.get(`/stories/single/${userId}`);
        if (cancelled) return;
        const s = single.data.story;
        if (!s.is_expired) {
          navigate(`/stories/${s.user_id}`, { replace: true });
        } else {
          navigate(`/story/${userId}`, { replace: true });
        }
      } catch {
        closeViewer();
      }
    };
    fetchStories();
    return () => { cancelled = true; };
  }, [userId, navigate, preloadedGroup, loadActiveStories, previewData, closeViewer]);

  useEffect(() => {
    // Owners always track the visible story (inline view stack follows it);
    // non-owners only sync when the sheet opens.
    if (showViewersSheet || isOwner) setViewerIndex(currentIndex);
  }, [showViewersSheet, currentIndex, isOwner]);

  useEffect(() => {
    if (previewData) {
      setStoryComments(previewData.comments ?? []);
      return;
    }
    if (userStories?.stories[currentIndex]) {
        const currentId = userStories.stories[currentIndex].story_id;
        // Owners never mark their own stories as viewed — otherwise you appear
        // in your own "View Activity" list like a different account.
        if (!isOwner) {
          api.post(`/stories/${currentId}/view`).catch(() => {});
        }
        // Fetch comments for the current story
        api.get(`/stories/${currentId}/comments`)
           .then(res => setStoryComments(res.data))
           .catch(() => setStoryComments([]));
    }
  }, [currentIndex, userStories, isOwner, previewData]);

  useEffect(() => {
    if (storyComments.length === 0) return;
    // A story with comments explicitly turned off must not advertise its
    // comments to the world by rotating them. Only an EXPLICIT 0/false/'0'
    // stops the carousel — an unset flag keeps the schema DEFAULT (on).
    // Owners always see their own carousel.
    const visibleStory = userStories?.stories[currentIndex];
    // The API may hand back 0 / '0' / false for an explicitly disabled flag,
    // so compare against untyped input rather than the boolean interface field.
    const commentsFlag: unknown = visibleStory?.comments_enabled;
    const commentsExplicitlyOff = !isOwner && (commentsFlag === 0 || commentsFlag === false || commentsFlag === '0');
    if (commentsExplicitlyOff) {
      setActiveCommentIndex(0);
      return;
    }
    const interval = setInterval(() => {
      setActiveCommentIndex(prev => (prev + 1) % storyComments.length);
    }, 3000);
    return () => clearInterval(interval);
  }, [storyComments, currentIndex, userStories, isOwner]);

  useEffect(() => {
    if (previewData) {
      setViewers(previewData.viewers);
      return;
    }
    // Owners: keep viewers loaded for the current story so the inline
    // "View Activity" avatar stack is populated without opening the sheet.
    // Non-owners only need them when the sheet is open.
    if (userStories?.stories[viewerIndex] && (showViewersSheet || isOwner)) {
        api.get(`/stories/${userStories.stories[viewerIndex].story_id}/viewers`)
           .then(res => setViewers(Array.isArray(res.data) ? res.data : []))
           .catch(() => setViewers([]));
    }
  }, [showViewersSheet, viewerIndex, userStories, isOwner, previewData]);

  useEffect(() => {
    if (showShareModal) {
        api.get('/users/suggestions')
           .then(res => setShareContacts(res.data.suggestions || []))
           .catch(() => {});
    }
  }, [showShareModal]);

  // --- Imperative Video Play/Pause Control ---
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || userStories?.stories[currentIndex]?.media_type !== 'video') return;
    if (playbackState === 'Playing') {
      vid.play().catch(() => setVideoError(true));
    } else if (playbackState === 'Paused' || playbackState === 'Idle') {
      vid.pause();
    }
  }, [playbackState, currentIndex, userStories]);

  // --- Video Cleanup on Story Change (memory management) ---
  useEffect(() => {
    return () => {
      const vid = videoRef.current;
      if (vid) {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      }
      setVideoError(false);
      setMediaLoaded(false);
    };
  }, [currentIndex]);

  // --- Playback State Machine and Audio Handling ---
  useEffect(() => {
    // Always stop previous story audio immediately before initializing the next
    StoryAudioManager.getInstance().stopImmediate();
    if (!userStories || !userStories.stories[currentIndex]) return;
    const current = userStories.stories[currentIndex];
    let cancelled = false;

    // Reset media loading status
    setVideoError(false);
    setMediaLoaded(current.media_type === 'text');
    setPlaybackState(current.media_type === 'text' ? 'Ready' : 'LoadingMedia');

    // Auto-play music if attached using global manager with story ownership
    if (current.audio_url) {
      setPlaybackState('LoadingAudio');
      StoryAudioManager.getInstance()
        .play(current.audio_url, current.audio_start || 0, current.audio_duration || 15, current.story_id)
        .then(() => {
          if (!cancelled) setPlaybackState(prev => prev === 'LoadingAudio' ? 'Ready' : prev);
        })
        .catch(() => {
          if (!cancelled) setPlaybackState(prev => prev === 'LoadingAudio' ? 'Ready' : prev);
        });
    }

    return () => {
      cancelled = true;
      StoryAudioManager.getInstance().stopImmediate();
    };
  }, [currentIndex, userStories]);

  // Closing the viewer (X, back button, navigation) or backgrounding the app
  // must immediately stop all Story-owned audio and video playback.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) {
        StoryAudioManager.getInstance().pause();
        if (videoRef.current && !videoRef.current.paused) {
          videoRef.current.pause();
        }
        setPlaybackState(p => (p === 'Playing' ? 'Paused' : p));
      }
    };
    const onPopState = () => {
      StoryAudioManager.getInstance().stopImmediate();
      if (videoRef.current) videoRef.current.pause();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('popstate', onPopState);

    let appStateHandle: { remove: () => Promise<void> } | null = null;
    try {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          StoryAudioManager.getInstance().pause();
          if (videoRef.current && !videoRef.current.paused) {
            videoRef.current.pause();
          }
          setPlaybackState(p => (p === 'Playing' ? 'Paused' : p));
        }
      }).then((h) => {
        appStateHandle = h;
      });
    } catch (_) {
      // web environment
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('popstate', onPopState);
      if (appStateHandle) void appStateHandle.remove();
      StoryAudioManager.getInstance().stopImmediate();
      if (videoRef.current) {
        videoRef.current.pause();
      }
    };
  }, []);

  // Sync state machine on play/pause modal changes
  useEffect(() => {
    const isPausedGlobal =
      isPaused || isInputFocused || isLongPressing ||
      showOptionsSheet || showViewersSheet || showShareModal ||
      !!showViewerOptions || showStorySettings || showCommentModal ||
      showSaveToHighlight;

    if (isPausedGlobal) {
      if (playbackState === 'Playing') {
        setPlaybackState('Paused');
        StoryAudioManager.getInstance().pause();
      }
    } else {
      if ((playbackState === 'Paused' || playbackState === 'Ready') && mediaLoaded) {
        setPlaybackState('Playing');
        if (userStories?.stories[currentIndex]?.audio_url) {
          const current = userStories.stories[currentIndex];
          const currentAudioProgressSec = elapsedMsRef.current / 1000;
          const startOffset = (current.audio_start || 0) + currentAudioProgressSec;
          StoryAudioManager.getInstance().play(current.audio_url, startOffset, current.audio_duration || 15);
        }
      }
    }
  }, [isPaused, isInputFocused, isLongPressing, showOptionsSheet, showViewersSheet, showShareModal, showViewerOptions, showStorySettings, showCommentModal, showSaveToHighlight, playbackState, mediaLoaded, currentIndex, userStories]);

  // Precise Story Timer via requestAnimationFrame
  const currentStorySafe = userStories?.stories[currentIndex];
  const storyDurationSec = currentStorySafe?.story_duration || currentStorySafe?.duration || 10;
  const storyDurationMs = storyDurationSec * 1000;

  useEffect(() => {
    elapsedMsRef.current = 0;
    setProgress(0);
    previousTimeRef.current = null;
  }, [currentIndex, userStories]);

  const animateTimer = (time: number) => {
    if (previousTimeRef.current !== null) {
      const isPausedGlobal =
        isPaused || isInputFocused || isLongPressing ||
        showOptionsSheet || showViewersSheet || showShareModal ||
        !!showViewerOptions || showStorySettings || showCommentModal || showSaveToHighlight ||
        playbackState === 'LoadingMedia' || playbackState === 'LoadingAudio';

      if (!isPausedGlobal) {
        const delta = time - previousTimeRef.current;
        elapsedMsRef.current += delta;
        
        const nextProgress = Math.min(100, (elapsedMsRef.current / storyDurationMs) * 100);
        setProgress(nextProgress);

        if (nextProgress >= 100) {
          setPlaybackState('Completed');
          return;
        }
      }
    }
    previousTimeRef.current = time;
    requestRef.current = requestAnimationFrame(animateTimer);
  };

  useEffect(() => {
    if (playbackState === 'Playing') {
      previousTimeRef.current = null;
      requestRef.current = requestAnimationFrame(animateTimer);
    }
    return () => {
      if (requestRef.current) {
        cancelAnimationFrame(requestRef.current);
      }
    };
  }, [playbackState, currentIndex, storyDurationMs]);

  // Handle completed state
  useEffect(() => {
    if (playbackState === 'Completed') {
      if (userStories && currentIndex < userStories.stories.length - 1) {
        setCurrentIndex(currentIndex + 1);
        setProgress(0);
      } else if (userStories) {
        advanceToNextUserOrClose();
      }
    }
  }, [playbackState, currentIndex, userStories, advanceToNextUserOrClose]);

  // Pipeline Preloading (Current, Next, Next + 1)
  useEffect(() => {
    if (!userStories || !userStories.stories) return;

    // Preload Next Story (currentIndex + 1)
    const nextStory = userStories.stories[currentIndex + 1];
    if (nextStory) {
      if (nextStory.media_type === 'image') {
        const img = new Image();
        img.src = getMediaUrl(nextStory.media_url);
      } else if (nextStory.media_type === 'video') {
        const vid = document.createElement('video');
        vid.src = getMediaUrl(nextStory.media_url);
        vid.preload = 'auto';
      }
      if (nextStory.audio_url) {
        StoryAudioManager.getInstance().preload(nextStory.audio_url);
      }
    }

    // Preload Next + 1 Story (currentIndex + 2)
    const nextPlusOne = userStories.stories[currentIndex + 2];
    if (nextPlusOne) {
      if (nextPlusOne.media_type === 'image') {
        const img = new Image();
        img.src = getMediaUrl(nextPlusOne.media_url);
      } else if (nextPlusOne.media_type === 'video') {
        const vid = document.createElement('video');
        vid.src = getMediaUrl(nextPlusOne.media_url);
        vid.preload = 'auto';
      }
      if (nextPlusOne.audio_url) {
        StoryAudioManager.getInstance().preload(nextPlusOne.audio_url);
      }
    }
  }, [currentIndex, userStories]);

  if (loading && !userStories) return (
    <div className="h-dvh bg-black flex flex-col items-center justify-center gap-6">
       <Spinner size="large" color="text-primary" />
       <p className="text-white font-black text-[11px] uppercase tracking-[0.4em] italic">Loading story...</p>
    </div>
  );

  if (!userStories) return null;

  const currentStory = userStories.stories[currentIndex];
  const unviewedCount = userStories.stories.length - currentIndex;

  // --- Story settings gating (mirrors the backend 403s) ---
  // Only EXPLICITLY disabled values hide anything: null/undefined are the
  // schema DEFAULT 1, so an unset flag must keep the UI visible. Owners always
  // bypass the gates — they see every control on their own story.
  const flagOff = (v: unknown) => v === 0 || v === false || v === '0';

  const commentsDisabled = !isOwner && flagOff(currentStory?.comments_enabled);
  // reply_privacy 'off' closes replies; comments_enabled 0 closes them too.
  const repliesDisabled = !isOwner && (commentsDisabled || currentStory?.reply_privacy === 'off');
  const sharingDisabled = !isOwner && flagOff(currentStory?.allow_sharing);
  const messageSharingDisabled = !isOwner && flagOff(currentStory?.allow_message_sharing);

  const handleLike = async (e?: any) => {
    if (e && e.clientX) emitHeart(e.clientX, e.clientY, 'v');
    if (previewData && userStories) {
      const nextLiked = !currentStory.is_liked;
      const updatedStories = [...userStories.stories];
      updatedStories[currentIndex] = {
        ...currentStory,
        is_liked: nextLiked,
        like_count: nextLiked ? (currentStory.like_count || 0) + 1 : Math.max(0, (currentStory.like_count || 1) - 1),
      };
      setUserStories({ ...userStories, stories: updatedStories });
      return;
    }
    try {
      const res = await api.post(`/stories/${currentStory.story_id}/like`);
      const updatedStories = [...userStories.stories];
      updatedStories[currentIndex] = { ...currentStory, is_liked: res.data.liked, like_count: res.data.liked ? (currentStory.like_count || 0) + 1 : Math.max(0, (currentStory.like_count || 1) - 1) };
      setUserStories({ ...userStories, stories: updatedStories });
    } catch (err) { logger.error(err); }
  };

  const handlePostComment = async (text: string) => {
    if (previewData) {
      setStoryComments((prev) => [
        ...prev,
        { id: `preview-${Date.now()}`, username: 'you', text, created_at: new Date().toISOString() },
      ]);
      setShowCommentModal(false);
      setReplyText('');
      return;
    }
    try {
      await api.post(`/stories/${currentStory.story_id}/comments`, { text });
      const commentsRes = await api.get(`/stories/${currentStory.story_id}/comments`);
      setStoryComments(commentsRes.data);
      setShowCommentModal(false);
      setReplyText('');
    } catch (err) { logger.error(err); }
  };

  const updateSetting = async (key: string, value: any) => {
    try {
      await api.patch(`/stories/${currentStory.story_id}/settings`, { [key]: value });
      const updatedStories = [...userStories.stories];
      updatedStories[currentIndex] = { ...currentStory, [key]: value };
      setUserStories({ ...userStories, stories: updatedStories });
    } catch (err) { logger.error(err); }
  };

  /** Canonical public link for the story being viewed. */
  const storyLink = () => `${window.location.origin}/story/${currentStory.story_id}`;

  const handleCopyStoryLink = async () => {
    const link = storyLink();
    try {
      await navigator.clipboard.writeText(link);
      showSuccess('Story link copied');
    } catch (err) {
      logger.error(err);
      showError('Could not copy the link');
    }
  };

  /** Deep-links the story into a WhatsApp status update. */
  const handleShareWhatsAppStatus = () => {
    window.open(`https://wa.me/?text=${encodeURIComponent(`Check out this story on Sparkle! ${storyLink()}`)}`, '_blank', 'noopener,noreferrer');
  };

  /**
   * Downloads the story media to the device. The composer's "Save to device"
   * toggle (story metadata `save_to_gallery`) only records intent — this action
   * is what actually writes the file, for the owner.
   */
  const handleSaveStoryToDevice = async () => {
    // Text-only stories carry no downloadable media (their url is the literal
    // 'text' marker), so there is nothing to write to the device.
    if (currentStory.media_type === 'text' || !currentStory.media_url || currentStory.media_url === 'text') {
      showError('This story has no media to save');
      return;
    }
    const url = getMediaUrl(currentStory.media_url);
    if (!url) {
      showError('This story has no media to save');
      return;
    }
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `sparkle-story-${currentStory.story_id}`;
      anchor.rel = 'noopener';
      anchor.target = '_blank';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      showSuccess('Saved to your device');
    } catch (err) {
      logger.error(err);
      showError('Could not save this story');
    }
  };

  /** Loads the owner's own highlights for the save-to-highlight sheet. */
  const openSaveToHighlight = async () => {
    setShowSaveToHighlight(true);
    setNewHighlightTitle('');
    setHighlightsLoading(true);
    try {
      const res = await api.get(`/users/${userStories.user_id}/highlights`);
      setOwnerHighlights(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      logger.error(err);
      showError('Could not load your highlights');
    } finally {
      setHighlightsLoading(false);
    }
  };

  const attachStoryToHighlight = async (highlightId: string) => {
    setHighlightSaving(true);
    try {
      await api.post(`/highlights/${highlightId}/stories`, { story_ids: [currentStory.story_id] });
      showSuccess('Added to highlight');
      setShowSaveToHighlight(false);
    } catch (err) {
      logger.error(err);
      showError('Could not add this story to the highlight');
    } finally {
      setHighlightSaving(false);
    }
  };

  const createHighlightWithStory = async () => {
    const title = newHighlightTitle.trim();
    if (!title) return;
    setHighlightSaving(true);
    try {
      const created = await api.post('/highlights', { title });
      await api.post(`/highlights/${created.data.id}/stories`, { story_ids: [currentStory.story_id] });
      showSuccess('Saved to a new highlight');
      setShowSaveToHighlight(false);
    } catch (err) {
      logger.error(err);
      showError('Could not create the highlight');
    } finally {
      setHighlightSaving(false);
    }
  };

  const handleSendStoryToContact = async (contactId: string) => {
    setIsProcessing(true);
    try {
      await api.post('/messages/send', {
        partnerId: contactId,
        content: `Check out this story: ${window.location.origin}/stories/${userStories.user_id}`
      });
      setShowShareModal(false);
    } catch (err) {
      logger.error(err);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSendStoryMessage = async (text: string) => {
    if (!text.trim()) return;
    if (previewData) {
      setReplyText('');
      setReplySent(true);
      showSuccess(`Preview: sent "${text}"`);
      setTimeout(() => setReplySent(false), 2000);
      return;
    }
    try {
      await api.post('/messages/send', {
        partnerId: userStories.user_id,
        content: text,
        type: 'attachment',
        attachment: {
          type: 'story',
          id: currentStory.story_id,
          thumbnail: currentStory.thumbnail_url || currentStory.media_url,
          owner: userStories.user_id,
        },
      });
      setReplyText('');
      // Show sent confirmation
      setReplySent(true);
      setTimeout(() => setReplySent(false), 2000);
    } catch (err) {
      logger.error(err);
    }
  };

  return (
    <div className="h-dvh bg-black flex flex-col relative overflow-hidden pt-safe pb-safe">
      
      {/* Media View (Cinematic Pip) */}
      <motion.div 
        animate={{ 
          scale: (showViewersSheet || showStorySettings) ? 0.7 : 1, 
          y: (showViewersSheet || showStorySettings) ? -140 : 0,
          borderRadius: (showViewersSheet || showStorySettings) ? 40 : 0,
          opacity: showStorySettings ? 0.5 : 1
        }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        className="absolute inset-0 flex items-center justify-center bg-black z-[50]"
      >
        <div 
          className="w-full h-full relative overflow-hidden bg-gray-900 select-none"
          onContextMenu={(e) => e.preventDefault()}
          onMouseDown={(e) => {
            const now = Date.now();
            if (now - lastTap.current < 300) {
              handleLike(e);
              lastTap.current = 0;
            } else {
              lastTap.current = now;
              if (longPressTimer.current) clearTimeout(longPressTimer.current);
              longPressTimer.current = setTimeout(() => setIsLongPressing(true), 200);
            }
          }}
          onMouseUp={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current); setIsLongPressing(false); }}
          onMouseLeave={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current); if (isLongPressing) setIsLongPressing(false); }}
          onTouchStart={(e) => {
            const touch = e.touches[0];
            touchStartRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() };
            const now = Date.now();
            if (now - lastTap.current < 300) {
              handleLike({ clientX: touch.clientX, clientY: touch.clientY } as any);
              lastTap.current = 0;
            } else {
              lastTap.current = now;
              if (longPressTimer.current) clearTimeout(longPressTimer.current);
              longPressTimer.current = setTimeout(() => setIsLongPressing(true), 200);
            }
          }}
          onTouchEnd={(e) => {
            if (longPressTimer.current) clearTimeout(longPressTimer.current);
            setIsLongPressing(false);

            if (touchStartRef.current && e.changedTouches.length > 0) {
              const touch = e.changedTouches[0];
              const deltaX = touch.clientX - touchStartRef.current.x;
              const deltaY = touch.clientY - touchStartRef.current.y;
              const elapsed = Date.now() - touchStartRef.current.time;

              // Smooth vertical swipe gesture (> 70px in under 600ms)
              if (elapsed < 600 && Math.abs(deltaY) > 70 && Math.abs(deltaY) > Math.abs(deltaX) * 1.3) {
                hasSwiped.current = true;
                setTimeout(() => { hasSwiped.current = false; }, 350);
                if (deltaY > 70) {
                  // Swipe Down -> dismiss viewer back to origin
                  closeViewer();
                  return;
                } else if (deltaY < -70 && isOwner) {
                  // Swipe Up on owner's story -> open Viewers & Insights sheet
                  setShowViewersSheet(true);
                  return;
                }
              }
            }
          }}
          onTouchCancel={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current); setIsLongPressing(false); }}
        >
          {/* Progress Bars */}
          <div className="absolute top-4 left-4 right-4 z-50 flex gap-1.5 px-2">
            {userStories.stories.map((_: Story, idx: number) => (
              <div key={idx} className="h-[2px] flex-1 bg-white/20 rounded-full overflow-hidden">
                <motion.div className="h-full bg-white dark:bg-zinc-800 shadow-[0_0_8px_white]" initial={false} animate={{ width: idx === currentIndex ? `${progress}%` : idx < currentIndex ? '100%' : '0%' }} transition={{ duration: 0.1, ease: 'linear' }} />
              </div>
            ))}
          </div>

          {/* Header */}
          <div className="absolute top-10 left-6 right-6 z-50 flex items-center justify-between">
            <div className="flex items-center gap-3">
               <div className={`w-11 h-11 rounded-full p-0.5 flex-shrink-0 ${
                 currentStory.audience === 'close_friends'
                   ? 'bg-[#10B981]'
                   : unviewedCount > 1 
                   ? 'bg-gradient-to-tr from-primary to-blue-500' 
                   : 'bg-gray-700'
               }`}>
                 <img src={getAvatarUrl(userStories.avatar_url, userStories.user_name)} className="w-full h-full rounded-full border-2 border-black object-cover" alt="" />
               </div>
               <div className="flex flex-col">
                  <div className="flex items-center gap-2">
                    <h4 className="text-white font-bold text-[13px]">{userStories.user_name}</h4>
                    {currentStory.audience === 'close_friends' && (
                      <span className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[9px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">
                        Close Friends
                      </span>
                    )}
                    <span className="text-white/40 text-[11px]">• {formatStoryTimeAgo(currentStory.created_at)}</span>
                  </div>
               </div>
            </div>
            <button onClick={closeViewer} className="text-white bg-neutral-900/80 backdrop-blur-md p-2 rounded-full border border-white/15 active:scale-90 transition-transform"><X size={20} /></button>
          </div>

          {/* Media */}
          <div className="absolute inset-0 flex items-center justify-center z-10 bg-black">
             {currentStory.media_type === 'text' ? (
               <div 
                 className="w-full h-full flex flex-col items-center justify-center p-12"
                 style={{ background: currentStory.collage_data?.palette?.bg || currentStory.background || '#1a1a1a' }}
               >
                 <motion.p 
                   initial={{ scale: 0.9, opacity: 0 }}
                   animate={{ scale: 1, opacity: 1 }}
                   className={`text-center leading-tight transition-all duration-500 ${currentStory.collage_data?.font?.class || 'font-sans font-bold'}`}
                   style={{ 
                     color: currentStory.collage_data?.color || '#FFFFFF',
                     textAlign: (currentStory.collage_data?.align as any) || 'center',
                     fontSize: (currentStory.caption?.length || 0) > 50 ? '24px' : '36px',
                     backgroundColor: currentStory.collage_data?.highlight ? 'rgba(0,0,0,0.2)' : 'transparent',
                     padding: currentStory.collage_data?.highlight ? '16px 24px' : '0',
                     borderRadius: '24px'
                   }}
                 >
                   {currentStory.caption}
                 </motion.p>
               </div>
             ) : currentStory.media_type === 'video' ? (
                 <>
                   <video
                     key={currentStory.story_id}
                      ref={videoRef}
                      src={getMediaUrl(currentStory.media_url)}
                      muted={videoMuted || Boolean(currentStory.audio_url)}
                      playsInline
                     preload="auto"
                     className="h-full w-full object-cover"
                     onCanPlay={() => setMediaLoaded(true)}
                     onPlay={() => setPlaybackState('Playing')}
                     onPlaying={() => setPlaybackState('Playing')}
                     onPause={() => {}}
                     onEnded={() => setPlaybackState('Completed')}
                     onError={() => setVideoError(true)}
                     onWaiting={() => setPlaybackState(p => p === 'Playing' ? 'LoadingMedia' : p)}
                     onTimeUpdate={() => {
                       const vid = videoRef.current;
                       if (vid && vid.duration) {
                         setProgress((vid.currentTime / vid.duration) * 100);
                       }
                     }}
                   />
                   {/* Video loading skeleton */}
                   {playbackState === 'LoadingMedia' && !videoError && (
                     <div className="absolute inset-0 bg-black/60 flex items-center justify-center z-20">
                       <Spinner size="large" color="text-white" />
                     </div>
                   )}
                   {/* Video error overlay */}
                   {videoError && (
                     <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center z-20 gap-4">
                       <p className="text-white/60 font-bold text-[13px] uppercase tracking-widest">Unable to play this story</p>
                       <button
                         onClick={() => {
                           setVideoError(false);
                           setMediaLoaded(false);
                           setPlaybackState('LoadingMedia');
                           if (videoRef.current) {
                             videoRef.current.load();
                           }
                         }}
                         className="px-6 h-10 bg-white/10 border border-white/20 text-white rounded-full text-[12px] font-bold hover:bg-white/20 transition-all"
                       >
                         Tap to Retry
                       </button>
                     </div>
                   )}
                 </>
              ) : (
                getMediaUrl(currentStory.media_url) ? (
                  <img 
                    src={getMediaUrl(currentStory.media_url)} 
                    className="h-full w-full object-cover" 
                    alt="" 
                    onLoad={() => setMediaLoaded(true)}
                  />
                ) : null
              )}
           </div>

           {/* Sticker layer — sits ABOVE the nav tap zones (z-20) so stickers
               placed at the edges stay interactive. The wrapper itself is
               pointer-events-none; only the stickers capture the tap. */}
           <div className="absolute inset-0 z-30 pointer-events-none overflow-hidden">
             <StickerRenderer storyId={currentStory?.story_id} stickers={(currentStory.story_layers || currentStory.stickers || []).filter((l: any) => l.type !== 'music')} />
           </div>

           {/* Rotating Comments on Left */}
           <div className="absolute left-6 bottom-32 z-50 flex flex-col gap-2 max-w-[180px]">
              <AnimatePresence mode="wait">
                {storyComments.length > 0 && storyComments[activeCommentIndex] && (
                  <motion.div 
                    key={activeCommentIndex}
                    initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }}
                    className="bg-black/30 backdrop-blur-xl border border-white/10 rounded-2xl p-3 flex items-start gap-2 shadow-2xl"
                  >
                    <img src={getAvatarUrl(storyComments[activeCommentIndex].avatar_url, storyComments[activeCommentIndex].username)} className="w-6 h-6 flex-shrink-0 rounded-full border border-white/20 object-cover" alt="" />
                    <p className="text-white text-[11px] leading-tight font-medium">
                      <span className="font-bold mr-1">{storyComments[activeCommentIndex].username}</span>
                      {storyComments[activeCommentIndex].text}
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>
           </div>

           {/* Music Pill — shown when story has audio attached */}
           {currentStory.audio_url && (() => {
             const musicMeta = (() => {
               try { return typeof currentStory.music_info === 'string' ? JSON.parse(currentStory.music_info) : currentStory.music_info; } catch { return null; }
             })();
             const trackTitle = musicMeta?.title || 'Now Playing';
             const trackArtist = musicMeta?.artist || '';
             return (
               <motion.div
                 initial={{ opacity: 0, y: 10 }}
                 animate={{ opacity: 1, y: 0 }}
                 className="absolute right-5 bottom-32 z-50 flex flex-col gap-2 items-end select-none"
               >
                  <div className="bg-neutral-900 border border-white/15 rounded-2xl px-3 py-2.5 flex items-center gap-2.5 shadow-2xl max-w-[160px]">
                   <div className="w-7 h-7 rounded-full bg-rose-500/80 flex items-center justify-center shrink-0 overflow-hidden">
                     {musicMeta?.thumbnailUrl ? (
                       <img src={musicMeta.thumbnailUrl} alt="" className="w-full h-full object-cover" />
                     ) : (
                       <Music3 size={12} className="text-white" />
                     )}
                   </div>
                   <div className="overflow-hidden">
                     <p className="text-white text-[11px] font-black italic uppercase tracking-tight truncate">{trackTitle}</p>
                     {trackArtist && <p className="text-white/50 text-[11px] font-bold truncate">{trackArtist}</p>}
                   </div>
                 </div>
                 {/* Premium Audio-reactive visualizer bars */}
                 <div className="w-[120px] bg-black/20 backdrop-blur-md rounded-xl p-1 shadow-lg border border-white/5">
                   <AudioReactiveVisualizer isPlaying={playbackState === 'Playing'} />
                 </div>
               </motion.div>
             );
           })()}

          {/* Navigation Tap Zones (Invisible but responsive; blocked during vertical swipes) */}
          <div className="absolute inset-y-0 left-0 w-[30%] z-20" onClick={() => { if (hasSwiped.current) return; if (currentIndex > 0) { setCurrentIndex(currentIndex - 1); setProgress(0); } }} />
          <div className="absolute inset-y-0 right-0 w-[30%] z-20" onClick={() => { if (hasSwiped.current) return; if (currentIndex < userStories.stories.length - 1) { setCurrentIndex(currentIndex + 1); setProgress(0); } else { advanceToNextUserOrClose(); } }} />

          {/* Interaction Bar */}
          <div className="absolute bottom-8 left-0 right-0 px-5 z-(--z-scrim) flex items-end justify-between pointer-events-none">
             {isOwner ? (
               <div className="flex items-end justify-between w-full pointer-events-auto">
                  <div className="flex flex-col items-start">
                    <button 
                      onClick={() => setShowCommentModal(true)} 
                      className="mb-2 active:opacity-50 transition-opacity"
                    >
                       <span className="text-[12px] font-medium text-white/80 italic tracking-wide shadow-lg">say something...</span>
                    </button>
                    
                    <div onClick={() => setShowViewersSheet(true)} className="flex items-center gap-2.5 cursor-pointer bg-black/40 backdrop-blur-md border border-white/10 px-3 py-1.5 rounded-full hover:bg-black/60 transition-colors">
                       <div className="flex -space-x-2">
                          {viewers.length > 0 ? viewers.slice(0, 3).map((v, i) => (
                            <img key={i} src={getAvatarUrl(v.avatar_url, v.username)} className="w-6 h-6 flex-shrink-0 rounded-full border border-black bg-gray-800 object-cover" alt="" />
                          )) : (
                            <div className="w-6 h-6 rounded-full border border-black bg-white/10 flex items-center justify-center"><User size={11} className="text-white/40" /></div>
                          )}
                       </div>
                       <span className="text-[11px] font-black uppercase text-white tracking-wider">
                         {viewers.length > 0 ? `${viewers.length} views` : 'Activity'}
                       </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {currentStory.media_type === 'video' && (
                      <button
                        onClick={() => toggleVideoMute()}
                        aria-label={videoMuted ? 'Unmute story video' : 'Mute story video'}
                        className="text-white bg-neutral-900 border border-white/15 rounded-full w-10 h-10 flex items-center justify-center active:scale-75 transition-all"
                      >
                        {videoMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                      </button>
                    )}
<button onClick={() => { setContactSearch(''); setShowShareModal(true); }} className="text-white bg-neutral-900 border border-white/15 rounded-full w-10 h-10 flex items-center justify-center active:scale-75 transition-all" aria-label="Send this story to a contact"><Send size={18} /></button>
                    <button
                      onClick={() => {
                        handleShareWhatsAppStatus();
                      }}
                      aria-label="Share to WhatsApp status"
                      className="bg-neutral-900 border border-white/15 rounded-full w-10 h-10 flex items-center justify-center active:scale-75 transition-all"
                    >
                      {WA_LOGO}
                    </button>
<button onClick={() => { void handleSaveStoryToDevice(); }} aria-label="Save this story to your device" disabled={currentStory.media_type === 'text'} className="text-white bg-neutral-900 border border-white/15 rounded-full w-10 h-10 flex items-center justify-center active:scale-75 transition-all disabled:opacity-40">
                      <Download size={18} />
                    </button>
                    <button onClick={() => { void openSaveToHighlight(); }} aria-label="Save this story to a highlight" className="text-white bg-neutral-900 border border-white/15 rounded-full w-10 h-10 flex items-center justify-center active:scale-75 transition-all">
                      <Bookmark size={18} />
                    </button>
                    <button onClick={() => setShowOptionsSheet(true)} className="text-white bg-neutral-900 border border-white/15 rounded-full w-10 h-10 flex items-center justify-center active:scale-75 transition-all" aria-label="More options">
                      <MoreHorizontal size={20} />
                    </button>
                  </div>
               </div>
              ) : (
                <div className="flex flex-col w-full gap-2 pointer-events-auto">
                   {/* Quick Reaction Emojis Strip */}
                   <div className="flex items-center justify-between px-3 py-1.5 bg-black/50 backdrop-blur-md rounded-full border border-white/10 mb-1 max-w-[340px] mx-auto w-full">
                     {['❤️', '😂', '😮', '😢', '👏', '🔥'].map((emoji) => (
                       <button
                         key={emoji}
                         onClick={(e) => {
                           emitHeart(e.clientX, e.clientY, 'burst');
                           void handleSendStoryMessage(emoji);
                         }}
                         className="text-xl p-1 hover:scale-125 active:scale-90 transition-transform"
                         aria-label={`React with ${emoji}`}
                       >
                         {emoji}
                       </button>
                     ))}
                   </div>

                   {!commentsDisabled && (
                     <button
                       onClick={() => setShowCommentModal(true)}
                       className="self-start mb-1 active:opacity-70 transition-opacity"
                     >
                        <span className="text-[12px] font-medium text-white italic tracking-wide bg-neutral-900/90 border border-white/15 rounded-full px-4 py-1.5 inline-block">say something...</span>
                     </button>
                   )}

                   <div className="flex items-center w-full gap-3">
                     {!repliesDisabled && (
                       <div className="flex-1 relative">
<input 
                           type="text" 
                           value={replyText} 
                           onChange={(e) => setReplyText(e.target.value)} 
                           onFocus={() => setIsInputFocused(true)} 
                           onBlur={() => setIsInputFocused(false)} 
                           onKeyDown={(e) => {
                             if (e.key === 'Enter' && replyText.trim()) {
                               void handleSendStoryMessage(replyText);
                             }
                           }}
                           placeholder="Reply to story..." 
                           className="w-full h-11 bg-neutral-900/90 border border-white/15 rounded-full px-5 text-[13px] text-white placeholder:text-white/50 focus:border-primary/60 outline-none" 
                         />
                         {!messageSharingDisabled && replyText.trim() && (
                           <button 
                             onClick={() => handleSendStoryMessage(replyText)} 
                             className="absolute right-3.5 top-1/2 -translate-y-1/2 text-primary"
                           >
                             <Send size={18} />
                           </button>
                         )}
                       </div>
                     )}
                     {replySent && (
                       <motion.div
                         initial={{ opacity: 0, scale: 0.8 }}
                         animate={{ opacity: 1, scale: 1 }}
                         exit={{ opacity: 0 }}
                         className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-white/10 backdrop-blur-md border border-white/20 rounded-full px-4 py-1.5 text-white text-[12px] font-bold"
                       >
                         ✓ Sent
                       </motion.div>
                     )}
<div className="flex items-center gap-2">
                       {currentStory.media_type === 'video' && (
                         <button
                           onClick={(e) => { emitHeart(e.clientX, e.clientY, 'v'); toggleVideoMute(); }}
                           aria-label={videoMuted ? 'Unmute story video' : 'Mute story video'}
                           className="text-white bg-neutral-900 border border-white/15 rounded-full w-10 h-10 flex items-center justify-center active:scale-75 transition-all"
                         >
                           {videoMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                         </button>
                       )}
                       <button 
                         onClick={(e) => handleLike(e)} 
                         className={`${currentStory.is_liked ? 'text-rose-500 fill-rose-500' : 'text-white'} bg-neutral-900 border border-white/15 rounded-full w-10 h-10 flex items-center justify-center active:scale-75 transition-all`}
                       >
                         <Heart size={20} />
                       </button>
                       {!sharingDisabled && (
                         <button 
                           onClick={() => { setContactSearch(''); setShowShareModal(true); }} 
                           className="text-white bg-neutral-900 border border-white/15 rounded-full w-10 h-10 flex items-center justify-center active:scale-75 transition-all"
                         >
                           <Share2 size={18} />
                         </button>
                       )}
                     </div>
                   </div>
                </div>
              )}
          </div>
        </div>
      </motion.div>

      {/* Viewers & Insights Sheet */}
      <AnimatePresence>
        {showViewersSheet && (
          <motion.div 
            initial={{ opacity: 0 }} 
            animate={{ opacity: 1 }} 
            exit={{ opacity: 0 }} 
            className="fixed inset-0 z-(--z-scrim) flex items-end justify-center bg-black/50 backdrop-blur-sm" 
            onClick={() => setShowViewersSheet(false)}
          >
            <motion.div 
              initial={{ y: "100%" }} 
              animate={{ y: 0 }} 
              exit={{ y: "100%" }} 
              transition={{ type: 'spring', damping: 26, stiffness: 220 }} 
              onClick={(e) => e.stopPropagation()} 
              className="w-full max-w-[500px] bg-[#141418] rounded-t-[36px] p-6 flex flex-col h-[78vh] shadow-2xl border-t border-white/10 overflow-hidden relative"
            >
              {/* Drag handle */}
              <div className="w-12 h-1 bg-white/20 rounded-full mx-auto mb-4 cursor-pointer" onClick={() => setShowViewersSheet(false)} />
              
              {/* Header */}
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/5">
                <div className="flex items-center gap-2">
                  <h3 className="text-white font-bold text-[16px]">Story Activity</h3>
                  <span className="text-[11px] font-semibold text-white/40 bg-white/5 px-2.5 py-0.5 rounded-full">
                    {viewerIndex + 1} of {userStories.stories.length}
                  </span>
                </div>
                <button 
                  onClick={() => setShowViewersSheet(false)} 
                  className="text-white/60 hover:text-white bg-white/5 p-2 rounded-full transition-colors"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Main Tab Toggle: Viewers vs Insights */}
              <div className="flex p-1 bg-white/5 rounded-2xl mb-4">
                <button
                  onClick={() => setViewerSheetTab('viewers')}
                  className={`flex-1 py-2 flex items-center justify-center gap-2 rounded-xl text-[13px] font-bold transition-all ${
                    viewerSheetTab === 'viewers'
                      ? 'bg-primary text-white shadow-md'
                      : 'text-white/50 hover:text-white/80'
                  }`}
                >
                  <Eye size={15} />
                  <span>Viewers ({viewers.length})</span>
                </button>
                <button
                  onClick={() => setViewerSheetTab('insights')}
                  className={`flex-1 py-2 flex items-center justify-center gap-2 rounded-xl text-[13px] font-bold transition-all ${
                    viewerSheetTab === 'insights'
                      ? 'bg-primary text-white shadow-md'
                      : 'text-white/50 hover:text-white/80'
                  }`}
                >
                  <BarChart3 size={15} />
                  <span>Insights</span>
                </button>
              </div>

              {viewerSheetTab === 'viewers' ? (
                <>
                  {/* Filter Pills */}
                  <div className="flex items-center gap-2 mb-4 overflow-x-auto no-scrollbar pb-1">
                    {[
                      { id: 'all', label: 'All', count: viewers.length },
                      { id: 'views', label: 'Views', count: viewers.filter(v => v.type === 'view').length, icon: <Eye size={12} /> },
                      { id: 'likes', label: 'Likes', count: viewers.filter(v => v.type === 'like').length, icon: <Heart size={12} className="text-rose-500" /> },
                      { id: 'shares', label: 'Shares', count: viewers.filter(v => v.type === 'share').length, icon: <Share2 size={12} className="text-emerald-400" /> },
                    ].map(pill => (
                      <button
                        key={pill.id}
                        onClick={() => setActiveViewerFilter(pill.id as any)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-semibold transition-all shrink-0 ${
                          activeViewerFilter === pill.id
                            ? 'bg-white text-[#141418]'
                            : 'bg-white/5 text-white/50 hover:bg-white/10'
                        }`}
                      >
                        {pill.icon}
                        <span>{pill.label}</span>
                        <span className="text-[10px] ml-0.5 opacity-70">{pill.count}</span>
                      </button>
                    ))}
                  </div>

                  {/* Viewers List */}
                  <div className="flex-1 overflow-y-auto space-y-3.5 no-scrollbar pr-1">
                    {viewers
                      .filter(v => activeViewerFilter === 'all' || v.type === activeViewerFilter.slice(0, -1))
                      .map((v, i) => (
                        <div key={i} className="flex items-center justify-between p-2 rounded-2xl bg-white/[0.02] hover:bg-white/5 transition-colors">
                          <div className="flex items-center gap-3">
                            <div className="relative">
                              <img 
                                src={getAvatarUrl(v.avatar_url, v.username)} 
                                className="w-11 h-11 flex-shrink-0 rounded-full object-cover border border-white/10" 
                                alt="" 
                              />
                              {v.type === 'like' && (
                                <div className="absolute -bottom-1 -right-1 bg-rose-500 rounded-full p-1 border-2 border-[#141418]">
                                  <Heart size={8} className="text-white fill-white" />
                                </div>
                              )}
                              {v.type === 'share' && (
                                <div className="absolute -bottom-1 -right-1 bg-emerald-500 rounded-full p-1 border-2 border-[#141418]">
                                  <Share2 size={8} className="text-white" />
                                </div>
                              )}
                            </div>
                            <div>
                              <h4 className="text-white font-bold text-[13px]">{v.username}</h4>
                              <div className="flex items-center gap-1.5 text-white/40 text-[11px]">
                                <span>{v.name || 'Sparkle Member'}</span>
                                {v.created_at && (
                                  <>
                                    <span>•</span>
                                    <span>{formatStoryTimeAgo(v.created_at)}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button 
                              onClick={() => { 
                                setShowViewersSheet(false); 
                                navigate(`/messages/${v.user_id}`);
                              }} 
                              className="p-2 bg-white/5 hover:bg-white/10 rounded-full text-white/70 hover:text-white transition-all"
                              title="Send Message"
                            >
                              <Send size={15} />
                            </button>
                            <button 
                              onClick={() => setShowViewerOptions(v)} 
                              className="text-white/40 hover:text-white/80 p-2 transition-colors"
                            >
                              <MoreHorizontal size={18} />
                            </button>
                          </div>
                        </div>
                      ))}
                    {viewers.filter(v => activeViewerFilter === 'all' || v.type === activeViewerFilter.slice(0, -1)).length === 0 && (
                      <div className="flex flex-col items-center justify-center py-16 text-white/30">
                        <EyeOff size={40} className="mb-3 opacity-50" />
                        <p className="text-[12px] font-bold uppercase tracking-wider">No {activeViewerFilter === 'all' ? 'activity' : activeViewerFilter} yet</p>
                        <p className="text-[11px] text-white/30 mt-1">Check back once people view your story</p>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                /* Insights Tab */
                <div className="flex-1 overflow-y-auto space-y-4 no-scrollbar pr-1">
                  {/* Metric Grid */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-white/5 border border-white/5 rounded-2xl p-4 flex flex-col">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[12px] font-medium text-white/60">Views</span>
                        <div className="w-8 h-8 rounded-full bg-blue-500/10 flex items-center justify-center text-blue-400">
                          <Eye size={16} />
                        </div>
                      </div>
                      <span className="text-2xl font-black text-white">{viewers.filter(v => v.type === 'view').length}</span>
                      <span className="text-[11px] text-white/40 mt-1">Unique accounts</span>
                    </div>

                    <div className="bg-white/5 border border-white/5 rounded-2xl p-4 flex flex-col">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[12px] font-medium text-white/60">Likes</span>
                        <div className="w-8 h-8 rounded-full bg-pink-500/10 flex items-center justify-center text-pink-400">
                          <Heart size={16} />
                        </div>
                      </div>
                      <span className="text-2xl font-black text-white">{currentStory.like_count ?? viewers.filter(v => v.type === 'like').length}</span>
                      <span className="text-[11px] text-white/40 mt-1">Reactions</span>
                    </div>

                    <div className="bg-white/5 border border-white/5 rounded-2xl p-4 flex flex-col">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[12px] font-medium text-white/60">Shares</span>
                        <div className="w-8 h-8 rounded-full bg-emerald-500/10 flex items-center justify-center text-emerald-400">
                          <Share2 size={16} />
                        </div>
                      </div>
                      <span className="text-2xl font-black text-white">{viewers.filter(v => v.type === 'share').length}</span>
                      <span className="text-[11px] text-white/40 mt-1">To chats & status</span>
                    </div>

                    <div className="bg-white/5 border border-white/5 rounded-2xl p-4 flex flex-col">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[12px] font-medium text-white/60">Comments</span>
                        <div className="w-8 h-8 rounded-full bg-purple-500/10 flex items-center justify-center text-purple-400">
                          <MessageCircle size={16} />
                        </div>
                      </div>
                      <span className="text-2xl font-black text-white">{storyComments.length}</span>
                      <span className="text-[11px] text-white/40 mt-1">Direct replies</span>
                    </div>
                  </div>

                  {/* Audience & Settings Card */}
                  <div className="bg-white/5 border border-white/5 rounded-2xl p-4">
                    <h4 className="text-[13px] font-bold text-white mb-2">Story Audience</h4>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] text-white/60">
                        {currentStory.audience === 'close_friends' 
                          ? 'Shared with Close Friends only'
                          : currentStory.audience === 'followers'
                          ? 'Shared with Followers only'
                          : 'Shared publicly on Sparkle'}
                      </span>
                      <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                        currentStory.audience === 'close_friends'
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                          : 'bg-primary/20 text-primary border border-primary/30'
                      }`}>
                        {currentStory.audience === 'close_friends' ? 'Close Friends' : currentStory.audience || 'Public'}
                      </span>
                    </div>
                  </div>

                  {/* Quick Actions Card */}
                  <div className="bg-white/5 border border-white/5 rounded-2xl p-4 space-y-2">
                    <h4 className="text-[13px] font-bold text-white mb-2">Story Actions</h4>
                    <button
                      onClick={() => { setShowViewersSheet(false); void handleSaveStoryToDevice(); }}
                      disabled={currentStory.media_type === 'text'}
                      className="w-full flex items-center justify-between py-2 px-3 rounded-xl hover:bg-white/5 transition-colors disabled:opacity-40"
                    >
                      <div className="flex items-center gap-2.5 text-white text-[13px] font-medium">
                        <Download size={16} className="text-white/60" />
                        <span>Save to device</span>
                      </div>
                      <ChevronRight size={16} className="text-white/30" />
                    </button>
                    <button
                      onClick={() => { setShowViewersSheet(false); void openSaveToHighlight(); }}
                      className="w-full flex items-center justify-between py-2 px-3 rounded-xl hover:bg-white/5 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 text-white text-[13px] font-medium">
                        <Bookmark size={16} className="text-white/60" />
                        <span>Add to highlight</span>
                      </div>
                      <ChevronRight size={16} className="text-white/30" />
                    </button>
                    <button
                      onClick={async () => {
                        setShowViewersSheet(false);
                        if (!await confirmDialog('Delete this story? It will be removed for everyone.')) return;
                        await api.delete(`/stories/${currentStory.story_id}`);
                        showSuccess('Story deleted');
                        closeViewer();
                      }}
                      className="w-full flex items-center justify-between py-2 px-3 rounded-xl hover:bg-rose-500/10 transition-colors text-rose-400"
                    >
                      <div className="flex items-center gap-2.5 text-[13px] font-medium">
                        <Trash2 size={16} />
                        <span>Delete story</span>
                      </div>
                      <ChevronRight size={16} className="text-rose-400/50" />
                    </button>
                  </div>
                </div>
              )}

              {/* Bottom WhatsApp status button */}
              <div className="mt-4 pt-4 border-t border-white/5">
                <button 
                  onClick={handleShareWhatsAppStatus} 
                  className="w-full h-12 bg-[#25D366] hover:bg-[#22bf5b] text-white rounded-2xl flex items-center justify-center gap-2.5 font-bold text-[14px] active:scale-98 transition-all shadow-lg"
                >
                  {WA_LOGO} 
                  <span>Share to WhatsApp Status</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Story Settings Page Modal */}

      <AnimatePresence>
        {showStorySettings && (
          <motion.div initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} className="fixed inset-0 z-(--z-modal) bg-[#0A0A0A] flex flex-col">
             <div className="p-5 border-b border-white/5 flex items-center gap-3">
                <button onClick={() => setShowStorySettings(false)} className="text-white"><ChevronLeft size={24} /></button>
                <h2 className="text-white font-bold text-[16px]">Story Settings</h2>
             </div>
             <div className="flex-1 overflow-y-auto p-5 space-y-8">
                <section>
                   <h3 className="text-white/40 font-semibold text-[11px] mb-3">Audience &amp; Global Hub</h3>
                   <div className="grid grid-cols-3 gap-2 p-1 bg-white/5 rounded-xl mb-3">
                      {[
                        { id: 'public', label: 'Everyone' },
                        { id: 'followers', label: 'Followers' },
                        { id: 'close_friends', label: 'Close Friends' },
                      ].map(opt => (
                        <button
                          key={opt.id}
                          onClick={() => updateSetting('audience', opt.id)}
                          className={`py-2 text-[12px] font-semibold rounded-lg transition-all ${(currentStory.audience || 'public') === opt.id ? 'bg-white text-[#18181b] shadow' : 'text-white/50'}`}
                        >
                          {opt.label}
                        </button>
                      ))}
                   </div>
                   <button
                     onClick={() => { setShowStorySettings(false); navigate('/settings/stories'); }}
                     className="w-full flex items-center justify-between py-2.5 px-3 rounded-xl bg-white/5 text-white text-[13px] font-medium"
                   >
                     <span className="flex items-center gap-2.5"><Settings size={16} /> Open Full Stories &amp; Status Settings</span>
                     <ChevronRight size={16} className="text-white/40" />
                   </button>
                </section>

                <section>
                   <h3 className="text-white/40 font-semibold text-[11px] mb-3">Viewing</h3>
                   <button onClick={() => { setContactSearch(''); setShowHideFromModal(true); }} className="w-full flex items-center justify-between py-3">
                      <div className="flex items-center gap-3">
                         <div className="w-10 h-10 bg-white/5 rounded-xl flex items-center justify-center text-white"><EyeOff size={18} /></div>
                         <div className="text-left">
                            <h4 className="text-white font-medium text-[14px]">Hide story from</h4>
                            <p className="text-white/40 text-[11px]">0 people</p>
                         </div>
                      </div>
                      <ChevronRight size={18} className="text-white/30" />
                   </button>
                </section>

                <section>
                   <h3 className="text-white/40 font-semibold text-[11px] mb-3">Replying</h3>
                   <div className="space-y-3">
                      <div className="flex items-center justify-between">
                         <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-white/5 rounded-xl flex items-center justify-center text-white"><MessageSquare size={18} /></div>
                            <h4 className="text-white font-medium text-[14px]">Allow message replies</h4>
                         </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 p-1 bg-white/5 rounded-xl">
                         {['Everyone', 'Following', 'Off'].map(opt => (
                           <button
                             key={opt}
                             onClick={() => updateSetting('reply_privacy', opt.toLowerCase())}
                             className={`py-2 text-[12px] font-semibold rounded-lg transition-all ${currentStory.reply_privacy === opt.toLowerCase() ? 'bg-white text-[#18181b] shadow' : 'text-white/50'}`}
                           >
                             {opt}
                           </button>
                         ))}
                      </div>
                   </div>
                </section>

                <section>
                   <h3 className="text-white/40 font-semibold text-[11px] mb-3">Commenting</h3>
                   <div className="space-y-3">
                      <div className="flex items-center justify-between">
                         <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-white/5 rounded-xl flex items-center justify-center text-white"><MessageCircle size={18} /></div>
                            <h4 className="text-white font-medium text-[14px]">Allow comments</h4>
                         </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 p-1 bg-white/5 rounded-xl">
                         {['Everyone', 'Following', 'Off'].map(opt => (
                           <button 
                             key={opt}
                             onClick={() => updateSetting('comment_privacy', opt.toLowerCase())}
                             className={`py-2 text-[12px] font-semibold rounded-lg transition-all ${currentStory.comment_privacy === opt.toLowerCase() ? 'bg-white text-[#18181b] shadow' : 'text-white/50'}`}
                           >
                             {opt}
                           </button>
                         ))}
                      </div>
                   </div>
                </section>

                <section>
                   <h3 className="text-white/40 font-semibold text-[11px] mb-3">Saving</h3>
                   <div className="space-y-4">
                      <div className="flex items-center justify-between">
                         <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-white/5 rounded-xl flex items-center justify-center text-white"><Download size={18} /></div>
                            <h4 className="text-white font-medium text-[14px]">Save to Gallery</h4>
                         </div>
                         <div onClick={() => updateSetting('save_to_gallery', !currentStory.save_to_gallery)} className={`w-12 h-7 rounded-full p-1 transition-all cursor-pointer ${currentStory.save_to_gallery ? 'bg-primary' : 'bg-white/10'}`}><div className={`w-5 h-5 bg-white rounded-full transition-all ${currentStory.save_to_gallery ? 'translate-x-5' : ''}`} /></div>
                      </div>
                      <div className="flex items-center justify-between">
                         <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-white/5 rounded-xl flex items-center justify-center text-white"><Archive size={18} /></div>
                            <h4 className="text-white font-medium text-[14px]">Save to Archive</h4>
                         </div>
                         <div onClick={() => updateSetting('save_to_archive', !currentStory.save_to_archive)} className={`w-12 h-7 rounded-full p-1 transition-all cursor-pointer ${currentStory.save_to_archive ? 'bg-primary' : 'bg-white/10'}`}><div className={`w-5 h-5 bg-white rounded-full transition-all ${currentStory.save_to_archive ? 'translate-x-5' : ''}`} /></div>
                      </div>
                   </div>
                </section>

                <section>
                   <h3 className="text-white/40 font-semibold text-[11px] mb-3">Sharing</h3>
                   <div className="space-y-4">
                      <div className="flex items-center justify-between">
                         <div className="flex items-center gap-3 flex-1 pr-4">
                            <div className="w-10 h-10 flex-shrink-0 bg-white/5 rounded-xl flex items-center justify-center text-white"><Repeat size={18} /></div>
                            <div><h4 className="text-white font-medium text-[14px]">Allow sharing to story</h4><p className="text-white/30 text-[11px]">Others can add your story to theirs.</p></div>
                         </div>
                         <div onClick={() => updateSetting('allow_sharing', !currentStory.allow_sharing)} className={`w-12 h-7 flex-shrink-0 rounded-full p-1 transition-all cursor-pointer ${currentStory.allow_sharing ? 'bg-primary' : 'bg-white/10'}`}><div className={`w-5 h-5 bg-white rounded-full transition-all ${currentStory.allow_sharing ? 'translate-x-5' : ''}`} /></div>
                      </div>
                      <div className="flex items-center justify-between">
                         <div className="flex items-center gap-3 flex-1 pr-4">
                            <div className="w-10 h-10 flex-shrink-0 bg-white/5 rounded-xl flex items-center justify-center text-white"><Send size={18} /></div>
                            <div><h4 className="text-white font-medium text-[14px]">Allow sharing to messages</h4><p className="text-white/30 text-[11px]">Let others forward your story.</p></div>
                         </div>
                         <div onClick={() => updateSetting('allow_message_sharing', !currentStory.allow_message_sharing)} className={`w-12 h-7 flex-shrink-0 rounded-full p-1 transition-all cursor-pointer ${currentStory.allow_message_sharing ? 'bg-primary' : 'bg-white/10'}`}><div className={`w-5 h-5 bg-white rounded-full transition-all ${currentStory.allow_message_sharing ? 'translate-x-5' : ''}`} /></div>
                      </div>
                      <div className="flex items-center justify-between">
                         <div className="flex items-center gap-3 flex-1 pr-4">
                            <div className="w-10 h-10 flex-shrink-0 bg-white/5 rounded-xl flex items-center justify-center">{FB_LOGO}</div>
                            <div><h4 className="text-white font-medium text-[14px]">Share to Facebook</h4><p className="text-white/30 text-[11px]">Auto-share your story as Facebook story.</p></div>
                         </div>
                         <div onClick={() => updateSetting('auto_share_fb', !currentStory.auto_share_fb)} className={`w-12 h-7 flex-shrink-0 rounded-full p-1 transition-all cursor-pointer ${currentStory.auto_share_fb ? 'bg-primary' : 'bg-white/10'}`}><div className={`w-5 h-5 bg-white rounded-full transition-all ${currentStory.auto_share_fb ? 'translate-x-5' : ''}`} /></div>
                      </div>
                      <div className="flex items-center justify-between">
                         <div className="flex items-center gap-3 flex-1 pr-4">
                            <div className="w-10 h-10 flex-shrink-0 bg-white/5 rounded-xl flex items-center justify-center">{WA_LOGO}</div>
                            <div><h4 className="text-white font-medium text-[14px]">Share to WhatsApp</h4><p className="text-white/30 text-[11px]">Auto-share your story to WhatsApp status.</p></div>
                         </div>
                         <div onClick={() => updateSetting('auto_share_wa', !currentStory.auto_share_wa)} className={`w-12 h-7 flex-shrink-0 rounded-full p-1 transition-all cursor-pointer ${currentStory.auto_share_wa ? 'bg-primary' : 'bg-white/10'}`}><div className={`w-5 h-5 bg-white rounded-full transition-all ${currentStory.auto_share_wa ? 'translate-x-5' : ''}`} /></div>
                      </div>
                   </div>
                </section>
             </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Share Modal with Complete Footer Card */}
      <AnimatePresence>
        {showShareModal && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-(--z-modal) bg-black/90 backdrop-blur-2xl flex items-end justify-center" onClick={() => setShowShareModal(false)}>
             <motion.div initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} onClick={(e) => e.stopPropagation()} className="w-full max-w-[500px] bg-[#0A0A0A] rounded-t-[48px] p-8 h-[85vh] flex flex-col border-t border-white/10">
                <div className="w-10 h-1 bg-white/20 rounded-full mx-auto mb-5" />
                <div className="flex items-center justify-between mb-4">
                   <h3 className="text-white font-bold text-[15px]">Send to</h3>
                   <button onClick={() => setShowShareModal(false)} className="text-white bg-white/10 p-2 rounded-full"><X size={20} /></button>
                </div>
                <div className="relative mb-4">
                   <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30" size={16} />
                   <input placeholder="Search followers..." value={contactSearch} onChange={(e) => setContactSearch(e.target.value)} className="w-full bg-white/[0.08] py-3 pl-10 pr-4 rounded-xl text-white text-[14px] outline-none border border-white/10" />
                </div>
                <div className="flex-1 overflow-y-auto space-y-3 no-scrollbar">
                   {filteredContacts.map((contact, i) => (
                     <div key={i} className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                           <img src={getAvatarUrl(contact.avatar_url, contact.username)} className="w-10 h-10 flex-shrink-0 rounded-full object-cover border border-white/10" alt="" />
                           <div>
                              <h4 className="text-white font-medium text-[13px]">{contact.username}</h4>
                              <p className="text-white/40 text-[11px]">Follower</p>
                           </div>
                        </div>
                        <button onClick={() => handleSendStoryToContact(contact.user_id || contact.id)} disabled={isProcessing} className="px-4 h-8 bg-primary text-white rounded-lg text-[12px] font-semibold disabled:opacity-50">{isProcessing ? '...' : 'Send'}</button>
                     </div>
                   ))}
                </div>
                
                {/* Footer actions — only real, wired actions live here; the
                    decorative brand tiles are gone. */}
                <div className="mt-5 pt-5 border-t border-white/10 -mx-8 px-8 pb-6">
                   <div className="flex gap-4 overflow-x-auto no-scrollbar pb-1">
                      <button onClick={() => void handleCopyStoryLink()} className="flex flex-col items-center gap-2 flex-shrink-0 active:scale-90 transition-all">
                        <div className="w-11 h-11 rounded-[16px] bg-white/[0.07] border border-white/10 flex items-center justify-center">
                           <LinkIcon size={16} className="text-white" />
                        </div>
                        <span className="text-[11px] font-medium text-white/40">Copy Link</span>
                      </button>
                      <button onClick={handleShareWhatsAppStatus} className="flex flex-col items-center gap-2 flex-shrink-0 active:scale-90 transition-all">
                        <div className="w-11 h-11 rounded-[16px] bg-white/[0.07] border border-white/10 flex items-center justify-center">
                           {WA_LOGO}
                        </div>
                        <span className="text-[11px] font-medium text-white/40">WhatsApp</span>
                      </button>
                   </div>
                </div>
             </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Hide Story From Modal */}
      <AnimatePresence>
        {showHideFromModal && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-(--z-modal-hi) bg-black/70 flex items-end justify-center" onClick={() => setShowHideFromModal(false)}>
            <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 28, stiffness: 220 }} onClick={e => e.stopPropagation()} className="w-full max-w-[500px] bg-[#1a1a1a] rounded-t-[36px] p-6 h-[70vh] flex flex-col border-t border-white/10">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-white font-bold text-[15px]">Hide story from</h3>
                  <p className="text-white/40 text-[12px] mt-0.5">Choose who can't see your story</p>
                </div>
                <button onClick={() => setShowHideFromModal(false)} className="text-white bg-white/10 p-2 rounded-full"><X size={20} /></button>
              </div>
              <div className="relative mb-4">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30" size={16} />
                <input placeholder="Search followers..." value={contactSearch} onChange={(e) => setContactSearch(e.target.value)} className="w-full bg-white/[0.08] py-3 pl-10 pr-4 rounded-xl text-white text-[14px] outline-none border border-white/10" />
              </div>
              <div className="flex-1 overflow-y-auto space-y-3 no-scrollbar">
                {filteredContacts.map((contact, i) => (
                  <div key={i} className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <img src={getAvatarUrl(contact.avatar_url, contact.username)} className="w-11 h-11 flex-shrink-0 rounded-full object-cover border border-white/10" alt="" />
                      <div>
                        <h4 className="text-white font-medium text-[14px]">{contact.username}</h4>
                        <p className="text-white/40 text-[11px]">{contact.name || 'Follower'}</p>
                      </div>
                    </div>
                    <button
                      onClick={() => setSelectedMentions(prev => prev.includes(contact.user_id) ? prev.filter(id => id !== contact.user_id) : [...prev, contact.user_id])}
                      className={`w-7 h-7 rounded-full border-2 flex items-center justify-center transition-all ${
                        selectedMentions.includes(contact.user_id) ? 'bg-rose-500 border-rose-500' : 'border-white/20'
                      }`}
                    >
                      {selectedMentions.includes(contact.user_id) && <Check size={13} className="text-white" />}
                    </button>
                  </div>
                ))}
              </div>
              {selectedMentions.length > 0 && (
                <button
                  onClick={async () => {
                    const blocked = [...selectedMentions];
                    setIsProcessing(true);
                    try {
                      // One POST per blocked user — the endpoint takes a single
                      // blockedUserId, same shape as the viewer 3-dot sheet.
                      await Promise.all(
                        blocked.map(blockedUserId => api.post('/stories/privacy/hide', { blockedUserId }))
                      );
                      // Drop the hidden users from the viewers list straight away;
                      // the feed-level refresh below catches any story that just
                      // became fully hidden and should stop playing.
                      setViewers(prev => prev.filter(v => !blocked.some(id => String(id) === String(v?.user_id))));
                      setShareContacts(prev => prev.filter(c => !blocked.some(id => String(id) === String(c?.user_id ?? c?.id))));
                      setSelectedMentions([]);
                      setShowHideFromModal(false);
                      showSuccess(`Story hidden from ${blocked.length} ${blocked.length === 1 ? 'person' : 'people'}`);
                      loadActiveStories();
                    } catch (err) {
                      logger.error(err);
                      showError('Could not hide your story from them');
                    } finally {
                      setIsProcessing(false);
                    }
                  }}
                  disabled={isProcessing}
                  className="mt-4 w-full h-12 bg-white dark:bg-zinc-800 text-[#18181b] dark:text-white rounded-xl font-bold text-[14px] disabled:opacity-50"
                >
                  {isProcessing ? 'Saving...' : `Hide from ${selectedMentions.length} ${selectedMentions.length === 1 ? 'person' : 'people'}`}
                </button>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Viewer 3-dot Options Sheet */}
      <AnimatePresence>
        {showViewerOptions && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-(--z-modal-top) bg-black/70 flex items-end justify-center" onClick={() => setShowViewerOptions(null)}>
            <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 28, stiffness: 220 }} onClick={e => e.stopPropagation()} className="w-full max-w-[500px] bg-[#111] rounded-t-[40px] p-8 border-t border-white/10">
              <div className="flex items-center gap-4 mb-8 pb-6 border-b border-white/5">
                <img src={getAvatarUrl(showViewerOptions.avatar_url, showViewerOptions.username)} className="w-16 h-16 flex-shrink-0 rounded-full border-2 border-white/10 object-cover" alt="" />
                <div className="flex-1 min-w-0">
                  <h4 className="text-white font-black text-[16px] truncate">{showViewerOptions.username}</h4>
                  <p className="text-white/50 text-[13px]">{showViewerOptions.name || 'Sparkle Member'}</p>
                </div>
                <button onClick={() => setShowViewerOptions(null)} className="ml-auto flex-shrink-0 text-white bg-white/10 p-2 rounded-full"><X size={20} /></button>
              </div>
              <div className="space-y-2">
                {[
                  { label: 'View Profile', icon: <User size={20} />, color: 'text-white', action: () => { navigate(`/profile/${showViewerOptions.user_id}`); setShowViewerOptions(null); } },
                  { label: 'Send Message', icon: <Send size={20} />, color: 'text-white', action: () => { navigate(`/messages/${showViewerOptions.user_id}`); setShowViewerOptions(null); } },
                  { label: 'Hide story from them', icon: <EyeOff size={20} />, color: 'text-white', action: async () => { await api.post('/stories/privacy/hide', { blockedUserId: showViewerOptions.user_id }); setShowViewerOptions(null); } },
                  { label: 'Remove Follower', icon: <UserMinus size={20} />, color: 'text-orange-400', action: () => setShowViewerOptions(null) },
                  { label: 'Block', icon: <Ban size={20} />, color: 'text-rose-500', action: () => setShowViewerOptions(null) },
                ].map((item, i) => (
                  <button key={i} onClick={item.action} className={`w-full flex items-center gap-4 px-5 py-4 rounded-2xl bg-[#1e1e1e] active:bg-white/10 transition-all`}>
                    <span className={`flex-shrink-0 ${item.color}`}>{item.icon}</span>
                    <span className={`font-semibold text-[15px] ${item.color}`}>{item.label}</span>
                  </button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Owner Options Sheet (3 dots / More) */}
      <AnimatePresence>
        {showOptionsSheet && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-(--z-modal-hi) bg-black/70 flex items-end justify-center" onClick={() => setShowOptionsSheet(false)}>
            <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 28, stiffness: 220 }} onClick={e => e.stopPropagation()} className="w-full max-w-[500px] bg-[#111] rounded-t-[40px] p-8 border-t border-white/10">
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-white font-bold text-[15px]">More options</h3>
                <button onClick={() => setShowOptionsSheet(false)} className="text-white bg-white/10 p-2 rounded-full"><X size={20} /></button>
              </div>
              <div className="space-y-2">
                {[
                  { label: 'Story Settings', icon: <Settings size={18} />, color: 'text-white', action: () => { setShowOptionsSheet(false); setShowStorySettings(true); } },
                  { label: currentStory.comments_enabled ? 'Turn off comments' : 'Turn on comments', icon: <MessageCircleOff size={18} />, color: 'text-white', action: async () => { await api.post(`/stories/${currentStory.story_id}/comments/toggle`); setShowOptionsSheet(false); } },
                  { label: 'Archive story', icon: <Archive size={18} />, color: 'text-white', action: async () => { await api.post(`/stories/${currentStory.story_id}/archive`); setShowOptionsSheet(false); } },
                  { label: 'Delete story', icon: <Trash2 size={18} />, color: 'text-rose-500', action: async () => { setShowOptionsSheet(false); if (!await confirmDialog('Delete this story? It will be removed for everyone.')) return; await api.delete(`/stories/${currentStory.story_id}`); showSuccess('Story deleted'); closeViewer(); } },
                ].map((item, i) => (
                  <button key={i} onClick={item.action} className={`w-full flex items-center gap-4 px-4 py-3.5 rounded-xl bg-[#2a2a2a] active:bg-white/10 transition-all`}>
                    <span className={`flex-shrink-0 ${item.color}`}>{item.icon}</span>
                    <span className={`font-medium text-[14px] ${item.color}`}>{item.label}</span>
                  </button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Save to Highlight (owner only) */}
      <AnimatePresence>
        {showSaveToHighlight && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-(--z-modal-hi) bg-black/70 flex items-end justify-center" onClick={() => setShowSaveToHighlight(false)}>
            <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 28, stiffness: 220 }} onClick={e => e.stopPropagation()} className="w-full max-w-[500px] bg-[#111] rounded-t-[40px] p-8 border-t border-white/10">
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-white font-bold text-[15px]">Save to Highlight</h3>
                <button onClick={() => setShowSaveToHighlight(false)} className="text-white bg-white/10 p-2 rounded-full"><X size={20} /></button>
              </div>

              <div className="flex items-center gap-3 mb-6">
                <div className="w-14 h-14 rounded-2xl overflow-hidden bg-white/5 shrink-0">
                  {currentStory.thumbnail_url || currentStory.media_url ? (
                    <img src={getMediaUrl(currentStory.thumbnail_url || currentStory.media_url)} className="w-full h-full object-cover" alt="" />
                  ) : null}
                </div>
                <p className="text-white/50 text-[12px]">Pick a highlight to keep this story in — it stays after the 24h story window.</p>
              </div>

              {highlightsLoading ? (
                <div className="flex justify-center py-8"><Spinner size="medium" color="text-primary" /></div>
              ) : ownerHighlights.length === 0 ? (
                <p className="text-white/40 text-[12px] py-4">You have no highlights yet — create one below.</p>
              ) : (
                <div className="space-y-2 mb-6 max-h-[40vh] overflow-y-auto no-scrollbar">
                  {ownerHighlights.map(h => (
                    <button
                      key={h.id}
                      onClick={() => void attachStoryToHighlight(h.id)}
                      disabled={highlightSaving}
                      className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-[#2a2a2a] active:bg-white/10 transition-all disabled:opacity-50"
                    >
                      <div className="w-10 h-10 rounded-full overflow-hidden bg-white/10 shrink-0">
                        {h.cover_url ? <img src={getMediaUrl(h.cover_url)} className="w-full h-full object-cover" alt="" /> : null}
                      </div>
                      <span className="text-white font-semibold text-[14px] truncate">{h.title}</span>
                      <span className="text-white/30 text-[11px] ml-auto shrink-0">{h.story_count}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  value={newHighlightTitle}
                  onChange={(e) => setNewHighlightTitle(e.target.value)}
                  placeholder="New highlight name"
                  maxLength={30}
                  className="flex-1 h-12 bg-white/5 border border-white/10 rounded-2xl px-4 text-[13px] text-white placeholder:text-white/40 outline-none focus:border-primary/60"
                />
                <button
                  onClick={() => void createHighlightWithStory()}
                  disabled={highlightSaving || !newHighlightTitle.trim()}
                  className="h-12 px-5 bg-primary text-white rounded-2xl font-black uppercase italic text-[12px] active:scale-95 transition-all disabled:opacity-40"
                >
                  Create
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Say Something Comment Modal */}
      <AnimatePresence>
        {showCommentModal && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-(--z-modal-hi) bg-black/80 flex items-center justify-center p-6 backdrop-blur-md">
             <motion.div initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }} className="w-full max-w-[340px] bg-[#111] rounded-[32px] p-6 border border-white/10 shadow-2xl">
                <div className="flex items-center justify-between mb-4">
                   <h3 className="text-white font-black uppercase text-[12px] italic tracking-widest">Say something...</h3>
                   <button onClick={() => setShowCommentModal(false)} className="text-white/20"><X size={20} /></button>
                </div>
                <div className="relative">
                   <textarea 
                     value={replyText} onChange={(e) => setReplyText(e.target.value)}
                     className="w-full h-32 bg-white/5 border border-white/10 rounded-2xl p-4 text-white text-[14px] outline-none focus:border-primary/50 transition-all" 
                     placeholder="Type a comment, mention friends..."
                   />
                </div>
                <div className="flex items-center justify-between mt-4">
                   <div className="flex gap-2">
                      {['❤️', '🔥', '👏', '😂'].map(e => <button key={e} onClick={() => setReplyText(prev => prev + e)} className="text-xl active:scale-125 transition-all">{e}</button>)}
                   </div>
                   <button onClick={() => handlePostComment(replyText)} className="px-6 h-10 bg-white dark:bg-zinc-800 text-[#18181b] dark:text-white rounded-full font-black uppercase italic text-[11px]">Post</button>
                </div>
             </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <style>{`
        .tab-btn { display: flex; align-items: center; gap: 8px; color: rgba(255,255,255,0.4); font-size: 14px; font-weight: 800; padding-bottom: 8px; border-bottom: 2px solid transparent; transition: all 0.3s; }
        .tab-btn.active { color: white; border-color: white; }
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </div>
  );
}



