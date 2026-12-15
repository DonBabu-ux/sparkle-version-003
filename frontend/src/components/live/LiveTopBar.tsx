import React from 'react';
import { Eye, Heart, Share2, X, UserPlus, Check } from 'lucide-react';
import type { LiveStream } from './types';

interface LiveTopBarProps {
  stream: LiveStream;
  viewerCount: number;
  likesCount: number;
  isFollowing: boolean;
  followPending: boolean;
  isOwnStream?: boolean;
  onToggleFollow: () => void;
  onShare: () => void;
  onLeave: () => void;
}

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

export const LiveTopBar: React.FC<LiveTopBarProps> = React.memo(({
  stream,
  viewerCount,
  likesCount,
  isFollowing,
  followPending,
  isOwnStream = false,
  onToggleFollow,
  onShare,
  onLeave,
}) => {
  const avatarSrc =
    stream.avatar_url ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(stream.username)}&background=ff1493&color=fff`;

  return (
    <div
      className="absolute top-0 left-0 right-0 z-30 px-3 pt-[calc(var(--safe-area-inset-top,0px)+10px)] pb-2 bg-gradient-to-b from-black/65 via-black/25 to-transparent pointer-events-none"
    >
      <div className="flex items-center justify-between gap-2 pointer-events-auto">
        {/* Host Creator Pill */}
        <div className="flex items-center gap-2 bg-black/45 backdrop-blur-md border border-white/10 rounded-full pl-1 pr-2 py-1 min-w-0 max-w-[58%]">
          <div className="relative shrink-0">
            <img
              src={avatarSrc}
              alt={stream.username}
              className="w-8 h-8 rounded-full object-cover border-2 border-[#ff1493]"
            />
            <span className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 bg-[#ff1493] text-white text-[7px] font-black uppercase px-1 rounded leading-tight">
              LIVE
            </span>
          </div>

          <div className="min-w-0 pr-1">
            <p className="text-xs font-bold text-white truncate leading-tight">
              {stream.name || `@${stream.username}`}
            </p>
            <div className="flex items-center gap-1.5 text-[10px] text-white/75 font-semibold leading-tight mt-0.5">
              <span className="flex items-center gap-0.5">
                <Heart size={9} className="text-[#ff1493]" fill="#ff1493" />
                {formatCompactCount(likesCount)}
              </span>
              {stream.category && (
                <span className="truncate text-white/50">• {stream.category}</span>
              )}
            </div>
          </div>

          {!isOwnStream && (
            <button
              type="button"
              onClick={onToggleFollow}
              disabled={followPending}
              className={`shrink-0 h-7 px-2.5 rounded-full text-[11px] font-bold flex items-center gap-1 transition-all active:scale-95 ${
                isFollowing
                  ? 'bg-white/15 text-white/90 border border-white/20'
                  : 'bg-[#ff1493] text-white shadow-sm shadow-[#ff1493]/40'
              }`}
            >
              {isFollowing ? (
                <>
                  <Check size={11} />
                  <span>Following</span>
                </>
              ) : (
                <>
                  <UserPlus size={11} />
                  <span>Follow</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Right Badges & Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="bg-black/45 backdrop-blur-md border border-white/10 text-white px-2.5 py-1.5 rounded-full text-[11px] font-bold flex items-center gap-1">
            <Eye size={12} className="text-[#ff1493]" />
            <span>{formatCompactCount(viewerCount)}</span>
          </div>

          <button
            type="button"
            onClick={onShare}
            className="w-8 h-8 rounded-full bg-black/45 backdrop-blur-md border border-white/10 flex items-center justify-center text-white hover:text-[#ff1493] active:scale-95 transition-all"
            title="Share LIVE"
            aria-label="Share LIVE"
          >
            <Share2 size={14} />
          </button>

          <button
            type="button"
            onClick={onLeave}
            className="w-8 h-8 rounded-full bg-black/45 backdrop-blur-md border border-white/10 flex items-center justify-center text-white hover:text-red-400 active:scale-95 transition-all"
            title="Leave LIVE"
            aria-label="Leave LIVE"
          >
            <X size={16} />
          </button>
        </div>
      </div>
    </div>
  );
});
