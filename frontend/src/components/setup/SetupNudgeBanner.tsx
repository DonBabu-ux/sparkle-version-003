import React, { useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronRight, X, Clock, Mail, Camera, FileText } from 'lucide-react';
import { useUserStore } from '../../store/userStore';
import ProfileCompletionModal from '../profile/ProfileCompletionModal';
import { useSetupStatus, type SetupStep } from '../../hooks/useSetupStatus';

const STEP_ICONS: Record<SetupStep['id'], React.ComponentType<{ size?: number; className?: string }>> = {
  email: Mail,
  photo: Camera,
  bio: FileText,
};

/** ProfileCompletionModal focuses a checklist item by its own ids. */
const MODAL_FOCUS_ID: Partial<Record<SetupStep['id'], string>> = {
  photo: 'avatar',
  bio: 'bio',
};

/**
 * The one "you still need to do this" surface on the Dashboard.
 *
 * Replaces the two cards that used to stack here (profile completion + email
 * verification) which each carried their own dismissal state and so could not
 * agree. Both drew on the same `useSetupStatus` source of truth, so this card
 * renders whichever steps are actually outstanding — or nothing at all.
 *
 * The dismissal keys keep their historical names on purpose: users who already
 * dismissed the old card should not be re-nagged by its replacement.
 */
