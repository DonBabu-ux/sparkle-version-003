import React, { useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X, ChevronRight, Mail, Camera, FileText, Sparkles } from 'lucide-react';
import { useUserStore } from '../../store/userStore';
import ProfileCompletionModal from '../profile/ProfileCompletionModal';
import { useSetupStatus, type SetupStep } from '../../hooks/useSetupStatus';
import { useModalA11y } from '../../hooks/useModalA11y';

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

/** How long to leave the user alone before prompting again at login. */
export const SETUP_SHEET_COOLDOWN_DAYS = 7;

const STORAGE_KEY = 'setupSheetLastSeenAt';

/**
 * The Facebook-style sign-in prompt.
 *
 * Deliberately NOT part of /onboarding: that route is the follow-creators
 * carousel (Onboarding.tsx maps step 1→3, 2→4), and mixing account setup into it
 * would blur both. This is a modal over wherever the user actually lands.
 *
 * It shows once per cooldown rather than once per session, so a user who skips
 * today still gets prompted on their next login after the cooldown expires —
 * the nagging lives in the in-feed SetupNudgeBanner meanwhile, which is why this
 * sheet never repeats itself on every navigation.
 */
export const SetupSheet: React.FC = () => {
  const navigate = useNavigate();
  const { user, setUser } = useUserStore();
  const status = useSetupStatus(user);

  const [dismissed, setDismissed] = useState(() => !shouldPrompt());
  const [showEditModal, setShowEditModal] = useState(false);
  const [focusItemId, setFocusItemId] = useState<string | null>(null);

  const close = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEY, String(Date.now()));
    } catch {
      /* storage unavailable — dismissal still applies for this mount */
    }
    setDismissed(true);
  }, []);

  // Escape-to-close and focus trap come from the shared modal a11y hook.
  const a11yRef = useModalA11y(!dismissed && !!user && !status.isComplete, close);

  const openStep = useCallback((step: SetupStep) => {
    if (step.id === 'email') {
      navigate('/verify-email');
      return;
    }
    setFocusItemId(MODAL_FOCUS_ID[step.id] ?? null);
    setShowEditModal(true);
  }, [navigate]);

  // Nothing outstanding, already seen recently, or skipped this mount.
  if (dismissed || !user || status.isComplete) return null;

  return (
    <>
      <AnimatePresence>
        <motion.div
          ref={a11yRef}
          role="dialog"
          aria-modal="true"
          aria-label="Finish setting up your account"
          tabIndex={-1}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-(--z-top) flex items-end sm:items-center justify-center p-0 sm:p-6 bg-black/20 dark:bg-zinc-900/60 backdrop-blur-xl"
          onClick={close}
        >
          <motion.div
            initial={{ y: 24, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 24, opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.3, ease: 'easeOut' }}
            className="w-full max-w-md bg-white dark:bg-zinc-900 rounded-t-3xl sm:rounded-3xl shadow-2xl border border-black/[0.06] dark:border-white/[0.08] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="relative px-6 pt-6 pb-5 border-b border-black/[0.05] dark:border-white/[0.05]">
              <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#ff1493]/30 to-transparent" />
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 bg-[#ff1493] rounded-2xl flex items-center justify-center text-white shadow-lg shadow-[#ff1493]/20">
                    <Sparkles size={20} />
                  </div>
                  <div>
                    <h2 className="font-black text-xl text-slate-900 dark:text-white tracking-tight leading-none">
                      Finish setting up
                    </h2>
                    <p className="text-[12px] text-slate-500 dark:text-zinc-300 mt-1">
                      {status.outstanding.length} {status.outstanding.length === 1 ? 'step' : 'steps'} left
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={close}
                  aria-label="Close"
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5 transition-colors shrink-0"
                >
                  <X size={18} strokeWidth={2.5} />
                </button>
              </div>
            </div>

            {/* Steps */}
            <div className="p-4 space-y-2">
              {status.outstanding.map((step) => {
                const Icon = STEP_ICONS[step.id];
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => openStep(step)}
                    className="w-full flex items-center gap-3.5 p-4 rounded-2xl text-left bg-black/[0.02] dark:bg-white/[0.03] border border-black/[0.05] dark:border-white/[0.06] hover:bg-black/5 dark:hover:bg-white/6 transition-all active:scale-[0.98] group"
                  >
                    <div className="w-10 h-10 rounded-xl bg-white dark:bg-zinc-800 shadow-sm flex items-center justify-center text-slate-500 dark:text-zinc-300 shrink-0 group-hover:scale-110 transition-transform">
                      <Icon size={18} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-bold text-slate-900 dark:text-white leading-tight">{step.label}</p>
                      <p className="text-[12px] text-slate-500 dark:text-zinc-300 mt-1 leading-snug">{step.hint}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[12px] font-bold text-[#ff1493]">{step.ctaLabel}</span>
                      <ChevronRight size={14} strokeWidth={2.5} className="text-[#ff1493] group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Footer */}
            <div className="px-4 pb-5 pt-1">
              <button
                type="button"
                onClick={close}
                className="w-full h-12 rounded-2xl text-slate-500 dark:text-zinc-300 font-bold text-[13px] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              >
                I'll do this later
              </button>
            </div>
          </motion.div>
        </motion.div>
      </AnimatePresence>

      <ProfileCompletionModal
        isOpen={showEditModal}
        onClose={() => { setShowEditModal(false); setFocusItemId(null); }}
        onProfileUpdated={setUser}
        focusItemId={focusItemId}
      />
    </>
  );
};

/**
 * Show unless it was dismissed inside the cooldown window. Uses a timestamp
 * rather than a bare flag so skipping once doesn't suppress the prompt forever.
 */
export function shouldPrompt(): boolean {
  try {
    const lastSeen = localStorage.getItem(STORAGE_KEY);
    if (!lastSeen) return true;
    const cooldownMs = SETUP_SHEET_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
    return Date.now() - Number(lastSeen) > cooldownMs;
  } catch {
    // Storage unavailable (private mode): prompt once per mount and stop there.
    return false;
  }
}

export default SetupSheet;