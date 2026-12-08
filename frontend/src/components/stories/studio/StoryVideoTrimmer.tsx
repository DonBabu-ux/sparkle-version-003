import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Play, Pause, RotateCcw, Film, X, AlertCircle } from 'lucide-react';
import { STORY_VIDEO_MAX_DURATION_SECONDS } from './storyStudioTypes';

interface StoryVideoTrimmerProps {
  videoUrl: string;
  duration: number;
  initialTrimStart: number | null;
  initialTrimDuration: number | null;
  coverUrl: string | null;
  onCaptureCover: (timeSec: number) => Promise<void> | void;
  onApply: (trimStart: number | null, trimDuration: number | null) => void;
  onCancel: () => void;
}

const MAX_STORY_SECONDS = STORY_VIDEO_MAX_DURATION_SECONDS;

const fmt = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
};

const StoryVideoTrimmer: React.FC<StoryVideoTrimmerProps> = ({
  videoUrl,
  duration,
  initialTrimStart,
  initialTrimDuration,
  coverUrl,
  onCaptureCover,
  onApply,
  onCancel,
}) => {
  const [detectedDuration, setDetectedDuration] = useState<number>(duration || 0);
  const total = Math.max(1, detectedDuration || duration || MAX_STORY_SECONDS);
  const [start, setStart] = useState<number>(initialTrimStart ?? 0);
  const [end, setEnd] = useState<number>(
    Math.min(total, (initialTrimStart ?? 0) + (initialTrimDuration ?? Math.min(MAX_STORY_SECONDS, total)))
  );
  const [currentTime, setCurrentTime] = useState<number>(initialTrimStart ?? 0);
  const [playing, setPlaying] = useState(true);
  const [videoReady, setVideoReady] = useState(false);
  const [videoLoadError, setVideoLoadError] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = start;
  }, []);

  const handleLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    setVideoReady(true);
    setVideoLoadError(false);
    if (Number.isFinite(v.duration) && v.duration > 0) {
      setDetectedDuration(v.duration);
      const nextEnd = Math.min(
        v.duration,
        (initialTrimStart ?? 0) + (initialTrimDuration ?? Math.min(MAX_STORY_SECONDS, v.duration))
      );
      setEnd(Math.max(1, nextEnd));
    }
  };

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    setCurrentTime(v.currentTime);
    if (v.currentTime >= end) {
      v.currentTime = start;
    }
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  };

  const handleStartChange = (nextStart: number) => {
    const clampedStart = Math.max(0, Math.min(nextStart, end - 1));
    let nextEnd = end;
    if (nextEnd - clampedStart > MAX_STORY_SECONDS) {
      nextEnd = clampedStart + MAX_STORY_SECONDS;
    }
    setStart(clampedStart);
    setEnd(Math.min(total, nextEnd));
    if (videoRef.current) videoRef.current.currentTime = clampedStart;
  };

  const handleEndChange = (nextEnd: number) => {
    const clampedEnd = Math.min(total, Math.max(nextEnd, start + 1));
    let nextStart = start;
    if (clampedEnd - nextStart > MAX_STORY_SECONDS) {
      nextStart = Math.max(0, clampedEnd - MAX_STORY_SECONDS);
    }
    setStart(nextStart);
    setEnd(clampedEnd);
    if (videoRef.current) videoRef.current.currentTime = nextStart;
  };

  const selectedDuration = Math.max(1, Number((end - start).toFixed(1)));

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-label="Trim video"
      className="fixed inset-0 z-[720] bg-black flex flex-col justify-between pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      {/* Header */}
      <div className="px-4 flex items-center justify-between shrink-0">
        <button
          onClick={onCancel}
          className="h-10 px-4 rounded-full bg-white/10 hover:bg-white/15 text-sm font-semibold text-white flex items-center gap-1.5"
        >
          <X size={16} />
          <span>Cancel</span>
        </button>
        <div className="text-center">
          <p className="text-sm font-bold text-white">Trim video</p>
          <p className="text-[11px] text-[#ff1493] font-semibold tabular-nums">
            {fmt(start)} – {fmt(end)} ({selectedDuration}s / {MAX_STORY_SECONDS}s max)
          </p>
        </div>
        <button
          onClick={() => onApply(start, selectedDuration)}
          className="h-10 px-5 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-sm font-semibold text-white active:scale-95 transition-all"
        >
          Done
        </button>
      </div>

      {/* Large Video Preview */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 relative">
        <div className="relative h-full max-h-[54dvh] aspect-[9/16] rounded-2xl overflow-hidden bg-zinc-950 border border-white/10 shadow-2xl flex items-center justify-center">
          <video
            ref={videoRef}
            src={videoUrl}
            autoPlay
            playsInline
            onLoadedMetadata={handleLoadedMetadata}
            onLoadedData={() => setVideoReady(true)}
            onError={() => setVideoLoadError(true)}
            onTimeUpdate={handleTimeUpdate}
            onClick={togglePlay}
            className="w-full h-full object-contain cursor-pointer"
          />
          {!videoReady && !videoLoadError && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-xs text-zinc-300">
              Loading video…
            </div>
          )}
          {videoLoadError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 px-4 text-center">
              <AlertCircle size={22} className="text-rose-400" />
              <p className="text-xs text-white/80">Could not decode this video for trimming.</p>
            </div>
          )}
          <button
            onClick={togglePlay}
            aria-label={playing ? 'Pause preview' : 'Play preview'}
            className="absolute bottom-3 right-3 w-10 h-10 rounded-full bg-black/60 backdrop-blur-md border border-white/20 flex items-center justify-center text-white"
          >
            {playing ? <Pause size={16} /> : <Play size={16} className="ml-0.5" />}
          </button>
        </div>
      </div>

      {/* Timeline & Controls */}
      <div className="px-4 space-y-3 shrink-0 max-w-[540px] w-full mx-auto">
        <div className="bg-[#141418] border border-white/10 rounded-2xl p-3.5 space-y-2.5">
          {/* Timeline bar visual */}
          <div className="relative h-8 rounded-xl bg-white/5 overflow-hidden border border-white/10">
            <div
              className="absolute top-0 bottom-0 bg-[#ff1493]/25 border-x-2 border-[#ff1493]"
              style={{
                left: `${(start / total) * 100}%`,
                width: `${Math.max(2, ((end - start) / total) * 100)}%`,
              }}
            />
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-white shadow"
              style={{ left: `${Math.min(100, (currentTime / total) * 100)}%` }}
            />
          </div>

          {/* Start / End handles */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex justify-between text-[11px] text-zinc-400 mb-1">
                <span>Start</span>
                <span className="text-white tabular-nums">{start.toFixed(1)}s</span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0.5, total - 1)}
                step={0.5}
                value={start}
                onChange={(e) => handleStartChange(Number(e.target.value))}
                aria-label="Trim start"
                className="w-full accent-[#ff1493]"
              />
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-zinc-400 mb-1">
                <span>End</span>
                <span className="text-white tabular-nums">{end.toFixed(1)}s</span>
              </div>
              <input
                type="range"
                min={1}
                max={total}
                step={0.5}
                value={end}
                onChange={(e) => handleEndChange(Number(e.target.value))}
                aria-label="Trim end"
                className="w-full accent-[#ff1493]"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              onClick={() => void onCaptureCover(currentTime)}
              className="flex-1 h-9 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
            >
              <Film size={13} />
              <span>{coverUrl ? 'Update cover frame' : `Set cover at ${currentTime.toFixed(1)}s`}</span>
            </button>
            <button
              onClick={() => {
                setStart(0);
                setEnd(Math.min(MAX_STORY_SECONDS, total));
                onApply(null, null);
              }}
              className="h-9 px-3.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-300 flex items-center gap-1"
            >
              <RotateCcw size={13} />
              <span>Reset</span>
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  );
};

export default StoryVideoTrimmer;