export const SetupNudgeBanner: React.FC = () => {
  const navigate = useNavigate();
  const { user, setUser } = useUserStore();
  const status = useSetupStatus(user);

  const [showEditModal, setShowEditModal] = useState(false);
  const [focusItemId, setFocusItemId] = useState<string | null>(null);
  const [showDismissMenu, setShowDismissMenu] = useState(false);
  const [dismissedUntil, setDismissedUntil] = useState<number>(() => readDismissedUntil());

  const snooze = useCallback((hours: number) => {
    try {
      localStorage.setItem('profileCompletionDismissedUntil', String(Date.now() + hours * 60 * 60 * 1000));
    } catch {
      /* storage unavailable (private mode) — dismissal still applies for this session */
    }
    setDismissedUntil(Date.now() + hours * 60 * 60 * 1000);
    setShowDismissMenu(false);
  }, []);

  const dismissForever = useCallback(() => {
    try {
      localStorage.setItem('profileCompletionCardDismissed', 'true');
    } catch {
      /* storage unavailable (private mode) — dismissal still applies for this session */
    }
    setDismissedUntil(Number.MAX_SAFE_INTEGER);
    setShowDismissMenu(false);
  }, []);

  const openStep = useCallback((step: SetupStep) => {
    if (step.id === 'email') {
      navigate('/verify-email');
      return;
    }
    setFocusItemId(MODAL_FOCUS_ID[step.id] ?? null);
    setShowEditModal(true);
  }, [navigate]);

  if (!user || status.isComplete || dismissedUntil > Date.now()) return null;

  const radius = 14;
  const circumference = 2 * Math.PI * radius;

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: -8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, height: 0, marginBottom: 0, overflow: 'hidden' }}
        transition={{ duration: 0.3, ease: 'easeOut' }}
        className="relative z-10"
      >
        <div className="relative overflow-hidden rounded-2xl bg-white/80 dark:bg-[#121214]/85 backdrop-blur-xl border border-black/[0.06] dark:border-white/[0.08] shadow-[0_8px_24px_-4px_rgba(0,0,0,0.04)] dark:shadow-[0_8px_24px_-4px_rgba(0,0,0,0.35)] transition-all">
          <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#ff1493]/30 to-transparent" />

          <div className="p-3 sm:p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              {/* Progress ring */}
              <div className="relative w-10 h-10 shrink-0 flex items-center justify-center">
                <svg className="w-10 h-10 -rotate-90" viewBox="0 0 36 36">
                  <circle cx="18" cy="18" r={radius} fill="none" strokeWidth="3" className="stroke-black/[0.06] dark:stroke-white/[0.08]" />
                  <circle
                    cx="18" cy="18" r={radius} fill="none" strokeWidth="3" strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={circumference - (status.percentage / 100) * circumference}
                    className="stroke-[#ff1493] transition-all duration-700 ease-out"
                  />
                </svg>
                <span className="absolute text-[10px] font-black text-slate-800 dark:text-zinc-100 font-mono tracking-tighter">
                  {status.percentage}%
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <h4 className="text-[14px] font-bold text-slate-900 dark:text-white tracking-tight truncate">
                  Set up your account
                </h4>
                <p className="text-[12px] text-slate-500 dark:text-zinc-300 truncate mt-0.5 leading-snug">
                  {status.outstanding.length === 1
                    ? 'One step left'
                    : `${status.outstanding.length} steps left`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Primary CTA acts on the next outstanding step */}
              {status.next && (
                <button
                  type="button"
                  onClick={() => openStep(status.next!)}
                  className="px-3.5 py-1.5 rounded-xl bg-[#ff1493] hover:bg-[#e0127f] active:scale-95 text-white text-[12px] font-bold flex items-center gap-1 shadow-sm transition-all"
                >
                  <span>{status.next.ctaLabel}</span>
                  <ChevronRight size={13} strokeWidth={2.5} />
                </button>
              )}

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowDismissMenu((p) => !p)}
                  className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 hover:bg-black/6 dark:hover:bg-white/6 transition-colors"
                  aria-label="Dismiss"
                  aria-expanded={showDismissMenu}
                >
                  <X size={15} strokeWidth={2.2} />
                </button>

                <AnimatePresence>
                  {showDismissMenu && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95, y: -4 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95, y: -4 }}
                      className="absolute right-0 top-full mt-1.5 w-44 rounded-xl bg-white dark:bg-[#1a1a1c] border border-black/10 dark:border-white/10 shadow-xl p-1.5 z-50 text-left"
                    >
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-300">
                        Dismiss options
                      </div>
                      <button type="button" onClick={() => snooze(24)} className="w-full flex items-center gap-2 px-2 py-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-black/5 dark:hover:bg-white/5 rounded-lg transition-colors text-left">
                        <Clock size={13} className="text-slate-400" />
                        Remind tomorrow
                      </button>
                      <button type="button" onClick={() => snooze(24 * 7)} className="w-full flex items-center gap-2 px-2 py-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-black/5 dark:hover:bg-white/5 rounded-lg transition-colors text-left">
                        <Clock size={13} className="text-slate-400" />
                        Remind in 7 days
                      </button>
                      <div className="my-1 border-t border-black/5 dark:border-white/5" />
                      <button type="button" onClick={dismissForever} className="w-full flex items-center gap-2 px-2 py-1.5 text-xs font-semibold text-red-500 hover:bg-red-500/10 rounded-lg transition-colors text-left">
                        <X size={13} />
                        Don't show again
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>

          {/* Flat list of what is actually outstanding — no drawer to open */}
          <div className="px-3 sm:px-3.5 pb-3 sm:pb-3.5 space-y-1">
            {status.outstanding.map((step) => {
              const Icon = STEP_ICONS[step.id];
              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => openStep(step)}
                  className="w-full flex items-center gap-3 p-2.5 rounded-xl text-left bg-black/[0.03] dark:bg-white/[0.04] hover:bg-black/6 dark:hover:bg-white/6 border border-black/[0.05] dark:border-white/[0.06] transition-all active:scale-[0.98] group"
                >
                  <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-white dark:bg-zinc-800 text-slate-400 dark:text-zinc-300 shadow-sm">
                    <Icon size={13} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-semibold text-slate-800 dark:text-zinc-100 truncate leading-tight">{step.label}</p>
                    <p className="text-[10px] font-medium text-slate-500 dark:text-zinc-300 truncate mt-0.5">{step.hint}</p>
                  </div>
                  <span className="text-[11px] font-bold text-[#ff1493] flex items-center gap-0.5 shrink-0">
                    {step.ctaLabel}
                    <ChevronRight size={12} strokeWidth={2.5} className="group-hover:translate-x-0.5 transition-transform" />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </motion.div>

      <ProfileCompletionModal
        isOpen={showEditModal}
        onClose={() => { setShowEditModal(false); setFocusItemId(null); }}
        onProfileUpdated={setUser}
        focusItemId={focusItemId}
      />
    </>
  );
};

/** Re-read on mount so a snooze set in another tab is honoured here. */
function readDismissedUntil(): number {
  try {
    if (localStorage.getItem('profileCompletionCardDismissed') === 'true') return Number.MAX_SAFE_INTEGER;
    const until = localStorage.getItem('profileCompletionDismissedUntil');
    return until ? Number(until) : 0;
  } catch {
    return 0;
  }
}

export default SetupNudgeBanner;