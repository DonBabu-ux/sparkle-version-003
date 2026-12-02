import { useState, useEffect, useCallback, useRef } from 'react';
import { useUserStore } from '../store/userStore';
import api from '../api/api';
import '../components/PostCard';
import { Link, useNavigate } from 'react-router-dom';
import Navbar from '../components/Navbar';
import AppScreen, { scrollTopTo } from '../components/AppScreen';
import { useModalStore } from '../store/modalStore';
import { useFeedStore } from '../store/feedStore';
import { storyCache, consumeStoryPostedFlag } from '../utils/storyCache';
import { Image, Video, Smile, Plus, TrendingUp, ChevronRight, Eye, Settings as SettingsIcon } from 'lucide-react';
import { useLiveStore } from '../store/liveStore';
import VirtualizedFeed from '../components/VirtualizedFeed';
import Skeleton from '../components/ui/Skeleton';
import { PostCardSkeleton } from '../components/ui/skeletons';
import { useDeviceSeed } from '../hooks/useDeviceSeed';
import { PullToRefreshProvider, usePullToRefresh } from '../components/PullToRefreshProvider';
import { motion, AnimatePresence } from 'framer-motion';
import type { User } from '../types/user';
import { getAvatarUrl } from '../utils/imageUtils';
import { useUploadStore } from '../store/uploadStore';
import { CloudUpload, RefreshCw, X as XIcon, User as UserIcon, VolumeX } from 'lucide-react';
import { useUploadNotificationStore } from '../components/notifications/UploadNotificationCenter';
import SetupNudgeBanner from '../components/setup/SetupNudgeBanner';
import SetupSheet from '../components/setup/SetupSheet';
import { logger } from '../utils/logger';
import { showError, showSuccess } from '../utils/toast';
import { validateFiles } from '../utils/fileValidation';

interface StoryItem {
  story_id?: string;
  media_type: string;
  media_url?: string;
  thumbnail_url?: string | null;
  duration?: number | null;
  caption?: string;
  created_at?: string;
  audience?: string;
}

interface StoryGroup {
  user_id: string;
  username: string;
  user_name: string;
  avatar_url?: string;
  is_fully_viewed?: boolean;
  unviewed_count?: number;
  has_close_friends?: boolean;
  stories: StoryItem[];
}

/** Format seconds to M:SS */
const formatDuration = (secs: number | null | undefined): string | null => {
  if (!secs || secs <= 0) return null;
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
};

/** Pick the best preview URL with graceful fallback */
const getStoryPreviewUrl = (story: StoryItem, fallbackAvatar?: string): string => {
  return story.thumbnail_url || story.media_url || fallbackAvatar || '/assets/story_placeholder.png';
};

interface TrendingTag {
  tag: string;
  count: string;
}

