import React from 'react';
import { Radio, Home, Compass, Clock, Users, Heart } from 'lucide-react';

export interface LiveEndedSummary {
  streamId: string;
  hostUsername: string;
  hostName?: string;
  hostAvatar?: string | null;
  durationSeconds?: number;
  peakViewers?: number;
  totalLikes?: number;
}

interface LiveEndedOverlayProps {
  summary: LiveEndedSummary;
  onBackToDiscovery: () => void;
  onGoHome: () => void;
}

function formatDurationSecs(secs?: number): string | null {
  if (typeof secs !== 'number' || !Number.isFinite(secs) || secs <= 0) return null;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export const LiveEndedOverlay: React.FC<LiveEndedOverlayProps> = ({
  summary,
  onBackToDiscovery,
  onGoHome,
}) => {
  const avatarSrc =
    summary.hostAvatar ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(summary.hostUsername || 'Host')}&background=ff1493&color=fff`;
  const durationLabel = formatDurationSecs(summary.durationSeconds);

  return (
    <div className="fixed inset-0 bg-[#0a0a0f] text-white flex flex-col items-center justify-center p-6 pt-[calc(var(--safe-area-inset-top,0px)+24px)] pb-[calc(var(--safe-area-inset-bottom,0px)+24px)] z-50">
      <div className="w-full max-w-sm bg-[#141420] border border-white/10 rounded-3xl p-6 text-center space-y-5 shadow-2xl">
        {/* Host Avatar + Ended Badge */}
        <div className="relative w-20 h-20 mx-auto">
          <img
            src={avatarSrc}
            alt={summary.hostUsername}
            className="w-20 h-20 rounded-full object-cover border-2 border-white/20 grayscale-[25%]"
          />
          <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 bg-zinc-800 border border-white/15 text-white/85 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider flex items-center gap-1 whitespace-nowrap">
            <Radio size={10} className="text-[#ff1493]" />
            <span>LIVE Ended</span>
          </span>
        </div>

        {/* Heading & Host Info */}
        <div className="space-y-1 pt-1">
          <h2 className="text-xl font-black text-white">Broadcast has ended</h2>
          <p className="text-xs text-white/60">
            Thanks for watching{' '}
            <strong className="text-white">{summary.hostName || `@${summary.hostUsername}`}</strong>
          </p>
        </div>

        {/* Legitimate Session Summary (shown only when available) */}
        {(durationLabel || (summary.peakViewers ?? 0) > 0 || (summary.totalLikes ?? 0) > 0) && (
          <div className="grid grid-cols-3 gap-2 bg-white/[0.04] border border-white/10 rounded-2xl p-3">
            <div className="flex flex-col items-center">
              <Clock size={14} className="text-[#ff70b8] mb-1" />
              <span className="text-xs font-black text-white">{durationLabel || '—'}</span>
              <span className="text-[9px] text-white/45 uppercase">Duration</span>
            </div>
            <div className="flex flex-col items-center">
              <Users size={14} className="text-[#ff70b8] mb-1" />
              <span className="text-xs font-black text-white">
                {typeof summary.peakViewers === 'number' && summary.peakViewers > 0
                  ? summary.peakViewers.toLocaleString()
                  : '—'}
              </span>
              <span className="text-[9px] text-white/45 uppercase">Viewers</span>
            </div>
            <div className="flex flex-col items-center">
              <Heart size={14} className="text-[#ff1493] mb-1" />
              <span className="text-xs font-black text-white">
                {typeof summary.totalLikes === 'number' && summary.totalLikes > 0
                  ? summary.totalLikes.toLocaleString()
                  : '—'}
              </span>
              <span className="text-[9px] text-white/45 uppercase">Likes</span>
            </div>
          </div>
        )}

        {/* Navigation Actions */}
        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            onClick={onBackToDiscovery}
            className="w-full py-3 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-[#ff1493]/25 active:scale-95 transition-all"
          >
            <Compass size={16} />
            <span>Back to LIVE Discovery</span>
          </button>
          <button
            type="button"
            onClick={onGoHome}
            className="w-full py-3 rounded-full bg-white/10 hover:bg-white/15 text-white font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <Home size={16} />
            <span>Go Home</span>
          </button>
        </div>
      </div>
    </div>
  );
};
