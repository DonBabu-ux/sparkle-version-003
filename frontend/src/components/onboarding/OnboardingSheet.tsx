import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useUserStore } from '../../store/userStore';

interface OnboardingSheetProps {
  onGetStarted?: () => void;
  showDismiss?: boolean;
  onDismiss?: () => void;
}

export default function OnboardingSheet({
  onGetStarted,
  showDismiss = false,
  onDismiss,
}: OnboardingSheetProps) {
  const navigate = useNavigate();
  const isAuthenticated = useUserStore((s) => s.isAuthenticated);

  // 1. Sparks Counter
  const [sparks, setSparks] = useState<number>(284);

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
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;
  const timeFormatted = `${minutes < 10 ? '0' : ''}${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
  const strokeDashoffset = 364.4 * (1 - timeLeft / totalSeconds);

  // Simulated Chat Script Loop
  const chatScript = useRef<Array<{ type: 'in' | 'out'; text: string }>>([
    { type: 'in', text: 'hey 👋' },
    { type: 'in', text: 'You coming to the event tonight?' },
    { type: 'out', text: 'definitely ✦' },
    { type: 'in', text: 'Save me a seat?' },
    { type: 'out', text: 'Already did. Front row.' },
  ]);

  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const stepChat = () => {
      const idx = scriptIndexRef.current;
      if (idx >= chatScript.current.length) {
        timeoutRef.current = setTimeout(() => {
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

      timeoutRef.current = setTimeout(() => {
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
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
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
    { name: 'Brian', sub: 'CS · Year 2 · 0.8 km', tags: ['CS', 'on'], grad: 'radial-gradient(circle at 35% 30%,#ff9ed2,#c80e72)' },
    { name: 'Amina', sub: 'IT · Year 1 · 1.2 km', tags: ['IT', 'y1', 'on'], grad: 'radial-gradient(circle at 35% 30%,#ffc2e2,#ff1493)' },
    { name: 'Kevin', sub: 'Law · Year 3 · 1.8 km', tags: ['LAW'], grad: 'radial-gradient(circle at 35% 30%,#ffd6e8,#9e0b5a)' },
    { name: 'Wanjiru', sub: 'CS · Year 1 · 2.1 km', tags: ['CS', 'y1'], grad: 'radial-gradient(circle at 35% 30%,#ff80c4,#7a104a)' },
  ];

  return (
    <div className="sparkle-onboarding-sheet-root text-[#18181b] dark:text-[#fdf4f8] min-h-dvh bg-[#fdf8fa] dark:bg-[#0e0a0d] relative overflow-x-hidden selection:bg-[#ff1493] selection:text-white pt-safe pb-safe pl-safe pr-safe">
      <style>{`

        .sparkle-onboarding-sheet-root {
          --bg: #fdf8fa;
          --ink: #18181b;
          --mut: #52525b;
          --pink: #ff1493;
          --pur: #c80e72;
          --ind: #ff5ca8;
          --edge: rgba(255,20,147,.16);
          --ok: #16a34a;
          font-family: "DM Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          line-height: 1.6;
        }
        .dark .sparkle-onboarding-sheet-root {
          --bg: #0e0a0d;
          --ink: #fdf4f8;
          --mut: #b9a4b0;
          --edge: rgba(255,255,255,.12);
          --ok: #22c55e;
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
          opacity: .14;
          z-index: 0;
          pointer-events: none;
          animation: driftOrb 24s ease-in-out infinite alternate;
        }
        .dark .orb { opacity: .22; }
        .o1 { width: 460px; height: 460px; background: #ff1493; top: -160px; left: -120px; }
        .o2 { width: 420px; height: 420px; background: #ff85c8; right: -160px; top: 35vh; animation-delay: -8s; }
        .o3 { width: 360px; height: 360px; background: #ffc2e2; left: 25vw; bottom: -200px; animation-delay: -14s; }

        .glass-sheet {
          background: rgba(255, 255, 255, 0.88);
          backdrop-filter: blur(20px) saturate(140%);
          -webkit-backdrop-filter: blur(20px) saturate(140%);
          border: 1px solid rgba(255, 20, 147, 0.16);
          border-radius: 24px;
          box-shadow: 0 18px 40px -22px rgba(255, 20, 147, 0.18), 0 8px 24px -12px rgba(15, 23, 42, 0.08);
        }
        .dark .glass-sheet {
          background: rgba(24, 18, 23, 0.84);
          border: 1px solid rgba(255, 20, 147, 0.2);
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
          background: linear-gradient(180deg, #ff6aa9, #ff2d87 45%, #d4106a);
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
          background: linear-gradient(145deg, #4a3d5c, #15101d 40%, #3a2f49);
          box-shadow: inset 0 0 0 2px #6a5b7e, inset 0 0 12px #000, 0 50px 80px -30px #000, 0 0 90px -20px rgba(255,45,135,.5);
          animation: riseMockup 1.1s cubic-bezier(.2,.8,.2,1) both;
        }
        .phone-mockup::before, .phone-mockup::after {
          content: "";
          position: absolute;
          width: 4px;
          border-radius: 3px;
          background: linear-gradient(90deg, #2a2236, #6a5b7e);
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
          background: radial-gradient(120% 70% at 20% 0%, #4b1858, #1a0b27 60%, #0f0818);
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
          background: conic-gradient(#ff2d87, #6d5dfc, #ff2d87);
          animation: spinRing 6s linear infinite;
        }
        .avatar-ring i {
          display: block;
          width: 100%;
          height: 100%;
          border-radius: 50%;
          background: #1a0b27;
          border: 2px solid #1a0b27;
          background-image: radial-gradient(circle at 35% 30%, #ff9dc6, #8134af);
        }

        .float-badge {
          position: absolute;
          padding: 12px 16px;
          border-radius: 20px;
          font-size: 13px;
          animation: riseMockup 1.3s .5s cubic-bezier(.2,.8,.2,1) both, bobBadge 6s 1.8s ease-in-out infinite;
          z-index: 2;
        }
        .float-f1 { left: -4%; top: 22%; }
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
          background: #46e6a0;
          box-shadow: 0 0 12px #46e6a0;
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
        className="glass-sheet mx-auto max-w-[680px] w-full flex items-center justify-between gap-2 px-3.5 sm:px-4 py-2 shadow-2xl"
        aria-label="Onboarding sheet navigation"
      >
        <div className="flex items-center gap-2 min-w-0">
          <b className="sparkle-heading text-base sm:text-lg font-black tracking-tight text-[#18181b] dark:text-white flex items-center gap-1.5 shrink-0">
            <span className="text-[#ff1493]">✦</span> Sparkle
          </b>
          <span className="text-[11px] font-bold uppercase tracking-wider bg-[#ff1493]/10 text-[#c80e72] dark:bg-white/10 dark:text-[#b9a4b0] px-2 py-0.5 rounded-full ml-1 border border-[#ff1493]/20 dark:border-white/10 hidden sm:inline-block">
            Get Started
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <a
            href="#universe"
            className="text-zinc-600 dark:text-[#b9a4b0] hover:text-[#18181b] dark:hover:text-white text-sm font-medium transition-colors hidden md:inline-block"
          >
            Universe
          </a>
          <a
            href="#connect"
            className="text-zinc-600 dark:text-[#b9a4b0] hover:text-[#18181b] dark:hover:text-white text-sm font-medium transition-colors hidden md:inline-block"
          >
            Connect
          </a>
          <a
            href="#safety"
            className="text-zinc-600 dark:text-[#b9a4b0] hover:text-[#18181b] dark:hover:text-white text-sm font-medium transition-colors hidden md:inline-block"
          >
            Safety
          </a>
          <a
            href="#roadmap"
            className="text-zinc-600 dark:text-[#b9a4b0] hover:text-[#18181b] dark:hover:text-white text-sm font-medium transition-colors hidden md:inline-block"
          >
            Roadmap
          </a>

          {!isAuthenticated && !onGetStarted && (
            <button
              onClick={handleLogin}
              className="h-8 px-3.5 rounded-full border border-[#ff1493]/30 bg-white hover:bg-[#fdf2f7] dark:border-white/15 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-[#c80e72] dark:text-zinc-200 text-xs font-semibold transition-all active:scale-95 whitespace-nowrap"
            >
              Log in
            </button>
          )}
          <button
            onClick={handleStart}
            className="h-10 px-5 rounded-full bg-[#ff1493] hover:bg-[#e61284] text-white text-xs sm:text-sm font-bold shadow-lg shadow-[#ff1493]/30 transition-all active:scale-95 whitespace-nowrap"
          >
            Get started
          </button>

          {showDismiss && onDismiss && (
            <button
              onClick={onDismiss}
              className="text-zinc-500 dark:text-[#b9a4b0] hover:text-[#18181b] dark:hover:text-white p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 transition-colors ml-1"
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
      <main className="max-w-[1140px] mx-auto px-5 sm:px-6 relative z-10 pb-24 pt-6 sm:pt-10">
        {/* HERO SECTION */}
        <section className="grid grid-cols-1 lg:grid-cols-[1.1fr_.9fr] gap-8 lg:gap-12 items-center pt-6 md:pt-12 pb-12">
          <div className="flex flex-col gap-6">
            <h1 className="sparkle-heading text-4xl sm:text-5xl md:text-6xl font-extrabold tracking-tight text-[#18181b] dark:text-white leading-[1.04]">
              Presence over performance.
              <span className="block text-[#ff1493]">
                Connection over clout.
              </span>
            </h1>

            <p className="text-base sm:text-lg text-zinc-600 dark:text-[#b9a4b0] max-w-[58ch] leading-relaxed">
              Sparkle is a social app built around your campus: the people near you, what's happening today, and what you want to share, without a follower count in sight.
            </p>

            <div className="flex flex-wrap gap-2.5">
              <span className="text-xs font-bold py-1.5 px-3.5 rounded-full border border-[#ff1493]/20 bg-[#f8e7ed] dark:border-white/15 dark:bg-white/10 text-[#18181b] dark:text-white shadow-sm flex items-center gap-1.5">
                <i className="not-italic text-[#ff1493]">✦</i> Campus first
              </span>
              <span className="text-xs font-bold py-1.5 px-3.5 rounded-full border border-[#ff1493]/20 bg-[#f8e7ed] dark:border-white/15 dark:bg-white/10 text-[#18181b] dark:text-white shadow-sm flex items-center gap-1.5">
                <i className="not-italic text-[#ff1493]">◉</i> Privacy first
              </span>
              <span className="text-xs font-bold py-1.5 px-3.5 rounded-full border border-[#ff1493]/20 bg-[#f8e7ed] dark:border-white/15 dark:bg-white/10 text-[#18181b] dark:text-white shadow-sm flex items-center gap-1.5">
                <i className="not-italic text-[#ff1493]">⚡</i> Real time
              </span>
              <span className="text-xs font-bold py-1.5 px-3.5 rounded-full border border-[#ff1493]/20 bg-[#f8e7ed] dark:border-white/15 dark:bg-white/10 text-[#18181b] dark:text-white shadow-sm flex items-center gap-1.5">
                <i className="not-italic text-[#ff1493]">◈</i> Community
              </span>
            </div>

            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 pt-2">
              <button
                onClick={handleStart}
                className="h-14 px-8 rounded-full bg-[#ff1493] hover:bg-[#e61284] text-white font-bold text-base shadow-xl shadow-[#ff1493]/30 flex items-center justify-center gap-2 transition-all active:scale-95"
              >
                <span>{isAuthenticated ? 'Start Campus Setup' : 'Get Started'}</span>
                <span className="text-lg leading-none">→</span>
              </button>
              {!isAuthenticated && !onGetStarted && (
                <button
                  onClick={handleLogin}
                  className="h-10 px-6 rounded-full bg-white hover:bg-[#fdf2f7] dark:bg-[#ff1493]/10 dark:hover:bg-[#ff1493]/20 border border-[#ff1493]/35 text-[#c80e72] dark:text-[#ff85c8] font-semibold text-sm flex items-center justify-center transition-all active:scale-95"
                >
                  Log in
                </button>
              )}
              <a
                href="#universe"
                className="h-8 px-2 inline-flex items-center justify-center text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-[#18181b] dark:hover:text-white underline-offset-4 hover:underline transition-colors"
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
            className="perspective-[1200px] grid place-items-center min-h-[580px] sm:min-h-[620px] relative mt-6 lg:mt-0"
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
                    Good evening, Don
                  </span>
                  <span className="text-sm">🔔</span>
                </div>

                {/* Animated Dynamic Rings */}
                <div className="flex gap-2.5 my-1">
                  <div className="avatar-ring">
                    <i />
                  </div>
                  <div className="avatar-ring">
                    <i />
                  </div>
                  <div className="avatar-ring">
                    <i />
                  </div>
                  <div className="avatar-ring">
                    <i />
                  </div>
                </div>

                {/* Campus Pulse Mini Card */}
                <div className="glass-sheet p-3.5 rounded-[20px] text-xs">
                  <b className="sparkle-heading block text-sm font-extrabold text-white">
                    Campus pulse
                  </b>
                  <span className="text-[#b9a8cc]">284 sparks · 31 online</span>
                </div>

                {/* Video Stage */}
                <div className="flex-1 rounded-[20px] bg-[radial-gradient(circle_at_30%_20%,#ff5fa5,transparent_50%),radial-gradient(circle_at_80%_80%,#6d5dfc,transparent_55%),#2a1040] grid place-items-center text-3xl shadow-inner text-white/80">
                  🎬
                </div>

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
              <b className="sparkle-heading block text-sm font-extrabold text-[#18181b] dark:text-white">
                Afterglow ends in 08:42
              </b>
              <span className="text-xs text-zinc-600 dark:text-[#b9a4b0]">Share, glow, disappear</span>
            </div>
          </div>
        </section>

        {/* SECTION 1: UNIVERSE */}
        <section id="universe" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-[#18181b] dark:text-white">
              Three places to spend an evening
            </h2>
            <p className="text-base text-zinc-600 dark:text-[#b9a4b0] max-w-[62ch]">
              Home shows your campus today. Afterglow is for stories that fade. Moments is short video without a scoreboard. Try the controls.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Card 1: Home */}
            <article className="glass-sheet p-7 flex flex-col gap-4">
              <div className="w-14 h-14 rounded-2xl grid place-items-center text-2xl bg-[#ff1493] shadow-lg shadow-[#ff1493]/25 text-white">
                🏠
              </div>
              <h3 className="sparkle-heading text-xl font-bold text-[#18181b] dark:text-white">Home</h3>
              <p className="text-sm text-zinc-600 dark:text-[#b9a4b0]">
                Your campus, your people, your pulse. Tap the button to send a spark.
              </p>
              <div className="flex items-center gap-3.5 mt-auto pt-4">
                <button
                  onClick={() => setSparks((prev) => prev + 1)}
                  className="h-9 px-4 rounded-full bg-[#ff1493] hover:bg-[#e61284] text-white text-xs font-bold shadow-md shadow-[#ff1493]/25 transition-all active:scale-95"
                >
                  ✦ Send a spark
                </button>
                <output className="sparkle-heading text-2xl font-extrabold text-[#18181b] dark:text-white tabular-nums">
                  {sparks}
                </output>
              </div>
            </article>

            {/* Card 2: Afterglow */}
            <article className="glass-sheet p-7 flex flex-col gap-4 text-center items-center">
              <div className="w-14 h-14 rounded-2xl grid place-items-center text-2xl bg-[#ff1493] shadow-lg shadow-[#ff1493]/25 text-white">
                🌤
              </div>
              <h3 className="sparkle-heading text-xl font-bold text-[#18181b] dark:text-white">Afterglow</h3>
              <p className="text-sm text-zinc-600 dark:text-[#b9a4b0]">
                Stories without the pressure. Everything fades when the ring runs out.
              </p>
              <div className="relative w-[132px] height-[132px] mt-2 flex items-center justify-center">
                <svg width="132" height="132" viewBox="0 0 132 132" className="-rotate-90">
                  <circle
                    cx="66"
                    cy="66"
                    r="58"
                    fill="none"
                    stroke="rgba(255,20,147,.16)"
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
                      <stop offset="0%" stopColor="#ff1493" />
                      <stop offset="100%" stopColor="#ff6aa9" />
                    </linearGradient>
                  </defs>
                </svg>
                <div className="sparkle-heading absolute inset-0 grid place-items-center text-2xl font-black text-[#18181b] dark:text-white tabular-nums">
                  {timeFormatted}
                </div>
              </div>
            </article>

            {/* Card 3: Moments */}
            <article className="glass-sheet p-7 flex flex-col gap-4">
              <div className="w-14 h-14 rounded-2xl grid place-items-center text-2xl bg-[#ff1493] shadow-lg shadow-[#ff1493]/25 text-white">
                🎬
              </div>
              <h3 className="sparkle-heading text-xl font-bold text-[#18181b] dark:text-white">Moments</h3>
              <p className="text-sm text-zinc-600 dark:text-[#b9a4b0]">
                Short video from campus life. Swipe to the next one; nobody sees a like count.
              </p>
              <div className="flex-1 min-h-[130px] rounded-2xl bg-[#f8e7ed] dark:bg-[#22121b] border border-[#ff1493]/20 dark:border-white/10 grid place-items-center text-3xl text-[#ff1493] shadow-inner mt-2">
                ✦
              </div>
            </article>
          </div>
        </section>

        {/* SECTION 2: CONNECT */}
        <section id="connect" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-[#18181b] dark:text-white">
              Discover people, not followers
            </h2>
            <p className="text-base text-zinc-600 dark:text-[#b9a4b0] max-w-[62ch]">
              Sparkle treats closeness as more meaningful than popularity. Filter the people near you.
            </p>
          </div>

          <div className="glass-sheet p-6 sm:p-8 flex flex-col gap-6">
            <div className="py-3.5 px-5 rounded-2xl bg-[#f8e7ed]/70 dark:bg-black/35 shadow-inner border border-[#e6d8e1] dark:border-white/10 text-sm text-zinc-600 dark:text-[#b9a4b0] flex items-center gap-2">
              <span>🔍</span> Search your campus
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
                        ? 'bg-[#ff1493] text-white border-transparent shadow-md shadow-[#ff1493]/30'
                        : 'bg-[#f8e7ed] hover:bg-[#f2dbe4] dark:bg-white/10 dark:hover:bg-white/15 text-[#18181b] dark:text-[#f6eefc] border-[#e6d8e1] dark:border-white/15'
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
                      className="w-14 h-14 rounded-full mx-auto mb-2.5 shadow-md shadow-[#ff1493]/20"
                      style={{ background: person.grad }}
                    />
                    <b className="sparkle-heading block text-base font-bold text-[#18181b] dark:text-white">
                      {person.name}
                    </b>
                    <small className="text-xs text-zinc-600 dark:text-[#b9a4b0]">{person.sub}</small>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 3: ANONYMOUS & CHAT */}
        <section id="anon" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-[#18181b] dark:text-white">
              Say it without your name on it
            </h2>
            <p className="text-base text-zinc-600 dark:text-[#b9a4b0] max-w-[62ch]">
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
                    isAnon ? 'bg-[#ff1493]' : 'bg-zinc-300 dark:bg-[#1b1228]'
                  }`}
                >
                  <span
                    className={`block w-8 h-8 rounded-full bg-white shadow-md transition-transform duration-300 ${
                      isAnon ? 'translate-x-[34px]' : 'translate-x-0'
                    }`}
                  />
                </button>
                <span className="text-[#18181b] dark:text-white">
                  {isAnon ? 'Anonymous mode on' : 'Anonymous mode off'}
                </span>
              </div>

              <blockquote className="sparkle-heading text-xl sm:text-2xl font-medium leading-relaxed text-[#18181b] dark:text-white/95 my-2">
                “I accidentally attended the wrong lecture for 40 minutes…”
              </blockquote>

              <div className="flex items-center justify-between border-t border-[#e6d8e1] dark:border-white/10 pt-4">
                <span
                  className={`text-sm text-zinc-600 dark:text-[#b9a4b0] transition-all duration-300 ${
                    isAnon ? 'blur-sm select-none opacity-40' : 'blur-0 opacity-100'
                  }`}
                >
                  Posted by Brian
                </span>
                <b className="sparkle-heading font-extrabold text-[#18181b] dark:text-white text-sm">✦ 842 sparks</b>
              </div>

              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#46e6a0] bg-[#46e6a0]/10 px-3 py-1.5 rounded-full border border-[#46e6a0]/20 w-fit">
                🛡 Abuse detection · Blocking · Reporting · Moderation
              </div>
            </div>

            {/* Simulated Live Chat */}
            <div className="glass-sheet p-5 sm:p-6 h-[390px] flex flex-col">
              <header className="flex items-center gap-3 pb-3 border-b border-[#e6d8e1] dark:border-white/10">
                <div className="live-dot" />
                <div>
                  <b className="sparkle-heading block text-sm font-extrabold text-[#18181b] dark:text-white leading-tight">
                    Amina
                  </b>
                  <small className="text-xs text-zinc-500 dark:text-[#b9a4b0]">online</small>
                </div>
              </header>

              <div className="flex-1 overflow-hidden flex flex-col justify-end gap-2.5 py-4">
                {messages.map((m, i) => (
                  <div
                    key={i}
                    className={`chat-bubble ${
                      m.type === 'in'
                        ? 'bg-[#f8e7ed] dark:bg-white/10 text-[#18181b] dark:text-white rounded-bl-md self-start border border-[#e6d8e1] dark:border-white/10 shadow-sm'
                        : 'bg-[#ff1493] text-white rounded-br-md self-end shadow-md shadow-[#ff1493]/25'
                    } ${m.isTyping ? 'tracking-widest text-zinc-500 dark:text-[#b9a4b0]' : ''}`}
                  >
                    {m.text}
                  </div>
                ))}
              </div>

              <div className="py-2.5 px-4 rounded-full bg-[#f8e7ed]/70 dark:bg-black/35 text-xs text-zinc-500 dark:text-[#b9a4b0] border border-[#e6d8e1] dark:border-white/10">
                ＋ Type a message…
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4: SAFETY */}
        <section id="safety" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-[#18181b] dark:text-white">
              Built around trust
            </h2>
            <p className="text-base text-zinc-600 dark:text-[#b9a4b0] max-w-[62ch]">
              Moderation, privacy and security run through the whole app instead of sitting in a settings page.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="glass-sheet p-6">
              <h3 className="sparkle-heading text-lg font-bold text-[#18181b] dark:text-white mb-2">🧹 Moderation</h3>
              <p className="text-sm text-zinc-600 dark:text-[#b9a4b0]">
                Content review, anonymous confession review, and community moderation for groups.
              </p>
            </div>
            <div className="glass-sheet p-6">
              <h3 className="sparkle-heading text-lg font-bold text-[#18181b] dark:text-white mb-2">🔒 Privacy</h3>
              <p className="text-sm text-zinc-600 dark:text-[#b9a4b0]">
                Blocking, visibility controls, and campus-scoped identity.
              </p>
            </div>
            <div className="glass-sheet p-6">
              <h3 className="sparkle-heading text-lg font-bold text-[#18181b] dark:text-white mb-2">🔐 Security</h3>
              <p className="text-sm text-zinc-600 dark:text-[#b9a4b0]">
                JWT sessions, hashed passwords, one-time codes and two-factor sign-in.
              </p>
            </div>
            <div className="glass-sheet p-6">
              <h3 className="sparkle-heading text-lg font-bold text-[#18181b] dark:text-white mb-2">🚫 Enforcement</h3>
              <p className="text-sm text-zinc-600 dark:text-[#b9a4b0]">
                Ban, mute and reach control, plus verification and campus administration.
              </p>
            </div>
          </div>
        </section>

        {/* SECTION 5: REAL-TIME ARCHITECTURE */}
        <section id="stack" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-[#18181b] dark:text-white">
              One interface, several real-time systems
            </h2>
            <p className="text-base text-zinc-600 dark:text-[#b9a4b0] max-w-[62ch]">
              React and Capacitor on the front; Node, MySQL, Redis and Cloudinary behind it.
            </p>
          </div>

          <div className="glass-sheet p-6 overflow-x-auto text-[#18181b] dark:text-[#f6eefc]">
            <svg
              viewBox="0 0 760 400"
              className="min-w-[640px] w-full h-auto"
              role="img"
              aria-label="Sparkle architecture diagram"
            >
              {/* Nodes */}
              <g className="fill-[#f8e7ed] dark:fill-white/10 stroke-[#ff1493]/30 dark:stroke-white/25">
                <rect x="290" y="10" width="180" height="46" rx="14" />
                <text x="380" y="38" fill="currentColor" fontWeight="700" fontSize="14" textAnchor="middle" fontFamily="DM Sans">
                  Sparkle client
                </text>
              </g>

              <g className="fill-[#f8e7ed] dark:fill-white/10 stroke-[#ff1493]/30 dark:stroke-white/25">
                <rect x="150" y="100" width="150" height="42" rx="14" />
                <text x="225" y="126" fill="currentColor" fontWeight="700" fontSize="14" textAnchor="middle" fontFamily="DM Sans">
                  REST API
                </text>
              </g>

              <g className="fill-[#f8e7ed] dark:fill-white/10 stroke-[#ff1493]/30 dark:stroke-white/25">
                <rect x="460" y="100" width="150" height="42" rx="14" />
                <text x="535" y="126" fill="currentColor" fontWeight="700" fontSize="14" textAnchor="middle" fontFamily="DM Sans">
                  Socket.IO
                </text>
              </g>

              <g className="fill-[#f8e7ed] dark:fill-white/10 stroke-[#ff1493]/30 dark:stroke-white/25">
                <rect x="290" y="186" width="180" height="46" rx="14" />
                <text x="380" y="215" fill="currentColor" fontWeight="700" fontSize="14" textAnchor="middle" fontFamily="DM Sans">
                  Node + Express
                </text>
              </g>

              <g className="fill-[#f8e7ed] dark:fill-white/10 stroke-[#ff1493]/30 dark:stroke-white/25">
                <rect x="90" y="272" width="140" height="42" rx="14" />
                <text x="160" y="298" fill="currentColor" fontWeight="700" fontSize="14" textAnchor="middle" fontFamily="DM Sans">
                  MySQL
                </text>
              </g>

              <g className="fill-[#f8e7ed] dark:fill-white/10 stroke-[#ff1493]/30 dark:stroke-white/25">
                <rect x="310" y="272" width="140" height="42" rx="14" />
                <text x="380" y="298" fill="currentColor" fontWeight="700" fontSize="14" textAnchor="middle" fontFamily="DM Sans">
                  Redis
                </text>
              </g>

              <g className="fill-[#f8e7ed] dark:fill-white/10 stroke-[#ff1493]/30 dark:stroke-white/25">
                <rect x="530" y="272" width="140" height="42" rx="14" />
                <text x="600" y="298" fill="currentColor" fontWeight="700" fontSize="14" textAnchor="middle" fontFamily="DM Sans">
                  Cloudinary
                </text>
              </g>

              {/* Core Node */}
              <g>
                <rect x="290" y="346" width="180" height="46" rx="14" fill="#ff1493" stroke="#ff1493" strokeWidth="1.5" />
                <text x="380" y="375" fill="#fff" fontWeight="800" fontSize="14" textAnchor="middle" fontFamily="DM Sans">
                  ✦ Sparkle core
                </text>
              </g>

              {/* Animated Flow Connectors */}
              <path className="flow-path" d="M340 56 C340 80 240 80 225 100" />
              <path className="flow-path" d="M420 56 C420 80 520 80 535 100" />
              <path className="flow-path" d="M225 142 C225 170 340 160 345 186" />
              <path className="flow-path" d="M535 142 C535 170 420 160 415 186" />
              <path className="flow-path" d="M340 232 C300 250 200 250 160 272" />
              <path className="flow-path" d="M380 232 V272" />
              <path className="flow-path" d="M420 232 C460 250 560 250 600 272" />
              <path className="flow-path" d="M160 314 C180 335 320 330 340 346" />
              <path className="flow-path" d="M380 314 V346" />
              <path className="flow-path" d="M600 314 C580 335 440 330 420 346" />
            </svg>
          </div>
        </section>

        {/* SECTION 6: ROADMAP */}
        <section id="roadmap" className="pt-20 pb-8">
          <div className="mb-9 flex flex-col gap-3">
            <h2 className="sparkle-heading text-3xl sm:text-4xl md:text-5xl font-extrabold text-[#18181b] dark:text-white">
              From one campus to many communities
            </h2>
            <p className="text-base text-zinc-600 dark:text-[#b9a4b0] max-w-[62ch]">
              The long-term idea is bigger than a feed: shared infrastructure for real-world communities.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="glass-sheet p-7">
              <h3 className="sparkle-heading text-xl font-bold text-[#18181b] dark:text-white mb-4">Live today</h3>
              <ul className="space-y-3">
                {[
                  'Authentication and profiles',
                  'Home feed and messaging',
                  'Moments and Afterglow',
                  'Connect, anonymous mode, confessions',
                  'Notifications and security',
                  'Mobile app',
                ].map((item, i) => (
                  <li key={i} className="flex items-center gap-3 text-sm text-zinc-700 dark:text-[#f6eefc]">
                    <span className="w-5 h-5 rounded-md flex-none bg-emerald-500 shadow-sm shadow-emerald-500/30 flex items-center justify-center text-[10px] text-white font-bold">
                      ✓
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <div className="glass-sheet p-7">
              <h3 className="sparkle-heading text-xl font-bold text-[#18181b] dark:text-white mb-4">Growing</h3>
              <ul className="space-y-3">
                {[
                  'Advanced campus discovery',
                  'Communities and campus events',
                  'Sparkle Pay and marketplace',
                  'Creator ecosystem',
                  'Sparkle connectivity',
                ].map((item, i) => (
                  <li key={i} className="flex items-center gap-3 text-sm text-zinc-700 dark:text-[#f6eefc]">
                    <span className="w-5 h-5 rounded-md flex-none bg-[#ff1493] shadow-sm shadow-[#ff1493]/30 flex items-center justify-center text-[10px] text-white font-bold">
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
          <h2 className="sparkle-heading text-3xl sm:text-4xl font-extrabold text-[#18181b] dark:text-white">
            Who's around you?
          </h2>
          <p className="text-base text-zinc-600 dark:text-[#b9a4b0] max-w-[50ch]">
            A social network that doesn't ask how popular you are. Presence, privacy, connection, community.
          </p>
          <div className="flex flex-col sm:flex-row flex-wrap items-center justify-center gap-3 w-full max-w-md sm:max-w-none">
            <button
              onClick={handleStart}
              className="w-full sm:w-auto h-14 px-8 rounded-full bg-[#ff1493] hover:bg-[#e61284] text-white font-bold text-base shadow-xl shadow-[#ff1493]/30 transition-all active:scale-95"
            >
              Get Started
            </button>
            {!isAuthenticated && !onGetStarted && (
              <button
                onClick={handleLogin}
                className="h-10 px-6 rounded-full bg-white hover:bg-[#fdf2f7] dark:bg-[#ff1493]/10 dark:hover:bg-[#ff1493]/20 border border-[#ff1493]/35 text-[#c80e72] dark:text-[#ff85c8] font-semibold text-sm transition-all active:scale-95"
              >
                Log in
              </button>
            )}
            <a
              href="#universe"
              className="h-8 px-2 inline-flex items-center justify-center text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-[#18181b] dark:hover:text-white underline-offset-4 hover:underline transition-colors"
            >
              Back to top ↑
            </a>
          </div>
          <small className="text-xs text-zinc-500 dark:text-[#b9a4b0]/60 mt-4">
            © Sparkle · Campus-first social technology
          </small>
        </footer>
      </main>
    </div>
  );
}
