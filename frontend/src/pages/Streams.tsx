import { showInfo, showError, showSuccess } from '../utils/toast';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Eye, Video, ArrowLeft, Radio, Award, AlertCircle,
  Mic, MicOff, VideoOff, Users, Clock, WifiOff, X, PhoneOff,
  Settings, Pin, Trash2, VolumeX, Star,
  Search, Camera, Check, RefreshCw
} from 'lucide-react';
import { useUserStore } from '../store/userStore';
import api from '../api/api';

import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import Spinner from '../components/ui/Spinner';
import { useSocket } from '../hooks/useSocket';
import { useIceServers } from '../hooks/useIceServers';
import { TikTokHearts } from '../components/TikTokHearts';
import { LiveTopBar } from '../components/live/LiveTopBar';
import { LiveCommentFeed } from '../components/live/LiveCommentFeed';
import { LiveBottomComposer } from '../components/live/LiveBottomComposer';
import { HostPreviewSheet } from '../components/live/HostPreviewSheet';
import { GuestRequestSheet } from '../components/live/GuestRequestSheet';
import { LivePrivacySheet } from '../components/live/LivePrivacySheet';
import { StarCommentSheet } from '../components/live/StarCommentSheet';
import { GiftPanelSheet } from '../components/live/GiftPanelSheet';
import { CoinRechargeSheet } from '../components/live/CoinRechargeSheet';
import { EmoteTraySheet } from '../components/live/EmoteTraySheet';
import { LiveEndedOverlay, type LiveEndedSummary } from '../components/live/LiveEndedOverlay';
import { SparkleCoinIcon, GiftArtwork } from '../components/live/SparkleLiveArtwork';
import { PKBattleOverlay, type PkBattleData } from '../components/live/PKBattleOverlay';
import { useLiveStore } from '../store/liveStore';
import type {
  LiveStream,
  StreamComment,
  LiveGift,
  GuestRequest,
  StreamSummaryStats,
  ConnectionState,
  HostBroadcastState,
  GuestState,
  ActiveGuestInfo,
  LiveVisibility,
  StarCommentItem,
} from '../components/live/types';

const GIFT_CATALOG: LiveGift[] = [
  { id: 'heart', name: 'Heart', coins: 10, icon: '💖' },
  { id: 'rose', name: 'Rose', coins: 25, icon: '🌹' },
  { id: 'sparkle', name: 'Sparkle', coins: 50, icon: '✨' },
  { id: 'crown', name: 'Crown', coins: 100, icon: '👑' },
  { id: 'diamond', name: 'Diamond', coins: 250, icon: '💎' },
  { id: 'rocket', name: 'Rocket', coins: 500, icon: '🚀' },
  { id: 'galaxy', name: 'Galaxy', coins: 1000, icon: '🌌' },
];

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'general', label: 'General' },
  { id: 'study', label: 'Study' },
  { id: 'music', label: 'Music' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'fitness', label: 'Fitness' },
  { id: 'art', label: 'Art' },
  { id: 'talk', label: 'Campus Talk' },
];

