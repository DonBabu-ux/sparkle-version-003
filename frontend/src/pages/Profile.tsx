import { showError, showInfo } from '../utils/toast';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useUserStore } from '../store/userStore';
import { useUploadStore } from '../store/uploadStore';
import { UploadEventBus } from '../utils/UploadEventBus';
import api from '../api/api';
import FollowListModal from '../components/modals/FollowListModal';
import { useModalStore } from '../store/modalStore';
import type { User } from '../types/user';
import type { Post } from '../types/post';
import { Grid, Bookmark, UserSquare, Clapperboard, Link as LinkIcon, MessageSquare, Heart, Plus, History, Image as ImageIcon, Zap, TrendingUp, ChevronDown, LayoutDashboard, Camera, ShieldCheck, LayoutGrid, Radio,
List, FileText, MoreHorizontal, Pin, Layers
} from 'lucide-react';
import { useLiveStore } from '../store/liveStore';
import { getAvatarUrl } from '../utils/imageUtils';
import { motion, AnimatePresence } from 'framer-motion';
import SparkleHub from '../components/SparkleHub';
import Skeleton from '../components/ui/Skeleton';
import ModernOfflineState from '../components/ui/ModernOfflineState';
import { IdentityManager } from '../utils/identityManager';
import { VerifiedBadge } from '../components/common/VerifiedBadge';
import EditProfileModal from '../components/profile/EditProfileModal';
import ProfileBio from '../components/profile/ProfileBio';
import ProfileStats from '../components/profile/ProfileStats';
import { logger } from '../utils/logger';
import DraftPreview from '../features/reels/components/DraftPreview';
import PendingReelTile from '../features/reels/components/PendingReelTile';
import { listDrafts, formatBytes, type DraftListItem } from '../features/reels/services/draftService';
import HighlightEditModal from '../components/modals/HighlightEditModal';
import { MediaCacheService } from '../services/mediaCacheService';

