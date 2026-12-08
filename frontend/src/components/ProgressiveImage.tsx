import React, { useState, useEffect, useRef } from 'react';
import { getOptimizedMediaUrl, getMediaUrl, getDirectMediaUrl } from '../utils/imageUtils';
import { useNetworkStore } from '../store/networkStore';

interface ProgressiveImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
  alt: string;
  containerClassName?: string;
  imageClassName?: string;
  width?: number; // Target width to optimize CDN delivery
}

// How long to wait before silently trying the next rendition. Long enough that
// a momentary stall is not mistaken for a failure, short enough that the user
// never waits on a dead URL.
const RETRY_DELAY_MS = 300;

/**
 * One image, several ways to fetch it — cheapest URL first.
 *
 * A CDN edge can hold a stale or corrupt rendition of exactly ONE
 * transformation while its siblings are perfectly healthy, so the first
 * failure is not the image's fault. Instagram retries silently before it ever
 * shows an error; this is that ladder:
 *   1. the optimized quality the network store asked for
 *   2. a higher-quality transformation (different CDN object)
 *   3. the untransformed original (served from origin, never transformed)
 * `cacheBust` defeats a poisoned edge cache on a manual retry.
 */
const buildLadder = (src, quality, width, cacheBust) => {
  const ladder = [];
  const seen = new Set<string>();
  const push = (u: string) => {
    if (!u || seen.has(u)) return;
    seen.add(u);
    ladder.push(cacheBust > 0 ? `${u}${u.includes('?') ? '&' : '?'}_=${cacheBust}` : u);
  };
  push(getOptimizedMediaUrl(src, quality, width));
  push(getOptimizedMediaUrl(src, 'high', width));
  push(getMediaUrl(src));
  push(getDirectMediaUrl(src));
  return ladder;
};

export const ProgressiveImage: React.FC<ProgressiveImageProps> = ({
  src,
  alt,
  containerClassName = '',
  imageClassName = '',
  width,
  style,
  ...props
}) => {
  const { saveDataMode, quality } = useNetworkStore();

  // Decide target quality for the initial load
  const isWeakConnection = saveDataMode || quality === 'weak' || quality === 'unstable';
  const initialQuality = isWeakConnection ? 'low' : 'medium';

  const [ladder, setLadder] = useState<string[]>(() => buildLadder(src, initialQuality, width, 0));
  const [attempt, setAttempt] = useState(0);
  const [cacheBust, setCacheBust] = useState(0);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isHdLoaded, setIsHdLoaded] = useState(false);
  const [error, setError] = useState(false);

  // Keep track of preloading image to prevent memory leaks if component unmounts
  const preloadRef = useRef<HTMLImageElement | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearRetryTimer = () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };

  // Reset state if original src changes
  useEffect(() => {
    const freshInitialQuality = saveDataMode || quality === 'weak' || quality === 'unstable' ? 'low' : 'medium';

    clearRetryTimer();
    const nextLadder = buildLadder(src, freshInitialQuality, width, cacheBust);
    setLadder(nextLadder);
    setAttempt(0);
    setIsLoaded(false);
    setIsHdLoaded(false);
    setError(nextLadder.length === 0);

    if (preloadRef.current) {
      preloadRef.current.onload = null;
      preloadRef.current = null;
    }

    if (nextLadder.length === 0) {
      return;
    }

    // Safety Guardian for slow connections: only reveal after 15s if still pending
    const forceShowTimer = setTimeout(() => {
      setIsLoaded(true);
    }, 15000);

    return () => {
      clearTimeout(forceShowTimer);
    };
    // cacheBust is read (not reacted to) — a manual retry calls the reset path
    // itself, so it is intentionally not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, saveDataMode, quality, width]);

  // Clean up preloader + pending retry on unmount
  useEffect(() => {
    return () => {
      clearRetryTimer();
      if (preloadRef.current) {
        preloadRef.current.onload = null;
      }
    };
  }, []);

  const handleImageLoad = () => {
    clearRetryTimer();
    setIsLoaded(true);

    // Only upgrade to HD silently if:
    // 1. Connection is strong (not in weak/unstable/save-data mode)
    // 2. We haven't already loaded the HD version
    if (!isWeakConnection && !isHdLoaded) {
      const hdUrl = getOptimizedMediaUrl(src, 'hd', width);

      const img = new Image();
      img.src = hdUrl;
      preloadRef.current = img;

      img.onload = () => {
        // Silently swap to HD source once cached!
        setLadder([hdUrl]);
        setAttempt(0);
        setIsHdLoaded(true);
      };
    }
  };

  const handleImageError = () => {
    // Auto-retry with the next rendition before ever showing an error, the
    // way Instagram does — only give up once every candidate has failed.
    if (attempt + 1 < ladder.length) {
      clearRetryTimer();
      retryTimerRef.current = setTimeout(() => {
        setAttempt((a) => a + 1);
        setIsLoaded(false);
      }, RETRY_DELAY_MS);
      return;
    }
    clearRetryTimer();
    setError(true);
  };

  const handleRetry = () => {
    clearRetryTimer();
    setCacheBust((c) => c + 1);
    setLadder(buildLadder(src, initialQuality, width, cacheBust + 1));
    setAttempt(0);
    setIsLoaded(false);
    setIsHdLoaded(false);
    setError(false);
  };

  const currentSrc = ladder[attempt] ?? '';

  return (
    <div
      className={`relative overflow-hidden bg-black/[0.03] dark:bg-white/[0.03] transition-colors duration-300 ${containerClassName}`}
      style={{
        width: '100%',
        ...style
      }}
    >
      {/* 1. Subtle, clean Shimmer/Skeleton loader before image loads (No heavy blur, ultra-premium vibe) */}
      {!isLoaded && !error && (
        <div className="absolute inset-0 z-10 flex items-center justify-center">
          <div className="w-full h-full bg-gradient-to-r from-transparent via-black/[0.04] to-transparent dark:via-white/[0.04] animate-shimmer"
               style={{
                  backgroundSize: '200% 100%',
                  animation: 'shimmer 1.4s infinite linear'
                }}
          />
        </div>
      )}

      {/* 2. Optimized Image (Loads compressed medium first, then silent HD swap on success) */}
      {!error && currentSrc && (
        <img
          loading="lazy"
          {...props}
          src={currentSrc}
          alt={alt}
          onLoad={handleImageLoad}
          onError={handleImageError}
          className={`w-full h-auto block transition-opacity duration-300 ${
            isLoaded ? 'opacity-100' : 'opacity-50'
          } ${imageClassName}`}
          style={{
            maxHeight: 'inherit',
            ...style
          }}
        />
      )}

      {/* 3. Error Fallback State — only after every rendition has been tried */}
      {error && (
        <div className="w-full min-h-[220px] flex flex-col items-center justify-center p-6 bg-black/5 dark:bg-white/5 text-center gap-3">
          <span className="text-[11px] font-black text-black/30 dark:text-white/30 uppercase tracking-widest">Failed to load media</span>
          <button
            type="button"
            onClick={handleRetry}
            className="px-4 py-1.5 bg-primary text-white font-black text-[10px] uppercase tracking-widest rounded-xl hover:scale-105 active:scale-95 transition-all shadow-md"
          >
            Retry
          </button>
        </div>
      )}

      {/* Local Shimmer Keyframes */}
      <style>{`

      `}</style>
    </div>
  );
};

export default ProgressiveImage;