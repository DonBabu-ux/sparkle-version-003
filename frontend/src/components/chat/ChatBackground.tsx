import type { SparkleTheme } from '../../store/themeStore';
import { useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { getMediaUrl, isVideoUrl } from '../../utils/imageUtils';
import { getWallpaperMediaUrl, revokeWallpaperUrl } from '../../services/wallpaperMediaStore';
import LiveAnimations from './LiveAnimations';

const preloadedWallpapers = new Set<string>();
const FALLBACK_VIDEO_POSTER = '/assets/chat_wallpaper.png';

function lightenWallpaperUrl(url: string): string {
  if (url.includes('images.unsplash.com')) {
    const u = new URL(url);
    u.searchParams.set('w', '1080');
    u.searchParams.set('q', '60');
    u.searchParams.set('auto', 'format');
    u.searchParams.set('fit', 'crop');
    return u.toString();
  }
  return url;
}

function hasReducedMotionPreference(): boolean {
  if (typeof window === 'undefined') return false;
  const systemPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  let localPreference = false;
  try {
    localPreference = window.localStorage.getItem('sparkle_reduced_motion') === 'true';
  } catch {
    localPreference = false;
  }
  return systemPreference || localPreference;
}

const ChatBackground = ({ theme, mode = 'dark' }: { theme: SparkleTheme | null; mode?: 'light' | 'dark' }) => {
  // A device wallpaper lives as a Blob in the wallpaper media store, so it has
  // no URL. Read the Blob back once and hand the renderer an object URL.
  const mediaKey = theme?.wallpaperMediaKey;
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!mediaKey) { setMediaUrl(null); return; }
    let url: string | null = null;
    let cancelled = false;
    void getWallpaperMediaUrl(mediaKey).then((next) => {
      if (cancelled) { revokeWallpaperUrl(next); return; }
      url = next;
      setMediaUrl(next);
    }).catch(() => setMediaUrl(null));
    return () => { cancelled = true; revokeWallpaperUrl(url); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaKey]);

  const wallpaperUrl = mediaUrl
    ? mediaUrl
    : theme?.wallpaperUrl
      ? getMediaUrl(lightenWallpaperUrl(theme.wallpaperUrl)) || null
      : null;
  const posterUrl = theme?.wallpaperPosterKey
    ? undefined
    : theme?.wallpaperPosterUrl
      ? getMediaUrl(theme.wallpaperPosterUrl) || null
      : null;
  const isVideo = theme?.wallpaperType === 'video' || isVideoUrl(theme?.wallpaperUrl);
  const effectivePosterUrl = posterUrl || FALLBACK_VIDEO_POSTER;
  const [imageFailed, setImageFailed] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(hasReducedMotionPreference);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setImageFailed(false);
    setVideoFailed(false);
    setPosterFailed(false);
  }, [wallpaperUrl, posterUrl]);

  useEffect(() => {
    if (!wallpaperUrl || isVideo || preloadedWallpapers.has(wallpaperUrl)) return;
    preloadedWallpapers.add(wallpaperUrl);
    const img = new Image();
    img.src = wallpaperUrl;
  }, [wallpaperUrl, isVideo]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updatePreference = () => setReducedMotion(hasReducedMotionPreference());
    updatePreference();
    mediaQuery.addEventListener?.('change', updatePreference);
    window.addEventListener('storage', updatePreference);
    return () => {
      mediaQuery.removeEventListener?.('change', updatePreference);
      window.removeEventListener('storage', updatePreference);
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    return () => {
      if (!video) return;
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [wallpaperUrl, reducedMotion, isVideo]);

  useEffect(() => {
    const video = videoRef.current;
    if (!isVideo || !video || reducedMotion) return;

    let disposed = false;
    let appListener: { remove: () => Promise<void> } | undefined;

    const playVideo = () => {
      if (disposed || reducedMotion || document.hidden) return;
      void video.play().catch(() => undefined);
    };
    const pauseVideo = () => video.pause();
    const handleVisibilityChange = () => {
      if (document.hidden) pauseVideo();
      else playVideo();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', pauseVideo);
    window.addEventListener('focus', playVideo);

    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) playVideo();
      else pauseVideo();
    }).then(handle => {
      if (disposed) {
        void handle.remove();
      } else {
        appListener = handle;
      }
    }).catch(() => undefined);

    if (video.readyState >= 2) playVideo();

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', pauseVideo);
      window.removeEventListener('focus', playVideo);
      void appListener?.remove();
    };
  }, [isVideo, reducedMotion, wallpaperUrl]);

  const handleVideoCanPlay = () => {
    const video = videoRef.current;
    if (!video || reducedMotion || document.hidden) return;
    void video.play().catch(() => undefined);
  };

  const base = mode === 'light'
    ? (theme?.colors?.backgroundLight || '#f8e7ed')
    : (theme?.colors?.backgroundDark || '#18181b');
  const tint = mode === 'light'
    ? (theme?.colors?.backgroundLight || '#fdf8fa')
    : (theme?.colors?.backgroundDark || '#18181b');
  const isDarkMode = mode !== 'light';

  if (!theme) {
    return <div className="absolute inset-0 z-0" style={{ backgroundColor: isDarkMode ? '#18181b' : '#f8e7ed' }} />;
  }

  const mediaOpacity = theme.wallpaperOpacity ?? (isDarkMode ? 0.55 : 0.4);
  const mediaFilter = theme.blurIntensity ? `blur(${theme.blurIntensity}px)` : undefined;
  const mediaOverlay = theme.wallpaperOverlay ?? (
    theme.darknessOverlay ? theme.darknessOverlay / 100 : undefined
  );
  const showImage = !!wallpaperUrl && !isVideo && !imageFailed;
  const showVideo = !!wallpaperUrl && isVideo && !videoFailed && !reducedMotion;
  const showPoster = !!wallpaperUrl && isVideo && (videoFailed || reducedMotion) && !posterFailed;
  const showMedia = showImage || showVideo || showPoster;

  return (
    <div
      className="absolute inset-0 z-0 overflow-hidden pointer-events-none transition-all duration-700"
      style={{
        backgroundColor: base,
        transform: 'translateZ(0)',
        backfaceVisibility: 'hidden',
        contain: 'strict',
      }}
    >
      <div
        className="absolute inset-0 transition-all duration-700"
        style={{
          background: `linear-gradient(135deg, ${base} 0%, ${tint} 100%)`,
          opacity: 1,
        }}
      />

      {showImage && theme.wallpaperStyle === 'tile' && (
        <div
          className="absolute inset-0 z-0"
          style={{
            backgroundImage: `url(${JSON.stringify(wallpaperUrl)})`,
            backgroundSize: '350px',
            backgroundPosition: 'center',
            backgroundRepeat: 'repeat',
            opacity: mediaOpacity,
            filter: mediaFilter,
          }}
        />
      )}

      {showImage && theme.wallpaperStyle !== 'tile' && (
        <img
          src={wallpaperUrl || ''}
          alt=""
          aria-hidden="true"
          decoding="async"
          className="absolute inset-0 z-0 h-full w-full"
          style={{
            objectFit: theme.wallpaperStyle === 'contain' ? 'contain' : 'cover',
            objectPosition: 'center',
            opacity: mediaOpacity,
            filter: mediaFilter,
          }}
          onError={() => setImageFailed(true)}
        />
      )}

      {showVideo && (
        <video
          key={wallpaperUrl}
          ref={videoRef}
          src={wallpaperUrl || ''}
          poster={effectivePosterUrl}
          muted
          loop
          playsInline
          autoPlay
          preload="metadata"
          controls={false}
          disablePictureInPicture
          tabIndex={-1}
          aria-hidden="true"
          className="absolute inset-0 z-0 h-full w-full"
          style={{
            objectFit: 'cover',
            objectPosition: 'center',
            opacity: mediaOpacity,
            filter: mediaFilter,
            pointerEvents: 'none',
          }}
          onCanPlay={handleVideoCanPlay}
          onError={() => setVideoFailed(true)}
        />
      )}

      {showPoster && (
        <img
          src={effectivePosterUrl}
          alt=""
          aria-hidden="true"
          decoding="async"
          className="absolute inset-0 z-0 h-full w-full object-cover"
          style={{ opacity: mediaOpacity, filter: mediaFilter }}
          onError={() => setPosterFailed(true)}
        />
      )}

      {showMedia && (
        <div
          className="absolute inset-0 z-0"
          style={mediaOverlay !== undefined
            ? {
                background: isDarkMode
                  ? `rgba(0,0,0,${mediaOverlay})`
                  : `rgba(255,255,255,${mediaOverlay})`,
              }
            : {
                background: isDarkMode
                  ? 'linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.6) 100%)'
                  : 'linear-gradient(180deg, rgba(255,255,255,0.6) 0%, rgba(255,255,255,0.75) 100%)',
              }}
        />
      )}

      <LiveAnimations type={theme?.animationType} />
    </div>
  );
};

export default ChatBackground;
