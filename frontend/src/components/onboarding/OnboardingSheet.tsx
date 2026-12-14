import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useUserStore } from '../../store/userStore';
import { Home, Sun, Clapperboard, Bell, Search, Zap, ShieldCheck, Shield, Lock, KeyRound, Ban } from 'lucide-react';

interface OnboardingSheetProps {
  onGetStarted?: () => void;
  showDismiss?: boolean;
  onDismiss?: () => void;
}

// Demo media is served from the same R2 storage the app uploads to: real
// moments videos from the feed and real user avatars, so the preview shows the
// product's own media rather than stock imagery.
const R2_MEDIA = 'https://pub-c4e59fbe4541454193123e8ba0730243.r2.dev/media';
const MEDIA = {
  ringFaces: [
    `${R2_MEDIA}/avatar/3aad3d88-e5c9-4e7b-8ef8-3b0170545ba9.png`,
    `${R2_MEDIA}/avatar/23af6ab4-4344-431b-ab1b-e706d47dd73c.png`,
    `${R2_MEDIA}/avatar/9c2eda46-ac30-4bab-be86-0ea38c0e88da.png`,
    `${R2_MEDIA}/avatar/73fd4da8-cc44-4799-b739-4ce63cfc2ca3.jpg`,
  ],
  discoverFaces: [
    `${R2_MEDIA}/avatar/a843ccff-bf29-48fa-b4ad-1546c9c02a58.webp`,
    `${R2_MEDIA}/avatar/5942db05-3b03-4de9-9aa7-21bebfbe2bf9.webp`,
    `${R2_MEDIA}/avatar/3355bb9d-467e-46c4-8e31-dbfe59adfd8f.webp`,
    `${R2_MEDIA}/avatar/766ddd1c-2396-4f41-ba07-65276ac602a4.webp`,
  ],
  momentsVideo: `${R2_MEDIA}/reel/2026/11/47bbf55f-133a-4e77-8263-e9217dd2250b.mp4`,
  momentsVideoAlt: `${R2_MEDIA}/reel/2026/11/ceb31343-79b2-4bea-9d48-cf9f302a43a7.mp4`,
  dashboardImage: `${R2_MEDIA}/post/2026/11/3bebc207-c9b5-4e4f-bd23-7ebc7c5a71e6.jpg`,
  storyImage: `${R2_MEDIA}/story/2026/11/d44d50be-fac1-4912-a67a-e57e128c1809.jpg`,
};

