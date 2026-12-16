import React, { useEffect, useRef } from 'react';
import { X, Camera, Mic, MicOff, Video, VideoOff, Radio, Sparkles, Shield } from 'lucide-react';
import Spinner from '../ui/Spinner';
import type { HostBroadcastState, LiveVisibility } from './types';

interface HostPreviewSheetProps {
  hostState: HostBroadcastState;
  previewStream: MediaStream | null;
  liveTitle: string;
  liveCategory: string;
  liveVisibility: LiveVisibility;
  micOn: boolean;
  camOn: boolean;
  videoDevices: MediaDeviceInfo[];
  selectedDeviceId: string;
  onChangeTitle: (title: string) => void;
  onChangeCategory: (category: string) => void;
  onOpenPrivacy: () => void;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onFlipCamera: () => void;
  onSelectDevice: (deviceId: string) => void;
  onStartBroadcast: () => void;
  onClose: () => void;
}

export const HostPreviewSheet: React.FC<HostPreviewSheetProps> = ({
  hostState,
  previewStream,
  liveTitle,
  liveCategory,
  liveVisibility,
  micOn,
  camOn,
  videoDevices,
  selectedDeviceId,
  onChangeTitle,
  onChangeCategory,
  onOpenPrivacy,
  onToggleMic,
  onToggleCam,
  onFlipCamera,
  onSelectDevice,
  onStartBroadcast,
  onClose,
}) => {
  const previewVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = previewStream;
    }
  }, [previewStream]);

  const isStarting = hostState === 'STARTING';

  return (
    <div className="fixed inset-0 z-50 bg-[#0a0a0f] text-white flex flex-col overflow-hidden font-sans">
      {/* Full-screen Camera Preview */}
      <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden">
        <video
          ref={previewVideoRef}
          autoPlay
          muted
          playsInline
          className="w-full h-full object-cover"
        />

        {(!previewStream || !camOn) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/90 gap-2 z-10">
            <VideoOff size={44} className="text-white/35" />
            <p className="text-xs text-white/55 font-medium">
              {!previewStream ? 'Initializing camera preview...' : 'Camera is turned off'}
            </p>
          </div>
        )}

        {/* Top Bar Controls */}
        <div className="absolute top-0 left-0 right-0 z-20 px-4 pt-[calc(var(--safe-area-inset-top,0px)+12px)] flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            disabled={isStarting}
            className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-md border border-white/10 flex items-center justify-center text-white hover:text-red-400 active:scale-95 transition-all disabled:opacity-50"
            aria-label="Close Go Live preview"
          >
            <X size={18} />
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onFlipCamera}
              disabled={isStarting || !previewStream}
              className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-md border border-white/10 flex items-center justify-center text-white hover:text-[#ff1493] active:scale-95 transition-all disabled:opacity-40"
              title="Flip Camera"
              aria-label="Flip Camera"
            >
              <Camera size={16} />
            </button>

            <button
              type="button"
              onClick={onToggleMic}
              disabled={isStarting}
              className={`w-9 h-9 rounded-full backdrop-blur-md border flex items-center justify-center active:scale-95 transition-all ${
                micOn
                  ? 'bg-black/50 border-white/10 text-white'
                  : 'bg-red-500/25 border-red-400/40 text-red-300'
              }`}
              title={micOn ? 'Mute Mic' : 'Unmute Mic'}
              aria-label={micOn ? 'Mute Mic' : 'Unmute Mic'}
            >
              {micOn ? <Mic size={16} /> : <MicOff size={16} />}
            </button>

            <button
              type="button"
              onClick={onToggleCam}
              disabled={isStarting}
              className={`w-9 h-9 rounded-full backdrop-blur-md border flex items-center justify-center active:scale-95 transition-all ${
                camOn
                  ? 'bg-black/50 border-white/10 text-white'
                  : 'bg-red-500/25 border-red-400/40 text-red-300'
              }`}
              title={camOn ? 'Turn Camera Off' : 'Turn Camera On'}
              aria-label={camOn ? 'Turn Camera Off' : 'Turn Camera On'}
            >
              {camOn ? <Video size={16} /> : <VideoOff size={16} />}
            </button>
          </div>
        </div>

        {/* Bottom Setup Card */}
        <div className="absolute bottom-0 left-0 right-0 z-20 p-4 pb-[calc(var(--safe-area-inset-bottom,0px)+16px)] bg-gradient-to-t from-black/95 via-black/80 to-transparent">
          <div className="bg-[#141420]/90 backdrop-blur-xl border border-white/10 rounded-3xl p-4 space-y-3 max-w-md mx-auto shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-1.5">
                <Sparkles size={14} className="text-[#ff1493]" />
                Go LIVE Setup
              </span>
              <button
                type="button"
                onClick={onOpenPrivacy}
                className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 text-[10px] font-bold text-white/85 transition-colors"
              >
                <Shield size={11} className="text-[#ff1493]" />
                <span className="capitalize">{liveVisibility}</span>
              </button>
            </div>

            <input
              type="text"
              value={liveTitle}
              maxLength={120}
              onChange={(e) => onChangeTitle(e.target.value)}
              placeholder="Add a title to your LIVE..."
              className="w-full bg-white/5 border border-white/10 rounded-xl py-2.5 px-3.5 text-sm font-medium text-white placeholder-white/40 outline-none focus:border-[#ff1493] transition-colors"
            />

            <div className="flex gap-2">
              <select
                value={liveCategory}
                onChange={(e) => onChangeCategory(e.target.value)}
                aria-label="Stream Category"
                className="flex-1 bg-[#1b1b29] border border-white/10 rounded-xl py-2 px-3 text-xs text-white outline-none focus:border-[#ff1493]"
              >
                <option value="general">General</option>
                <option value="study">Study / Academic</option>
                <option value="music">Music</option>
                <option value="gaming">Gaming</option>
                <option value="fitness">Fitness</option>
                <option value="art">Art & Creativity</option>
                <option value="talk">Campus Talk</option>
              </select>

              {videoDevices.length > 1 && (
                <select
                  value={selectedDeviceId}
                  onChange={(e) => onSelectDevice(e.target.value)}
                  aria-label="Camera Device"
                  className="flex-1 bg-[#1b1b29] border border-white/10 rounded-xl py-2 px-3 text-xs text-white outline-none focus:border-[#ff1493] truncate"
                >
                  {videoDevices.map((d, idx) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Camera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <button
              type="button"
              onClick={onStartBroadcast}
              disabled={isStarting || !liveTitle.trim()}
              className="w-full py-3.5 rounded-2xl bg-[#ff1493] hover:bg-[#ff2d87] disabled:opacity-45 text-white text-sm font-black tracking-wide flex items-center justify-center gap-2 shadow-lg shadow-[#ff1493]/30 active:scale-95 transition-all"
            >
              {isStarting ? (
                <Spinner size="small" />
              ) : (
                <>
                  <Radio size={16} />
                  <span>Go LIVE</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
