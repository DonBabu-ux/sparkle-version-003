import React from 'react';
import { X, Users, Mic, MicOff, Video, VideoOff, PhoneOff, ChevronRight, UserPlus } from 'lucide-react';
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
    `https://ui-avatars.com/api/?name=${encodeURIComponent(requesterName)}&background=1f2937&color=fff`;

  const isSlotTakenByOther =
    Boolean(activeGuest) &&
    guestState !== 'CONNECTED' &&
    guestState !== 'CONNECTING';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-white text-gray-900 rounded-t-3xl w-full max-w-lg p-5 pb-[calc(var(--safe-area-inset-bottom,0px)+18px)] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Row (Reference 1000500303) */}
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-gray-500 flex items-center gap-1">
            <Users size={13} className="text-[#ff1493]" />
            <span>{activeGuest ? '1/1 guest active' : 'Open guest slot'}</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-gray-100 flex items-center justify-center text-gray-500 hover:text-gray-900"
            aria-label="Close guest sheet"
          >
            <X size={15} />
          </button>
        </div>

        {/* Overlapping Host & Requester Avatars */}
        <div className="flex flex-col items-center text-center space-y-2 pt-1">
          <div className="flex items-center justify-center -space-x-3">
            <img
              src={hostAvatar}
              alt={stream.username}
              className="w-14 h-14 rounded-full object-cover border-2 border-white shadow-md z-10"
            />
            <img
              src={requesterAvatar}
              alt={requesterName}
              className="w-14 h-14 rounded-full object-cover border-2 border-white shadow-md"
            />
          </div>

          <h3 className="text-base font-extrabold text-gray-900 pt-1">
            Request to join as a guest
          </h3>
          <p className="text-xs text-gray-500">
            @{stream.username} &bull; {requesterName} &mdash; Grab your chance to be the next guest!
          </p>
        </div>

        {/* Action Controls */}
        {guestState === 'CONNECTED' || guestState === 'CONNECTING' ? (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onToggleGuestMic}
                className={`flex-1 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border ${
                  guestMicOn
                    ? 'bg-gray-100 border-gray-200 text-gray-900'
                    : 'bg-red-50 border-red-200 text-red-600'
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
                    ? 'bg-gray-100 border-gray-200 text-gray-900'
                    : 'bg-red-50 border-red-200 text-red-600'
                }`}
              >
                {guestCamOn ? <Video size={14} /> : <VideoOff size={14} />}
                <span>{guestCamOn ? 'Cam Off' : 'Cam On'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onLeaveGuest}
              className="w-full py-3 rounded-full bg-red-500 hover:bg-red-600 text-white font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-all"
            >
              <PhoneOff size={15} />
              <span>Leave Guest Seat</span>
            </button>
          </div>
        ) : guestState === 'REQUESTED' ? (
          <div className="space-y-2 text-center">
            <p className="text-xs text-gray-500">
              Waiting for @{stream.username} to accept your request...
            </p>
            <button
              type="button"
              onClick={onCancelRequest}
              className="w-full py-3 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-900 font-bold text-sm active:scale-95 transition-all"
            >
              Cancel Request
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onRequestJoin}
            disabled={isSlotTakenByOther}
            className="w-full py-3 rounded-full bg-[#ff1493] hover:bg-[#e6007e] disabled:opacity-40 text-white font-bold text-sm shadow-md shadow-[#ff1493]/25 active:scale-95 transition-all"
          >
            {isSlotTakenByOther ? 'Guest Seat Occupied' : 'Request'}
          </button>
        )}

        {/* Footer Info Row */}
        <div className="border-t border-gray-100 pt-3 flex items-center justify-between text-xs text-gray-700">
          <div className="flex items-center gap-2">
            <UserPlus size={15} className="text-[#ff1493]" />
            <span className="font-semibold">
              {activeGuest ? `Current guest: @${activeGuest.username}` : 'Find an open guest spot'}
            </span>
          </div>
          <ChevronRight size={15} className="text-gray-400" />
        </div>
      </div>
    </div>
  );
};