export default function OnboardingSheet({
  onGetStarted,
  showDismiss = false,
  onDismiss,
}: OnboardingSheetProps) {
  const navigate = useNavigate();
  const isAuthenticated = useUserStore((s) => s.isAuthenticated);

  // 1. Sparks Counter
  const [sparksTarget, setSparksTarget] = useState<number>(284);
  const [sparks, setSparks] = useState<number>(0);
  const sparksRafRef = useRef<number | null>(null);

  // Eased rAF count-up: the number rolls to its target (mount: 0 → 284; each
  // spark sent rolls one more). prefers-reduced-motion snaps straight to it.
  const animateSparks = (to: number, duration = 900) => {
    if (sparksRafRef.current !== null) cancelAnimationFrame(sparksRafRef.current);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setSparks(to);
      return;
    }
    const from = sparks;
    const startedAt = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setSparks(Math.round(from + (to - from) * eased));
      if (t < 1) sparksRafRef.current = requestAnimationFrame(tick);
    };
    sparksRafRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    animateSparks(sparksTarget);
    return () => {
      if (sparksRafRef.current !== null) cancelAnimationFrame(sparksRafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Afterglow countdown timer
  const totalSeconds = 522; // 08:42
  const [timeLeft, setTimeLeft] = useState<number>(totalSeconds);

  // 3. Connect filter chips
  const [activeChip, setActiveChip] = useState<string>('all');

  // 4. Anonymous toggle switch
  const [isAnon, setIsAnon] = useState<boolean>(true);

  // 5. Simulated Live Chat Script
  const [messages, setMessages] = useState<Array<{ text: string; type: 'in' | 'out'; isTyping?: boolean }>>([]);
  const scriptIndexRef = useRef<number>(0);

  // 6. 3D Phone Tilt
  const stageRef = useRef<HTMLDivElement | null>(null);
  const phoneRef = useRef<HTMLDivElement | null>(null);

  // Handle phone 3D tilt
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!stageRef.current || !phoneRef.current) return;

    const rect = stageRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;

    phoneRef.current.style.transform = `rotateY(${x * 22}deg) rotateX(${-y * 16}deg)`;
  };

  const handlePointerLeave = () => {
    if (phoneRef.current) {
      phoneRef.current.style.transform = '';
    }
  };

  // Timer tick
  useEffect(() => {
    const timer = setInterval(() => {
      setTimeLeft((prev) => (prev <= 0 ? totalSeconds : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Time-of-day greeting for the phone mockup — no name on the demo device.
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;
  const timeFormatted = `${minutes < 10 ? '0' : ''}${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
  const strokeDashoffset = 364.4 * (1 - timeLeft / totalSeconds);

  // Simulated Chat Script Loop
  const chatScript = useRef<Array<{ type: 'in' | 'out'; text: string }>>([
    { type: 'in', text: 'hey' },
    { type: 'in', text: 'You coming to the event tonight?' },
    { type: 'out', text: 'definitely ✦' },
    { type: 'in', text: 'Save me a seat?' },
    { type: 'out', text: 'Already did. Front row.' },
  ]);

  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Every scheduled chained timer is tracked here so unmount can clear all of
    // them, not just the most recent one.
    const timers = new Set<ReturnType<typeof setTimeout>>();

    const schedule = (fn: () => void, ms: number) => {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
    };

    const stepChat = () => {
      const idx = scriptIndexRef.current;
      if (idx >= chatScript.current.length) {
        schedule(() => {
          setMessages([]);
          scriptIndexRef.current = 0;
          stepChat();
        }, 3200);
        return;
      }

      const nextMsg = chatScript.current[idx];
      // First show typing indicator
      setMessages((prev) => {
        const filtered = prev.filter((m) => !m.isTyping);
        return [...filtered, { text: '•••', type: nextMsg.type, isTyping: true }];
      });

      schedule(() => {
        setMessages((prev) => {
          const filtered = prev.filter((m) => !m.isTyping);
          const updated = [...filtered, { text: nextMsg.text, type: nextMsg.type }];
          return updated.slice(-6);
        });
        scriptIndexRef.current++;
        stepChat();
      }, reduceMotion ? 0 : 1300);
    };

    stepChat();

    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  const markOnboardingSeen = () => {
    try {
      localStorage.setItem('sparkle_onboarding_seen', '1');
    } catch { /* storage unavailable */ }
  };

  // Handle Get Started action
  const handleStart = () => {
    markOnboardingSeen();
    if (onGetStarted) {
      onGetStarted();
    } else if (isAuthenticated) {
      navigate('/dashboard');
    } else {
      navigate('/signup');
    }
  };

  const handleLogin = () => {
    markOnboardingSeen();
    navigate('/login');
  };

  // People data for connect section
  const people = [
    { name: 'Brian', sub: 'CS · Year 2 · 0.8 km', tags: ['CS', 'on'], grad: 'radial-gradient(circle at 35% 30%,#ff9ed2,#c80e72)', face: MEDIA.discoverFaces[0] },
    { name: 'Amina', sub: 'IT · Year 1 · 1.2 km', tags: ['IT', 'y1', 'on'], grad: 'radial-gradient(circle at 35% 30%,#ffc2e2,#ff1493)', face: MEDIA.discoverFaces[1] },
    { name: 'Kevin', sub: 'Law · Year 3 · 1.8 km', tags: ['LAW'], grad: 'radial-gradient(circle at 35% 30%,#ffd6e8,#9e0b5a)', face: MEDIA.discoverFaces[2] },
    { name: 'Wanjiru', sub: 'CS · Year 1 · 2.1 km', tags: ['CS', 'y1'], grad: 'radial-gradient(circle at 35% 30%,#ff80c4,#7a104a)', face: MEDIA.discoverFaces[3] },
  ];

  return (
    <div className="sparkle-onboarding-sheet-root text-[#fdf4f8] min-h-dvh bg-[#0e0a0d] relative overflow-x-clip selection:bg-[#ff1493] selection:text-white pt-safe pb-safe pl-safe pr-safe">
      <style>{`

        .sparkle-onboarding-sheet-root {
          --bg: #0e0a0d;
          --ink: #fdf4f8;
          --mut: #b9a4b0;
          --pink: #ff1493;
          --pur: #c80e72;
          --ind: #ff5ca8;
          --edge: rgba(255,255,255,.12);
          --ok: #00c9a7;
          font-family: "DM Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          line-height: 1.6;
        }

        .sparkle-heading {
          font-family: "Bricolage Grotesque", "DM Sans", sans-serif;
          letter-spacing: -0.02em;
          line-height: 1.04;
        }

        .orb {
          position: fixed;
          border-radius: 50%;
          filter: blur(110px);
          opacity: .22;
          z-index: 0;
          pointer-events: none;
          animation: driftOrb 24s ease-in-out infinite alternate;
        }
        .o1 { width: 460px; height: 460px; background: #ff1493; top: -160px; left: -120px; }
        .o2 { width: 420px; height: 420px; background: #c80e72; right: -160px; top: 35vh; animation-delay: -8s; }
        .o3 { width: 360px; height: 360px; background: #ff5ca8; left: 25vw; bottom: -200px; animation-delay: -14s; }

        .glass-sheet {
          background: rgba(24, 18, 23, 0.82);
          backdrop-filter: blur(20px) saturate(140%);
          -webkit-backdrop-filter: blur(20px) saturate(140%);
          border: 1px solid rgba(255, 20, 147, 0.16);
          border-radius: 24px;
          box-shadow: 0 20px 45px -20px rgba(0,0,0,0.8);
        }

        .sparkle-btn {
          font-family: "DM Sans", sans-serif;
          font-weight: 700;
          font-size: 15px;
          color: #fff;
          border: 0;
          border-radius: 999px;
          padding: 13px 24px;
          cursor: pointer;
          background: linear-gradient(180deg, #ff6aa9, #ff2d87 45%, #c80e72);
          box-shadow: inset 0 1px 0 rgba(255,255,255,.65), inset 0 -3px 6px rgba(120,0,50,.5), 0 10px 24px -6px rgba(255,45,135,.7), 0 2px 0 #9b0a4d;
          transition: transform .12s, box-shadow .12s;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          text-decoration: none;
        }
        .sparkle-btn:active {
          transform: translateY(2px);
          box-shadow: inset 0 3px 8px rgba(80,0,35,.7), 0 4px 10px -4px rgba(255,45,135,.6), 0 0 0 #9b0a4d;
        }

        .sparkle-btn-ghost {
          font-family: "DM Sans", sans-serif;
          font-weight: 700;
          font-size: 15px;
          color: #fff;
          border-radius: 999px;
          padding: 13px 24px;
          cursor: pointer;
          background: linear-gradient(180deg, rgba(255,255,255,.18), rgba(255,255,255,.05));
          box-shadow: inset 0 1px 0 rgba(255,255,255,.4), 0 8px 20px -8px #000;
          border: 1px solid rgba(255,255,255,.16);
          transition: transform .12s, box-shadow .12s;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          text-decoration: none;
        }
        .sparkle-btn-ghost:active {
          transform: translateY(2px);
        }

        .phone-mockup {
          width: 290px;
          aspect-ratio: 9/19;
          border-radius: 46px;
          padding: 11px;
          position: relative;
          transform-style: preserve-3d;
          transition: transform .15s ease-out;
          background: linear-gradient(145deg, #47323d, #17111a 40%, #372a39);
          box-shadow: inset 0 0 0 2px #7a5a6c, inset 0 0 12px #000, 0 50px 80px -30px #000, 0 0 90px -20px rgba(255,45,135,.5);
          animation: riseMockup 1.1s cubic-bezier(.2,.8,.2,1) both;
        }
        .phone-mockup::before, .phone-mockup::after {
          content: "";
          position: absolute;
          width: 4px;
          border-radius: 3px;
          background: linear-gradient(90deg, #352430, #7a5a6c);
          left: -4px;
        }
        .phone-mockup::before { top: 110px; height: 44px; }
        .phone-mockup::after { top: 170px; height: 70px; }

        .phone-screen {
          height: 100%;
          border-radius: 36px;
          overflow: hidden;
          position: relative;
          padding: 38px 14px 12px;
          display: flex;
          flex-direction: column;
          gap: 12px;
          background: radial-gradient(120% 70% at 20% 0%, #59123f, #1c0d18 60%, #120a12);
        }
        .phone-screen::before {
          content: "";
          position: absolute;
          top: 10px;
          left: 50%;
          transform: translateX(-50%);
          width: 82px;
          height: 22px;
          border-radius: 99px;
          background: #05030a;
          box-shadow: inset 0 -1px 2px #333;
        }
        .phone-screen::after {
          content: "";
          position: absolute;
          inset: 0;
          background: linear-gradient(115deg, rgba(255,255,255,.16), transparent 35%);
          pointer-events: none;
          border-radius: inherit;
        }

        .avatar-ring {
          width: 42px;
          height: 42px;
          border-radius: 50%;
          padding: 2.5px;
          background: conic-gradient(#ff2d87, #ff6aa9, #ff2d87);
        }
        .avatar-ring i {
          display: block;
          width: 100%;
          height: 100%;
          border-radius: 50%;
          background: #1c0d18;
          border: 2px solid #1c0d18;
          background-image: radial-gradient(circle at 35% 30%, #ff9dc6, #c80e72);
        }

        .float-badge {
          position: absolute;
          padding: 12px 16px;
          border-radius: 20px;
          font-size: 13px;
          animation: riseMockup 1.3s .5s cubic-bezier(.2,.8,.2,1) both, bobBadge 6s 1.8s ease-in-out infinite;
          z-index: 2;
        }
        .float-f1 { left: -4%; top: 31%; }
        .float-f2 { right: -2%; bottom: 20%; animation-delay: .8s, 2s; }

        .flow-path {
          fill: none;
          stroke: #ff2d87;
          stroke-width: 2;
          stroke-dasharray: 6 8;
          animation: dashFlow 1.4s linear infinite;
        }

        .live-dot {
          width: 10px;
          height: 10px;
          border-radius: 50%;
          background: #00c9a7;
          box-shadow: 0 0 12px #00c9a7;
          animation: pulseLive 2s infinite;
        }

        .chat-bubble {
          max-width: 80%;
          padding: 10px 16px;
          border-radius: 20px;
          font-size: 15px;
          animation: popBubble .35s cubic-bezier(.3,1.4,.5,1) both;
        }
        
      `}</style>

      {/* Glowing Ambient Background Orbs */}
      <div className="orb o1" />
      <div className="orb o2" />
      <div className="orb o3" />

      {/* Top Floating Glass Navigation */}
      <div className="sticky top-[max(0.75rem,var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] z-40 px-3 sm:px-4 my-2">
      <nav
        className="glass-sheet mx-auto max-w-[780px] w-full flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 sm:px-5 py-2.5 shadow-2xl"
        aria-label="Onboarding sheet navigation"
      >
        <div className="flex items-center gap-2 min-w-0">
          <b className="sparkle-heading text-base sm:text-lg font-black tracking-tight text-white shrink-0">
            Sparkle
          </b>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5 sm:gap-x-3 min-w-0">
          <a
            href="#universe"
            className="text-[#b9a8cc] hover:text-white text-sm font-medium transition-colors inline-block whitespace-nowrap"
          >
            Universe
          </a>
          <a
            href="#connect"
            className="text-[#b9a8cc] hover:text-white text-sm font-medium transition-colors inline-block whitespace-nowrap"
          >
            Connect
          </a>
          <a
            href="#anon"
            className="text-[#b9a8cc] hover:text-white text-sm font-medium transition-colors inline-block whitespace-nowrap"
          >
            Anonymous
          </a>
          <a
            href="#safety"
            className="text-[#b9a8cc] hover:text-white text-sm font-medium transition-colors inline-block whitespace-nowrap"
          >
            Safety
          </a>

          {!isAuthenticated && !onGetStarted && (
            <button
              onClick={handleLogin}
              className="h-8 px-3.5 rounded-full border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-xs font-semibold transition-all active:scale-95 whitespace-nowrap"
            >
              Log in
            </button>
          )}
          <button
            onClick={handleStart}
            className="h-10 px-5 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-white text-xs sm:text-sm font-bold shadow-lg shadow-[#ff1493]/30 transition-all active:scale-95 whitespace-nowrap"
          >
            Get started
          </button>

          {showDismiss && onDismiss && (
            <button
              onClick={onDismiss}
              className="text-[#b9a8cc] hover:text-white p-2 rounded-full hover:bg-white/10 transition-colors ml-1"
              title="Close sheet"
              aria-label="Close"
            >
              ✕
            </button>
          )}
        </div>
      </nav>
      </div>

      {/* Main Container */}
      <main className="max-w-[1140px] mx-auto px-5 sm:px-6 relative z-10 pb-24">
        {/* HERO SECTION */}
        <section className="grid grid-cols-1 lg:grid-cols-[1.1fr_.9fr] gap-8 lg:gap-12 items-center pt-8 md:pt-14 pb-12">
          <div className="flex flex-col gap-6">
            <h1 className="sparkle-heading text-4xl sm:text-5xl md:text-6xl font-extrabold tracking-tight text-white leading-[1.04]">
              Presence over performance.
              <span className="block text-[#ff2d87]">
                Connection over clout.
              </span>
            </h1>

            <p className="text-base sm:text-lg text-[#b9a8cc] max-w-[58ch] leading-relaxed">
              Sparkle is a social app built around your campus: the people near you, what's happening today, and what you want to share, without a follower count in sight.
            </p>

            <div className="flex flex-wrap gap-2.5">
              <span className="text-xs font-bold py-1.5 px-3.5 rounded-full border border-white/15 bg-white/10 text-white backdrop-blur shadow-sm flex items-center gap-1.5">
                <i className="not-italic text-[#ff2d87]">✦</i> Campus first
              </span>
              <span className="text-xs font-bold py-1.5 px-3.5 rounded-full border border-white/15 bg-white/10 text-white backdrop-blur shadow-sm flex items-center gap-1.5">
                <i className="not-italic text-[#ff2d87]">◉</i> Privacy first
              </span>
              <span className="text-xs font-bold py-1.5 px-3.5 rounded-full border border-white/15 bg-white/10 text-white backdrop-blur shadow-sm flex items-center gap-1.5">
                <i className="not-italic text-[#ff2d87] flex items-center"><Zap size={14} strokeWidth={2.5} /></i> Real time
              </span>
              <span className="text-xs font-bold py-1.5 px-3.5 rounded-full border border-white/15 bg-white/10 text-white backdrop-blur shadow-sm flex items-center gap-1.5">
                <i className="not-italic text-[#ff2d87]">◈</i> Community
              </span>
            </div>

            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 pt-2 animate-cta-rise motion-reduce:animate-none">
              <button
                onClick={handleStart}
                className="group h-12 px-7 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-white font-bold text-base shadow-xl shadow-[#ff1493]/35 hover:ring-4 hover:ring-[#ff2d87]/30 hover:shadow-[0_0_30px_6px_rgba(255,20,147,0.55)] flex items-center justify-center gap-2 transition-all hover:-translate-y-0.5 active:scale-95"
              >
                <span>{isAuthenticated ? 'Start Campus Setup' : 'Get Started'}</span>
                <span className="text-lg leading-none transition-transform duration-300 group-hover:translate-x-1">→</span>
              </button>
              {!isAuthenticated && !onGetStarted && (
                <button
                  onClick={handleLogin}
                  className="h-12 px-6 rounded-full bg-[#ff1493]/10 hover:bg-[#ff1493]/20 border border-[#ff2d87]/40 text-[#ff85c8] font-semibold text-sm flex items-center justify-center transition-all hover:-translate-y-0.5 active:scale-95"
                >
                  Log in
                </button>
              )}
              <a
                href="#universe"
                className="h-12 px-3 inline-flex items-center justify-center text-xs font-medium text-zinc-400 hover:text-white underline-offset-4 hover:underline transition-colors"
              >
                Explore Sparkle ↓
              </a>
            </div>
          </div>

          {/* Interactive 3D Phone Stage */}
          <div
            ref={stageRef}
            onPointerMove={handlePointerMove}
            onPointerLeave={handlePointerLeave}
            className="perspective-[1200px] grid place-items-center min-h-[580px] sm:min-h-[620px] relative mt-6 lg:mt-0 w-full max-w-[620px] mx-auto"
          >
            {/* Floating Glass Pill 1 */}
            <div className="float-badge float-f1 glass-sheet">
              <b className="sparkle-heading block text-sm font-extrabold text-white">
                Amina posted a Moment
              </b>
              <span className="text-xs text-[#b9a8cc]">Karatina University</span>
            </div>

            {/* 3D Phone Shell */}
            <div ref={phoneRef} className="phone-mockup">
              <div className="phone-screen">
                <div className="flex items-center justify-between text-white">
                  <span className="sparkle-heading font-extrabold text-lg text-white">
                    {greeting}
                  </span>
                  <span className="text-sm flex items-center"><Bell size={14} /></span>
                </div>

                {/* Story rings — real avatars from media storage */}
                <div className="flex gap-2.5 my-1">
                  {MEDIA.ringFaces.map((face) => (
                    <div className="avatar-ring" key={face}>
                      <i className="overflow-hidden">
                        <img
                          src={face}
                          alt=""
                          loading="lazy"
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = '/uploads/avatars/no-profile.png';
                          }}
                        />
                      </i>
                    </div>
                  ))}
                </div>

                {/* Campus Pulse Mini Card */}
                <div className="glass-sheet p-3.5 rounded-[20px] text-xs">
                  <b className="sparkle-heading block text-sm font-extrabold text-white">
                    Campus pulse
                  </b>
                  <span className="text-[#b9a8cc]">{sparks} sparks · 31 online</span>
                </div>

                {/* Video Stage — a real moments clip from media storage */}
                <video
                  src={MEDIA.momentsVideo}
                  className="flex-1 w-full min-h-0 rounded-[20px] object-cover shadow-inner"
                  muted
                  loop
                  autoPlay
                  playsInline
                  preload="metadata"
                />

                {/* Bottom App Tabs */}
                <div className="flex justify-around pt-2.5 pb-1 text-[11px] text-[#b9a8cc] border-t border-white/10 font-medium">
                  <span className="text-white font-bold">Home</span>
                  <span>Connect</span>
                  <span>Spark</span>
                  <span>Chats</span>
                  <span>Me</span>
                </div>
              </div>
            </div>

            {/* Floating Glass Pill 2 */}
            <div className="float-badge float-f2 glass-sheet">
              <b className="sparkle-heading block text-sm font-extrabold text-white">
                Afterglow ends in {timeFormatted}
              </b>
              <span className="text-xs text-[#b9a8cc]">Share, glow, disappear</span>
            </div>
          </div>
        </section>

        {/* SECTION 1: UNIVERSE */}
        <section id="universe" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-white">
              Three places to spend an evening
            </h2>
            <p className="text-base text-[#b9a8cc] max-w-[62ch]">
              Home shows your campus today. Afterglow is for stories that fade. Moments is short video without a scoreboard. Try the controls.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Card 1: Home — feed photo fills the card, text on a blurred glass strip */}
            <article className="glass-sheet overflow-hidden flex flex-col">
              <div className="relative flex-1 min-h-[260px]">
                <img
                  src={MEDIA.dashboardImage}
                  alt=""
                  loading="lazy"
                  className="absolute inset-0 w-full h-full object-cover"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/uploads/avatars/no-profile.png';
                  }}
                />
                <div className="absolute inset-x-0 bottom-0 p-4 flex flex-col gap-1.5 bg-gradient-to-t from-black/85 via-black/55 to-transparent backdrop-blur-[6px]">
                  <div className="flex items-center gap-2">
                    <span className="w-8 h-8 rounded-xl grid place-items-center bg-gradient-to-br from-[#ff6aa9] to-[#c80e72] text-white shadow-md shadow-[#ff2d87]/30">
                      <Home size={16} />
                    </span>
                    <h3 className="sparkle-heading text-base font-bold text-white">Home</h3>
                  </div>
                  <p className="text-xs text-white/80 leading-relaxed">
                    Your campus, your people, your pulse. Tap the button to send a spark.
                  </p>
                  <div className="flex items-center gap-3.5 pt-1">
                    <button
                      onClick={() => {
                        const next = sparksTarget + 1;
                        setSparksTarget(next);
                        animateSparks(next, 260);
                      }}
                      className="sparkle-btn text-xs !py-2.5 !px-4"
                    >
                      ✦ Send a spark
                    </button>
                    <output className="sparkle-heading text-2xl font-extrabold text-white tabular-nums">
                      {sparks}
                    </output>
                  </div>
                </div>
              </div>
            </article>

            {/* Card 2: Afterglow — story photo fills the card, ring on a soft scrim */}
            <article className="glass-sheet overflow-hidden flex flex-col">
              <div className="relative flex-1 min-h-[260px]">
                <img
                  src={MEDIA.storyImage}
                  alt=""
                  loading="lazy"
                  className="absolute inset-0 w-full h-full object-cover"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/uploads/avatars/no-profile.png';
                  }}
                />
                <div className="absolute inset-0 grid place-items-center pb-24">
                  <div className="rounded-full bg-black/30 backdrop-blur-[2px]">
                    <div className="relative w-[132px] h-[132px] flex items-center justify-center">
                      <svg width="132" height="132" viewBox="0 0 132 132" className="-rotate-90">
                        <circle
                          cx="66"
                          cy="66"
                          r="58"
                          fill="none"
                          stroke="rgba(255,255,255,.1)"
                          strokeWidth="10"
                        />
                        <circle
                          cx="66"
                          cy="66"
                          r="58"
                          fill="none"
                          stroke="url(#gradientStroke)"
                          strokeWidth="10"
                          strokeLinecap="round"
                          strokeDasharray="364.4"
                          strokeDashoffset={strokeDashoffset}
                        />
                        <defs>
                          <linearGradient id="gradientStroke">
                            <stop offset="0%" stopColor="#ff2d87" />
                            <stop offset="100%" stopColor="#ff6aa9" />
                          </linearGradient>
                        </defs>
                      </svg>
                      <div className="sparkle-heading absolute inset-0 grid place-items-center text-2xl font-black text-white tabular-nums">
                        {timeFormatted}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="absolute inset-x-0 bottom-0 p-4 flex flex-col gap-1.5 bg-gradient-to-t from-black/85 via-black/55 to-transparent backdrop-blur-[6px]">
                  <div className="flex items-center gap-2">
                    <span className="w-8 h-8 rounded-xl grid place-items-center bg-gradient-to-br from-[#ff6aa9] to-[#c80e72] text-white shadow-md shadow-[#ff2d87]/30">
                      <Sun size={16} />
                    </span>
                    <h3 className="sparkle-heading text-base font-bold text-white">Afterglow</h3>
                  </div>
                  <p className="text-xs text-white/80 leading-relaxed">
                    Stories without the pressure. Everything fades when the ring runs out.
                  </p>
                </div>
              </div>
            </article>

{/* Card 3: Moments — video fills the card, text sits on a blurred glass strip */}
            <article className="glass-sheet overflow-hidden flex flex-col">
              <div className="relative flex-1 min-h-[260px]">
                <video
                  src={MEDIA.momentsVideoAlt}
                  className="absolute inset-0 w-full h-full object-cover"
                  muted
                  loop
                  autoPlay
                  playsInline
                  preload="metadata"
                />
                <div className="absolute inset-x-0 bottom-0 p-4 flex flex-col gap-1.5 bg-gradient-to-t from-black/85 via-black/55 to-transparent backdrop-blur-[6px]">
                  <div className="flex items-center gap-2">
                    <span className="w-8 h-8 rounded-xl grid place-items-center bg-gradient-to-br from-[#ff6aa9] to-[#c80e72] text-white shadow-md shadow-[#ff2d87]/30">
                      <Clapperboard size={16} />
                    </span>
                    <h3 className="sparkle-heading text-base font-bold text-white">Moments</h3>
                  </div>
                  <p className="text-xs text-white/80 leading-relaxed">
                    Short video from campus life. Swipe to the next one; nobody sees a like count.
                  </p>
                </div>
              </div>
            </article>
          </div>
        </section>

        {/* SECTION 2: CONNECT */}
        <section id="connect" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-white">
              Discover people, not followers
            </h2>
            <p className="text-base text-[#b9a8cc] max-w-[62ch]">
              Sparkle treats closeness as more meaningful than popularity. Filter the people near you.
            </p>
          </div>

          <div className="glass-sheet p-6 sm:p-8 flex flex-col gap-6">
            <div className="py-3.5 px-5 rounded-2xl bg-black/35 shadow-inner border border-white/10 text-sm text-[#b9a8cc] flex items-center gap-2">
              <span className="flex items-center"><Search size={16} /></span> Search your campus
            </div>

            {/* Filter Chips */}
            <div className="flex gap-2.5 flex-wrap">
              {[
                { key: 'all', label: 'Campus' },
                { key: 'CS', label: 'Course: CS' },
                { key: 'y1', label: 'Year 1' },
                { key: 'on', label: 'Active now' },
              ].map((chip) => {
                const isSelected = activeChip === chip.key;
                return (
                  <button
                    key={chip.key}
                    onClick={() => setActiveChip(chip.key)}
                    className={`font-medium text-sm px-4 py-2 rounded-full border transition-all ${
                      isSelected
                        ? 'bg-gradient-to-r from-[#ff6aa9] to-[#c80e72] text-white border-transparent shadow-md shadow-[#ff2d87]/40'
                        : 'bg-white/10 hover:bg-white/15 text-[#f6eefc] border-white/15'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            {/* People Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 sm:gap-4">
              {people.map((person, idx) => {
                const isMatch = activeChip === 'all' || person.tags.includes(activeChip);
                return (
                  <div
                    key={idx}
                    className={`glass-sheet p-5 text-center rounded-[22px] transition-all duration-300 ${
                      isMatch ? 'opacity-100 scale-100' : 'opacity-25 scale-95 pointer-events-none'
                    }`}
                  >
                    <div
                      className="w-14 h-14 rounded-full mx-auto mb-2.5 shadow-md shadow-black/40 overflow-hidden"
                      style={{ background: person.grad }}
                    >
                      <img
                        src={person.face}
                        alt={person.name}
                        loading="lazy"
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          (e.target as HTMLImageElement).src = '/uploads/avatars/no-profile.png';
                        }}
                      />
                    </div>
                    <b className="sparkle-heading block text-base font-bold text-white">
                      {person.name}
                    </b>
                    <small className="text-xs text-[#b9a8cc]">{person.sub}</small>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 3: ANONYMOUS & CHAT */}
        <section id="anon" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-white">
              Say it without your name on it
            </h2>
            <p className="text-base text-[#b9a8cc] max-w-[62ch]">
              Anonymous does not mean unmoderated. Confessions stay inside your campus and every post can be reported and reviewed.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            {/* Confession Box */}
            <div className="glass-sheet p-7 sm:p-8 flex flex-col justify-between gap-6">
              <div className="flex items-center gap-4 font-bold text-sm">
                <button
                  type="button"
                  role="switch"
                  aria-checked={isAnon}
                  onClick={() => setIsAnon(!isAnon)}
                  className={`w-[74px] h-[40px] rounded-full p-1 cursor-pointer relative transition-colors border-0 ${
                    isAnon ? 'bg-gradient-to-r from-[#ff6aa9] to-[#ff2d87]' : 'bg-[#1b1228]'
                  }`}
                >
                  <span
                    className={`block w-8 h-8 rounded-full bg-gradient-to-b from-white to-[#e6d3de] shadow-md transition-transform duration-300 ${
                      isAnon ? 'translate-x-[34px]' : 'translate-x-0'
                    }`}
                  />
                </button>
                <span className="text-white">
                  {isAnon ? 'Anonymous mode on' : 'Anonymous mode off'}
                </span>
              </div>

              <blockquote className="sparkle-heading text-xl sm:text-2xl font-medium leading-relaxed text-white/95 my-2">
                “I accidentally attended the wrong lecture for 40 minutes…”
              </blockquote>

              <div className="flex items-center justify-between border-t border-white/10 pt-4">
                <span
                  className={`text-sm text-[#b9a8cc] transition-all duration-300 ${
                    isAnon ? 'blur-sm select-none opacity-40' : 'blur-0 opacity-100'
                  }`}
                >
                  Posted by Brian
                </span>
                <b className="sparkle-heading font-extrabold text-white text-sm">✦ 842 sparks</b>
              </div>

<div className="inline-flex items-center gap-2 text-xs font-semibold text-[#00c9a7] bg-[#00c9a7]/10 px-3 py-1.5 rounded-full border border-[#00c9a7]/20 w-fit">
              <ShieldCheck size={14} /> Abuse detection · Blocking · Reporting · Moderation
            </div>
            </div>

            {/* Simulated Live Chat */}
            <div className="glass-sheet p-5 sm:p-6 h-[390px] flex flex-col">
              <header className="flex items-center gap-3 pb-3 border-b border-white/10">
                <div className="live-dot" />
                <div>
                  <b className="sparkle-heading block text-sm font-extrabold text-white leading-tight">
                    Amina
                  </b>
                  <small className="text-xs text-[#b9a8cc]">online</small>
                </div>
              </header>

              <div className="flex-1 overflow-hidden flex flex-col justify-end gap-2.5 py-4">
                {messages.map((m, i) => (
                  <div
                    key={i}
                    className={`chat-bubble ${
                      m.type === 'in'
                        ? 'bg-white/10 text-white rounded-bl-md self-start border border-white/10 shadow-sm'
                        : 'bg-gradient-to-r from-[#ff6aa9] to-[#c80e72] text-white rounded-br-md self-end shadow-md shadow-[#ff2d87]/30'
                    } ${m.isTyping ? 'tracking-widest text-[#b9a8cc]' : ''}`}
                  >
                    {m.text}
                  </div>
                ))}
              </div>

              <div className="py-2.5 px-4 rounded-full bg-black/35 text-xs text-[#b9a8cc] border border-white/10">
                ＋ Type a message…
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4: SAFETY */}
        <section id="safety" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-white">
              Built around trust
            </h2>
            <p className="text-base text-[#b9a8cc] max-w-[62ch]">
              Moderation, privacy and security run through the whole app instead of sitting in a settings page.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="glass-sheet p-6">
              <h3 className="sparkle-heading text-lg font-bold text-white mb-2 flex items-center gap-2"><Shield size={18} /> Moderation</h3>
              <p className="text-sm text-[#b9a8cc]">
                Content review, anonymous confession review, and community moderation for groups.
              </p>
            </div>
            <div className="glass-sheet p-6">
              <h3 className="sparkle-heading text-lg font-bold text-white mb-2 flex items-center gap-2"><Lock size={18} /> Privacy</h3>
              <p className="text-sm text-[#b9a8cc]">
                Blocking, visibility controls, and campus-scoped identity.
              </p>
            </div>
            <div className="glass-sheet p-6">
              <h3 className="sparkle-heading text-lg font-bold text-white mb-2 flex items-center gap-2"><KeyRound size={18} /> Security</h3>
              <p className="text-sm text-[#b9a8cc]">
                JWT sessions, hashed passwords, one-time codes and two-factor sign-in.
              </p>
            </div>
            <div className="glass-sheet p-6">
              <h3 className="sparkle-heading text-lg font-bold text-white mb-2 flex items-center gap-2"><Ban size={18} /> Enforcement</h3>
              <p className="text-sm text-[#b9a8cc]">
                Ban, mute and reach control, plus verification and campus administration.
              </p>
            </div>
          </div>
        </section>

        {/* SECTION 6: ROADMAP */}
        <section id="roadmap" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-white">
              From one campus to many communities
            </h2>
            <p className="text-base text-[#b9a8cc] max-w-[62ch]">
              The long-term idea is bigger than a feed: shared infrastructure for real-world communities.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="glass-sheet p-7">
              <h3 className="sparkle-heading text-xl font-bold text-white mb-4">Live today</h3>
              <ul className="space-y-3">
                {[
                  'Authentication and profiles',
                  'Home feed and messaging',
                  'Moments and Afterglow',
                  'Connect, anonymous mode, confessions',
                  'Notifications and security',
                  'Mobile app',
                ].map((item, i) => (
                  <li key={i} className="flex items-center gap-3 text-sm text-[#f6eefc]">
                    <span className="w-5 h-5 rounded-md flex-none bg-gradient-to-b from-[#3ee6c4] to-[#00c9a7] shadow-sm shadow-[#00c9a7]/40 flex items-center justify-center text-[10px] text-[#18181b] dark:text-white font-bold">
                      ✓
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <div className="glass-sheet p-7">
              <h3 className="sparkle-heading text-xl font-bold text-white mb-4">Growing</h3>
              <ul className="space-y-3">
                {[
                  'Advanced campus discovery',
                  'Communities and campus events',
                  'Sparkle Pay and marketplace',
                  'Creator ecosystem',
                  'Sparkle connectivity',
                ].map((item, i) => (
                  <li key={i} className="flex items-center gap-3 text-sm text-[#f6eefc]">
                    <span className="w-5 h-5 rounded-md flex-none bg-gradient-to-b from-[#ff6aa9] to-[#c80e72] shadow-sm shadow-[#ff2d87]/40 flex items-center justify-center text-[10px] text-white font-bold">
                      ✦
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* FOOTER */}
        <footer className="pt-24 text-center flex flex-col items-center gap-6">
          <h2 className="sparkle-heading text-3xl sm:text-4xl font-extrabold text-white">
            Who's around you?
          </h2>
          <p className="text-base text-[#b9a8cc] max-w-[50ch]">
            A social network that doesn't ask how popular you are. Presence, privacy, connection, community.
          </p>
          <div className="flex flex-col sm:flex-row flex-wrap items-center justify-center gap-3 w-full max-w-md sm:max-w-none animate-cta-rise motion-reduce:animate-none">
            <button
              onClick={handleStart}
className="w-full sm:w-auto group h-12 px-7 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-white font-bold text-base shadow-xl shadow-[#ff1493]/35 hover:ring-4 hover:ring-[#ff2d87]/30 hover:shadow-[0_0_30px_6px_rgba(255,20,147,0.55)] flex items-center justify-center gap-2 transition-all hover:-translate-y-0.5 active:scale-95"
              >
              Get Started
            </button>
            {!isAuthenticated && !onGetStarted && (
              <button
                onClick={handleLogin}
                className="h-12 px-6 rounded-full bg-[#ff1493]/10 hover:bg-[#ff1493]/20 border border-[#ff2d87]/40 text-[#ff85c8] font-semibold text-sm flex items-center justify-center transition-all hover:-translate-y-0.5 active:scale-95"
              >
                Log in
              </button>
            )}
          </div>
          <small className="text-xs text-[#b9a8cc]/80 mt-4">
            © Sparkle · Campus-first social technology
          </small>
        </footer>
      </main>

      {/* Floating back-to-top */}
      <button
        onClick={() =>
          window.scrollTo({
            top: 0,
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
          })
        }
        aria-label="Back to top"
        className="fixed bottom-6 right-6 z-40 h-11 px-4 rounded-full glass-sheet text-xs font-semibold text-[#b9a8cc] hover:text-white flex items-center gap-1.5 transition-colors"
      >
        Back to top <span aria-hidden="true">↑</span>
      </button>
    </div>
  );
}
