export interface LiveStream {
  id?: string;
  stream_id: string;
  title: string;
  username: string;
  name?: string;
  avatar_url?: string;
  thumbnail_url?: string;
  viewer_count: number;
  category?: string;
  started_at: string;
  streamer_id: string;
  followers_count?: number;
  is_following?: boolean;
}

export interface StreamComment {
  id: string;
  streamId: string;
  userId: string;
  username: string;
  name?: string;
  avatar_url?: string | null;
  content: string;
  isHost?: boolean;
  isGuest?: boolean;
  isModerator?: boolean;
  isSystem?: boolean;
  systemType?: 'user_joined' | 'liked' | 'gift' | 'info';
  timestamp: number;
}

export interface LiveGift {
  id: string;
  name: string;
  coins: number;
  icon: string;
  category?: string;
}

export interface GuestRequest {
  guestSocketId: string;
  guestUserId: string;
  user: {
    username: string;
    name?: string;
    avatar_url?: string;
  };
}

export interface StreamSummaryStats {
  duration: string;
  peakViewers: number;
  totalLikes: number;
  totalComments: number;
  totalGifts: number;
  totalCoins: number;
}

export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed'
  | 'ended';

export type HostBroadcastState =
  | 'IDLE'
  | 'PREVIEW'
  | 'STARTING'
  | 'LIVE'
  | 'RECONNECTING'
  | 'ENDING'
  | 'ENDED'
  | 'FAILED';

export type GuestState =
  | 'IDLE'
  | 'REQUESTED'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'REMOVED'
  | 'CANCELLED';

export interface ActiveGuestInfo {
  socketId: string;
  userId: string;
  username: string;
  name?: string;
  avatar_url?: string | null;
}

export type LiveVisibility = 'everyone' | 'followers' | 'nobody';

export interface StarCommentItem {
  id: string;
  streamId: string;
  userId: string;
  username: string;
  name?: string;
  avatar_url?: string | null;
  content: string;
  tier: 'standard' | 'premium';
  coins: number;
  durationSeconds: number;
  expiresAt: number;
  timestamp: number;
}
