import React from 'react';
import { X, Users, Mic, MicOff, Video, VideoOff, PhoneOff, Sparkles } from 'lucide-react';
import type { ActiveGuestInfo, GuestState, LiveStream } from './types';

interface GuestRequestSheetProps {
  open: boolean;
  stream: LiveStream;
  currentUser: {
    username?: string;
    name?: string;
    avatar_url?: string;
    avatar?: string;
  } | null;
  guestState: GuestState;
  activeGuest: ActiveGuestInfo | null;
  guestMicOn: boolean;
  guestCamOn: boolean;
  onRequestJoin: () => void;
  onCancelRequest: () => void;
  onLeaveGuest: () => void;
  onToggleGuestMic: () => void;
  onToggleGuestCam: () => void;
  onClose: () => void;
}

export const GuestRequestSheet: React.FC<GuestRequestSheetProps> = ({
  open,
  stream,
  currentUser,
  guestState,
  activeGuest,
  guestMicOn,
  guestCamOn,
  onRequestJoin,
  onCancelRequest,
  onLeaveGuest,
  onToggleGuestMic,
  onToggleGuestCam,
  onClose,
}) => {
  if (!open) return null;

  const hostAvatar =
    stream.avatar_url ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(stream.username)}&background=ff1493&color=fff`;

  const requesterName = currentUser?.name || currentUser?.username || 'You';
  const requesterAvatar =
    currentUser?.avatar_url ||
    currentUser?.avatar ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(requesterName)}&background=27272a&color=fff`;

  const isSlotTakenByOther =
    Boolean(activeGuest) &&
    guestState !== 'CONNECTED' &&
    guestState !== 'CONNECTING';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-[#141420] border-t border-white/10 rounded-t-3xl w-full max-w-lg p-5 pb-[calc(var(--safe-area-inset-bottom,0px)+20px)] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-black text-white flex items-center gap-2">
              Join LIVE as Guest <Users size={16} className="text-[#ff1493]" />
            </h3>
            <p className="text-[11px] text-white/50">
              {activeGuest ? '1/1 guest slot active' : '1 guest slot available'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center text-white/60 hover:text-white"
            aria-label="Close guest sheet"
          >
            <X size={16} />
          </button>
        </div>

        {/* Host & Requester Profile Cards (Reference 1000500303) */}
        <div className="bg-white/5 border border-white/10 rounded-2xl p-4 flex items-center justify-center gap-4">
          {/* Host */}
          <div className="flex flex-col items-center gap-1.5 w-28">
            <div className="relative">
              <img
                src={hostAvatar}
                alt={stream.username}
                className="w-14 h-14 rounded-full object-cover border-2 border-[#ff1493]"
              />
              <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 bg-[#ff1493] text-white text-[8px] font-black uppercase px-1.5 rounded">
                HOST
              </span>
            </div>
            <span className="text-xs font-bold text-white truncate w-full text-center">
              @{stream.username}
            </span>
          </div>

          <div className="flex flex-col items-center gap-1 text-[#ff1493]">
            <Sparkles size={18} />
            <span className="text-[9px] font-black uppercase tracking-wider text-white/40">Co-Host</span>
          </div>

          {/* Requesting User */}
          <div className="flex flex-col items-center gap-1.5 w-28">
            <img
              src={requesterAvatar}
              alt={requesterName}
              className="w-14 h-14 rounded-full object-cover border-2 border-white/25"
            />
            <span className="text-xs font-bold text-white truncate w-full text-center">
              {requesterName}
            </span>
          </div>
        </div>

        {/* Status & Controls */}
        {guestState === 'CONNECTED' || guestState === 'CONNECTING' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={onToggleGuestMic}
                className={`flex-1 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border ${
                  guestMicOn
                    ? 'bg-white/10 border-white/15 text-white'
                    : 'bg-red-500/20 border-red-400/40 text-red-300'
                }`}
              >
                {guestMicOn ? <Mic size={14} /> : <MicOff size={14} />}
                <span>{guestMicOn ? 'Mute Mic' : 'Unmute Mic'}</span>
              </button>
              <button
                type="button"
                onClick={onToggleGuestCam}
                className={`flex-1 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border ${
                  guestCamOn
                    ? 'bg-white/10 border-white/15 text-white'
                    : 'bg-red-500/20 border-red-400/40 text-red-300'
                }`}
              >
                {guestCamOn ? <Video size={14} /> : <VideoOff size={14} />}
                <span>{guestCamOn ? 'Cam Off' : 'Cam On'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onLeaveGuest}
              className="w-full py-3.5 rounded-2xl bg-red-500 hover:bg-red-600 text-white font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-all"
            >
              <PhoneOff size={16} />
              <span>Leave Guest Seat</span>
            </button>
          </div>
        ) : guestState === 'REQUESTED' ? (
          <div className="space-y-2.5 text-center">
            <p className="text-xs text-white/70">
              Waiting for @{stream.username} to accept your request...
            </p>
            <button
              type="button"
              onClick={onCancelRequest}
              className="w-full py-3.5 rounded-2xl bg-white/10 hover:bg-white/15 text-white font-bold text-sm active:scale-95 transition-all"
            >
              Cancel Request
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <p className="text-xs text-white/60 text-center">
              {isSlotTakenByOther
                ? `A guest (@${activeGuest?.username}) is currently in this seat.`
                : 'Your camera and microphone will turn on once the host accepts your request.'}
            </p>
            <button
              type="button"
              onClick={onRequestJoin}
              disabled={isSlotTakenByOther}
              className="w-full py-3.5 rounded-2xl bg-[#ff1493] hover:bg-[#ff2d87] disabled:opacity-40 text-white font-bold text-sm shadow-lg shadow-[#ff1493]/25 active:scale-95 transition-all"
            >
              {isSlotTakenByOther ? 'Guest Seat Occupied' : 'Request'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