function formatDuration(startedAt: string | number): string {
  const startMs = typeof startedAt === 'string' ? new Date(startedAt).getTime() : startedAt;
  const seconds = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function Streams() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const user = useUserStore(state => state.user);
  const socket = useSocket();

  // Streams Listing State
  const [loading, setLoading] = useState(true);
  const [streams, setStreams] = useState<LiveStream[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Eligibility State
  const [isEligibleToGoLive, setIsEligibleToGoLive] = useState(false);
  const [followers, setFollowers] = useState(() => user?.followers_count ?? 0);
  const [showLockedModal, setShowLockedModal] = useState(false);

  // Broadcaster State
  const [hostState, setHostState] = useState<HostBroadcastState>('IDLE');
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [liveTitle, setLiveTitle] = useState('');
  const [liveCategory, setLiveCategory] = useState('general');
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [currentStreamId, setCurrentStreamId] = useState<string | null>(null);
  const [broadcastViewerCount, setBroadcastViewerCount] = useState(0);
  const [peakViewerCount, setPeakViewerCount] = useState(0);
  const [broadcastDuration, setBroadcastDuration] = useState('0:00');
  const [broadcastStartTime, setBroadcastStartTime] = useState<number | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');

  // Viewer State
  const [watchingStream, setWatchingStream] = useState<LiveStream | null>(null);
  const [viewerState, setViewerState] = useState<ConnectionState>('idle');
  const [viewerCount, setViewerCount] = useState(0);

  // Engagement: Comments, Likes, Gifts
  const [comments, setComments] = useState<StreamComment[]>([]);
  const [newCommentText, setNewCommentText] = useState('');
  const [pinnedComment, setPinnedComment] = useState<StreamComment | null>(null);
  const [likesCount, setLikesCount] = useState(0);
  const [recentGiftAnnouncement, setRecentGiftAnnouncement] = useState<{
    senderName: string;
    giftName: string;
    icon: string;
    coins: number;
  } | null>(null);
  const [totalCoinsEarned, setTotalCoinsEarned] = useState(0);
  const [selectedCommentForMod, setSelectedCommentForMod] = useState<StreamComment | null>(null);

  // Drawers & Modals
  const [showGiftsDrawer, setShowGiftsDrawer] = useState(false);
  const [giftCatalog, setGiftCatalog] = useState<LiveGift[]>(GIFT_CATALOG);
  const [frequentGiftIds, setFrequentGiftIds] = useState<string[]>([]);
  const [selectedGift, setSelectedGift] = useState<LiveGift>(GIFT_CATALOG[0]);
  const [userCoinsBalance, setUserCoinsBalance] = useState<number>(0);
  const [sendingGift, setSendingGift] = useState(false);
  const [showStarCommentSheet, setShowStarCommentSheet] = useState(false);
  const [sendingStarComment, setSendingStarComment] = useState(false);
  const [activeStarComment, setActiveStarComment] = useState<StarCommentItem | null>(null);
  const [showRechargeSheet, setShowRechargeSheet] = useState(false);
  const [showEmoteTray, setShowEmoteTray] = useState(false);
  const [showEndConfirmModal, setShowEndConfirmModal] = useState(false);
  const [showSummaryModal, setShowSummaryModal] = useState(false);
  const [summaryStats, setSummaryStats] = useState<StreamSummaryStats | null>(null);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [allowComments, setAllowComments] = useState(true);
  const [allowGuestRequests, setAllowGuestRequests] = useState(true);
  const [liveVisibility, setLiveVisibility] = useState<LiveVisibility>('everyone');
  const [applyPrivacyToFuture, setApplyPrivacyToFuture] = useState(true);
  const [showPrivacySheet, setShowPrivacySheet] = useState(false);
  const [savingPrivacy, setSavingPrivacy] = useState(false);

  // Multi-Guest State
  const [guestRequests, setGuestRequests] = useState<GuestRequest[]>([]);
  const [showGuestManagerDrawer, setShowGuestManagerDrawer] = useState(false);
  const [showGuestRequestSheet, setShowGuestRequestSheet] = useState(false);
  const [activeGuest, setActiveGuest] = useState<ActiveGuestInfo | null>(null);
  const [isGuest, setIsGuest] = useState(false);
  const [guestState, setGuestState] = useState<GuestState>('IDLE');
  const [guestRequestPending, setGuestRequestPending] = useState(false);
  const [guestMicOn, setGuestMicOn] = useState(true);
  const [guestCamOn, setGuestCamOn] = useState(true);

  // Refs
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const guestVideoRef = useRef<HTMLVideoElement>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const guestStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const viewerPeerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const guestPeerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const guestPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const isGuestRef = useRef(false);
  useEffect(() => { isGuestRef.current = isGuest; }, [isGuest]);
  const durationIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoJoinedRef = useRef(false);

  // Follow state for current watched host
  const [isFollowingHost, setIsFollowingHost] = useState(false);
  const [followPending, setFollowPending] = useState(false);

  // Batched like counter ref
  const pendingLikesRef = useRef(0);
  const likeFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stable refs for socket handlers (avoids tearing down listeners on state changes)
  const currentStreamIdRef = useRef<string | null>(null);
  const watchingStreamRef = useRef<LiveStream | null>(null);
  const isBroadcastingRef = useRef(false);
  const pinnedCommentRef = useRef<StreamComment | null>(null);

  useEffect(() => { currentStreamIdRef.current = currentStreamId; }, [currentStreamId]);
  useEffect(() => { watchingStreamRef.current = watchingStream; }, [watchingStream]);
  useEffect(() => { isBroadcastingRef.current = isBroadcasting; }, [isBroadcasting]);
  useEffect(() => { pinnedCommentRef.current = pinnedComment; }, [pinnedComment]);

  // Dynamic ICE/TURN config
  const { iceConfigRef } = useIceServers();

  // PK Battle & Discovery Rankings State
  const [pkBattle, setPkBattle] = useState<PkBattleData | null>(null);
  const [incomingPkInvite, setIncomingPkInvite] = useState<{
    battleId: string;
    fromStreamId: string;
    fromUsername: string;
    targetStreamId: string;
    durationSeconds: number;
  } | null>(null);
  const opponentVideoRef = useRef<HTMLVideoElement>(null);
  const [liveRankings, setLiveRankings] = useState<{
    rank: number;
    user_id: string;
    username: string;
    name: string;
    avatar_url?: string | null;
    total_coins: number;
    is_live_now: boolean;
  }[]>([]);

  // Network Resilience & Ended Summary State
  const [hostReconnectingNotice, setHostReconnectingNotice] = useState(false);
  const [endedSummary, setEndedSummary] = useState<LiveEndedSummary | null>(null);
  const viewerReconnectAttemptsRef = useRef(0);
  const viewerReconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledTerminationIdsRef = useRef<Set<string>>(new Set());

  // ── 1. Check Live Eligibility & Wallet Balance ───────────────────────────────
  useEffect(() => {
    let cancelled = false;

    // Check Eligibility
    api.get('/streams/eligibility')
      .then(res => {
        if (!cancelled && res.data) {
          setIsEligibleToGoLive(Boolean(res.data.eligible));
          if (res.data.followers_count !== undefined) {
            setFollowers(res.data.followers_count);
          }
        }
      })
      .catch(() => {
        if (!cancelled && (user?.followers_count ?? 0) >= 1000) {
          setIsEligibleToGoLive(true);
        }
      });

    // Fetch Wallet balance for gifts
    api.get('/wallet')
      .then(res => {
        if (!cancelled && res.data?.wallet) {
          const cents = Number(res.data.wallet.available_balance) || 0;
          setUserCoinsBalance(Math.floor(cents / 100));
        }
      })
      .catch(() => {});

    // Fetch saved LIVE activity privacy settings
    api.get('/streams/privacy')
      .then(res => {
        if (!cancelled && res.data?.visibility) {
          setLiveVisibility(res.data.visibility);
          setApplyPrivacyToFuture(res.data.applyToFuture !== false);
        }
      })
      .catch(() => {});

    // Fetch server-side Gift Catalog & Frequently Used Gifts
    api.get('/streams/gifts/catalog')
      .then(res => {
        if (!cancelled && Array.isArray(res.data?.gifts) && res.data.gifts.length > 0) {
          setGiftCatalog(res.data.gifts);
          setSelectedGift(res.data.gifts[0]);
          if (Array.isArray(res.data.frequentGiftIds)) {
            setFrequentGiftIds(res.data.frequentGiftIds);
          }
        }
      })
      .catch(() => {});

    // Fetch Top LIVE Creators rankings
    api.get('/streams/rankings')
      .then(res => {
        if (!cancelled && Array.isArray(res.data?.rankings)) {
          setLiveRankings(res.data.rankings);
        }
      })
      .catch(() => {});

    return () => { cancelled = true; };
  }, [user?.followers_count]);

  // ── 2. Load Active Streams ──────────────────────────────────────────────────
  const loadStreams = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(false);
      const { data } = await api.get('/streams');
      const streamList = Array.isArray(data) ? data : (data.streams || []);
      setStreams(streamList);
    } catch {
      setLoadError(true);
      showError('Could not load live streams.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStreams();
  }, [loadStreams]);

  // ── 3. Handle Auto-join from URL parameter ?streamId=... ────────────────────
  useEffect(() => {
    const targetStreamId = searchParams.get('streamId');
    if (!targetStreamId || autoJoinedRef.current || loading || streams.length === 0) return;

    const matchedStream = streams.find(s => (s.stream_id || s.id) === targetStreamId);
    if (matchedStream) {
      autoJoinedRef.current = true;
      joinStream(matchedStream);
    }
  }, [searchParams, loading, streams]);

  // ── 4. Broadcast Duration, Peak Viewers & Heartbeat ─────────────────────────
  useEffect(() => {
    if (broadcastStartTime && isBroadcasting && currentStreamId) {
      durationIntervalRef.current = setInterval(() => {
        setBroadcastDuration(formatDuration(broadcastStartTime));
      }, 1000);
      const hbInterval = setInterval(() => {
        socket?.emit('stream:heartbeat', { streamId: currentStreamId });
      }, 25_000);
      return () => {
        if (durationIntervalRef.current) clearInterval(durationIntervalRef.current);
        clearInterval(hbInterval);
      };
    } else {
      if (durationIntervalRef.current) clearInterval(durationIntervalRef.current);
    }
    return () => {
      if (durationIntervalRef.current) clearInterval(durationIntervalRef.current);
    };
  }, [broadcastStartTime, isBroadcasting, currentStreamId, socket]);

  useEffect(() => {
    if (broadcastViewerCount > peakViewerCount) {
      setPeakViewerCount(broadcastViewerCount);
    }
  }, [broadcastViewerCount, peakViewerCount]);

  // ── 5. Socket.IO Real-Time WebRTC & Engagement Listeners ────────────────────
  useEffect(() => {
    if (!socket) return;

    // Helper: Guest creates an RTCPeerConnection and sends SDP offer to a target socket (host or viewer)
    const createGuestOfferTo = async (targetSocketId: string, streamId: string, stream: MediaStream) => {
      const existing = guestPeersRef.current.get(targetSocketId);
      if (existing) existing.close();

      const pc = new RTCPeerConnection(iceConfigRef.current);
      guestPeersRef.current.set(targetSocketId, pc);

      stream.getTracks().forEach(track => pc.addTrack(track, stream));

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socket.emit('stream:guest-ice', {
            targetSocketId,
            candidate: event.candidate,
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setGuestState('CONNECTED');
        } else if (pc.connectionState === 'disconnected') {
          setGuestState('DISCONNECTED');
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('stream:guest-offer', {
          targetSocketId,
          streamId,
          sdp: offer,
        });
      } catch (err) {
        console.error('Error creating guest offer:', err);
      }
    };

    // --- Broadcaster (and active Guest) WebRTC Handlers ---
    const handleViewerJoined = async (data: { viewerSocketId: string; streamId: string; viewerCount?: number }) => {
      // If we are the active guest, send our guest stream offer to the newly joined viewer
      if (isGuestRef.current && guestStreamRef.current) {
        const watchedId = watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
        if (watchedId && data.streamId === watchedId) {
          createGuestOfferTo(data.viewerSocketId, watchedId, guestStreamRef.current);
        }
        return;
      }

      const streamId = currentStreamIdRef.current;
      if (!streamId || data.streamId !== streamId) return;

      const pc = new RTCPeerConnection(iceConfigRef.current);
      peerConnectionsRef.current.set(data.viewerSocketId, pc);

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach(track => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socket.emit('stream:ice-candidate', {
            targetSocketId: data.viewerSocketId,
            candidate: event.candidate,
          });
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('stream:offer', {
          streamId,
          viewerSocketId: data.viewerSocketId,
          sdp: offer,
        });
      } catch (err) {
        console.error('Error creating offer for viewer:', err);
      }

      if (data.viewerCount !== undefined) {
        setBroadcastViewerCount(data.viewerCount);
      } else {
        setBroadcastViewerCount(c => c + 1);
      }
    };

    const handleAnswerFromViewer = async (data: { viewerSocketId: string; sdp: RTCSessionDescriptionInit }) => {
      const pc = peerConnectionsRef.current.get(data.viewerSocketId);
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      } catch (err) {
        console.error('Error setting remote description from answer:', err);
      }
    };

    const handleViewerLeft = (data: { viewerSocketId: string; viewerCount?: number }) => {
      const pc = peerConnectionsRef.current.get(data.viewerSocketId);
      if (pc) {
        pc.close();
        peerConnectionsRef.current.delete(data.viewerSocketId);
      }
      if (data.viewerCount !== undefined) {
        setBroadcastViewerCount(data.viewerCount);
      } else {
        setBroadcastViewerCount(c => Math.max(0, c - 1));
      }
    };

    // --- Viewer WebRTC Handlers ---
    const handleOfferFromBroadcaster = async (data: { broadcasterSocketId: string; streamId: string; sdp: RTCSessionDescriptionInit }) => {
      if (!watchingStreamRef.current) return;

      if (viewerPeerConnectionRef.current) {
        viewerPeerConnectionRef.current.close();
        viewerPeerConnectionRef.current = null;
      }

      const pc = new RTCPeerConnection(iceConfigRef.current);
      viewerPeerConnectionRef.current = pc;

      pc.ontrack = (event) => {
        if (remoteVideoRef.current && event.streams[0]) {
          remoteVideoRef.current.srcObject = event.streams[0];
          viewerReconnectAttemptsRef.current = 0;
          setHostReconnectingNotice(false);
          setViewerState('connected');
        }
      };

      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        if (st === 'connected' || st === 'completed') {
          viewerReconnectAttemptsRef.current = 0;
          setViewerState('connected');
        } else if (st === 'disconnected' || st === 'failed') {
          if (viewerReconnectAttemptsRef.current >= 4) {
            setViewerState('failed');
            return;
          }
          setViewerState('reconnecting');
          const attempt = viewerReconnectAttemptsRef.current;
          viewerReconnectAttemptsRef.current += 1;
          const baseDelay = Math.min(8000, 1000 * Math.pow(2, attempt));
          const jitter = Math.floor(Math.random() * 400);
          if (viewerReconnectTimerRef.current) clearTimeout(viewerReconnectTimerRef.current);
          viewerReconnectTimerRef.current = setTimeout(async () => {
            const activeId = watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
            if (!activeId) return;

            // Revalidate session status with backend before attempting WebRTC recovery
            try {
              const { data: statusData } = await api.get(`/streams/${activeId}/stats`);
              if (statusData?.status && statusData.status !== 'live') {
                handleStreamEnded({
                  streamId: activeId,
                  durationSeconds: statusData.duration_seconds,
                  summary: {
                    durationSeconds: statusData.duration_seconds,
                    peakViewers: statusData.viewer_count || 0,
                  },
                });
                return;
              }
            } catch (err: any) {
              if (err?.response?.status === 404 || err?.response?.status === 410) {
                handleStreamEnded({ streamId: activeId });
                return;
              }
            }

            try {
              pc.restartIce?.();
            } catch {}
            socket.emit('stream:viewer-join', {
              streamId: activeId,
              userInfo: {
                username: user?.username || 'Viewer',
                name: user?.name || user?.username || 'Viewer',
              },
            });
          }, baseDelay + jitter);
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socket.emit('stream:ice-candidate', {
            targetSocketId: data.broadcasterSocketId,
            candidate: event.candidate,
          });
        }
      };

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        socket.emit('stream:answer', {
          streamId: data.streamId,
          broadcasterSocketId: data.broadcasterSocketId,
          sdp: answer,
        });
      } catch (err) {
        console.error('Error handling offer from broadcaster:', err);
        setViewerState('failed');
      }
    };

    const handleIceCandidate = async (data: { fromSocketId: string; candidate: RTCIceCandidateInit }) => {
      const pcBroadcaster = peerConnectionsRef.current.get(data.fromSocketId);
      if (pcBroadcaster) {
        try {
          await pcBroadcaster.addIceCandidate(new RTCIceCandidate(data.candidate));
          return;
        } catch (_) {}
      }
      if (viewerPeerConnectionRef.current) {
        try {
          await viewerPeerConnectionRef.current.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (_) {}
      }
      if (guestPeerConnectionRef.current) {
        try {
          await guestPeerConnectionRef.current.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (_) {}
      }
    };

    const handleInitialState = (data: {
      streamId: string;
      viewerCount?: number;
      likesCount?: number;
      pinnedComment?: StreamComment | null;
      allowComments?: boolean;
      allowGuestRequests?: boolean;
      activeGuest?: ActiveGuestInfo | null;
    }) => {
      const activeId = watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
      if (data.streamId !== activeId) return;
      if (data.viewerCount !== undefined) setViewerCount(data.viewerCount);
      if (data.likesCount !== undefined) setLikesCount(data.likesCount);
      if (data.pinnedComment !== undefined) setPinnedComment(data.pinnedComment);
      if (data.allowComments !== undefined) setAllowComments(Boolean(data.allowComments));
      if (data.allowGuestRequests !== undefined) setAllowGuestRequests(Boolean(data.allowGuestRequests));
      if (data.activeGuest !== undefined) setActiveGuest(data.activeGuest);
    };

    const handleSystemEvent = (data: {
      type: 'user_joined' | 'liked' | 'gift' | 'info';
      username: string;
      name?: string;
      userId: string;
      timestamp?: number;
    }) => {
      const activeId = currentStreamIdRef.current || watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
      if (!activeId) return;
      const sysComment: StreamComment = {
        id: `sys_${data.timestamp || Date.now()}_${data.userId}`,
        streamId: activeId,
        userId: data.userId,
        username: data.username || 'Viewer',
        content: data.type === 'user_joined' ? 'joined the LIVE' : 'liked the LIVE',
        isSystem: true,
        systemType: data.type,
        timestamp: data.timestamp || Date.now(),
      };
      setComments(prev => [...prev.slice(-100), sysComment]);
    };

    const handleHostReconnecting = ({ streamId }: { streamId: string }) => {
      const activeId = watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
      if (activeId === streamId) {
        setHostReconnectingNotice(true);
        setViewerState('reconnecting');
      }
    };

    const handleHostReconnected = ({ streamId }: { streamId: string }) => {
      const activeId = watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
      if (activeId === streamId) {
        setHostReconnectingNotice(false);
        socket.emit('stream:viewer-join', { streamId });
      }
    };

    const handlePkInvited = (data: {
      battleId: string;
      fromStreamId: string;
      fromUsername: string;
      targetStreamId: string;
      durationSeconds: number;
    }) => {
      if (isBroadcastingRef.current && data.targetStreamId === currentStreamIdRef.current) {
        setIncomingPkInvite(data);
      }
    };

    const handlePkUpdate = (battle: PkBattleData) => {
      if (battle.state === 'CANCELLED') {
        setPkBattle(null);
        return;
      }
      setPkBattle(battle);
    };

    const handleStreamEnded = (data: {
      streamId: string;
      eventId?: string;
      durationSeconds?: number;
      host?: { userId: string; username: string; name?: string; avatar_url?: string | null } | null;
      summary?: { durationSeconds?: number; peakViewers?: number; totalLikes?: number };
    }) => {
      const watched = watchingStreamRef.current;
      const activeId = watched?.stream_id || watched?.id;
      if (!activeId || activeId !== data.streamId) return;

      const dedupKey = data.eventId || `ended_${data.streamId}`;
      if (handledTerminationIdsRef.current.has(dedupKey)) return;
      handledTerminationIdsRef.current.add(dedupKey);

      if (viewerReconnectTimerRef.current) {
        clearTimeout(viewerReconnectTimerRef.current);
        viewerReconnectTimerRef.current = null;
      }

      // Close any open overlay sheets so viewer transitions cleanly
      setShowGiftsDrawer(false);
      setShowStarCommentSheet(false);
      setShowGuestRequestSheet(false);
      setShowRechargeSheet(false);
      setShowEmoteTray(false);
      setSelectedCommentForMod(null);
      setPkBattle(null);
      setHostReconnectingNotice(false);

      setEndedSummary({
        streamId: data.streamId,
        hostUsername: data.host?.username || watched?.username || 'Creator',
        hostName: data.host?.name || watched?.name,
        hostAvatar: data.host?.avatar_url || watched?.avatar_url || null,
        durationSeconds: data.summary?.durationSeconds ?? data.durationSeconds,
        peakViewers: data.summary?.peakViewers,
        totalLikes: data.summary?.totalLikes,
      });

      useLiveStore.getState().removeStream(data.streamId, data.host?.userId || watched?.streamer_id);
      setViewerState('ended');
      cleanupViewer();
    };

    const handleViewerCountUpdate = (data: { streamId: string; viewerCount: number }) => {
      if (data.streamId === currentStreamIdRef.current) {
        setBroadcastViewerCount(data.viewerCount);
      }
      const activeId = watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
      if (data.streamId === activeId) {
        setViewerCount(data.viewerCount);
      }
    };

    // --- Interactive Comments ---
    const handleComment = (comment: StreamComment) => {
      const activeId = currentStreamIdRef.current || watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
      if (comment.streamId === activeId) {
        setComments(prev => [...prev.slice(-100), comment]);
      }
    };

    const handleCommentDeleted = ({ commentId }: { commentId: string }) => {
      setComments(prev => prev.filter(c => c.id !== commentId));
      if (pinnedCommentRef.current?.id === commentId) {
        setPinnedComment(null);
      }
    };

    const handleCommentPinned = ({ comment }: { comment: StreamComment }) => {
      setPinnedComment(comment);
    };

    const handleCommentUnpinned = () => {
      setPinnedComment(null);
    };

    const handleCommentsToggled = ({ allowComments: allowed }: { allowComments: boolean }) => {
      setAllowComments(Boolean(allowed));
    };

    const handleStreamError = ({ message }: { message: string }) => {
      if (message) showError(message);
    };

    // --- Likes & Floating Hearts ---
    const handleLike = (data: { likesCount: number; userId: string; increment?: number }) => {
      setLikesCount(data.likesCount);
      // Spawn floating heart animation
      window.dispatchEvent(new CustomEvent('spawn-tiktok-heart', {
        detail: {
          x: window.innerWidth - 60 - Math.random() * 40,
          y: window.innerHeight - 150 - Math.random() * 50,
          pattern: 'burst'
        }
      }));
    };

    // --- Star Comments ---
    const handleStarComment = (star: StarCommentItem) => {
      const activeId = currentStreamIdRef.current || watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
      if (star.streamId !== activeId) return;
      setActiveStarComment(star);
    };

    // --- Gifts Celebration ---
    const handleGiftReceived = (data: {
      streamId: string;
      giftName: string;
      coins: number;
      icon: string;
      sender: { userId: string; username: string; name?: string };
    }) => {
      const activeId = currentStreamIdRef.current || watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
      if (data.streamId === activeId) {
        setTotalCoinsEarned(c => c + data.coins);
        setRecentGiftAnnouncement({
          senderName: data.sender?.username || 'Supporter',
          giftName: data.giftName,
          icon: data.icon,
          coins: data.coins,
        });

        // Trigger hearts burst for gift
        window.dispatchEvent(new CustomEvent('spawn-tiktok-heart', {
          detail: {
            x: window.innerWidth / 2,
            y: window.innerHeight / 2,
            pattern: 'v'
          }
        }));

        setTimeout(() => {
          setRecentGiftAnnouncement(null);
        }, 4000);
      }
    };

    // --- Multi-Guest Signalling ---
    const handleGuestRequest = (data: GuestRequest) => {
      if (isBroadcastingRef.current) {
        setGuestRequests(prev => {
          if (prev.some(r => r.guestSocketId === data.guestSocketId)) return prev;
          return [...prev, data];
        });
        showInfo(`${data.user.username} requested to join your live!`);
      }
    };

    const handleGuestCancelled = ({ guestSocketId }: { guestSocketId: string }) => {
      setGuestRequests(prev => prev.filter(r => r.guestSocketId !== guestSocketId));
    };

    const handleGuestAccepted = async (data: {
      streamId: string;
      broadcasterSocketId: string;
      viewerSocketIds?: string[];
    }) => {
      setIsGuest(true);
      setGuestRequestPending(false);
      setGuestState('CONNECTING');
      setGuestMicOn(true);
      setGuestCamOn(true);
      showSuccess('Your guest request was accepted! Starting your camera...');

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
          audio: true,
        });
        guestStreamRef.current = stream;
        if (guestVideoRef.current) {
          guestVideoRef.current.srcObject = stream;
        }

        const activeId = data?.streamId || watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
        if (activeId && data?.broadcasterSocketId) {
          await createGuestOfferTo(data.broadcasterSocketId, activeId, stream);
          if (Array.isArray(data.viewerSocketIds)) {
            for (const vSid of data.viewerSocketIds) {
              await createGuestOfferTo(vSid, activeId, stream);
            }
          }
        }
        setGuestState('CONNECTED');
      } catch (err: any) {
        showError('Could not access camera/mic: ' + err.message);
        setIsGuest(false);
        setGuestState('IDLE');
      }
    };

    const handleGuestOffer = async (data: { fromSocketId: string; fromUserId: string; streamId: string; sdp: RTCSessionDescriptionInit }) => {
      // Host or Viewer receiving guest's real WebRTC stream
      if (guestPeerConnectionRef.current) {
        guestPeerConnectionRef.current.close();
        guestPeerConnectionRef.current = null;
      }

      const pc = new RTCPeerConnection(iceConfigRef.current);
      guestPeerConnectionRef.current = pc;

      pc.ontrack = (event) => {
        if (guestVideoRef.current && event.streams[0]) {
          guestVideoRef.current.srcObject = event.streams[0];
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socket.emit('stream:guest-ice', {
            targetSocketId: data.fromSocketId,
            candidate: event.candidate,
          });
        }
      };

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('stream:guest-answer', {
          targetSocketId: data.fromSocketId,
          streamId: data.streamId,
          sdp: answer,
        });
      } catch (err) {
        console.error('Error handling guest offer:', err);
      }
    };

    const handleGuestAnswer = async (data: { fromSocketId: string; sdp: RTCSessionDescriptionInit }) => {
      const pc = guestPeersRef.current.get(data.fromSocketId);
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      } catch (err) {
        console.error('Error setting remote description for guest answer:', err);
      }
    };

    const handleGuestIce = async (data: { fromSocketId: string; candidate: RTCIceCandidateInit }) => {
      const guestPc = guestPeersRef.current.get(data.fromSocketId);
      if (guestPc) {
        try {
          await guestPc.addIceCandidate(new RTCIceCandidate(data.candidate));
          return;
        } catch {}
      }
      if (guestPeerConnectionRef.current) {
        try {
          await guestPeerConnectionRef.current.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch {}
      }
    };

    const handleGuestStatusChange = (data: { user?: ActiveGuestInfo; status: string }) => {
      if (data.status === 'active' && data.user) {
        setActiveGuest(data.user);
      }
    };

    const handleGuestLeft = () => {
      if (guestPeerConnectionRef.current) {
        guestPeerConnectionRef.current.close();
        guestPeerConnectionRef.current = null;
      }
      if (guestVideoRef.current && !isGuestRef.current) {
        guestVideoRef.current.srcObject = null;
      }
      setActiveGuest(null);
    };

    const handleGuestDeclined = () => {
      setGuestRequestPending(false);
      setGuestState('REJECTED');
      showInfo('The host declined your guest request.');
    };

    const handleGuestRemoved = () => {
      guestPeersRef.current.forEach(pc => pc.close());
      guestPeersRef.current.clear();
      if (guestStreamRef.current) {
        guestStreamRef.current.getTracks().forEach(t => t.stop());
        guestStreamRef.current = null;
      }
      if (guestVideoRef.current) {
        guestVideoRef.current.srcObject = null;
      }
      setIsGuest(false);
      setGuestState('REMOVED');
      setShowGuestRequestSheet(false);
      showInfo('You were removed from the guest session.');
    };

    const handleGuestsToggled = ({ allowGuestRequests: allowed }: { allowGuestRequests: boolean }) => {
      setAllowGuestRequests(Boolean(allowed));
    };

    socket.on('stream:viewer-joined', handleViewerJoined);
    socket.on('stream:answer', handleAnswerFromViewer);
    socket.on('stream:viewer-left', handleViewerLeft);
    socket.on('stream:offer', handleOfferFromBroadcaster);
    socket.on('stream:ice-candidate', handleIceCandidate);
    socket.on('stream:initial-state', handleInitialState);
    socket.on('stream:system-event', handleSystemEvent);
    socket.on('stream:ended', handleStreamEnded);
    socket.on('stream:host-reconnecting', handleHostReconnecting);
    socket.on('stream:host-reconnected', handleHostReconnected);
    socket.on('stream:pk-invited', handlePkInvited);
    socket.on('stream:pk-update', handlePkUpdate);
    socket.on('stream:viewer-count', handleViewerCountUpdate);
    socket.on('stream:comment', handleComment);
    socket.on('stream:comment-deleted', handleCommentDeleted);
    socket.on('stream:comment-pinned', handleCommentPinned);
    socket.on('stream:comment-unpinned', handleCommentUnpinned);
    socket.on('stream:comments-toggled', handleCommentsToggled);
    socket.on('stream:error', handleStreamError);
    socket.on('stream:like', handleLike);
    socket.on('stream:star-comment', handleStarComment);
    socket.on('stream:gift-received', handleGiftReceived);
    socket.on('stream:guest-request', handleGuestRequest);
    socket.on('stream:guest-cancelled', handleGuestCancelled);
    socket.on('stream:guest-accepted', handleGuestAccepted);
    socket.on('stream:guest-offer', handleGuestOffer);
    socket.on('stream:guest-answer', handleGuestAnswer);
    socket.on('stream:guest-ice', handleGuestIce);
    socket.on('stream:guest-status-change', handleGuestStatusChange);
    socket.on('stream:guest-left', handleGuestLeft);
    socket.on('stream:guest-declined', handleGuestDeclined);
    socket.on('stream:guest-removed', handleGuestRemoved);
    socket.on('stream:guests-toggled', handleGuestsToggled);

    return () => {
      socket.off('stream:viewer-joined', handleViewerJoined);
      socket.off('stream:answer', handleAnswerFromViewer);
      socket.off('stream:viewer-left', handleViewerLeft);
      socket.off('stream:offer', handleOfferFromBroadcaster);
      socket.off('stream:ice-candidate', handleIceCandidate);
      socket.off('stream:initial-state', handleInitialState);
      socket.off('stream:system-event', handleSystemEvent);
      socket.off('stream:ended', handleStreamEnded);
      socket.off('stream:host-reconnecting', handleHostReconnecting);
      socket.off('stream:host-reconnected', handleHostReconnected);
      socket.off('stream:pk-invited', handlePkInvited);
      socket.off('stream:pk-update', handlePkUpdate);
      socket.off('stream:viewer-count', handleViewerCountUpdate);
      socket.off('stream:comment', handleComment);
      socket.off('stream:comment-deleted', handleCommentDeleted);
      socket.off('stream:comment-pinned', handleCommentPinned);
      socket.off('stream:comment-unpinned', handleCommentUnpinned);
      socket.off('stream:comments-toggled', handleCommentsToggled);
      socket.off('stream:error', handleStreamError);
      socket.off('stream:like', handleLike);
      socket.off('stream:star-comment', handleStarComment);
      socket.off('stream:gift-received', handleGiftReceived);
      socket.off('stream:guest-request', handleGuestRequest);
      socket.off('stream:guest-cancelled', handleGuestCancelled);
      socket.off('stream:guest-accepted', handleGuestAccepted);
      socket.off('stream:guest-offer', handleGuestOffer);
      socket.off('stream:guest-answer', handleGuestAnswer);
      socket.off('stream:guest-ice', handleGuestIce);
      socket.off('stream:guest-status-change', handleGuestStatusChange);
      socket.off('stream:guest-left', handleGuestLeft);
      socket.off('stream:guest-declined', handleGuestDeclined);
      socket.off('stream:guest-removed', handleGuestRemoved);
      socket.off('stream:guests-toggled', handleGuestsToggled);
    };
  }, [socket, iceConfigRef]);

  // ── 7. Camera & Microphone Helpers ──────────────────────────────────────────
  const requestMediaPermissions = async (
    facing: 'user' | 'environment',
    deviceId?: string
  ): Promise<MediaStream | null> => {
    try {
      const videoConstraint: MediaTrackConstraints = deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: facing };

      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraint,
        audio: true
      });

      if (navigator.mediaDevices?.enumerateDevices) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const cams = devices.filter(d => d.kind === 'videoinput');
          setVideoDevices(cams);
          const activeTrack = stream.getVideoTracks()[0];
          const activeId = activeTrack?.getSettings()?.deviceId || '';
          if (activeId) setSelectedDeviceId(activeId);
        } catch {}
      }

      return stream;
    } catch (err: any) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        showError('Camera and microphone permissions were denied. Please enable them in your settings.');
      } else if (err.name === 'NotFoundError') {
        showError('No camera or microphone found on this device.');
      } else {
        showError('Could not start media: ' + (err.message || 'unknown error'));
      }
      return null;
    }
  };

  const openGoLivePreview = async () => {
    if (hostState !== 'IDLE' && hostState !== 'ENDED' && hostState !== 'FAILED') return;
    setHostState('PREVIEW');
    setMicOn(true);
    setCamOn(true);
    const stream = await requestMediaPermissions(facingMode);
    if (stream) {
      previewStreamRef.current = stream;
      setPreviewStream(stream);
    }
  };

  const closeGoLivePreview = () => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach(t => t.stop());
      previewStreamRef.current = null;
    }
    setPreviewStream(null);
    setHostState('IDLE');
  };

  const selectCameraDevice = async (deviceId: string) => {
    const activeMedia = localStreamRef.current || previewStreamRef.current;
    if (!activeMedia) return;
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const newVideoTrack = newStream.getVideoTracks()[0];
      const oldVideoTrack = activeMedia.getVideoTracks()[0];
      if (oldVideoTrack) {
        activeMedia.removeTrack(oldVideoTrack);
        oldVideoTrack.stop();
      }
      activeMedia.addTrack(newVideoTrack);
      newVideoTrack.enabled = camOn;
      setSelectedDeviceId(deviceId);

      peerConnectionsRef.current.forEach(pc => {
        const sender = pc.getSenders().find(s => s.track?.kind === 'video');
        if (sender) sender.replaceTrack(newVideoTrack);
      });
      if (localVideoRef.current && localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
    } catch {
      showError('Could not switch camera device.');
    }
  };

  const flipCamera = async () => {
    const activeMedia = localStreamRef.current || previewStreamRef.current;
    if (!activeMedia) return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';

    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: nextFacing },
        audio: false
      });

      const newVideoTrack = newStream.getVideoTracks()[0];
      const oldVideoTrack = activeMedia.getVideoTracks()[0];

      if (oldVideoTrack) {
        activeMedia.removeTrack(oldVideoTrack);
        oldVideoTrack.stop();
      }

      activeMedia.addTrack(newVideoTrack);
      newVideoTrack.enabled = camOn;
      setFacingMode(nextFacing);

      // Replace track on all viewer peer connections
      peerConnectionsRef.current.forEach(pc => {
        const sender = pc.getSenders().find(s => s.track?.kind === 'video');
        if (sender) {
          sender.replaceTrack(newVideoTrack);
        }
      });

      if (localVideoRef.current && localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      showInfo(`Flipped to ${nextFacing === 'user' ? 'front' : 'back'} camera`);
    } catch {
      showError('Could not flip camera on this device.');
    }
  };

  // ── 8. Broadcast Lifecycle ──────────────────────────────────────────────────
  const startBroadcast = async () => {
    if (hostState === 'STARTING' || hostState === 'LIVE') return;
    if (!liveTitle.trim()) {
      showError('Please enter a title for your stream.');
      return;
    }

    setHostState('STARTING');
    const stream = previewStreamRef.current || await requestMediaPermissions(facingMode, selectedDeviceId || undefined);
    if (!stream) {
      setHostState('FAILED');
      return;
    }

    // Apply pre-live mic/cam toggles
    stream.getAudioTracks().forEach(t => { t.enabled = micOn; });
    stream.getVideoTracks().forEach(t => { t.enabled = camOn; });

    localStreamRef.current = stream;
    previewStreamRef.current = null;
    setPreviewStream(null);

    try {
      const { data } = await api.post('/streams', {
        title: liveTitle.trim(),
        category: liveCategory,
        visibility: liveVisibility,
      });

      const streamId = data.stream_id || data.id;
      if (!streamId) throw new Error('No stream identifier returned.');

      setCurrentStreamId(streamId);
      setBroadcastStartTime(Date.now());
      setIsBroadcasting(true);
      setHostState('LIVE');
      setComments([]);
      setLikesCount(0);
      setTotalCoinsEarned(0);

      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      socket?.emit('stream:broadcaster-join', {
        streamId,
        streamerInfo: {
          title: liveTitle.trim(),
          username: user?.username,
          avatar_url: user?.avatar_url || user?.avatar || null,
        }
      });
      loadStreams();
      showSuccess('You are now live!');
    } catch (err: any) {
      showError(err?.response?.data?.error || err.message || 'Could not start live stream.');
      stream.getTracks().forEach(t => t.stop());
      localStreamRef.current = null;
      setHostState('FAILED');
    }
  };

  const endBroadcast = async () => {
    if (!currentStreamId || hostState === 'ENDING') return;
    setHostState('ENDING');

    // Fetch stats for summary modal
    try {
      const { data: stats } = await api.get(`/streams/${currentStreamId}/stats`);
      setSummaryStats({
        duration: broadcastDuration,
        peakViewers: Math.max(peakViewerCount, broadcastViewerCount, stats.viewer_count || 0),
        totalLikes: likesCount,
        totalComments: comments.length,
        totalGifts: stats.total_gifts || 0,
        totalCoins: totalCoinsEarned || stats.total_coins || 0,
      });
    } catch {
      setSummaryStats({
        duration: broadcastDuration,
        peakViewers: Math.max(peakViewerCount, broadcastViewerCount),
        totalLikes: likesCount,
        totalComments: comments.length,
        totalGifts: 0,
        totalCoins: totalCoinsEarned,
      });
    }

    try {
      await api.post(`/streams/${currentStreamId}/end`);
    } catch {}

    socket?.emit('stream:end', { streamId: currentStreamId });

    // Release all WebRTC peer connections
    peerConnectionsRef.current.forEach(pc => pc.close());
    peerConnectionsRef.current.clear();

    // Stop media hardware tracks
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => t.stop());
      localStreamRef.current = null;
    }
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach(t => t.stop());
      previewStreamRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    if (durationIntervalRef.current) {
      clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }

    setIsBroadcasting(false);
    setHostState('ENDED');
    setCurrentStreamId(null);
    setBroadcastViewerCount(0);
    setBroadcastStartTime(null);
    setShowEndConfirmModal(false);
    setShowSummaryModal(true);
    loadStreams();
  };

  // Unmount safety cleanup: release camera, mic, peer connections & timers
  useEffect(() => {
    return () => {
      if (likeFlushTimerRef.current) clearTimeout(likeFlushTimerRef.current);
      if (durationIntervalRef.current) clearInterval(durationIntervalRef.current);
      peerConnectionsRef.current.forEach(pc => pc.close());
      peerConnectionsRef.current.clear();
      if (viewerPeerConnectionRef.current) {
        viewerPeerConnectionRef.current.close();
        viewerPeerConnectionRef.current = null;
      }
      if (guestPeerConnectionRef.current) {
        guestPeerConnectionRef.current.close();
        guestPeerConnectionRef.current = null;
      }
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach(t => t.stop());
        localStreamRef.current = null;
      }
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach(t => t.stop());
        previewStreamRef.current = null;
      }
      if (guestStreamRef.current) {
        guestStreamRef.current.getTracks().forEach(t => t.stop());
        guestStreamRef.current = null;
      }
    };
  }, []);

  // ── 9. Viewer Lifecycle ─────────────────────────────────────────────────────
  const joinStream = async (stream: LiveStream) => {
    const streamId = stream.stream_id || stream.id;
    if (!streamId) return;

    setWatchingStream(stream);
    setViewerState('connecting');
    setViewerCount(stream.viewer_count || 0);
    setComments([]);
    setPinnedComment(null);
    setIsGuest(false);
    setGuestRequestPending(false);
    setIsFollowingHost(Boolean(stream.is_following));

    // Load recent comments
    try {
      const { data } = await api.get(`/streams/${streamId}/comments`);
      const list = Array.isArray(data) ? data : (Array.isArray(data?.comments) ? data.comments : []);
      setComments(list);
    } catch {}

    try {
      await api.post(`/streams/${streamId}/join`);
      socket?.emit('stream:viewer-join', {
        streamId,
        userInfo: {
          username: user?.username || 'Viewer',
          name: user?.name || user?.username || 'Viewer',
        },
      });
    } catch (err: any) {
      showError(err?.response?.data?.error || 'Could not join stream.');
      setWatchingStream(null);
      setViewerState('idle');
    }
  };

  const toggleFollowHost = useCallback(async () => {
    const hostId = watchingStreamRef.current?.streamer_id;
    if (!hostId || followPending) return;
    setFollowPending(true);
    const next = !isFollowingHost;
    setIsFollowingHost(next);
    try {
      if (next) {
        await api.post(`/users/${hostId}/follow`);
      } else {
        await api.delete(`/users/${hostId}/follow`);
      }
    } catch {
      setIsFollowingHost(!next);
      showError('Could not update follow status.');
    } finally {
      setFollowPending(false);
    }
  }, [followPending, isFollowingHost]);

  const cleanupViewer = () => {
    if (viewerPeerConnectionRef.current) {
      viewerPeerConnectionRef.current.close();
      viewerPeerConnectionRef.current = null;
    }
    if (guestPeerConnectionRef.current) {
      guestPeerConnectionRef.current.close();
      guestPeerConnectionRef.current = null;
    }
    guestPeersRef.current.forEach(pc => pc.close());
    guestPeersRef.current.clear();
    if (guestStreamRef.current) {
      guestStreamRef.current.getTracks().forEach(t => t.stop());
      guestStreamRef.current = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    if (guestVideoRef.current) {
      guestVideoRef.current.srcObject = null;
    }
    setIsGuest(false);
    setGuestState('IDLE');
    setActiveGuest(null);
    setGuestRequestPending(false);
  };

  const leaveStream = async () => {
    if (!watchingStream) return;
    const streamId = watchingStream.stream_id || watchingStream.id;
    try {
      socket?.emit('stream:viewer-leave', { streamId });
      await api.post(`/streams/${streamId}/leave`);
    } catch {}
    cleanupViewer();
    setWatchingStream(null);
    setViewerState('idle');
  };

  // ── 10. Engagement Actions ──────────────────────────────────────────────────
  const sendComment = (overrideText?: string) => {
    const content = (overrideText || newCommentText).trim();
    if (!content) return;

    const streamId = currentStreamId || watchingStream?.stream_id || watchingStream?.id;
    if (!streamId) return;

    socket?.emit('stream:comment', {
      streamId,
      content,
      user: {
        username: user?.username || 'user',
        name: user?.name || user?.username || 'User',
        avatar_url: user?.avatar_url || user?.avatar,
        isHost: isBroadcasting,
        isGuest: isGuest,
      }
    });

    setNewCommentText('');
  };

  const sendLike = useCallback(() => {
    const streamId = currentStreamIdRef.current || watchingStreamRef.current?.stream_id || watchingStreamRef.current?.id;
    if (!streamId) return;

    // Immediate local heart animation for responsiveness
    window.dispatchEvent(new CustomEvent('spawn-tiktok-heart', {
      detail: {
        x: window.innerWidth - 70,
        y: window.innerHeight - 180,
        pattern: 'burst'
      }
    }));

    // Batch socket emissions in a 400ms window to avoid flooding
    pendingLikesRef.current += 1;
    if (!likeFlushTimerRef.current) {
      likeFlushTimerRef.current = setTimeout(() => {
        const count = pendingLikesRef.current;
        pendingLikesRef.current = 0;
        likeFlushTimerRef.current = null;
        if (count > 0) {
          socket?.emit('stream:like', { streamId, count });
        }
      }, 400);
    }
  }, [socket]);

  // Auto-expire active Star Comment after its server-configured duration
  useEffect(() => {
    if (!activeStarComment) return;
    const msLeft = Math.max(0, activeStarComment.expiresAt - Date.now());
    const timer = setTimeout(() => {
      setActiveStarComment(null);
    }, msLeft);
    return () => clearTimeout(timer);
  }, [activeStarComment]);

  const handleSendStarComment = async (content: string, tier: 'standard' | 'premium') => {
    const streamId = currentStreamId || watchingStream?.stream_id || watchingStream?.id;
    if (!streamId || sendingStarComment) return;

    setSendingStarComment(true);
    try {
      const clientRequestId = `star_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const { data } = await api.post(`/streams/${streamId}/star-comment`, {
        content,
        tier,
        clientRequestId,
      });
      if (typeof data?.remainingBalanceCents === 'number') {
        setUserCoinsBalance(Math.floor(data.remainingBalanceCents / 100));
      }
      setShowStarCommentSheet(false);
      showSuccess('Star Comment sent!');
    } catch (err: any) {
      showError(err?.response?.data?.error || 'Could not send Star Comment.');
    } finally {
      setSendingStarComment(false);
    }
  };

  const handleSendGift = async () => {
    const streamId = currentStreamId || watchingStream?.stream_id || watchingStream?.id;
    if (!streamId || !selectedGift || sendingGift) return;

    if (userCoinsBalance < selectedGift.coins) {
      showError(`Insufficient Sparkle Coins! You need ${selectedGift.coins} coins.`);
      return;
    }

    setSendingGift(true);
    try {
      const clientRequestId = `gift_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const { data } = await api.post(`/streams/${streamId}/gift`, {
        giftId: selectedGift.id,
        giftName: selectedGift.name,
        clientRequestId,
      });

      if (typeof data?.remainingBalanceCents === 'number') {
        setUserCoinsBalance(Math.floor(data.remainingBalanceCents / 100));
      } else {
        setUserCoinsBalance(prev => Math.max(0, prev - selectedGift.coins));
      }
      setFrequentGiftIds(prev => [selectedGift.id, ...prev.filter(id => id !== selectedGift.id)].slice(0, 8));
      setShowGiftsDrawer(false);
      showSuccess(`Sent ${selectedGift.name}!`);
    } catch (err: any) {
      showError(err?.response?.data?.error || 'Failed to send gift.');
    } finally {
      setSendingGift(false);
    }
  };

  // ── 11. Multi-Guest Actions ─────────────────────────────────────────────────
  const requestToJoinAsGuest = () => {
    const streamId = watchingStream?.stream_id || watchingStream?.id;
    if (!streamId) return;

    socket?.emit('stream:guest-request', {
      streamId,
      user: {
        username: user?.username || 'Viewer',
        name: user?.name || user?.username,
        avatar_url: user?.avatar_url || user?.avatar,
      }
    });
    setGuestRequestPending(true);
    setGuestState('REQUESTED');
    showInfo('Request sent to the host!');
  };

  const cancelGuestRequest = () => {
    const streamId = watchingStream?.stream_id || watchingStream?.id;
    if (!streamId) return;
    socket?.emit('stream:guest-cancel', { streamId });
    setGuestRequestPending(false);
    setGuestState('CANCELLED');
    showInfo('Guest request cancelled.');
  };

  const leaveGuestSession = () => {
    const streamId = watchingStream?.stream_id || watchingStream?.id;
    if (streamId) {
      socket?.emit('stream:guest-leave', { streamId });
    }
    guestPeersRef.current.forEach(pc => pc.close());
    guestPeersRef.current.clear();
    if (guestStreamRef.current) {
      guestStreamRef.current.getTracks().forEach(t => t.stop());
      guestStreamRef.current = null;
    }
    if (guestVideoRef.current) {
      guestVideoRef.current.srcObject = null;
    }
    setIsGuest(false);
    setGuestState('IDLE');
    setShowGuestRequestSheet(false);
    showInfo('Left guest seat.');
  };

  const toggleGuestMic = () => {
    const next = !guestMicOn;
    if (guestStreamRef.current) {
      guestStreamRef.current.getAudioTracks().forEach(t => { t.enabled = next; });
    }
    setGuestMicOn(next);
  };

  const toggleGuestCam = () => {
    const next = !guestCamOn;
    if (guestStreamRef.current) {
      guestStreamRef.current.getVideoTracks().forEach(t => { t.enabled = next; });
    }
    setGuestCamOn(next);
  };

  const acceptGuestRequest = (req: GuestRequest) => {
    if (!currentStreamId) return;
    socket?.emit('stream:guest-accept', {
      streamId: currentStreamId,
      guestSocketId: req.guestSocketId,
      guestUserId: req.guestUserId,
      user: req.user,
    });
    setActiveGuest({
      socketId: req.guestSocketId,
      userId: req.guestUserId,
      username: req.user.username,
      name: req.user.name,
      avatar_url: req.user.avatar_url,
    });
    setGuestRequests(prev => prev.filter(r => r.guestSocketId !== req.guestSocketId));
    setShowGuestManagerDrawer(false);
    showSuccess(`Accepted ${req.user.username} as guest!`);
  };

  const declineGuestRequest = (req: GuestRequest) => {
    if (!currentStreamId) return;
    socket?.emit('stream:guest-decline', {
      streamId: currentStreamId,
      guestSocketId: req.guestSocketId,
      guestUserId: req.guestUserId,
    });
    setGuestRequests(prev => prev.filter(r => r.guestSocketId !== req.guestSocketId));
  };

  const removeActiveGuest = () => {
    if (!currentStreamId || !activeGuest) return;
    socket?.emit('stream:guest-remove', {
      streamId: currentStreamId,
      guestSocketId: activeGuest.socketId,
      guestUserId: activeGuest.userId,
    });
    if (guestPeerConnectionRef.current) {
      guestPeerConnectionRef.current.close();
      guestPeerConnectionRef.current = null;
    }
    if (guestVideoRef.current) {
      guestVideoRef.current.srcObject = null;
    }
    setActiveGuest(null);
    showInfo('Guest was removed.');
  };

  // ── 12. Moderation Actions ──────────────────────────────────────────────────
  const pinCommentAction = (comment: StreamComment) => {
    const streamId = currentStreamId || watchingStream?.stream_id || watchingStream?.id;
    if (!streamId) return;
    socket?.emit('stream:pin-comment', { streamId, comment });
    setSelectedCommentForMod(null);
    showSuccess('Comment pinned!');
  };

  const deleteCommentAction = (commentId: string) => {
    const streamId = currentStreamId || watchingStream?.stream_id || watchingStream?.id;
    if (!streamId) return;
    socket?.emit('stream:delete-comment', { streamId, commentId });
    setSelectedCommentForMod(null);
    showSuccess('Comment deleted');
  };

  const muteUserAction = (targetUserId: string) => {
    const streamId = currentStreamId || watchingStream?.stream_id || watchingStream?.id;
    if (!streamId) return;
    socket?.emit('stream:mute-user', { streamId, targetUserId, durationMinutes: 15 });
    setSelectedCommentForMod(null);
    showSuccess('User muted for 15 minutes.');
  };

  const handleSavePrivacy = async (visibility: LiveVisibility, applyToFuture: boolean) => {
    setSavingPrivacy(true);
    try {
      await api.put('/streams/privacy', {
        visibility,
        applyToFuture,
        streamId: currentStreamId || undefined,
      });
      setLiveVisibility(visibility);
      setApplyPrivacyToFuture(applyToFuture);
      setShowPrivacySheet(false);
      showSuccess(`LIVE visibility set to ${visibility}`);
    } catch (err: any) {
      showError(err?.response?.data?.error || 'Could not save privacy setting.');
    } finally {
      setSavingPrivacy(false);
    }
  };

  const toggleMic = () => {
    const next = !micOn;
    const activeMedia = localStreamRef.current || previewStreamRef.current;
    if (activeMedia) {
      activeMedia.getAudioTracks().forEach(t => { t.enabled = next; });
    }
    setMicOn(next);
  };

  const toggleCam = () => {
    const next = !camOn;
    const activeMedia = localStreamRef.current || previewStreamRef.current;
    if (activeMedia) {
      activeMedia.getVideoTracks().forEach(t => { t.enabled = next; });
    }
    setCamOn(next);
  };

  // Share Stream
  const shareStream = async () => {
    const activeStream = watchingStream || { title: liveTitle, stream_id: currentStreamId };
    const url = `${window.location.origin}/streams?streamId=${activeStream.stream_id || (activeStream as any).id}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Watch ${activeStream.title} on Sparkle LIVE`,
          url,
        });
      } catch {}
    } else {
      navigator.clipboard.writeText(url);
      showSuccess('Live stream link copied to clipboard!');
    }
  };

  // Android Back Button & Escape key: close topmost sheet before leaving LIVE
  useEffect(() => {
    const handleBack = () => {
      if (showRechargeSheet) { setShowRechargeSheet(false); return true; }
      if (showPrivacySheet) { setShowPrivacySheet(false); return true; }
      if (showStarCommentSheet) { setShowStarCommentSheet(false); return true; }
      if (showGiftsDrawer) { setShowGiftsDrawer(false); return true; }
      if (showGuestRequestSheet) { setShowGuestRequestSheet(false); return true; }
      if (showGuestManagerDrawer) { setShowGuestManagerDrawer(false); return true; }
      if (showSettingsDrawer) { setShowSettingsDrawer(false); return true; }
      if (selectedCommentForMod) { setSelectedCommentForMod(null); return true; }
      if (showEndConfirmModal) { setShowEndConfirmModal(false); return true; }
      if (incomingPkInvite) { setIncomingPkInvite(null); return true; }
      if (hostState === 'PREVIEW') { closeGoLivePreview(); return true; }
      if (isBroadcasting) { setShowEndConfirmModal(true); return true; }
      if (viewerState === 'ended') {
        cleanupViewer();
        setWatchingStream(null);
        setEndedSummary(null);
        setViewerState('idle');
        loadStreams();
        return true;
      }
      if (watchingStream) { leaveStream(); return true; }
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleBack();
    };
    window.addEventListener('keydown', onKeyDown);

    let capListener: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      CapApp.addListener('backButton', () => {
        if (!handleBack()) {
          navigate(-1);
        }
      }).then((h) => { capListener = h; }).catch(() => {});
    }

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      capListener?.remove().catch(() => {});
    };
  }, [
    showRechargeSheet,
    showPrivacySheet,
    showStarCommentSheet,
    showGiftsDrawer,
    showGuestRequestSheet,
    showGuestManagerDrawer,
    showSettingsDrawer,
    selectedCommentForMod,
    showEndConfirmModal,
    incomingPkInvite,
    hostState,
    isBroadcasting,
    watchingStream,
    navigate,
  ]);

  // Filtered streams list
  const filteredStreams = streams.filter(s => {
    const matchCat = selectedCategory === 'all' || (s.category || 'general').toLowerCase() === selectedCategory.toLowerCase();
    const matchSearch = !searchQuery.trim() ||
      s.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.username?.toLowerCase().includes(searchQuery.toLowerCase());
    return matchCat && matchSearch;
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER: LOADING STATE
  // ═══════════════════════════════════════════════════════════════════════════
  if (loading && streams.length === 0) {
    return (
      <div className="min-h-dvh bg-[#0a0a0f] flex flex-col items-center justify-center text-white">
        <Spinner size="large" color="text-[#ff1493]" />
        <p className="text-xs font-bold uppercase tracking-widest text-[#ff1493] mt-4 animate-pulse">
          Loading Sparkle LIVE...
        </p>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER: VIEWER ENDED SCREEN (Clean termination, no frozen video)
  // ═══════════════════════════════════════════════════════════════════════════
  if (watchingStream && viewerState === 'ended') {
    const summary: LiveEndedSummary = endedSummary || {
      streamId: watchingStream.stream_id || watchingStream.id || '',
      hostUsername: watchingStream.username,
      hostName: watchingStream.name,
      hostAvatar: watchingStream.avatar_url || null,
    };
    return (
      <LiveEndedOverlay
        summary={summary}
        onBackToDiscovery={() => {
          cleanupViewer();
          setWatchingStream(null);
          setEndedSummary(null);
          setViewerState('idle');
          loadStreams();
        }}
        onGoHome={() => {
          cleanupViewer();
          setWatchingStream(null);
          setEndedSummary(null);
          setViewerState('idle');
          navigate('/dashboard');
        }}
      />
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER: VIEWER VIEW (Full Screen TikTok-LIVE Experience)
  // ═══════════════════════════════════════════════════════════════════════════
  if (watchingStream) {
    return (
      <div className="fixed inset-0 bg-[#0a0a0f] text-white flex flex-col z-50 overflow-hidden font-sans select-none">
        <TikTokHearts />

        {/* Video Surface & Tap Handler */}
        <div
          className="relative flex-1 bg-black flex items-center justify-center overflow-hidden"
          onClick={(e) => {
            // Only trigger like if tapped directly on background or video
            if (e.target === e.currentTarget || (e.target as HTMLElement).tagName === 'VIDEO') {
              sendLike();
            }
          }}
        >
          {/* Main Broadcaster Video */}
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="w-full h-full object-cover"
          />

          {/* Guest Video Tile (Split Screen PiP for active Guest or other Viewers) */}
          {(isGuest || activeGuest) && (
            <div className="absolute top-20 right-4 w-32 h-44 rounded-2xl overflow-hidden border-2 border-[#ff1493] shadow-2xl bg-zinc-900 z-20">
              <video
                ref={guestVideoRef}
                autoPlay
                muted={isGuest}
                playsInline
                className="w-full h-full object-cover"
              />
              <div className="absolute bottom-1 left-2 right-2 bg-black/65 px-1.5 py-0.5 rounded text-[8px] font-bold text-center text-white truncate">
                {isGuest ? 'You (Guest)' : `@${activeGuest?.username || 'Guest'}`}
              </div>
            </div>
          )}

          {/* Connection State Overlays */}
          {viewerState === 'connecting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 z-30">
              <Spinner size="large" color="text-[#ff1493]" />
              <p className="text-sm font-semibold text-white/90">Connecting to live feed...</p>
            </div>
          )}

          {viewerState === 'reconnecting' && (
            <div className="absolute top-20 right-3 w-44 h-60 rounded-2xl bg-[#1e1e2e]/95 border border-white/15 backdrop-blur-md z-35 flex flex-col items-center justify-center text-center p-4 shadow-2xl">
              <Spinner size="small" color="text-white/70" />
              <p className="text-xs font-bold text-white mt-3">Waiting to reconnect...</p>
              <p className="text-[10px] text-white/60 mt-1">
                {hostReconnectingNotice ? 'The creator will be back soon.' : 'Restoring your connection...'}
              </p>
            </div>
          )}

          {pkBattle && (
            <PKBattleOverlay
              battle={pkBattle}
              opponentVideoRef={opponentVideoRef}
              onDismissResult={() => setPkBattle(null)}
            />
          )}

          {viewerState === 'failed' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#0a0a0f] z-30 p-6 text-center">
              <WifiOff size={44} className="text-red-400" />
              <div>
                <p className="text-lg font-bold text-white">Connection Interrupted</p>
                <p className="text-xs text-white/50 mt-1 max-w-xs">Direct WebRTC video link could not be maintained.</p>
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => {
                    viewerReconnectAttemptsRef.current = 0;
                    setViewerState('connecting');
                    const sid = watchingStream?.stream_id || watchingStream?.id;
                    if (sid) socket?.emit('stream:viewer-join', { streamId: sid });
                  }}
                  className="px-6 py-2.5 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-white font-bold text-sm transition-colors"
                >
                  Retry
                </button>
                <button
                  onClick={() => { cleanupViewer(); setWatchingStream(null); setViewerState('idle'); }}
                  className="px-6 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white font-bold text-sm transition-colors"
                >
                  Exit Stream
                </button>
              </div>
            </div>
          )}

          {/* Active Star Comment Banner */}
          {activeStarComment && (
            <div className="absolute top-[74px] left-3 right-3 z-35 flex justify-center pointer-events-none">
              <div
                className={`max-w-md w-full px-3.5 py-2.5 rounded-2xl backdrop-blur-md border shadow-xl flex items-start gap-2.5 ${
                  activeStarComment.tier === 'premium'
                    ? 'bg-[#2a0c1d]/90 border-[#ff1493]'
                    : 'bg-[#141420]/90 border-amber-400/70'
                }`}
              >
                <Star size={16} className="text-amber-400 shrink-0 mt-0.5" fill="currentColor" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-[#ff70b8] truncate">
                      @{activeStarComment.username}
                    </span>
                    <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-white/10 text-amber-300 flex items-center gap-1">
                      {activeStarComment.tier} &bull; <SparkleCoinIcon size={10} /> {activeStarComment.coins}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-white break-words mt-0.5">
                    {activeStarComment.content}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Big Animated Gift Toast Celebration Overlay */}
          {recentGiftAnnouncement && (
            <div className="absolute top-24 inset-x-4 z-40 flex justify-center animate-bounce">
              <div className="bg-[#141420]/95 border-2 border-[#ff1493] px-5 py-2.5 rounded-full flex items-center gap-3 shadow-2xl backdrop-blur-md">
                <GiftArtwork giftId={recentGiftAnnouncement.giftName.toLowerCase().replace(/\s+/g, '_')} size={30} />
                <div>
                  <p className="text-xs font-black text-[#ff1493] uppercase tracking-wider">
                    {recentGiftAnnouncement.senderName} sent a {recentGiftAnnouncement.giftName}!
                  </p>
                  <p className="text-[10px] font-bold text-white/70 flex items-center gap-1">
                    +<SparkleCoinIcon size={10} /> {recentGiftAnnouncement.coins} Sparkle Coins
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* TOP BAR: Host Info, Live Badge, Viewer Count, Likes, Follow, Share, Close */}
          <LiveTopBar
            stream={watchingStream}
            viewerCount={viewerCount}
            likesCount={likesCount}
            isFollowing={isFollowingHost}
            followPending={followPending}
            isOwnStream={String(watchingStream.streamer_id) === String(user?.user_id || '')}
            onToggleFollow={toggleFollowHost}
            onShare={shareStream}
            onLeave={leaveStream}
          />

          {/* OVERLAID CHAT COMMENTS (Smart Auto-Scroll, Pinned, System Events) */}
          <LiveCommentFeed
            comments={comments}
            pinnedComment={pinnedComment}
            onSelectComment={setSelectedCommentForMod}
          />

          {/* BOTTOM COMPOSER: Keyboard-safe Input, Emoji Tray, Star, Guest, Gift, Like */}
          <LiveBottomComposer
            value={newCommentText}
            onChange={setNewCommentText}
            onSend={sendComment}
            onLike={sendLike}
            onOpenGifts={() => setShowGiftsDrawer(true)}
            onOpenEmotes={() => setShowEmoteTray(true)}
            onOpenStarComment={() => setShowStarCommentSheet(true)}
            onRequestGuest={() => setShowGuestRequestSheet(true)}
            showGuestButton={isGuest || allowGuestRequests}
            guestRequestPending={guestRequestPending}
            allowComments={allowComments}
          />
        </div>

        {/* ── GUEST REQUEST & CONTROLS SHEET ── */}
        <GuestRequestSheet
          open={showGuestRequestSheet}
          stream={watchingStream}
          currentUser={user}
          guestState={guestState}
          activeGuest={activeGuest}
          guestMicOn={guestMicOn}
          guestCamOn={guestCamOn}
          onRequestJoin={requestToJoinAsGuest}
          onCancelRequest={cancelGuestRequest}
          onLeaveGuest={leaveGuestSession}
          onToggleGuestMic={toggleGuestMic}
          onToggleGuestCam={toggleGuestCam}
          onClose={() => setShowGuestRequestSheet(false)}
        />

        {/* ── STAR COMMENT SHEET ── */}
        <StarCommentSheet
          open={showStarCommentSheet}
          viewerCount={viewerCount}
          coinsBalance={userCoinsBalance}
          sending={sendingStarComment}
          onSend={handleSendStarComment}
          onOpenRecharge={() => {
            setShowStarCommentSheet(false);
            setShowRechargeSheet(true);
          }}
          onClose={() => setShowStarCommentSheet(false)}
        />

        {/* ── GIFTS PANEL SHEET ── */}
        <GiftPanelSheet
          open={showGiftsDrawer}
          gifts={giftCatalog}
          frequentGiftIds={frequentGiftIds}
          selectedGift={selectedGift}
          coinsBalance={userCoinsBalance}
          sending={sendingGift}
          onSelectGift={setSelectedGift}
          onSendGift={handleSendGift}
          onSendEmote={(em) => sendComment(em)}
          onOpenRecharge={() => {
            setShowGiftsDrawer(false);
            setShowRechargeSheet(true);
          }}
          onClose={() => setShowGiftsDrawer(false)}
        />

        {/* ── EMOTE TRAY SHEET ── */}
        <EmoteTraySheet
          open={showEmoteTray}
          onSelectEmote={(txt) => sendComment(txt)}
          onUnlock={() => {
            setShowEmoteTray(false);
            setShowGiftsDrawer(true);
          }}
          onClose={() => setShowEmoteTray(false)}
        />

        {/* ── COIN RECHARGE SHEET ── */}
        <CoinRechargeSheet
          open={showRechargeSheet}
          coinsBalance={userCoinsBalance}
          onBalanceUpdated={setUserCoinsBalance}
          onClose={() => setShowRechargeSheet(false)}
        />

        {/* ── COMMENT MODERATION MODAL ── */}
        {selectedCommentForMod && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <div className="bg-[#141420] border border-white/10 rounded-2xl p-5 w-full max-w-sm space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white/50">Comment by @{selectedCommentForMod.username}</span>
                <button onClick={() => setSelectedCommentForMod(null)} className="text-white/60 hover:text-white">
                  <X size={16} />
                </button>
              </div>
              <p className="text-sm font-semibold text-white bg-white/5 p-3 rounded-xl break-words">
                "{selectedCommentForMod.content}"
              </p>
              <div className="space-y-2 pt-2">
                <button
                  onClick={() => pinCommentAction(selectedCommentForMod)}
                  className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex items-center justify-center gap-2"
                >
                  <Pin size={14} className="text-[#ff1493]" />
                  Pin Comment
                </button>
                <button
                  onClick={() => deleteCommentAction(selectedCommentForMod.id)}
                  className="w-full py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-400 font-bold text-xs flex items-center justify-center gap-2"
                >
                  <Trash2 size={14} />
                  Delete Comment
                </button>
                <button
                  onClick={() => muteUserAction(selectedCommentForMod.userId)}
                  className="w-full py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 font-bold text-xs flex items-center justify-center gap-2"
                >
                  <VolumeX size={14} />
                  Mute User (15m)
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER: BROADCASTER VIEW (Active Live Stream Dashboard)
  // ═══════════════════════════════════════════════════════════════════════════
  if (isBroadcasting) {
    return (
      <div className="fixed inset-0 bg-[#0a0a0f] text-white flex flex-col z-50 overflow-hidden font-sans select-none">
        <TikTokHearts />

        {/* Video Surface */}
        <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden">
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            className="w-full h-full object-cover"
          />

          {!camOn && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950 gap-2 z-10">
              <VideoOff size={48} className="text-white/30" />
              <p className="text-xs text-white/50">Camera is turned off</p>
            </div>
          )}

          {/* Active Guest Video Tile (PiP) */}
          {activeGuest && (
            <div className="absolute top-20 right-4 w-32 h-44 rounded-2xl overflow-hidden border-2 border-[#ff1493] shadow-2xl bg-zinc-900 z-20">
              <video
                ref={guestVideoRef}
                autoPlay
                playsInline
                className="w-full h-full object-cover"
              />
              <div className="absolute bottom-1 left-2 right-2 bg-black/60 px-1.5 py-0.5 rounded text-[8px] font-bold text-center text-white truncate">
                @{activeGuest.username}
              </div>
            </div>
          )}

          {/* Active Star Comment Banner */}
          {activeStarComment && (
            <div className="absolute top-[74px] left-3 right-3 z-35 flex justify-center pointer-events-none">
              <div
                className={`max-w-md w-full px-3.5 py-2.5 rounded-2xl backdrop-blur-md border shadow-xl flex items-start gap-2.5 ${
                  activeStarComment.tier === 'premium'
                    ? 'bg-[#2a0c1d]/90 border-[#ff1493]'
                    : 'bg-[#141420]/90 border-amber-400/70'
                }`}
              >
                <Star size={16} className="text-amber-400 shrink-0 mt-0.5" fill="currentColor" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-[#ff70b8] truncate">
                      @{activeStarComment.username}
                    </span>
                    <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-white/10 text-amber-300 flex items-center gap-1">
                      {activeStarComment.tier} &bull; <SparkleCoinIcon size={10} /> {activeStarComment.coins}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-white break-words mt-0.5">
                    {activeStarComment.content}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Big Animated Gift Toast Celebration Overlay */}
          {recentGiftAnnouncement && (
            <div className="absolute top-24 inset-x-4 z-40 flex justify-center animate-bounce">
              <div className="bg-[#141420]/95 border-2 border-[#ff1493] px-5 py-3 rounded-full flex items-center gap-3 shadow-2xl backdrop-blur-md">
                <span className="text-3xl">{recentGiftAnnouncement.icon}</span>
                <div>
                  <p className="text-xs font-black text-[#ff1493] uppercase tracking-wider">
                    {recentGiftAnnouncement.senderName} sent a {recentGiftAnnouncement.giftName}!
                  </p>
                  <p className="text-[10px] font-bold text-white/70">
                    +{recentGiftAnnouncement.coins} Coins
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* TOP BAR: Duration, Viewers, Coins, Settings */}
          <div className="absolute top-4 left-4 right-4 flex items-center justify-between z-30 pt-[var(--safe-area-inset-top,0px)]">
            <div className="flex items-center gap-2">
              <span className="bg-[#ff1493] text-white px-3 py-1 rounded-full text-[10px] font-black tracking-widest uppercase flex items-center gap-1.5 shadow-md">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                LIVE
              </span>
              <span className="bg-black/60 backdrop-blur-md border border-white/10 text-white px-2.5 py-1 rounded-full text-[10px] font-bold flex items-center gap-1.5">
                <Clock size={11} />
                {broadcastDuration}
              </span>
              <span className="bg-black/60 backdrop-blur-md border border-white/10 text-white px-2.5 py-1 rounded-full text-[10px] font-bold flex items-center gap-1.5">
                <Eye size={12} className="text-[#ff1493]" />
                {broadcastViewerCount}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="bg-black/60 backdrop-blur-md border border-white/10 text-[#ff1493] px-2.5 py-1 rounded-full text-[10px] font-black flex items-center gap-1">
                🪙 {totalCoinsEarned} Coins
              </span>
              <button
                onClick={() => setShowSettingsDrawer(true)}
                className="w-8 h-8 rounded-full bg-black/60 backdrop-blur-md border border-white/10 flex items-center justify-center text-white/80 hover:text-white"
                title="Settings"
              >
                <Settings size={14} />
              </button>
            </div>
          </div>

          {/* OVERLAID CHAT COMMENTS (TikTok Style Bottom-Left) */}
          <LiveCommentFeed
            comments={comments}
            pinnedComment={pinnedComment}
            onSelectComment={setSelectedCommentForMod}
            bottomOffsetClass="bottom-24"
          />

          {/* BOTTOM CONTROLS BAR: Flip Cam, Mic, End Live, Guests, Cam Off */}
          <div className="absolute bottom-4 left-4 right-4 z-30 pb-[var(--safe-area-inset-bottom,0px)]">
            <div className="bg-[#141420]/90 backdrop-blur-md border border-white/10 rounded-3xl p-3 flex items-center justify-around max-w-md mx-auto shadow-2xl">
              {/* Flip Camera */}
              <button
                onClick={flipCamera}
                className="flex flex-col items-center gap-1 text-white/80 hover:text-white"
                title="Flip Camera"
              >
                <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center">
                  <Camera size={18} />
                </div>
                <span className="text-[9px] font-bold">Flip</span>
              </button>

              {/* Toggle Mic */}
              <button
                onClick={toggleMic}
                className={`flex flex-col items-center gap-1 ${micOn ? 'text-white/80 hover:text-white' : 'text-red-400'}`}
                title="Toggle Mic"
              >
                <div className={`w-10 h-10 rounded-full flex items-center justify-center ${micOn ? 'bg-white/10' : 'bg-red-500/20'}`}>
                  {micOn ? <Mic size={18} /> : <MicOff size={18} />}
                </div>
                <span className="text-[9px] font-bold">{micOn ? 'Mute' : 'Unmuted'}</span>
              </button>

              {/* End Live Button */}
              <button
                onClick={() => setShowEndConfirmModal(true)}
                className="flex flex-col items-center gap-1 text-red-500 hover:text-red-400 active:scale-95 transition-transform"
                title="End Live"
              >
                <div className="w-12 h-12 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center shadow-lg shadow-red-500/30">
                  <PhoneOff size={22} />
                </div>
                <span className="text-[10px] font-black uppercase tracking-wider text-red-400">End</span>
              </button>

              {/* Guest Management */}
              <button
                onClick={() => setShowGuestManagerDrawer(true)}
                className="relative flex flex-col items-center gap-1 text-white/80 hover:text-white"
                title="Guests"
              >
                <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center">
                  <Users size={18} />
                </div>
                {guestRequests.length > 0 && (
                  <span className="absolute -top-1 right-1 w-4 h-4 rounded-full bg-[#ff1493] text-white text-[9px] font-black flex items-center justify-center animate-pulse">
                    {guestRequests.length}
                  </span>
                )}
                <span className="text-[9px] font-bold">Guests</span>
              </button>

              {/* Toggle Cam */}
              <button
                onClick={toggleCam}
                className={`flex flex-col items-center gap-1 ${camOn ? 'text-white/80 hover:text-white' : 'text-red-400'}`}
                title="Toggle Video"
              >
                <div className={`w-10 h-10 rounded-full flex items-center justify-center ${camOn ? 'bg-white/10' : 'bg-red-500/20'}`}>
                  {camOn ? <Video size={18} /> : <VideoOff size={18} />}
                </div>
                <span className="text-[9px] font-bold">{camOn ? 'Cam Off' : 'Cam On'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* ── GUEST MANAGEMENT DRAWER ── */}
        {showGuestManagerDrawer && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end justify-center p-0">
            <div className="bg-[#141420] border-t border-white/10 rounded-t-3xl w-full max-w-lg p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-black text-white flex items-center gap-2">
                  Live Guest Management <Users size={18} className="text-[#ff1493]" />
                </h3>
                <button onClick={() => setShowGuestManagerDrawer(false)} className="text-white/60 hover:text-white">
                  <X size={18} />
                </button>
              </div>

              {/* Active Guest Section */}
              {activeGuest && (
                <div className="bg-white/5 border border-white/10 rounded-2xl p-4 flex items-center justify-between">
                  <div>
                    <span className="text-[9px] font-black text-cyan-400 uppercase tracking-widest">Active Co-Host</span>
                    <p className="text-sm font-bold text-white">@{activeGuest.username}</p>
                  </div>
                  <button
                    onClick={removeActiveGuest}
                    className="px-3 py-1.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-400 text-xs font-bold"
                  >
                    Remove Guest
                  </button>
                </div>
              )}

              {/* Pending Requests List */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-white/50 uppercase tracking-wider">
                  Pending Join Requests ({guestRequests.length})
                </span>
                {guestRequests.length === 0 ? (
                  <p className="text-xs text-white/40 py-4 text-center">No pending guest requests.</p>
                ) : (
                  guestRequests.map(req => (
                    <div key={req.guestSocketId} className="bg-white/5 border border-white/5 rounded-2xl p-3 flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <img
                          src={req.user.avatar_url || `https://ui-avatars.com/api/?name=${encodeURIComponent(req.user.username)}&background=ff1493&color=fff`}
                          className="w-9 h-9 rounded-full object-cover border border-[#ff1493]"
                          alt=""
                        />
                        <span className="text-sm font-bold text-white">@{req.user.username}</span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => declineGuestRequest(req)}
                          className="px-3 py-1.5 rounded-xl bg-white/10 text-white/60 hover:text-white text-xs font-bold"
                        >
                          Decline
                        </button>
                        <button
                          onClick={() => acceptGuestRequest(req)}
                          className="px-3 py-1.5 rounded-xl bg-[#ff1493] text-white text-xs font-bold flex items-center gap-1 shadow-md"
                        >
                          <Check size={12} /> Accept
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── BROADCAST SETTINGS DRAWER ── */}
        {showSettingsDrawer && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end justify-center p-0">
            <div className="bg-[#141420] border-t border-white/10 rounded-t-3xl w-full max-w-lg p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-black text-white flex items-center gap-2">
                  Broadcast Settings <Settings size={18} className="text-[#ff1493]" />
                </h3>
                <button onClick={() => setShowSettingsDrawer(false)} className="text-white/60 hover:text-white">
                  <X size={18} />
                </button>
              </div>
              <div className="space-y-3 pt-2">
                <label className="flex items-center justify-between p-3 rounded-2xl bg-white/5 border border-white/5 cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-white">Allow Live Comments</p>
                    <p className="text-[11px] text-white/40">Viewers can send live comments in chat</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={allowComments}
                    onChange={e => {
                      const next = e.target.checked;
                      setAllowComments(next);
                      if (currentStreamId) {
                        socket?.emit('stream:toggle-comments', { streamId: currentStreamId, allowComments: next });
                      }
                    }}
                    className="w-5 h-5 accent-[#ff1493]"
                  />
                </label>
                <label className="flex items-center justify-between p-3 rounded-2xl bg-white/5 border border-white/5 cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-white">Allow Guest Requests</p>
                    <p className="text-[11px] text-white/40">Viewers can request to co-host as guests</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={allowGuestRequests}
                    onChange={e => {
                      const next = e.target.checked;
                      setAllowGuestRequests(next);
                      if (currentStreamId) {
                        socket?.emit('stream:toggle-guests', { streamId: currentStreamId, allowGuestRequests: next });
                      }
                    }}
                    className="w-5 h-5 accent-[#ff1493]"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => { setShowSettingsDrawer(false); setShowPrivacySheet(true); }}
                  className="w-full flex items-center justify-between p-3 rounded-2xl bg-white/5 border border-white/5 hover:border-[#ff1493]/50 text-left transition-colors"
                >
                  <div>
                    <p className="text-sm font-bold text-white">LIVE activity visibility</p>
                    <p className="text-[11px] text-white/40">Who can see and join your LIVE</p>
                  </div>
                  <span className="text-xs font-bold text-[#ff1493] capitalize">{liveVisibility}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        <LivePrivacySheet
          open={showPrivacySheet}
          visibility={liveVisibility}
          applyToFuture={applyPrivacyToFuture}
          saving={savingPrivacy}
          onSave={handleSavePrivacy}
          onClose={() => setShowPrivacySheet(false)}
        />

        {pkBattle && (
          <PKBattleOverlay
            battle={pkBattle}
            opponentVideoRef={opponentVideoRef}
            isHost={true}
            onCancel={() => {
              if (currentStreamId) {
                socket?.emit('stream:pk-cancel', { battleId: pkBattle.battleId, streamId: currentStreamId });
              }
            }}
            onDismissResult={() => setPkBattle(null)}
          />
        )}

        {/* Incoming PK Invite Modal */}
        {incomingPkInvite && (
          <div className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-[#141420] border border-[#ff1493]/50 rounded-3xl p-5 w-full max-w-sm text-center space-y-4 shadow-2xl">
              <h3 className="text-base font-black text-white">PK Battle Challenge!</h3>
              <p className="text-xs text-white/70">
                <strong className="text-[#ff70b8]">@{incomingPkInvite.fromUsername}</strong> invited you to a{' '}
                {Math.round(incomingPkInvite.durationSeconds / 60)} min PK Battle.
              </p>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setIncomingPkInvite(null)}
                  className="flex-1 py-2.5 rounded-xl bg-white/10 text-white text-xs font-bold"
                >
                  Decline
                </button>
                <button
                  type="button"
                  onClick={() => {
                    socket?.emit('stream:pk-accept', {
                      battleId: incomingPkInvite.battleId,
                      fromStreamId: incomingPkInvite.fromStreamId,
                      targetStreamId: incomingPkInvite.targetStreamId,
                      hostAUsername: incomingPkInvite.fromUsername,
                      hostBUsername: user?.username || 'Host',
                      durationSeconds: incomingPkInvite.durationSeconds,
                    });
                    setIncomingPkInvite(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-[#ff1493] text-white text-xs font-bold"
                >
                  Accept PK
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── END LIVE CONFIRMATION MODAL ── */}
        {showEndConfirmModal && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-[#141420] border border-white/10 rounded-3xl p-6 w-full max-w-sm text-center space-y-4">
              <div className="w-14 h-14 rounded-full bg-red-500/20 text-red-500 flex items-center justify-center mx-auto">
                <PhoneOff size={28} />
              </div>
              <div>
                <h3 className="text-lg font-black text-white">End Broadcast?</h3>
                <p className="text-xs text-white/50 mt-1">
                  Are you sure you want to end this live stream session? Your viewers will be notified.
                </p>
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setShowEndConfirmModal(false)}
                  className="flex-1 py-3 rounded-xl bg-white/10 text-white font-bold text-xs hover:bg-white/15"
                >
                  Cancel
                </button>
                <button
                  onClick={endBroadcast}
                  className="flex-1 py-3 rounded-xl bg-red-500 hover:bg-red-600 text-white font-bold text-xs shadow-lg shadow-red-500/30"
                >
                  End Stream
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── COMMENT MODERATION MODAL (FOR HOST) ── */}
        {selectedCommentForMod && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <div className="bg-[#141420] border border-white/10 rounded-2xl p-5 w-full max-w-sm space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white/50">Comment by @{selectedCommentForMod.username}</span>
                <button onClick={() => setSelectedCommentForMod(null)} className="text-white/60 hover:text-white">
                  <X size={16} />
                </button>
              </div>
              <p className="text-sm font-semibold text-white bg-white/5 p-3 rounded-xl break-words">
                "{selectedCommentForMod.content}"
              </p>
              <div className="space-y-2 pt-2">
                <button
                  onClick={() => pinCommentAction(selectedCommentForMod)}
                  className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex items-center justify-center gap-2"
                >
                  <Pin size={14} className="text-[#ff1493]" />
                  Pin Comment
                </button>
                <button
                  onClick={() => deleteCommentAction(selectedCommentForMod.id)}
                  className="w-full py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-400 font-bold text-xs flex items-center justify-center gap-2"
                >
                  <Trash2 size={14} />
                  Delete Comment
                </button>
                <button
                  onClick={() => muteUserAction(selectedCommentForMod.userId)}
                  className="w-full py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 font-bold text-xs flex items-center justify-center gap-2"
                >
                  <VolumeX size={14} />
                  Mute User (15m)
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER: POST-LIVE SUMMARY MODAL
  // ═══════════════════════════════════════════════════════════════════════════
  if (showSummaryModal && summaryStats) {
    return (
      <div className="fixed inset-0 bg-[#0a0a0f] text-white flex flex-col items-center justify-center p-6 z-50">
        <div className="bg-[#141420] border border-white/10 rounded-3xl p-6 sm:p-8 w-full max-w-md text-center space-y-6 shadow-2xl">
          <div className="w-16 h-16 rounded-full bg-[#ff1493]/20 flex items-center justify-center text-[#ff1493] mx-auto">
            <Award size={36} />
          </div>
          <div>
            <h2 className="text-2xl font-black text-white">Broadcast Ended</h2>
            <p className="text-xs text-white/50 mt-1">Here is how your Sparkle LIVE broadcast performed!</p>
          </div>

          {/* Stats Grid */}
          <div className="grid grid-cols-2 gap-3 text-left">
            <div className="bg-white/5 border border-white/5 rounded-2xl p-4">
              <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider">Duration</span>
              <p className="text-xl font-black text-white mt-0.5">{summaryStats.duration}</p>
            </div>
            <div className="bg-white/5 border border-white/5 rounded-2xl p-4">
              <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider">Peak Viewers</span>
              <p className="text-xl font-black text-white mt-0.5">{summaryStats.peakViewers.toLocaleString()}</p>
            </div>
            <div className="bg-white/5 border border-white/5 rounded-2xl p-4">
              <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider">Total Likes</span>
              <p className="text-xl font-black text-[#ff1493] mt-0.5">{summaryStats.totalLikes.toLocaleString()}</p>
            </div>
            <div className="bg-white/5 border border-white/5 rounded-2xl p-4">
              <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider">Coins Earned</span>
              <p className="text-xl font-black text-amber-400 mt-0.5">🪙 {summaryStats.totalCoins.toLocaleString()}</p>
            </div>
          </div>

          <button
            onClick={() => { setShowSummaryModal(false); setSummaryStats(null); setHostState('IDLE'); }}
            className="w-full py-3.5 rounded-2xl bg-[#ff1493] hover:bg-[#ff2d87] text-white font-bold text-sm shadow-lg shadow-[#ff1493]/30 active:scale-95 transition-all"
          >
            Back to Streams
          </button>
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER: MAIN STREAMS DISCOVERY & LISTING
  // ═══════════════════════════════════════════════════════════════════════════
  return (
    <div className="min-h-dvh bg-[#0a0a0f] text-white overflow-hidden relative pb-28 font-sans pt-[var(--safe-area-inset-top,0px)]">
      {/* Top Navigation Bar */}
      <div className="sticky top-[var(--safe-area-inset-top,0px)] z-40 bg-[#0a0a0f]/95 backdrop-blur-md border-b border-white/5 px-4 sm:px-6 py-3.5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/dashboard')}
            className="w-9 h-9 rounded-full bg-white/5 border border-white/10 flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 active:scale-95 transition-all"
          >
            <ArrowLeft size={16} strokeWidth={2.5} />
          </button>
          <div>
            <h1 className="text-xl font-black text-white tracking-tight" style={{ fontFamily: 'Outfit' }}>
              Sparkle <span className="text-[#ff1493]">LIVE</span>
            </h1>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="flex items-center gap-1 text-[9px] font-black text-[#ff1493] uppercase tracking-widest">
                <span className="w-1.5 h-1.5 rounded-full bg-[#ff1493] animate-pulse" />
                On Air
              </span>
              <span className="bg-white/5 border border-white/10 px-2 py-0.2 rounded-full text-[9px] font-bold text-white/50">
                {streams.length} live
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={loadStreams}
            className="w-9 h-9 rounded-full bg-white/5 border border-white/10 flex items-center justify-center text-white/60 hover:text-white transition-colors"
            title="Refresh"
          >
            <RefreshCw size={14} />
          </button>

          {/* Go Live Button */}
          <button
            onClick={() => {
              if (isEligibleToGoLive) {
                openGoLivePreview();
              } else {
                setShowLockedModal(true);
              }
            }}
            className="bg-[#ff1493] hover:bg-[#ff2d87] text-white px-4 py-2 rounded-full text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 shadow-md shadow-[#ff1493]/20 active:scale-95 transition-all"
          >
            <Video size={14} />
            <span>Go Live</span>
          </button>
        </div>
      </div>

      {/* Categories & Search Filter Bar */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 space-y-3">
        {/* Search Bar */}
        <div className="relative">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40" />
          <input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search active streams or creators..."
            className="w-full bg-[#141420] border border-white/10 rounded-2xl py-2.5 pl-10 pr-4 text-xs font-medium text-white placeholder-white/40 outline-none focus:border-[#ff1493] transition-colors"
          />
        </div>

        {/* Category Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {CATEGORIES.map(cat => {
            const isSelected = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all ${
                  isSelected
                    ? 'bg-[#ff1493] text-white shadow-md shadow-[#ff1493]/30'
                    : 'bg-white/5 text-white/60 hover:text-white hover:bg-white/10 border border-white/5'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Top LIVE Creators Rankings Strip */}
      {liveRankings.length > 0 && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-white/70">
              Top LIVE Creators
            </h2>
            <span className="text-[10px] font-bold text-[#ff70b8]">Last 7 days</span>
          </div>
          <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
            {liveRankings.map((creator) => (
              <div
                key={creator.user_id}
                className="shrink-0 bg-[#141420] border border-white/10 rounded-2xl px-3 py-2 flex items-center gap-2.5"
              >
                <span className="text-xs font-black text-[#ff1493] w-4">#{creator.rank}</span>
                <img
                  src={creator.avatar_url || `https://ui-avatars.com/api/?name=${encodeURIComponent(creator.username)}&background=ff1493&color=fff`}
                  alt={creator.username}
                  className={`w-8 h-8 rounded-full object-cover border-2 ${creator.is_live_now ? 'border-[#ff1493]' : 'border-white/20'}`}
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate max-w-[96px]">@{creator.username}</p>
                  <p className="text-[10px] text-amber-300 font-bold">🪙 {creator.total_coins.toLocaleString()}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Content: Live Streams Grid */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 space-y-6">
        {filteredStreams.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {filteredStreams.map(stream => {
              const streamId = stream.stream_id || stream.id;
              return (
                <div
                  key={streamId}
                  className="bg-[#141420] border border-white/5 rounded-2xl overflow-hidden flex flex-col hover:border-[#ff1493]/50 transition-all duration-300 cursor-pointer group shadow-lg"
                  onClick={() => joinStream(stream)}
                >
                  {/* Thumbnail / Preview Surface */}
                  <div className="relative h-44 overflow-hidden bg-zinc-900 flex items-center justify-center">
                    {stream.thumbnail_url ? (
                      <img
                        src={stream.thumbnail_url}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                        alt={stream.title}
                      />
                    ) : (
                      <Radio size={40} className="text-white/10 group-hover:text-[#ff1493]/40 transition-colors" />
                    )}

                    {/* LIVE Badge */}
                    <div className="absolute top-2.5 left-2.5 bg-[#ff1493] text-white px-2 py-0.5 rounded text-[8px] font-black tracking-widest uppercase flex items-center gap-1 shadow-md">
                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                      LIVE
                    </div>

                    {/* Viewer Count */}
                    <div className="absolute top-2.5 right-2.5 bg-black/70 backdrop-blur-md text-white px-2 py-0.5 rounded text-[9px] font-bold flex items-center gap-1 border border-white/10">
                      <Eye size={10} className="text-[#ff1493]" />
                      {(stream.viewer_count ?? 0).toLocaleString()}
                    </div>
                  </div>

                  {/* Info Area */}
                  <div className="p-3.5 flex-1 flex flex-col justify-between">
                    <div className="flex items-center gap-2.5 mb-2">
                      <img
                        src={stream.avatar_url || `https://ui-avatars.com/api/?name=${encodeURIComponent(stream.username || 'User')}&background=ff1493&color=fff`}
                        className="w-8 h-8 rounded-full object-cover border-2 border-[#ff1493]/50"
                        alt=""
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="font-bold text-white text-xs truncate leading-snug">{stream.title}</h3>
                        <p className="text-[10px] text-white/50 truncate">@{stream.username}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-white/5">
                      <span className="text-[8px] font-black text-[#ff1493] bg-[#ff1493]/10 px-2 py-0.5 rounded uppercase tracking-wider">
                        {stream.category || 'general'}
                      </span>
                      <span className="text-[9px] font-bold text-white/40 uppercase flex items-center gap-1 group-hover:text-white transition-colors">
                        Tune In <Video size={10} className="text-[#ff1493]" />
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : loadError ? (
          <div className="flex flex-col items-center justify-center py-20 px-4 text-center bg-red-500/5 border border-red-500/10 rounded-3xl">
            <AlertCircle size={44} className="text-red-400 mb-3" />
            <h4 className="text-base font-bold text-white mb-1">Couldn't load live streams</h4>
            <p className="text-white/45 text-xs max-w-sm leading-relaxed mb-4">
              Unable to reach the live streams server. Check your connection and try again.
            </p>
            <button
              onClick={loadStreams}
              className="px-5 py-2 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-white text-xs font-bold transition-colors"
            >
              Try again
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-24 px-4 text-center bg-[#141420] border border-white/5 border-dashed rounded-3xl">
            <Radio size={48} className="text-white/20 mb-3 animate-pulse" />
            <h4 className="text-base font-bold text-white mb-1">No active live streams</h4>
            <p className="text-white/45 text-xs max-w-sm leading-relaxed">
              No one is broadcasting right now. Be the first to start a stream and share live moments with your campus!
            </p>
          </div>
        )}
      </div>

      {/* ── GO LIVE PREVIEW & SETUP SHEET ── */}
      {(hostState === 'PREVIEW' || hostState === 'STARTING') && (
        <HostPreviewSheet
          hostState={hostState}
          previewStream={previewStream}
          liveTitle={liveTitle}
          liveCategory={liveCategory}
          liveVisibility={liveVisibility}
          micOn={micOn}
          camOn={camOn}
          videoDevices={videoDevices}
          selectedDeviceId={selectedDeviceId}
          onChangeTitle={setLiveTitle}
          onChangeCategory={setLiveCategory}
          onOpenPrivacy={() => setShowPrivacySheet(true)}
          onToggleMic={toggleMic}
          onToggleCam={toggleCam}
          onFlipCamera={flipCamera}
          onSelectDevice={selectCameraDevice}
          onStartBroadcast={startBroadcast}
          onClose={closeGoLivePreview}
        />
      )}

      <LivePrivacySheet
        open={showPrivacySheet}
        visibility={liveVisibility}
        applyToFuture={applyPrivacyToFuture}
        saving={savingPrivacy}
        onSave={handleSavePrivacy}
        onClose={() => setShowPrivacySheet(false)}
      />

      {/* ── LOCKED LIVE MODAL (FOR USERS < 1,000 FOLLOWERS) ── */}
      {showLockedModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#141420] border border-white/10 rounded-3xl p-6 w-full max-w-md space-y-4 text-center">
            <div className="w-14 h-14 rounded-full bg-[#ff1493]/15 text-[#ff1493] flex items-center justify-center mx-auto">
              <Award size={28} />
            </div>
            <div>
              <h3 className="text-lg font-black text-white">Creator Live Access Locked</h3>
              <p className="text-xs text-white/50 mt-1 max-w-xs mx-auto">
                Broadcasting on Sparkle requires 1,000+ followers or an official creator exemption.
              </p>
            </div>
            {/* Progress Bar */}
            <div className="bg-white/5 rounded-2xl p-4 text-left border border-white/5">
              <div className="flex justify-between text-xs font-bold mb-2">
                <span className="text-white/60">Your Followers</span>
                <span className="text-[#ff1493]">{followers} / 1,000</span>
              </div>
              <div className="w-full bg-white/10 rounded-full h-2 overflow-hidden">
                <div
                  className="bg-[#ff1493] h-full rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.round((followers / 1000) * 100))}%` }}
                />
              </div>
              <p className="text-[10px] text-white/40 mt-2">
                Keep posting and engaging on Sparkle to unlock live broadcasting!
              </p>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setShowLockedModal(false)}
                className="flex-1 py-3 rounded-xl bg-white/10 text-white font-bold text-xs hover:bg-white/15"
              >
                Got It
              </button>
              <button
                onClick={() => { setShowLockedModal(false); navigate('/locked-live'); }}
                className="flex-1 py-3 rounded-xl bg-[#ff1493] hover:bg-[#ff2d87] text-white font-bold text-xs"
              >
                Learn More
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