export default function Profile() {
  const { username } = useParams();
  const { user: currentUser, accounts, switchAccount } = useUserStore();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const reelsTabParamRef = useRef(searchParams.get('tab') === 'reels');
  // Monotonic token: a slow fetchProfile response can never clobber a newer one.
  const fetchSeqRef = useRef(0);
  
  const [profile, setProfile] = useState<User | null>(null);
  // null = loaded fine. 'not_found' = 404, the account genuinely doesn't exist.
  // 'unavailable' = 500/network/timeout, transient — the account may well be fine.
  const [profileError, setProfileError] = useState<'not_found' | 'unavailable' | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [reels, setReels] = useState<Post[]>([]);
  const [savedPosts, setSavedPosts] = useState<Post[]>([]);
  const [taggedPosts, setTaggedPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'posts' | 'reels' | 'saved' | 'tagged'>(
    reelsTabParamRef.current ? 'reels' : 'posts',
  );
  const [isFollowing, setIsFollowing] = useState(false);
  const [isRequested, setIsRequested] = useState(false);
  const [modalType, setModalType] = useState<'Followers' | 'Following' | null>(null);
  const { setActiveModal } = useModalStore();
  const [showAvatarMenu, setShowAvatarMenu] = useState(false);
  const [isOpeningChat, setIsOpeningChat] = useState(false);
  const [showEditProfileModal, setShowEditProfileModal] = useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showSparkleHub, setShowSparkleHub] = useState(false);

  // Local reel drafts (owner-only grid tile: count + total size + preview).
  const [drafts, setDrafts] = useState<DraftListItem[]>([]);
  const [draftBytes, setDraftBytes] = useState(0);

  useEffect(() => {
    const currentId = currentUser?.id || currentUser?.user_id;
    const profileId = profile?.id || profile?.user_id;
    const owner = (!!currentId && !!profileId && String(currentId) === String(profileId)) || username === 'me';
    if (!owner) {
      setDrafts([]);
      setDraftBytes(0);
      return;
    }
    let alive = true;
    void listDrafts()
      .then((res) => {
        if (!alive) return;
        setDrafts(res.drafts);
        setDraftBytes(res.totalBytes);
      })
      .catch((err) => {
        logger.warn('[Profile] local drafts unavailable:', err);
        if (alive) { setDrafts([]); setDraftBytes(0); }
      });
    return () => { alive = false; };
  }, [currentUser, profile, username]);

  // ── Background reel upload jobs → pending tiles in the Reels tab ──
  const uploadJobs = useUploadStore((s) => s.jobs);
  const pendingMomentJobs = uploadJobs.filter(
    (j) => j.type === 'MOMENT' && j.status !== 'PUBLISHED' && j.status !== 'CANCELLED',
  );

  const activeTabRef = useRef(activeTab);
  useEffect(() => { activeTabRef.current = activeTab; }, [activeTab]);

  const identity = IdentityManager.resolveIdentity(profile);

  const isUserLive = useLiveStore(state => state.isUserLive);
  const getStreamForUser = useLiveStore(state => state.getStreamForUser);
  const targetProfileId = profile?.user_id || profile?.id;
  const isProfileLive = isUserLive(targetProfileId);
  const profileLiveStream = getStreamForUser(targetProfileId);

  const handleOpenChat = async () => {
    const targetId = profile?.user_id || profile?.id;
    if (!targetId && !profile?.username) return;

    setIsOpeningChat(true);
    try {
      const res = await api.post('/messages/open', {
        partnerId: targetId,
        username: profile?.username
      });
      const convId = res.data?.data?.conversationId || res.data?.data?.chatId;
      if (convId) {
        navigate(`/messages?chat=${convId}`);
      } else {
        navigate('/messages');
      }
    } catch (err) {
      logger.error('Failed to open conversation:', err);
      showError('Could not open conversation. Please check your connection and try again.');
    } finally {
      setIsOpeningChat(false);
    }
  };

  // Highlights
  const [highlights, setHighlights] = useState<{ id: string; title: string; cover_url: string; story_count: number }[]>([]);
  // Highlight the owner is renaming / re-covering / re-stocking.
  const [editingHighlight, setEditingHighlight] = useState<{ id: string; title: string } | null>(null);

  const fetchProfile = useCallback(async () => {
    // Concurrent invocations (mount + ?tab=reels + UPLOAD_COMPLETED) race;
    // only the latest call may apply state, and moments must never be
    // appended twice (duplicate React keys in the grid).
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    // Only set initial tab from search param if activeTab has not been established yet
    if (reelsTabParamRef.current) {
      setActiveTab('reels');
    }
    try {
      const endpoint = username === 'me' ? '/users/me' : `/users/${encodeURIComponent(username || '')}`;
      const profileRes = await api.get(endpoint);
      if (seq !== fetchSeqRef.current) return;
      const profileData = profileRes.data;
      if (profileData) {
        setProfile(profileData);
        setIsFollowing(profileData.is_followed_by_me);
        setIsRequested(profileData.is_requested_by_me);
      }

      // The header is complete here: name, avatar, counts, bio, campus and the
      // action buttons all come from this one response. Stop the full-page
      // skeleton now. Posts, reels and highlights used to be awaited one after
      // another before this flag cleared, which cost ~2s per request on a
      // profile the header does not need — an empty visit profile took 6s+
      // before anything painted.
      if (seq === fetchSeqRef.current) setLoading(false);

      if (!profileData) return;
      const uid = profileData.id || profileData.user_id;

      // Secondary content. Fetched together rather than in sequence, and each
      // failure only clears its own slice: a broken posts feed must not wipe
      // the profile that just loaded, nor put the skeleton back.
      const [postsRes, reelsRes] = await Promise.all([
        api.get(`/users/${uid}/posts`)
          .catch((err) => { logger.error('Failed to fetch posts:', err); return null; }),
        api.get(`/moments/users/${uid}/moments?_t=${Date.now()}`)
          .catch((err) => { logger.warn('Failed to fetch profile reels:', err); return null; }),
      ]);
      if (seq !== fetchSeqRef.current) return;

      let videoPosts: Post[] = [];
      if (postsRes?.data && Array.isArray(postsRes.data)) {
        const allPosts = postsRes.data.map((p: any) => ({
          ...p,
          is_pinned: Number(p.is_pinned) === 1 || Boolean(p.is_pinned),
        })).sort((a: Post, b: Post) => {
          const pinA = a.is_pinned ? 1 : 0;
          const pinB = b.is_pinned ? 1 : 0;
          if (pinB !== pinA) return pinB - pinA;
          return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
        });
        videoPosts = allPosts.filter((p: Post) => p.media_type === 'video' || (p.media_url && p.media_url.match(/\.(mp4|webm|ogg|mov)$/i)));
        setPosts(allPosts);
      } else {
        setPosts([]);
      }

      // Reels live in the moments table, not posts. Audience is enforced
      // server-side, so a rejection here is already a closed door.
      const moments: Post[] = (Array.isArray(reelsRes?.data?.moments) ? reelsRes.data.moments : []).map(
        (m: {
          moment_id: string | number;
          user_id?: string | number;
          username?: string;
          user_name?: string;
          avatar_url?: string | null;
          title?: string | null;
          caption?: string | null;
          media_url?: string | null;
          media_type?: string | null;
          thumbnail_url?: string | null;
          like_count?: string | number | null;
          comment_count?: string | number | null;
          is_liked?: number | boolean | null;
          is_saved?: number | boolean | null;
          is_pinned?: number | boolean | null;
          created_at?: string;
        }) => {
          const derivedThumb = m.thumbnail_url || (m.media_url ? m.media_url.replace(/\.[^/.]+$/, '.jpg') : undefined);
          return {
            post_id: String(m.moment_id),
            user_id: m.user_id ? String(m.user_id) : undefined,
            username: m.username || '',
            name: m.user_name || '',
            avatar_url: m.avatar_url || undefined,
            content: m.title || m.caption || '',
            media_url: m.media_url || undefined,
            media_type: m.media_type || 'video',
            thumbnail_url: derivedThumb,
            image_url: derivedThumb,
            spark_count: Number(m.like_count) || 0,
            comment_count: Number(m.comment_count) || 0,
            is_sparked: !!m.is_liked,
            is_saved: !!m.is_saved,
            is_pinned: Number(m.is_pinned) === 1 || Boolean(m.is_pinned),
            created_at: String(m.created_at || ''),
            is_moment: true,
          };
        }
      );
      if (moments.length > 0) {
        moments.forEach((m) => {
          if (m.media_url) {
            MediaCacheService.cacheMediaInBackground(
              { moment_id: m.post_id, video_url: m.media_url, thumbnail_url: m.thumbnail_url || m.image_url || m.avatar_url, media_type: m.media_type },
              { isOwned: isOwnProfile }
            ).catch(() => {});
          }
        });
      }
      if (moments.length > 0 || videoPosts.length > 0) {
        const combinedReels = [...moments];
        for (const vp of videoPosts) {
          if (!combinedReels.some(item => item.post_id === vp.post_id)) {
            combinedReels.push(vp);
          }
        }
        setReels(combinedReels.sort((a, b) => {
          const pinA = a.is_pinned ? 1 : 0;
          const pinB = b.is_pinned ? 1 : 0;
          if (pinB !== pinA) return pinB - pinA;
          return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
        }));
      } else {
        setReels([]);
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      logger.error('Failed to fetch profile:', err);
      const status = (err as { response?: { status?: number } })?.response?.status;
      // Only a 404 means the account truly doesn't exist. A 500, network error,
      // or timeout is transient and must NOT be presented as "vanished".
      setProfileError(status === 404 ? 'not_found' : 'unavailable');
      setProfile(null);
    } finally {
      // Only the latest invocation may clear the loading flag.
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }, [username]);

  const fetchHighlights = useCallback(async (userId: string) => {
    try {
      const res = await api.get(`/users/${userId}/highlights`);
      setHighlights(res.data || []);
    } catch (err) {
      logger.error('Failed to fetch highlights:', err);
    }
  }, []);

  const fetchSaved = useCallback(async () => {
    try {
      const res = await api.get('/posts/saved');
      const saved = res.data || [];
      setSavedPosts(saved);
      saved.forEach((p: Post) => {
        if (p.media_url && (p.media_type === 'video' || p.media_url.match(/\.(mp4|webm|ogg|mov)$/i))) {
          MediaCacheService.cacheMediaInBackground(
            { post_id: p.post_id, video_url: p.media_url, thumbnail_url: p.image_url, media_type: 'video' },
            { isSaved: true }
          ).catch(() => {});
        }
      });
    } catch (err) {
      logger.error('Failed to fetch saved posts:', err);
    }
  }, []);

  const fetchTagged = useCallback(async (userId: string) => {
    try {
      const res = await api.get(`/users/${userId}/tagged`);
      setTaggedPosts(res.data || []);
    } catch (err) {
      logger.error('Failed to fetch tagged posts:', err);
      setTaggedPosts([]);
    }
  }, []);

  useEffect(() => {
    if (currentUser) fetchProfile();
  }, [fetchProfile, currentUser]);

  // When a background reel finishes publishing, refresh the grid so the
  // pending tile is replaced by the real reel (idempotent server fetch).
  // NOTE: must sit below the fetchProfile declaration — a dep array that
  // references a later const throws "Cannot access before initialization".
  useEffect(() => {
    const currentId = currentUser?.id || currentUser?.user_id;
    const profileId = profile?.id || profile?.user_id;
    const owner = (!!currentId && !!profileId && String(currentId) === String(profileId)) || username === 'me';
    if (!owner) return;
    const off = UploadEventBus.on('UPLOAD_COMPLETED', (data) => {
      const job = useUploadStore.getState().jobs.find((j) => j.uploadId === data?.uploadId);
      const isMoment = data?.type === 'MOMENT' || job?.type === 'MOMENT';
      if (!isMoment) return;
      const tab = activeTabRef.current;
      void fetchProfile().then(() => setActiveTab(tab));
    });
    return off;
  }, [currentUser, profile, username, fetchProfile]);

  // Fetch highlights when profile is loaded
  useEffect(() => {
    const id = profile?.id || profile?.user_id;
    if (id) fetchHighlights(id);
  }, [profile, fetchHighlights]);

  const openHighlight = async (highlightId: string, title: string) => {
    try {
      const res = await api.get(`/highlights/${highlightId}`);
      setActiveModal('highlight_player', null, { 
        id: highlightId, 
        title, 
        stories: res.data.stories || [],
        ownerUsername: profile?.username,
        ownerAvatar: profile?.avatar_url
      });
    } catch (err) {
      logger.error('Failed to load highlight:', err);
    }
  };

  useEffect(() => {
    const currentId = currentUser?.id || currentUser?.user_id;
    const profileId = profile?.id || profile?.user_id;
    const ownProfile = !!currentId && !!profileId && String(currentId) === String(profileId);
    if (activeTab === 'saved' && ownProfile) {
      fetchSaved();
    }
    if (activeTab === 'tagged' && profileId) {
      fetchTagged(String(profileId));
    }
  }, [activeTab, currentUser, profile, fetchSaved, fetchTagged]);

  useEffect(() => {
    const handleProfileUpdated = (e: Event) => {
      const customEv = e as CustomEvent;
      const updated = customEv.detail;
      const currentProfileId = profile?.id || profile?.user_id;
      if (updated && currentProfileId && String(updated.user_id) === String(currentProfileId)) {
        setProfile((prev) => (prev ? { ...prev, ...updated } : prev));
      }
    };
    window.addEventListener('sparkle:profile_updated', handleProfileUpdated);
    return () => window.removeEventListener('sparkle:profile_updated', handleProfileUpdated);
  }, [profile]);

  const handleFollowToggle = async () => {
    if (!profile) return;
    if (isRequested) {
      showInfo('Follow request already sent — waiting for approval.');
      return;
    }
    const targetId = profile.user_id || profile.id;
    try {
      const res = await api.post(`/users/${targetId}/follow`);
      if (res.data.status === 'requested') setIsRequested(true);
      else if (res.data.status === 'following') setIsFollowing(true);
      else if (res.data.status === 'unfollowed') setIsFollowing(false);
      
      setProfile((prev: User | null) => prev ? {
        ...prev,
        followers_count: res.data.status === 'following' ? ((prev.followers_count || 0) + 1) : 
                         res.data.status === 'unfollowed' ? ((prev.followers_count || 0) - 1) : 
                         (prev.followers_count || 0)
      } : prev);
    } catch (err) {
      logger.error('Follow toggle failed:', err);
      showError('Could not update follow. Please try again.');
    }
  };

  if (loading) {
    return (
      <div className="flex bg-[#f8e7ed] dark:bg-zinc-900 min-h-dvh text-[#18181b] dark:text-white overflow-x-hidden font-sans transition-colors duration-300">
        <div className="flex-1 flex flex-col animate-fade-in">
          {/* Banner */}
          <Skeleton className="w-full h-40 sm:h-64 md:h-80 rounded-none" />

          {/* Identity block */}
          <div className="px-6 md:px-12 -mt-12 sm:-mt-16 md:-mt-20">
            <Skeleton className="w-24 h-24 sm:w-32 sm:h-32 rounded-full border-4 border-[#f8e7ed] dark:border-zinc-900" />
            <div className="mt-4 space-y-3 max-w-sm">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-full" />
            </div>

            {/* Stats */}
            <div className="mt-6 flex items-center gap-8">
              <div className="space-y-2">
                <Skeleton className="h-5 w-10" />
                <Skeleton className="h-3 w-14" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-5 w-10" />
                <Skeleton className="h-3 w-16" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-5 w-10" />
                <Skeleton className="h-3 w-14" />
              </div>
            </div>

            {/* Actions */}
            <div className="mt-6 flex items-center gap-3">
              <Skeleton className="h-11 w-28 rounded-full" />
              <Skeleton className="h-11 w-24 rounded-full" />
            </div>
          </div>

          {/* Tabs */}
          <div className="mt-8 flex items-center gap-8 px-6 md:px-12 border-t border-black/5 dark:border-white/5 pt-4">
            <Skeleton className="h-4 w-14" />
            <Skeleton className="h-4 w-14" />
            <Skeleton className="h-4 w-14" />
            <Skeleton className="h-4 w-14" />
          </div>

          {/* Post tiles grid */}
          <div className="mt-6 grid grid-cols-3 gap-1 md:gap-3 px-1 md:px-8 pb-10">
            {[...Array(12)].map((_, i) => (
              <Skeleton key={i} className="aspect-square rounded-none md:rounded-xl" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!profile) {
    const isGenuinelyMissing = profileError === 'not_found';
    return (
        <div className="flex bg-white dark:bg-zinc-900 min-h-dvh text-[#18181b] dark:text-white overflow-x-hidden font-sans pb-[var(--safe-area-inset-bottom,env(safe-area-inset-bottom))]">
        <div className="flex-1 flex items-center justify-center p-12">
           <ModernOfflineState
             type="error"
             title={isGenuinelyMissing ? 'Ghost Profile' : "Can't load this profile"}
             message={
               isGenuinelyMissing
                 ? 'This sparkle account seems to have vanished or never existed in our campus directory.'
                 : "We're having trouble reaching Sparkle's servers right now. This doesn't mean the account is gone — try again in a moment."
             }
             onRetry={() => fetchProfile()}
           />
        </div>
      </div>
    );
  }

  const currentId = currentUser?.id || currentUser?.user_id;
  const profileId = profile?.id || profile?.user_id;
  const isOwnProfile = !!currentId && !!profileId && String(currentId) === String(profileId);
  const isMeAlias = username === 'me';
  const showOwnerActions = isOwnProfile || isMeAlias;
  const gridItems = activeTab === 'posts' ? posts : activeTab === 'reels' ? reels : activeTab === 'saved' ? savedPosts : activeTab === 'tagged' ? taggedPosts : [];
  const showDraftsTile = showOwnerActions && (activeTab === 'posts' || activeTab === 'reels');
  const showPendingReels = showOwnerActions && activeTab === 'reels' && pendingMomentJobs.length > 0;

  return (
    <div className="flex bg-white dark:bg-zinc-900 min-h-dvh text-[#18181b] dark:text-white overflow-x-hidden font-sans pt-[calc(var(--header-h,72px)+0.75rem)] md:pt-4">

      {/* Top Navigation Bar */}
      <header className="md:hidden fixed top-0 left-0 w-full bg-white/40 dark:bg-zinc-900/80 backdrop-blur-3xl flex justify-between items-center z-(--z-header) px-5 pt-[calc(1rem+var(--safe-area-inset-top,env(safe-area-inset-top)))] pb-4 transition-all">
        <a className="flex items-center gap-2.5 active:scale-95 transition-transform" href="/dashboard" data-discover="true">
          <span className="font-heading font-black text-xl tracking-tighter text-[#18181b] dark:text-white">Sparkle</span>
        </a>
        {accounts.length > 1 && (
          <button
            type="button"
            onClick={() => setShowAccountMenu(!showAccountMenu)}
            className="w-10 h-10 rounded-full bg-black/5 dark:bg-white/5 flex items-center justify-center text-black/30 dark:text-white/40 hover:bg-black/10 dark:hover:bg-white/10 transition-colors active:scale-90"
          >
            <img
              src={getAvatarUrl(currentUser?.avatar_url, currentUser?.username)}
              alt={currentUser?.username || 'Account'}
              className="w-full h-full rounded-full object-cover border border-black/5 dark:border-white/5"
            />
          </button>
        )}
        {showAccountMenu && (
          <div className="absolute right-0 mt-2 w-72 bg-white dark:bg-zinc-900 rounded-xl shadow-2xl border border-black/5 dark:border-white/10 p-2 z-[1001]">
            <div className="px-3 py-2 border-b border-black/5 dark:border-white/5 mb-2">
              <span className="text-[10px] font-bold text-black/30 dark:text-white/30 uppercase tracking-widest">Accounts</span>
            </div>
            <div className="space-y-1 max-h-60 overflow-y-auto no-scrollbar">
              {accounts.map((acc) => (
                <button
                  key={acc.user.user_id}
                  onClick={() => {
                    switchAccount(acc.user.user_id);
                    setShowAccountMenu(false);
                    navigate(`/profile/${acc.user.username}`);
                  }}
                  className={`w-full p-2.5 flex items-center gap-3 rounded-xl transition-colors text-left ${acc.user.user_id === currentUser?.user_id ? 'bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/5' : 'hover:bg-black/5 dark:hover:bg-white/5'}`}
                >
                  <img
                    src={getAvatarUrl(acc.user.avatar_url, acc.user.username)}
                    alt={acc.user.username}
                    className="w-8 h-8 rounded-full object-cover border border-black/5 dark:border-white/5"
                  />
                  <div className="flex flex-col">
                    <span className="text-xs font-bold text-[#18181b] dark:text-white">{acc.user.username}</span>
                    {acc.user.user_id === currentUser?.user_id && (
                      <span className="text-[9px] text-black/40 dark:text-white/40 font-medium uppercase tracking-tight">Active account</span>
                    )}
                  </div>
                  {acc.user.user_id === currentUser?.user_id && (
                    <div className="ml-auto w-2 h-2 bg-emerald-500 rounded-full shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
                  )}
                  </button>
              ))}
            </div>
            <div className="border-t border-black/5 dark:border-white/5 pt-2 mt-2">
              <button
                onClick={() => { setShowAccountMenu(false); navigate('/settings'); }}
                className="w-full p-2.5 flex items-center gap-3 hover:bg-black/5 dark:hover:bg-white/5 rounded-xl text-left"
              >
                <ShieldCheck size={16} className="text-black/40 dark:text-white/40" />
                <span className="text-xs font-black uppercase tracking-tight text-[#18181b] dark:text-white">Account Settings</span>
              </button>
            </div>
            <div className="border-t border-black/5 dark:border-white/5 pt-2 mt-2">
              <button
                onClick={() => { setShowAccountMenu(false); navigate('/login'); }}
                className="w-full p-2.5 flex items-center gap-3 hover:bg-black/5 dark:hover:bg-white/5 rounded-xl text-left"
              >
                <Plus size={16} className="text-black/40 dark:text-white/40" />
                <span className="text-xs font-black uppercase tracking-tight text-[#18181b] dark:text-white">Add Sparkle Account</span>
              </button>
            </div>
          </div>
        )}
        <div className="flex-1 mx-4">
          <button type="button" aria-label="Search" onClick={() => navigate('/search')} className="bg-black/5 dark:bg-white/5 h-10 rounded-2xl flex items-center px-4 gap-3 text-black/30 dark:text-white/30 border border-black/5 dark:border-white/5 transition-all active:bg-white dark:active:bg-white/10 w-full min-w-0">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-search" aria-hidden="true">
              <path d="m21 21-4.34-4.34"></path>
              <circle cx="11" cy="11" r="8"></circle>
            </svg>
            <span className="text-[12px] font-bold">Search...</span>
          </button>
        </div>
        <div className="flex items-center gap-3">
          <a className="relative w-10 h-10 bg-black/5 rounded-xl flex items-center justify-center text-black/30 hover:text-primary transition-all active:scale-90" href="/notifications" data-discover="true">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-bell" aria-hidden="true">
              <path d="M10.268 21a2 2 0 0 0 3.464 0"></path>
              <path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"></path>
            </svg>
          </a>
          <button
            type="button"
            aria-label="Open menu"
            onClick={() => setShowSparkleHub(true)}
            className="w-10 h-10 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-center text-black/40 dark:text-white/40 hover:bg-black/10 dark:hover:bg-white/10 transition-colors active:scale-90"
          >
            <LayoutGrid size={20} strokeWidth={2.5} />
          </button>
        </div>
      </header>

      <main className="flex-1 p-4 md:p-8 pt-6 md:pt-10 relative z-10 w-full pb-[calc(5rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))]">
        <div className="max-w-4xl mx-auto">
          <header className="flex flex-col gap-8 pt-2 mb-12 animate-fade-in w-full">
            {/* Main Header Row: Avatar + Basic Info */}
            <div className="flex flex-col md:flex-row items-center md:items-start gap-5 md:gap-10">
              {/* Avatar Column */}
              <div className="relative shrink-0">
                <div
                  className={`w-24 h-24 md:w-36 md:h-36 rounded-full shadow-2xl cursor-pointer ${isProfileLive ? 'p-1 ring-4 ring-[#ff1493] ring-offset-4 ring-offset-white dark:ring-offset-zinc-900 shadow-[0_0_25px_rgba(255,20,147,0.6)] animate-pulse' : profile?.has_story ? 'p-1 bg-gradient-to-tr from-yellow-400 via-pink-500 to-purple-500' : ''}`}
                  onClick={() => {
                    if (isProfileLive) {
                      navigate(`/streams?streamId=${profileLiveStream?.stream_id || ''}`);
                    } else if (profile?.has_story) {
                      setShowAvatarMenu(true);
                    } else {
                      setActiveModal('media_preview', null, { url: getAvatarUrl(profile?.avatar_url, profile?.username) });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (isProfileLive) {
                        navigate(`/streams?streamId=${profileLiveStream?.stream_id || ''}`);
                      } else if (profile?.has_story) {
                        setShowAvatarMenu(true);
                      } else {
                        setActiveModal('media_preview', null, { url: getAvatarUrl(profile?.avatar_url, profile?.username) });
                      }
                    }
                  }}
                  role="button"
                  tabIndex={0}
                >
                  <div className={`w-full h-full rounded-full ${isProfileLive ? 'p-0.5 bg-white dark:bg-zinc-900' : profile?.has_story ? 'p-1 bg-white dark:bg-zinc-900' : ''}`}>
                    <img
                      src={identity.avatar}
                      alt={profile?.username ? `${profile.username}'s profile picture` : 'Profile picture'}
                      className="w-full h-full rounded-full object-cover border border-black/5 dark:border-white/5"
                    />
                  </div>
                </div>

                {/* Pulsing LIVE Pill Overlay */}
                {isProfileLive && (
                  <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 bg-[#ff1493] text-white text-[9px] font-black px-3 py-0.5 rounded-full uppercase tracking-widest shadow-xl flex items-center gap-1.5 border-2 border-white dark:border-zinc-900 pointer-events-none z-20">
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                    LIVE
                  </span>
                )}

                {/* Avatar Quick Edit Badge for Owner */}
                {showOwnerActions && (
                  <button
                    type="button"
                    aria-label="Edit Profile Photo"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowEditProfileModal(true);
                    }}
                    className="absolute bottom-0 right-0 z-20 w-8 h-8 md:w-9 md:h-9 rounded-full bg-pink-500 hover:bg-pink-600 text-white flex items-center justify-center shadow-lg shadow-pink-500/30 border-2 border-white dark:border-black active:scale-90 transition-all cursor-pointer"
                  >
                    <Camera size={15} />
                  </button>
                )}

                {/* Avatar Action Menu */}
                <AnimatePresence>
                  {showAvatarMenu && (
                    <>
                      <div className="fixed inset-0 z-(--z-chrome)" onClick={() => setShowAvatarMenu(false)} />
                      <motion.div
                         initial={{ opacity: 0, x: 20 }}
                         animate={{ opacity: 1, x: 0 }}
                         exit={{ opacity: 0, x: 20 }}
                         className="absolute top-0 left-full ml-4 z-[1001] bg-white dark:bg-zinc-900 rounded-[14px] shadow-2xl border border-black/5 dark:border-white/10 p-2 flex flex-col gap-1 min-w-[180px]"
                      >
                         <button
                           onClick={(e) => { e.stopPropagation(); setShowAvatarMenu(false); navigate(`/stories/${profile?.id || profile?.user_id}`); }}
                           className="w-full px-4 py-3 text-left hover:bg-black/5 dark:hover:bg-white/5 rounded-lg transition-colors flex items-center gap-3"
                         >
                           <History size={18} className="text-primary" />
                           <span className="text-sm font-bold text-[#18181b] dark:text-white tracking-tight">View Story</span>
                         </button>
                         <button
                           onClick={(e) => { e.stopPropagation(); setShowAvatarMenu(false); setActiveModal('media_preview', null, { url: getAvatarUrl(profile?.avatar_url, profile?.username) }); }}
                           className="w-full px-4 py-3 text-left hover:bg-black/5 dark:hover:bg-white/5 rounded-lg transition-colors flex items-center gap-3"
                         >
                           <ImageIcon size={18} className="text-black/40 dark:text-white/40" />
                           <span className="text-sm font-bold text-[#18181b] dark:text-white tracking-tight">View Picture</span>
                         </button>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>

                {/* Note Bubble Removed */}
              </div>

              {/* Info Column (Beside Avatar) */}
              <div className="flex-1 flex flex-col items-center md:items-start pt-2 min-w-0 w-full">
                <h1 className="font-heading text-2xl md:text-3xl font-black text-[#18181b] dark:text-white tracking-tight flex items-center gap-1.5 mb-1.5">
                  {identity.displayName}
                  <VerifiedBadge accountType={identity.accountType} isVerified={identity.badge.show} color={identity.badge.color} size="md" />
                </h1>

                {/* The subtitle is a tagline for account-type accounts (Official, AI, Support…),
                  but identityManager falls back to user.bio for regular accounts.
                  The bio renders just below, so only show the subtitle when it
                  actually says something the bio does not. */}
                {identity.subtitle && identity.subtitle !== profile?.bio && (
                  <p className="text-[13px] font-semibold text-rose-500/90 dark:text-rose-400/90 mb-3">
                    {identity.subtitle}
                  </p>
                )}

                {/* Counts on their own row, below the name — sentence case, tabular so
                    they do not jitter as numbers change. Clickable ones are real
                    buttons so they are reachable by keyboard. */}
                <ProfileStats
                  posts={posts.length}
                  followers={profile?.followers_count || 0}
                  following={profile?.following_count || 0}
                  onOpenList={setModalType}
                />

{/* One action language for owner and visitor alike — primary (filled) and
            secondary (neutral surface) at the same height, radius and type size.
            The owner and visitor paths were two different design systems sitting
            in this same slot, and every label was tracked all-caps. */}
        <div className="flex flex-wrap items-center gap-2">
          {isProfileLive && !showOwnerActions && (
            <button
              onClick={() => navigate(`/streams?streamId=${profileLiveStream?.stream_id || ''}`)}
              className="h-10 px-5 rounded-xl text-[13px] font-bold bg-primary text-white shadow-lg shadow-primary/25 transition-all active:scale-[0.98] flex items-center gap-2"
            >
              <Radio size={15} className="text-white" />
              Watch live
            </button>
          )}

          {showOwnerActions ? (
            <>
              <button
                onClick={() => setShowEditProfileModal(true)}
                className="h-10 px-5 rounded-xl text-[13px] font-bold bg-black/[0.06] dark:bg-white/[0.08] text-[#18181b] dark:text-white hover:bg-black/[0.1] dark:hover:bg-white/[0.12] transition-all active:scale-[0.98]"
              >
                Edit profile
              </button>
              <button
                onClick={handleOpenChat}
                disabled={isOpeningChat}
                className="h-10 px-5 rounded-xl text-[13px] font-bold bg-black/[0.06] dark:bg-white/[0.08] text-[#18181b] dark:text-white hover:bg-black/[0.1] dark:hover:bg-white/[0.12] transition-all active:scale-[0.98] disabled:opacity-50"
              >
                {isOpeningChat ? 'Opening…' : 'Saved'}
              </button>
            </>
          ) : (
            <>
              {isFollowing ? (
                <button onClick={handleFollowToggle} className="h-10 px-5 rounded-xl text-[13px] font-bold bg-black/[0.06] dark:bg-white/[0.08] text-[#18181b] dark:text-white hover:bg-black/[0.1] dark:hover:bg-white/[0.12] transition-all active:scale-[0.98]">
                  Following
                </button>
              ) : isRequested ? (
                <button onClick={handleFollowToggle} className="h-10 px-5 rounded-xl text-[13px] font-bold bg-transparent border border-dashed border-black/25 dark:border-white/25 text-slate-500 dark:text-zinc-400 transition-all active:scale-[0.98]">
                  Requested
                </button>
              ) : (
                <button onClick={handleFollowToggle} className="h-10 px-5 rounded-xl text-[13px] font-bold bg-primary text-white shadow-lg shadow-primary/25 transition-all active:scale-[0.98]">
                  Follow
                </button>
              )}
              <button
                onClick={handleOpenChat}
                disabled={isOpeningChat}
                className="h-10 px-5 rounded-xl text-[13px] font-bold bg-black/[0.06] dark:bg-white/[0.08] text-[#18181b] dark:text-white hover:bg-black/[0.1] dark:hover:bg-white/[0.12] transition-all active:scale-[0.98] disabled:opacity-50"
              >
                {isOpeningChat ? 'Opening…' : 'Message'}
              </button>
            </>
          )}
        </div>
              </div>
            </div>

            <div className="flex flex-col gap-4 md:gap-6 w-full">
              <div className="flex flex-col sm:flex-row sm:items-center gap-4 w-full max-w-2xl text-center sm:text-left">
                {/* flex-1: without it this wrapper collapses to its content width
                    next to the badge row and the meter becomes a 79px stub. */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">Reputation</span>
                    <span className="text-[11px] font-bold text-primary tabular-nums">{profile.reputation?.prestigeScore || 0}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-200 dark:bg-zinc-700 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-700"
                      style={{ width: `${profile.reputation?.prestigeScore || 0}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-center gap-2">
                  {showOwnerActions && (
                    <div className="flex flex-wrap gap-2">
                      {[
                        { id: 'spark_seed', color: 'from-amber-400 to-orange-500', icon: <Zap size={12} fill="currentColor" />, active: (profile.reputation?.trustLevel || 0) >= 1 },
                        { id: 'viral_node', color: 'from-emerald-400 to-cyan-500', icon: <TrendingUp size={12} />, active: (profile.reputation?.trustLevel || 0) >= 3 },
                        { id: 'verified_node', color: 'from-[#ff1493] to-purple-600', icon: <Heart size={12} fill="currentColor" />, active: !!profile.is_verified }
                      ].filter(b => b.active).map((badge, idx) => (
                        <div
                          key={idx}
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-gradient-to-r ${badge.color} text-white shadow-sm border border-white/20`}
                        >
                          {badge.icon}
                          <span>{badge.id.replace('_', ' ')}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {(profile?.campus || profile?.major) && (
                <p className="text-[13px] font-semibold text-slate-600 dark:text-zinc-300 mb-3">
                  {[profile.campus, profile.major].filter(Boolean).join(' · ')}
                </p>
              )}

              {/* An empty bio is the one detail worth a nudge on your own profile —
                  it opens the editor instead of dead-ending, which is what the
                  profile-completion work needs to close. */}
<ProfileBio bio={profile?.bio} isOwner={showOwnerActions} onEdit={() => setShowEditProfileModal(true)} />

              {profile?.website && (
                <a href={`https://${profile.website.replace(/^https?:\/\//, '')}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[13px] font-bold text-primary hover:underline mb-6">
                  <LinkIcon size={14} strokeWidth={2.5} />
                  {profile.website.replace(/^https?:\/\//, '')}
                </a>
              )}

              {showOwnerActions && (
                <div
                  onClick={() => navigate('/professional-dashboard')}
                  className="bg-white/40 dark:bg-zinc-900/40 backdrop-blur-sm border border-black/[0.03] dark:border-white/5 rounded-2xl p-4 flex items-center justify-between group cursor-pointer hover:bg-white dark:hover:bg-white/5 hover:shadow-xl hover:shadow-primary/5 transition-all max-w-sm mb-6"
                >
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-primary/10 to-primary/20 flex items-center justify-center text-primary group-hover:scale-110 transition-transform">
                      <LayoutDashboard size={20} />
                    </div>
                    <div className="flex flex-col">
                      <span className="text-[13px] font-bold text-[#18181b] dark:text-white tracking-tight">Professional Dashboard</span>
                      <span className="text-[11px] text-slate-500 dark:text-zinc-400 font-medium">Track your performance</span>
                    </div>
                  </div>
                  <ChevronDown className="text-black/10 dark:text-white/10 -rotate-90 group-hover:text-primary transition-colors" size={20} />
                </div>
              )}

            </div>
          </header>

          {/* Story Highlights Section */}
          <div className="flex gap-3 md:gap-4 overflow-x-auto no-scrollbar w-full mb-6 pb-2 px-2 md:px-0">
            {/* New Highlight button (own profile only) - MOVE TO FRONT */}
            {showOwnerActions && (
              <div
                className="flex flex-col items-center gap-2 cursor-pointer group shrink-0"
                onClick={() => setActiveModal('highlight')}
              >
                <div className="w-16 h-16 md:w-20 md:h-20 rounded-full border border-dashed border-black/30 dark:border-white/30 flex items-center justify-center group-hover:bg-black/5 dark:group-hover:bg-white/5 transition-colors">
                  <Plus size={24} className="text-black/50 dark:text-white/50" />
                </div>
                <span className="text-xs font-medium text-[#18181b] dark:text-white">New</span>
              </div>
            )}

            {/* Real Highlights */}
            {highlights.map(h => (
              <div
                key={h.id}
                className="flex flex-col items-center gap-2 cursor-pointer group shrink-0 relative"
                onClick={() => openHighlight(h.id, h.title)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openHighlight(h.id, h.title);
                  }
                }}
                onContextMenu={(e) => {
                  // Long-press / right-click opens the editor on your own highlights.
                  if (!showOwnerActions) return;
                  e.preventDefault();
                  setEditingHighlight({ id: h.id, title: h.title });
                }}
                role="button"
                tabIndex={0}
              >
                <div className="w-16 h-16 md:w-20 md:h-20 rounded-full p-0.5 bg-black/10 dark:bg-white/10 group-hover:bg-black/20 dark:group-hover:bg-white/20 transition-colors">
                  <div className="w-full h-full bg-white dark:bg-zinc-900 rounded-full p-0.5 overflow-hidden">
                    {h.cover_url ? (
                      <img src={h.cover_url} className="w-full h-full rounded-full object-cover" alt={h.title} />
                    ) : (
                      <div className="w-full h-full rounded-full bg-black/10 flex items-center justify-center">
                        <span className="text-black/40 text-xl">{h.title[0]?.toUpperCase()}</span>
                      </div>
                    )}
                  </div>
                </div>
                <span className="text-xs font-medium text-[#18181b] dark:text-white truncate max-w-[64px] text-center">{h.title}</span>
                {showOwnerActions && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingHighlight({ id: h.id, title: h.title });
                    }}
                    aria-label={`Edit highlight ${h.title}`}
                    className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-white dark:bg-zinc-800 border border-black/10 dark:border-white/10 shadow flex items-center justify-center text-[#18181b] dark:text-white active:scale-90 transition-all"
                  >
                    <MoreHorizontal size={12} strokeWidth={3} />
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Highlight editor (owner only) */}
          <HighlightEditModal
            isOpen={!!editingHighlight}
            highlightId={editingHighlight?.id || null}
            initialTitle={editingHighlight?.title || ''}
            onClose={() => setEditingHighlight(null)}
            onSaved={() => {
              const id = profile?.id || profile?.user_id;
              if (id) void fetchHighlights(id);
            }}
          />

          {/* Tabs */}
          <div className="relative flex items-center justify-center border-t border-black/10 dark:border-white/10 w-full mb-4">
            <div className="flex items-center justify-center gap-12">
              {([
              { id: 'posts',  label: 'Posts',  icon: Grid },
              { id: 'reels',  label: 'Reels',  icon: Clapperboard },
              ...(showOwnerActions ? ([{ id: 'saved', label: 'Saved', icon: Bookmark }] as const) : []),
              { id: 'tagged', label: 'Tagged', icon: UserSquare }
            ] as const).map(tab => (
              <button 
                key={tab.id}
                className={`flex items-center gap-2 py-4 border-t font-semibold text-[12px] transition-all ${activeTab === tab.id ? 'border-black dark:border-white text-[#18181b] dark:text-white' : 'border-transparent text-black/50 dark:text-white/50 hover:text-black/70 dark:hover:text-white/70'}`} 
                onClick={() => setActiveTab(tab.id)}
              >
                <tab.icon size={14} /> {tab.label}
              </button>
              ))}
            </div>
            <button
              type="button"
              aria-label={viewMode === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
              onClick={() => setViewMode(viewMode === 'grid' ? 'list' : 'grid')}
              className="absolute right-0 p-2 text-black/50 dark:text-white/50 hover:text-black dark:hover:text-white transition-colors"
            >
              {viewMode === 'grid' ? <List size={18} /> : <LayoutGrid size={18} />}
            </button>
          </div>

          {/* Grid Section */}
          <div
            className={
              viewMode === 'grid'
                ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1 pb-32 animate-fade-in w-full'
                : 'flex flex-col gap-2 pb-32 animate-fade-in w-full'
            }
          >
            {/* Drafts tile — first cell of the owner's grid: preview rectangle,
                draft count and total size at the top; opens the drafts page. */}
            {showDraftsTile && (
              <div
                role="button"
                tabIndex={0}
                aria-label={`Drafts: ${drafts.length} saved, ${formatBytes(draftBytes)}. Open drafts`}
                onClick={() => navigate('/moments/drafts')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate('/moments/drafts');
                  }
                }}
                className={`relative overflow-hidden group cursor-pointer bg-gray-100 dark:bg-white/5 ${viewMode === 'grid' ? 'aspect-square' : 'aspect-[4/3] md:aspect-[3/2] h-48'}`}
              >
                <div className="w-full h-full relative">
                  <DraftPreview
                    draft={drafts[0] || null}
                    className="w-full h-full object-cover"
                    fallback={
                      <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#FF6B8B]/25 to-purple-500/15">
                        <FileText size={30} className="text-[#FF1F6D]" />
                      </div>
                    }
                  />
                  <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/15 to-black/40" />
                  <div className="absolute top-2 left-2 z-10 text-left">
                    <span className="block text-white text-[13px] font-extrabold drop-shadow-md">
                      Drafts {drafts.length}
                    </span>
                    <span className="block text-white/80 text-[11px] font-semibold drop-shadow-md">
                      {formatBytes(draftBytes)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Pending background reel uploads — first in the owner's reels
                grid with real thumbnail + live progress ring. */}
            {showPendingReels && pendingMomentJobs.map((job) => (
              <PendingReelTile key={job.uploadId} job={job} viewMode={viewMode} />
            ))}

            {gridItems.length > 0 || showPendingReels ? (
              gridItems.map((post) => (
                <div
                    key={post.post_id}
                    className={`relative overflow-hidden group cursor-pointer bg-gray-100 dark:bg-white/5 ${viewMode === 'grid' ? 'aspect-square' : 'aspect-[4/3] md:aspect-[3/2] h-48'}`}
                    onClick={() => navigate(post.is_moment ? `/moments/${post.post_id}` : `/post/${post.post_id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(post.is_moment ? `/moments/${post.post_id}` : `/post/${post.post_id}`);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                >
                  {(() => {
                    const isVideo = Boolean(post.is_moment || post.media_type === 'video' || (post.media_url && post.media_url.match(/\.(mp4|webm|ogg|mov)$/i)));
                    const isMultiImage = Boolean((Array.isArray(post.media_files) && post.media_files.length > 1) || (Array.isArray(post.media) && post.media.length > 1));
                    const previewImageUrl = (Array.isArray(post.media_files) && post.media_files.length > 0 && post.media_files[0]?.url)
                      ? post.media_files[0].url
                      : (post.thumbnail_url || post.image_url || (!isVideo ? post.media_url : null));

                    return (
                      <div className="w-full h-full relative">
                        {previewImageUrl ? (
                          <img
                            src={previewImageUrl}
                            className="w-full h-full object-cover"
                            alt={post.content || "Post thumbnail"}
                            loading="lazy"
                          />
                        ) : isVideo && post.media_url ? (
                          <video
                            src={post.media_url}
                            className="w-full h-full object-cover"
                            muted
                            playsInline
                            preload="metadata"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col justify-center items-center p-4 text-center text-[#18181b] dark:text-white bg-slate-100 dark:bg-zinc-800/60">
                             <p className="font-medium text-[11px] md:text-xs italic opacity-60 leading-snug break-words line-clamp-4">
                               {post.content || 'No Media'}
                             </p>
                          </div>
                        )}

                        {/* Pinned Badge */}
                        {Boolean(post.is_pinned) && (
                          <div className="absolute top-2 left-2 z-10 flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-black/60 backdrop-blur-md text-white border border-white/20 shadow-md text-[10px] font-bold pointer-events-none">
                            <Pin size={11} className="fill-primary text-primary rotate-45" />
                            <span className="hidden sm:inline">Pinned</span>
                          </div>
                        )}

                        {/* Multi-image indicator badge */}
                        {isMultiImage && (
                          <div className="absolute top-2 right-2 z-10 flex items-center justify-center text-white drop-shadow-md pointer-events-none bg-black/50 backdrop-blur-sm p-1 rounded-md">
                            <Layers size={14} className="text-white" />
                          </div>
                        )}
                        
                        {/* Video / Reel Badge (if not multi-image) */}
                        {isVideo && !isMultiImage && (
                           <div className="absolute top-2 right-2 z-10 flex items-center justify-center text-white drop-shadow-md pointer-events-none bg-black/50 backdrop-blur-sm p-1 rounded-md">
                              <Clapperboard size={14} fill="white" className="text-white" />
                           </div>
                        )}

                        {/* Bottom Preview Metrics (Likes & Comments) — Always visible on touch and desktop */}
                        <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-1.5 sm:p-2 pt-6 flex items-center justify-between text-white text-[11px] sm:text-xs font-semibold pointer-events-none drop-shadow">
                          <div className="flex items-center gap-1">
                            <Heart size={12} className="fill-white text-white shrink-0" />
                            <span>{formatCount(post.spark_count ?? (post.sparks as number) ?? 0)}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <MessageSquare size={12} className="fill-white text-white shrink-0" />
                            <span>{formatCount(post.comment_count ?? (post.comments as number) ?? 0)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                  
                  {/* Desktop Hover Overlay */}
                  <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center gap-6 text-white z-10 hidden md:flex pointer-events-none">
                     <div className="flex items-center gap-2 font-bold text-base drop-shadow-md">
                          <Heart size={20} fill="currentColor" strokeWidth={0} />
                          <span>{formatCount(post.spark_count ?? (post.sparks as number) ?? 0)}</span>
                     </div>
                     <div className="flex items-center gap-2 font-bold text-base drop-shadow-md">
                          <MessageSquare size={20} fill="currentColor" strokeWidth={0} />
                          <span>{formatCount(post.comment_count ?? (post.comments as number) ?? 0)}</span>
                     </div>
                  </div>
                </div>
            ))
          ) : (
            <div className="col-span-full py-12">
                <ModernOfflineState 
                  type="empty"
                  title={activeTab === 'posts' ? 'No posts yet' : activeTab === 'reels' ? 'No reels yet' : activeTab === 'saved' ? 'Nothing saved' : 'No tagged posts yet'}
                  message={activeTab === 'posts'
                    ? showOwnerActions ? 'Create your first post to get started!' : 'This profile has not shared any posts yet.'
                    : activeTab === 'reels'
                      ? showOwnerActions ? 'Record your first reel to share moments.' : 'This profile has not shared any reels yet.'
                      : activeTab === 'saved'
                        ? 'Save posts you love to see them here.'
                        : 'When other users tag this profile in posts or reels, they will appear here.'
                  }
                  primaryAction={showOwnerActions && (activeTab === 'posts' || activeTab === 'reels') ? {
                    label: 'Create post',
                    onClick: () => setActiveModal('post')
                  } : undefined}
                />
            </div>
          )}
        </div>

        <footer className="py-16 text-center border-t border-black/[0.03] dark:border-white/[0.03] relative">
          <div className="flex flex-wrap items-center justify-center gap-12 text-[11px] font-black text-black/20 dark:text-white/20 uppercase tracking-[0.3em] mb-12 italic">
            {['Community', 'Privacy', 'Safety', 'Terms', 'Connect'].map(item => (
                <span key={item} className="hover:text-primary transition-colors cursor-pointer">{item}</span>
            ))}
          </div>
          <div className="space-y-4">
            {/* Watermark Removed */}
          </div>
        </footer>
        </div>
      </main>

      {/* Local Note Editor Modal Removed */}

      {modalType && (
        <FollowListModal
          isOpen={!!modalType}
          onClose={() => setModalType(null)}
          title={modalType}
          profileId={profile?.id || profile?.user_id || ''}
          onFollowersCountChange={(delta) => {
            setProfile((prev) => prev ? { ...prev, followers_count: Math.max(0, (prev.followers_count || 0) + delta) } : prev);
          }}
          onFollowingCountChange={(delta) => {
            setProfile((prev) => prev ? { ...prev, following_count: Math.max(0, (prev.following_count || 0) + delta) } : prev);
          }}
        />
      )}

      <EditProfileModal
        isOpen={showEditProfileModal}
        onClose={() => setShowEditProfileModal(false)}
        onProfileUpdated={(updatedUser) => {
          setProfile((prev) => (prev ? { ...prev, ...updatedUser } : updatedUser));
        }}
      />

      {showSparkleHub && <SparkleHub onClose={() => setShowSparkleHub(false)} />}

      <style>{`
        .animate-scale-in { animation: scaleIn 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards; }

        .animate-fade-in-right { animation: fadeInRight 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards; }

        .no-scrollbar::-webkit-scrollbar { display: none; }

        @media (max-width: 768px) {
           .aspect-square { aspect-ratio: 1/1; }
        }
      `}</style>
    </div>
  );
}

function formatCount(count: number): string {
  if (count >= 1000000) return (count / 1000000).toFixed(1) + 'M';
  if (count >= 1000) return (count / 1000).toFixed(1) + 'K';
  return count.toString();
}