function SuggestionItem({ s, navigate }: { s: User, navigate: (path: string) => void }) {
  const [following, setFollowing] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleFollow = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setLoading(true);
    try {
      await api.post(`/users/${s.user_id}/follow`);
      setFollowing(true);
    } catch (err) {
      logger.error('Failed to follow', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex items-center gap-3 p-2 rounded-2xl hover:bg-[#f6eef3] dark:hover:bg-zinc-900 transition-colors cursor-pointer" onClick={() => navigate(`/profile/${s.username}`)}>
      <img src={getAvatarUrl(s.avatar_url, s.username)} className="w-10 h-10 rounded-full object-cover border border-[#e6d8e1] dark:border-zinc-700" alt="" />
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-sm text-[#18181b] dark:text-zinc-100 truncate">{s.username}</p>
        <p className="text-xs text-slate-600 dark:text-zinc-300 truncate">{s.campus || 'Main Campus'}</p>
      </div>
      <button className={`px-4 py-1.5 rounded-full font-semibold text-sm transition-all ${following ? 'bg-[#f0e5ec] dark:bg-zinc-700 text-slate-600 dark:text-zinc-300' : 'bg-[#ff1493] hover:bg-[#ff2d87] text-white'}`} onClick={handleFollow} disabled={loading || following}>
        {loading ? '...' : following ? 'Following' : 'Follow'}
      </button>
    </div>
  );
}

function DashboardContent() {
  const { user } = useUserStore();
  const navigate = useNavigate();
  const { setActiveModal } = useModalStore();
  const { stories, suggestions, setPosts, appendPosts, prependPosts, setStories, setSuggestions, lastFetched, orderedPostIds, postsById } = useFeedStore();
  const activeStreams = useLiveStore((s) => s.activeStreams);
  usePullToRefresh('dashboard', () => fetchDashboardData(true, true));
const posts = orderedPostIds.map(id => postsById[id]);

  // Upload queue state
  const uploadJobs = useUploadStore((s) => s.jobs);
  const cancelUploadJob = useUploadStore((s) => s.cancelJob);
  const retryUploadJob = useUploadStore((s) => s.retryJob);
  const discardUploadJob = useUploadStore((s) => s.discardJob);
  const activeUploads = uploadJobs.filter((j) => j.type === 'STORY' && j.status !== 'PUBLISHED' && j.status !== 'CANCELLED');
  const [showUploadSheet, setShowUploadSheet] = useState(false);
  
  const [ ,  ] = useState('');
  const [ ,  ] = useState(false);
  const [ ,  ] = useState<File[]>([]);
  const [trendingTags, setTrendingTags] = useState<TrendingTag[]>([]);
  const [loading, setLoading] = useState(!lastFetched);
  const [ , setLoadingMore ] = useState(false);
  const [ , setHasMore ] = useState(true);
  const [ , setHiddenPostIds ] = useState<string[]>([]);
  const [storyContextMenu, setStoryContextMenu] = useState<StoryGroup | null>(null);
  const storyLongPressTimer = useRef<any>(null);
  const offsetRef = useRef<number>(0);
  const lastSyncTime = useRef<number>(Date.now());
  const isInitialMount = useRef(true);
  const { seed: deviceSeed, deviceId } = useDeviceSeed();

  const fetchDeltaData = useCallback(async () => {
    try {
      const since = new Date(lastSyncTime.current).toISOString();
      const res = await api.get(`/posts/new?since=${since}`);
      const newPosts = res.data;
      
      if (Array.isArray(newPosts) && newPosts.length > 0) {
        prependPosts(newPosts);
        lastSyncTime.current = Date.now();
      }
    } catch (err) {
      logger.error('Delta sync failed:', err);
    }
  }, [prependPosts]);

  const fetchStoriesData = useCallback(async () => {
    try {
      const res = await api.get('/stories/active');
      if (Array.isArray(res.data)) {
        setStories(res.data);
        // Populate story cache for instant modal opens
        storyCache.populate(res.data);
      }
    } catch (err) {
      logger.error('Failed to fetch stories:', err);
    }
  }, [setStories]);

  const fetchDashboardData = useCallback(async (isInitial = true, force = false) => {
    // Reduce 'fresh' window to 30s for variety but stability
    const isFresh = lastFetched && (Date.now() - lastFetched < 30000);
    
    // Only skip if it's an initial load AND we have fresh data AND not forcing
    if (isInitial && isFresh && (posts?.length ?? 0) > 0 && !force) {
      setLoading(false);
      return; 
    }

    if (isInitial) {
      setLoading(true);
      if (force) {
        offsetRef.current = 0;
      }
    } else {
      setLoadingMore(true);
    }

    try {
      const currentOffset = isInitial ? 0 : offsetRef.current;
      
      const [dashRes, suggestionsRes, trendingRes] = await Promise.all([
        api.get(`/posts/feed?offset=${currentOffset}&limit=10&seed=${deviceSeed}&device_id=${deviceId}${force ? '&force=true' : ''}`),
        isInitial ? api.get(`/users/suggestions?seed=${deviceSeed}${force ? '&force=true' : ''}`).catch(() => ({ data: { suggestions: [] } })) : Promise.resolve({ data: { suggestions: [] } }),
        isInitial ? api.get(`/search/trending`).catch(() => ({ data: [] })) : Promise.resolve({ data: [] })
      ]);
      
      const newPosts = Array.isArray(dashRes.data) ? dashRes.data : (dashRes.data.feed || dashRes.data.posts || []);
      
      if (isInitial) {
        setPosts(newPosts);
        lastSyncTime.current = Date.now();
        if (suggestionsRes.data.suggestions) setSuggestions(suggestionsRes.data.suggestions);
        // GET /search/trending answers { status: 'success', data: [...] }
      // (search.controller.js). The previous check was Array.isArray(res.data),
      // which is never true for an object, so "Hot right now" always showed
      // "No trending tags yet" even when hashtags existed.
      const trendingRows = trendingRes.data?.data ?? trendingRes.data;
      const realTrending = Array.isArray(trendingRows) ? trendingRows : [];
        if (realTrending.length > 0) {
          setTrendingTags(realTrending.map((t: any) => ({
            tag: t.name?.replace(/^#/, '') || t.tag || t.name,
            count: String(t.count ?? 0)
          })));
        } else {
          setTrendingTags([]);
        }
      } else {
        appendPosts(newPosts);
      }

      if (newPosts.length > 0) {
        offsetRef.current = isInitial ? newPosts.length : offsetRef.current + newPosts.length;
      }
      
      setHasMore(newPosts.length === 10);
    } catch (err) {
      logger.error('Failed to fetch dashboard data:', err);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [lastFetched, posts.length, setPosts, appendPosts, setSuggestions]);

  useEffect(() => {
    const hidden = JSON.parse(localStorage.getItem('hiddenPostIds') || '[]');
    setHiddenPostIds(hidden);

    const handlePostHidden = (e: any) => {
      const postId = e.detail;
      setHiddenPostIds(prev => [...prev, postId]);
    };

    const handleFocus = () => {
      fetchDeltaData();
    };

    window.addEventListener('postHidden', handlePostHidden);
    window.addEventListener('focus', handleFocus);

    const handleScrollToTop = () => {
      scrollTopTo(0, 'smooth');
      fetchDashboardData(true, true);
      fetchStoriesData();
    };
    window.addEventListener('scrollDashboardToTop', handleScrollToTop);
    
    return () => {
      window.removeEventListener('postHidden', handlePostHidden);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('scrollDashboardToTop', handleScrollToTop);
    };
  }, [fetchDashboardData, fetchDeltaData, fetchStoriesData]);

  const { refreshCounter } = useModalStore();
  useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The composer flags "a story was just posted" in sessionStorage so the
    // feed does not show a stale story row. Consuming it here (read + clear in
    // one step) means it triggers exactly one refetch, on the first mount that
    // sees it.
    const storyJustPosted = consumeStoryPostedFlag();
    if (isInitialMount.current || refreshCounter > 0 || storyJustPosted) {
      fetchDashboardData(true, true);
      fetchStoriesData();
      isInitialMount.current = false;
    }
  }, [refreshCounter, fetchDashboardData, fetchStoriesData]);

  // Belt and braces: leaving the dashboard clears the flag so a session where
  // the composer posted but the dashboard never mounted cannot hand a stale
  // "refetch now" to the next, unrelated mount.
  useEffect(() => {
    return () => {
      consumeStoryPostedFlag();
    };
  }, []);

  // Feed managed by VirtualizedFeed component
  
  return (
    <>
    <SetupSheet />
    <AppScreen immersive={true} className="flex min-h-dvh font-sans overflow-x-hidden transition-colors duration-300">
      <Navbar />

      <main className="flex-1 p-4 md:p-8 relative z-10 max-w-[1400px] mx-auto w-full pt-[calc(3.5rem+var(--safe-area-inset-top))] md:pt-8 pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-8">
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-5 md:gap-6 items-start">
          <section className="flex flex-col gap-0.5">
        <div className="bg-[#fdf8fa] dark:bg-zinc-800 rounded-none md:rounded-2xl shadow-sm p-4 animate-fade-in border-t-2 border-b border-l-0 border-r-0 border-[#e6d8e1] dark:border-zinc-700 md:border md:border-[#e6d8e1] md:dark:border-zinc-700 -mx-4 md:mx-0 w-[calc(100%+2rem)] md:w-auto">
          <div className="flex gap-4 items-center mb-4">
            <img src={getAvatarUrl(user?.avatar_url, user?.username)} className="w-11 h-11 rounded-full object-cover border border-[#e6d8e1] dark:border-zinc-700 shadow-sm" alt="" />
            <button onClick={() => setActiveModal('feeling')} className="flex-1 h-11 composer-btn rounded-2xl px-5 text-left transition-colors font-medium text-sm">
              What's on your mind, {user?.name || user?.username}?
            </button>
          </div>
          <div className="border-t border-[#ede3e9] dark:border-zinc-900 pt-3 flex items-center justify-around">
            <label className="flex items-center gap-2.5 px-4 py-2 rounded-2xl hover:bg-[#f6eef3] dark:hover:bg-zinc-900 transition-all cursor-pointer group text-red-500 dark:text-red-400">
              <Video size={20} className="text-red-500 group-hover:scale-110 transition-transform" />
              <span className="text-sm font-semibold">Video</span>
              <input type="file" className="hidden" accept="video/*" onChange={(e) => {
                const f = Array.from(e.target.files || []);
                if (f.length === 0) return;
                const check = validateFiles(f, { kind: 'any', maxSizeMB: 15 });
                if (!check.ok) { showError(check.error!); e.target.value = ''; return; }
                setActiveModal('post', null, { initialFiles: f });
              }} />
            </label>
            <label className="flex items-center gap-2.5 px-4 py-2 rounded-2xl hover:bg-[#f6eef3] dark:hover:bg-zinc-900 transition-all cursor-pointer group text-emerald-500 dark:text-emerald-400">
              <Image size={20} className="text-emerald-500 group-hover:scale-110 transition-transform" />
              <span className="text-sm font-semibold">Photo</span>
              <input type="file" multiple className="hidden" accept="image/*,video/*" onChange={(e) => {
                const f = Array.from(e.target.files || []);
                if (f.length === 0) return;
                const check = validateFiles(f, { kind: 'any', maxSizeMB: 15 });
                if (!check.ok) { showError(check.error!); e.target.value = ''; return; }
                setActiveModal('post', null, { initialFiles: f });
              }} />
            </label>
            <button onClick={() => setActiveModal('post')} className="flex items-center gap-2.5 px-4 py-2 rounded-2xl hover:bg-[#f6eef3] dark:hover:bg-zinc-900 transition-all group text-amber-500 dark:text-amber-400">
              <Smile size={20} className="text-amber-500 group-hover:scale-110 transition-transform" />
              <span className="text-sm font-semibold">Feeling</span>
            </button>
          </div>
        </div>
{/* One setup card for everything still outstanding (email, photo, bio) */}
            <SetupNudgeBanner />
            {/* STORIES - GENIUS RING & BADGE IMPLEMENTATION (Requirement) */}
            <div className="animate-fade-in pb-0.5 border-b border-[#e6d8e1] dark:border-zinc-700/80">
              <div className="flex items-center justify-between px-1 pb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Stories
                </span>
                <button
                  type="button"
                  onClick={() => navigate('/settings/stories')}
                  aria-label="Story settings"
                  title="Story settings & privacy"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold text-slate-600 dark:text-zinc-300 hover:bg-[#f6eef3] dark:hover:bg-zinc-800 transition-colors"
                >
                  <SettingsIcon size={13} className="text-[#ff1493]" />
                  <span>Story settings</span>
                </button>
              </div>
              <div className="flex gap-1.5 overflow-x-auto py-0 no-scrollbar">
                {/* Add Story Card — 128×260 */}
                {(() => {
                  // Derive own story group from already-fetched stories
                  const myStoryGroup = stories.find(
                    (g: StoryGroup) => String(g.user_id) === String(user?.user_id || user?.id)
                  );
                  const myFirstStory = myStoryGroup?.stories[0];
                  // Thumbnail fallback: thumbnail_url → media_url (images only) → avatar
                  const myThumbnail =
                    myFirstStory?.thumbnail_url ||
                    (myFirstStory?.media_type !== 'video' ? myFirstStory?.media_url : null) ||
                    user?.avatar_url ||
                    '/assets/story_placeholder.png';

                  return (
                    <div
                      onClick={() =>
                        myStoryGroup
                          ? navigate(`/stories/${user?.user_id || user?.id}`, { state: { userStoryGroup: myStoryGroup } })
                          : navigate('/afterglow/create')
                      }
                      className="flex-shrink-0 w-[128px] h-[260px] bg-white dark:bg-zinc-900 rounded-xl shadow-lg cursor-pointer group relative overflow-hidden transition-all hover:brightness-95 active:scale-[0.98] border border-black/5 dark:border-white/10"
                    >
                      <div className="h-[196px] w-full overflow-hidden relative">
                        <img
                          src={myThumbnail ? String(myThumbnail) : getAvatarUrl(user?.avatar_url, user?.username)}
                          className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                          onError={(e) => { e.currentTarget.src = getAvatarUrl(user?.avatar_url, user?.username); }}
                          alt=""
                        />
                        {/* Story ring overlay if own story exists */}
                        {myStoryGroup && (
                          <div className="absolute inset-0 border-[3px] border-[#ff1493] rounded-t-xl pointer-events-none shadow-[0_0_12px_rgba(255,20,147,0.5)]" />
                        )}
                      </div>
                      <div className="h-[64px] w-full flex flex-col items-center justify-end pb-3.5 relative bg-white dark:bg-zinc-800">
                        <div className={`absolute top-[-20px] w-10 h-10 ${myStoryGroup ? 'bg-[#ff1493]' : 'bg-[#ff1493]'} rounded-full border-4 border-white dark:border-[#27272a] flex items-center justify-center text-white shadow-xl z-10`}>
                          <Plus size={24} strokeWidth={4} />
                        </div>
                        <span className="text-[11px] font-black uppercase tracking-widest text-[#18181b] dark:text-white">
                          {myStoryGroup ? 'Your Story' : 'Add Story'}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Dev Quick-Access: Story Viewer 2.0 Preview */}
                <div
                  onClick={() => navigate('/story-preview')}
                  className="flex-shrink-0 w-[128px] h-[260px] bg-zinc-950 rounded-xl shadow-lg cursor-pointer group relative overflow-hidden transition-all hover:brightness-105 active:scale-[0.98] border-2 border-[#10B981]"
                >
                  <img
                    src="https://picsum.photos/seed/sparkle1/300/500"
                    className="w-full h-full object-cover opacity-80 group-hover:scale-105 transition-transform duration-700"
                    alt="Story 2.0 Preview"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-black/40" />
                  <div className="absolute top-2.5 left-2.5 w-8 h-8 rounded-full p-0.5 bg-[#10B981]">
                    <img
                      src="https://i.pravatar.cc/150?img=47"
                      className="w-full h-full rounded-full object-cover border border-black"
                      alt=""
                    />
                  </div>
                  <div className="absolute top-2.5 right-2 bg-[#FF1493] text-white text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full">
                    Demo
                  </div>
                  <div className="absolute bottom-3 left-2.5 right-2.5">
                    <p className="text-[11px] font-bold text-white leading-tight">Story 2.0 Preview</p>
                    <p className="text-[9px] text-emerald-300 mt-0.5">Tap to inspect</p>
                  </div>
                </div>

                {/* Active LIVE Broadcast Cards in Feed Strip */}
                {activeStreams.map(stream => (
                  <div
                    key={`live_strip_${stream.stream_id}`}
                    onClick={() => navigate(`/streams?streamId=${stream.stream_id}`)}
                    className="flex-shrink-0 w-[128px] h-[260px] bg-zinc-950 rounded-xl shadow-lg cursor-pointer group relative overflow-hidden transition-all hover:brightness-105 active:scale-[0.98] border-2 border-[#ff1493] shadow-[0_0_15px_rgba(255,20,147,0.35)]"
                  >
                    <div className="h-[196px] w-full overflow-hidden relative bg-black flex items-center justify-center">
                      <img
                        src={stream.avatar_url || getAvatarUrl(null, stream.username)}
                        className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110 opacity-75"
                        alt={stream.username}
                        onError={(e) => { e.currentTarget.src = getAvatarUrl(null, stream.username); }}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/40" />
                      <div className="absolute top-2 left-2 bg-[#ff1493] text-white px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-wider flex items-center gap-1 shadow-md">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                        LIVE
                      </div>
                      <div className="absolute top-2 right-2 bg-black/70 backdrop-blur-md text-white px-1.5 py-0.5 rounded text-[8px] font-bold flex items-center gap-1">
                        <Eye size={10} className="text-[#ff1493]" />
                        {stream.viewer_count || 0}
                      </div>
                      <div className="absolute bottom-2 left-2 right-2">
                        <p className="text-[10px] font-black text-white truncate drop-shadow">{stream.title}</p>
                      </div>
                    </div>
                    <div className="h-[64px] w-full flex flex-col items-center justify-center p-2 bg-[#141420] text-center border-t border-white/5">
                      <span className="text-[10px] font-bold text-white/90 truncate w-full">@{stream.username}</span>
                      <span className="text-[8px] font-black text-[#ff1493] uppercase tracking-wider">Watch LIVE</span>
                    </div>
                  </div>
                ))}

                {/* Uploading "You" Card — 128×260 */}
                {activeUploads.length > 0 && (
                  <div
                    onClick={() => setShowUploadSheet(true)}
                    className="flex-shrink-0 w-[128px] h-[260px] rounded-xl shadow-lg cursor-pointer relative overflow-hidden group transition-all hover:brightness-90 active:scale-[0.98] border-2 border-purple-500/40"
                  >
                    {/* Background: blurred thumbnail or gradient */}
                    {activeUploads[0]?.localUri ? (
                      <img
                        src={activeUploads[0].thumbnailUri || activeUploads[0].localUri}
                        className="w-full h-full object-cover blur-[4px] scale-110"
                        alt=""
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-purple-900 via-purple-700 to-pink-600" />
                    )}
                    <div className="absolute inset-0 bg-black/40" />

                    {/* Purple animated ring avatar */}
                    <div className="absolute top-3 left-3 w-10 h-10 rounded-full relative z-10">
                      <div className="absolute inset-[-4px] rounded-full border-[3px] border-purple-500 shadow-[0_0_16px_rgba(168,85,247,0.6)] animate-pulse" />
                      <div className="w-full h-full rounded-full border-2 border-black/10 dark:border-white/10 overflow-hidden relative">
                        <img
                          src={getAvatarUrl(user?.avatar_url, user?.username)}
                          className="w-full h-full object-cover"
                          alt=""
                        />
                      </div>
                      {/* Upload count badge */}
                      <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 bg-purple-500 text-white text-[10px] font-black rounded-full border-2 border-white dark:border-black flex items-center justify-center shadow-lg"
                      >
                        {activeUploads.length}
                      </motion.div>
                    </div>

                    {/* Progress bar at bottom */}
                    <div className="absolute inset-x-0 bottom-0">
                      <div className="p-3 bg-gradient-to-t from-black/80 via-black/40 to-transparent">
                        <div className="flex items-center gap-1.5 mb-1.5">
                          <CloudUpload size={10} className="text-purple-400 animate-pulse" />
                          <p className="text-[10px] font-black text-white uppercase tracking-widest">You</p>
                        </div>
                        <div className="w-full h-1 bg-white/10 rounded-full overflow-hidden">
                          <motion.div
                            className="h-full bg-gradient-to-r from-purple-500 to-pink-500 rounded-full"
                            animate={{ width: `${Math.round(activeUploads.reduce((s, j) => s + j.progress, 0) / activeUploads.length)}%` }}
                            transition={{ duration: 0.3 }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Story Cards — 128×260 premium */}
                {stories
                  .filter((group: StoryGroup) => String(group.user_id) !== String(user?.user_id || user?.id))
                  .map((group: StoryGroup) => {
                      const unviewed = group.unviewed_count || (group.is_fully_viewed ? 0 : group.stories.length);
                      const firstStory = group.stories[0];
                      const previewUrl = getStoryPreviewUrl(firstStory, group.avatar_url);
                      const isVideo = firstStory?.media_type === 'video';
                      const duration = formatDuration(firstStory?.duration);
                      const storyAge = firstStory?.created_at
                        ? (() => {
                            const diff = Date.now() - new Date(firstStory.created_at).getTime();
                            const mins = Math.floor(diff / 60000);
                            if (mins < 60) return `${mins}m ago`;
                            const hrs = Math.floor(mins / 60);
                            if (hrs < 24) return `${hrs}h ago`;
                            return `${Math.floor(hrs / 24)}d ago`;
                          })()
                        : null;

                      return (
                        <div
                          key={group.user_id}
                          onClick={() => {
                            if (storyLongPressTimer.current === null) return;
                            navigate(`/stories/${group.user_id}`, { state: { userStoryGroup: group } });
                          }}
                          onMouseDown={() => {
                            storyLongPressTimer.current = setTimeout(() => {
                              storyLongPressTimer.current = null;
                              setStoryContextMenu(group);
                            }, 500);
                          }}
                          onMouseUp={() => {
                            if (storyLongPressTimer.current) {
                              clearTimeout(storyLongPressTimer.current);
                            }
                          }}
                          onTouchStart={() => {
                            storyLongPressTimer.current = setTimeout(() => {
                              storyLongPressTimer.current = null;
                              setStoryContextMenu(group);
                            }, 500);
                          }}
                          onTouchEnd={() => {
                            if (storyLongPressTimer.current) {
                              clearTimeout(storyLongPressTimer.current);
                            }
                          }}
                          className="flex-shrink-0 w-[128px] h-[260px] rounded-xl shadow-lg cursor-pointer relative overflow-hidden group transition-all hover:brightness-90 active:scale-[0.98]"
                        >
                          {/* Background preview — thumbnail → media_url → placeholder */}
                          <img
                            src={previewUrl}
                            onError={(e) => {
                              const el = e.currentTarget;
                              if (el.src !== (firstStory?.media_url || '')) {
                                el.src = firstStory?.media_url || '/assets/story_placeholder.png';
                              } else {
                                el.src = '/assets/story_placeholder.png';
                              }
                            }}
                            className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                            alt={`${group.username}'s story`}
                          />
                          <div className="absolute inset-0 bg-black/10 group-hover:bg-black/20 transition-colors" />

                          {/* Video indicator — centered play + bottom-right duration */}
                          {isVideo && (
                            <>
                              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                <div className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-sm flex items-center justify-center shadow-lg">
                                  <svg viewBox="0 0 24 24" fill="white" className="w-4 h-4 ml-0.5"><polygon points="5,3 19,12 5,21" /></svg>
                                </div>
                              </div>
                              {duration && (
                                <span className="absolute bottom-10 right-2 bg-black/60 text-white text-[10px] font-bold px-1.5 py-0.5 rounded backdrop-blur-sm z-10">
                                  {duration}
                                </span>
                              )}
                            </>
                          )}

                          {/* Avatar — top-left, clickable to profile */}
                          <div
                            className="absolute top-3 left-3 z-20"
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate(`/profile/${group.username}`);
                            }}
                          >
                            <div className="w-10 h-10 rounded-full relative cursor-pointer">
                              {/* Clean story ring: Close friends green / Unviewed pink / Viewed grey */}
                              <div
                                className={`absolute inset-[-3px] rounded-full p-[2.5px] shadow-sm ${
                                  group.has_close_friends
                                    ? 'story-ring-close-friends shadow-[0_0_8px_rgba(16,185,129,0.5)]'
                                    : unviewed > 0
                                    ? 'story-ring-unviewed shadow-[0_0_8px_rgba(255,20,147,0.5)]'
                                    : 'story-ring-viewed'
                                }`}
                              >
                                <div className="w-full h-full rounded-full bg-transparent" />
                              </div>
                              {/* Border separator */}
                              <div className="absolute inset-[-1px] rounded-full border-2 border-white dark:border-zinc-900 shadow-sm" />
                              {/* Avatar image */}
                              <img
                                src={getAvatarUrl(group.avatar_url, group.username)}
                                className="w-full h-full rounded-full object-cover relative z-10"
                                alt={group.username}
                              />
                              {/* Unread count badge */}
                              {unviewed > 0 && (
                                <motion.div
                                  initial={{ scale: 0 }}
                                  animate={{ scale: 1 }}
                                  className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 ${
                                    group.has_close_friends ? 'bg-emerald-500' : 'bg-[#ff1493]'
                                  } text-white text-[10px] font-black rounded-full border-2 border-white dark:border-black flex items-center justify-center shadow-lg z-20`}
                                >
                                  {unviewed}
                                </motion.div>
                              )}
                            </div>
                          </div>

                          {/* Bottom overlay — username + timestamp */}
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent pt-8 pb-2.5 px-2.5 z-10">
                            <p className="text-[11px] font-bold text-white truncate leading-tight">
                              {group.username || group.user_name}
                            </p>
                            {storyAge && (
                              <p className="text-[9px] text-white/60 font-normal truncate leading-tight mt-0.5">
                                {storyAge}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                })}
              </div>
            </div>

            {/* Upload Details Bottom Sheet */}
            <AnimatePresence>
              {showUploadSheet && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="fixed inset-0 z-(--z-fab) bg-black/50 backdrop-blur-sm"
                  onClick={() => setShowUploadSheet(false)}
                >
                  <motion.div
                    initial={{ y: '100%' }}
                    animate={{ y: 0 }}
                    exit={{ y: '100%' }}
                    transition={{ type: 'spring', damping: 28, stiffness: 300 }}
                    className="absolute bottom-0 left-0 right-0 bg-[#0a0a0c] rounded-t-3xl border-t border-white/10 max-h-[60vh] overflow-hidden"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* Handle */}
                    <div className="flex justify-center pt-3 pb-2">
                      <div className="w-10 h-1 bg-white/20 rounded-full" />
                    </div>

                    {/* Header */}
                    <div className="flex items-center justify-between px-5 pb-3">
                      <h3 className="text-[13px] font-black uppercase tracking-widest text-white">
                        <CloudUpload size={14} className="inline mr-2 text-purple-400" />
                        Uploading {activeUploads.length} {activeUploads.length === 1 ? 'Story' : 'Stories'}
                      </h3>
                      <button
                        onClick={() => setShowUploadSheet(false)}
                        className="p-1.5 rounded-full bg-white/5 text-white/60 hover:text-white"
                      >
                        <XIcon size={14} />
                      </button>
                    </div>

                    {/* Job List */}
                    <div className="px-5 pb-6 space-y-3 overflow-y-auto max-h-[45vh]">
                      {uploadJobs
                        .filter((j) => j.type === 'STORY' && j.status !== 'PUBLISHED' && j.status !== 'CANCELLED')
                        .map((job) => (
                          <div
                            key={job.uploadId}
                            className="bg-white/5 rounded-xl p-3 border border-white/5 flex items-center gap-3"
                          >
                            {/* Mini Thumbnail */}
                            <div className="w-10 h-14 bg-black rounded-lg overflow-hidden flex-shrink-0 border border-white/10">
                              {job.thumbnailUri || job.localUri ? (
                                <img
                                  src={job.thumbnailUri || job.localUri}
                                  alt=""
                                  className="w-full h-full object-cover blur-[2px] scale-105"
                                />
                              ) : (
                                <div className="w-full h-full bg-gradient-to-br from-purple-900 to-pink-700" />
                              )}
                            </div>

                            {/* Progress Info */}
                            <div className="flex-1 min-w-0">
                              <p className="text-[11px] font-black text-white uppercase tracking-tight truncate">
                                {job.status === 'FAILED'
                                  ? job.error || 'Upload failed'
                                  : job.status === 'GENERATING_THUMBNAIL'
                                  ? 'Generating thumbnail...'
                                  : job.status === 'COMPRESSING'
                                  ? 'Compressing...'
                                  : job.status === 'UPLOADING'
                                  ? `Uploading ${job.progress}%`
                                  : job.status === 'VERIFYING'
                                  ? 'Finalizing...'
                                  : 'Queued'}
                              </p>
                              <div className="w-full h-1 bg-white/5 rounded-full overflow-hidden mt-1.5">
                                <div
                                  className={`h-full transition-all duration-300 rounded-full ${
                                    job.status === 'FAILED'
                                      ? 'bg-rose-500'
                                      : 'bg-gradient-to-r from-purple-500 to-pink-500'
                                  }`}
                                  style={{ width: `${job.progress}%` }}
                                />
                              </div>
                            </div>

                            {/* Action Buttons */}
                            <div className="flex-shrink-0 flex items-center gap-1">
                              {job.status === 'FAILED' && (
                                <button
                                  onClick={() => {
                                    retryUploadJob(job.uploadId);
                                    useUploadNotificationStore.getState().resetJob(job.uploadId);
                                  }}
                                  className="p-1.5 rounded-md bg-white/5 text-emerald-400 hover:bg-white/10 active:scale-90 transition-all"
                                  title="Retry"
                                >
                                  <RefreshCw size={12} />
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  if (job.status === 'FAILED') {
                                    discardUploadJob(job.uploadId);
                                    useUploadNotificationStore.getState().dismissJob(job.uploadId);
                                  } else {
                                    cancelUploadJob(job.uploadId);
                                    useUploadNotificationStore.getState().dismissJob(job.uploadId);
                                  }
                                }}
                                className="p-1.5 rounded-md bg-white/5 text-rose-400 hover:bg-white/10 active:scale-90 transition-all"
                                title={job.status === 'FAILED' ? 'Discard' : 'Cancel'}
                              >
                                <XIcon size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* FEED */}
            <div className="space-y-3 pb-40 md:pb-8 animate-fade-in">
              {loading && posts.length === 0 ? (
                <PostCardSkeleton count={3} />
              ) : (
                <VirtualizedFeed initialPosts={posts} suggestions={suggestions} />
              )}
            </div>
          </section>

          {/* Sidebar */}
          <aside className="hidden xl:flex flex-col gap-3 sticky top-8 h-fit animate-fade-in">
            <div className="bg-[#fdf8fa] dark:bg-zinc-800 rounded-3xl border border-[#e6d8e1] dark:border-zinc-700 p-5 sm:p-6 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-semibold text-slate-600 dark:text-zinc-300">Connect</h3>
                <Link to="/connect" className="text-sm font-semibold text-[#ff1493] hover:underline">View all</Link>
              </div>
              <div className="space-y-3">{suggestions.length > 0 ? suggestions.map(s => <SuggestionItem key={s.user_id} s={s} navigate={navigate} />) : <div className="space-y-2">{[1, 2, 3].map(i => (<div key={i} className="flex items-center gap-3 p-2"><Skeleton className="w-10 h-10 rounded-full" /><div className="flex-1 min-w-0 space-y-2"><Skeleton className="h-3 w-1/2" /><Skeleton className="h-2.5 w-3/4" /></div><Skeleton className="h-7 w-16 rounded-full" /></div>))}</div>}</div>
            </div>
            {/* Trending */}
            <div className="bg-[#fdf8fa] dark:bg-zinc-800 rounded-3xl border border-[#e6d8e1] dark:border-zinc-700 p-5 sm:p-6 shadow-sm overflow-hidden group">
               <div className="flex flex-col gap-4">
                  <h3 className="text-sm font-semibold text-slate-600 dark:text-zinc-300">Hot right now</h3>
                   {trendingTags.length === 0 ? (
                     <p className="text-xs font-medium text-slate-600 dark:text-zinc-300 text-center py-4">No trending tags yet</p>
                   ) : (
                     <>
                       <div className="space-y-3">{trendingTags.map(tag => (
                         <Link key={tag.tag} to={`/search?q=${tag.tag}`} className="block p-3 bg-[#f6eef3] dark:bg-zinc-900 border border-[#e6d8e1] dark:border-zinc-700 hover:border-[#ff1493]/20 rounded-2xl transition-all group/tag">
                           <div className="flex items-center justify-between">
                             <p className="text-base font-semibold text-[#18181b] dark:text-zinc-100 group-hover/tag:text-[#ff1493]">#{tag.tag}</p>
                             <TrendingUp size={14} className="text-[#ff1493] opacity-0 group-hover/tag:opacity-100 transition-opacity" />
                           </div>
                           <p className="text-xs text-slate-600 dark:text-zinc-300 mt-1">{tag.count} sparks</p>
                       </Link>
                     ))}</div>
                       <Link to="/explore" className="w-full h-11 bg-[#f6eef3] dark:bg-zinc-900 rounded-2xl flex items-center justify-center gap-2 text-sm font-semibold text-slate-600 dark:text-zinc-300 hover:bg-[#f0e5ec] dark:hover:bg-zinc-700 hover:text-[#18181b] dark:hover:text-zinc-100 transition-all group/more">Explore more <ChevronRight size={14} className="group-hover/more:translate-x-1 transition-transform" /></Link>
                     </>
                 )}
               </div>
            </div>
          </aside>
        </div>
      </main>

      {/* Story Contextual Long-press Sheet */}
      <AnimatePresence>
        {storyContextMenu && (
          <div
            className="fixed inset-0 z-[600] flex items-end justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setStoryContextMenu(null)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg bg-[#141418] border-t border-white/10 rounded-t-[28px] p-6 pb-8 shadow-2xl flex flex-col gap-4 text-white"
            >
              <div className="w-10 h-1 bg-white/20 rounded-full mx-auto" />
              
              <div className="flex items-center gap-3.5 pb-3 border-b border-white/10">
                <img
                  src={getAvatarUrl(storyContextMenu.avatar_url, storyContextMenu.username)}
                  className="w-12 h-12 rounded-full object-cover border border-white/15"
                  alt=""
                />
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-bold truncate text-white">
                    {storyContextMenu.user_name || storyContextMenu.username}
                  </h4>
                  <p className="text-xs text-zinc-400 truncate">@{storyContextMenu.username}</p>
                </div>
                <button
                  onClick={() => setStoryContextMenu(null)}
                  className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white"
                >
                  <XIcon size={18} />
                </button>
              </div>

              <div className="flex flex-col gap-2">
                <button
                  onClick={() => {
                    const u = storyContextMenu.username;
                    setStoryContextMenu(null);
                    navigate(`/profile/${u}`);
                  }}
                  className="w-full h-12 px-4 rounded-2xl bg-white/5 hover:bg-white/10 flex items-center gap-3 text-sm font-semibold text-white transition-all active:scale-[0.98]"
                >
                  <UserIcon size={18} className="text-[#ff1493]" />
                  <span>View profile</span>
                </button>

                <button
                  onClick={() => {
                    const targetId = storyContextMenu.user_id;
                    const uname = storyContextMenu.username;
                    setStoryContextMenu(null);
                    setStories(stories.filter(g => g.user_id !== targetId));
                    showSuccess(`Muted @${uname}'s stories`);
                  }}
                  className="w-full h-12 px-4 rounded-2xl bg-white/5 hover:bg-white/10 flex items-center gap-3 text-sm font-semibold text-zinc-300 transition-all active:scale-[0.98]"
                >
                  <VolumeX size={18} className="text-zinc-400" />
                  <span>Mute stories</span>
                </button>
              </div>

              <button
                onClick={() => setStoryContextMenu(null)}
                className="w-full h-11 rounded-2xl bg-white/5 text-zinc-400 hover:text-white text-xs font-semibold transition-all mt-1"
              >
                Cancel
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <style>{`
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
        
        
        .animate-bounce-slow { animation: bounce-slow 4s infinite ease-in-out; }
        
      `}</style>
    </AppScreen>
    </>
  );
}

export default function Dashboard() {
  return (
    <PullToRefreshProvider>
      <DashboardContent />
    </PullToRefreshProvider>
  );
}



