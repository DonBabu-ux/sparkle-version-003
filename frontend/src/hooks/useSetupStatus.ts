import { useMemo } from 'react';
import type { User } from '../types/user';

export type SetupStepId = 'email' | 'photo' | 'bio';

export interface SetupStep {
  id: SetupStepId;
  /** Short noun phrase for the row label. */
  label: string;
  /** Verb for the row's action button. */
  ctaLabel: string;
  /** Why the step matters, shown under the label. */
  hint: string;
  complete: boolean;
}

interface StepSpec {
  id: SetupStepId;
  label: string;
  ctaLabel: string;
  hint: string;
  isComplete: (user: User | null) => boolean;
}

/**
 * The single source of truth for "what has this account not set up yet".
 *
 * Deliberately narrow: email, photo, bio. Campus and major are already collected
 * at signup (backend auth.service.js), and name/username are not optional at
 * account creation, so nagging for them earned nothing. Everything that reads
 * this — the Dashboard nudge, the post-login sheet, the Profile row — derives
 * from these steps so they can never disagree.
 */
const STEP_SPECS: StepSpec[] = [
  {
    id: 'email',
    label: 'Verify your email',
    ctaLabel: 'Verify',
    hint: 'Confirms it is you, and unlocks messaging Marketplace sellers.',
    isComplete: (u) => u?.email_verified === true,
  },
  {
    id: 'photo',
    label: 'Add a profile photo',
    ctaLabel: 'Add',
    hint: 'So classmates and sellers can recognise you.',
    isComplete: (u) => {
      const url = u?.avatar_url;
      // A default/placeholder path still renders as "no photo", so it does not count.
      return !!url && url.trim().length > 0 && !url.includes('default');
    },
  },
  {
    id: 'bio',
    label: 'Write a short bio',
    ctaLabel: 'Write',
    hint: 'One line about you helps people start a conversation.',
    isComplete: (u) => !!u?.bio && u.bio.trim().length > 0,
  },
];

export function getSetupSteps(user: User | null): SetupStep[] {
  return STEP_SPECS.map(({ id, label, ctaLabel, hint, isComplete }) => ({
    id,
    label,
    ctaLabel,
    hint,
    complete: isComplete(user),
  }));
}

export interface SetupStatus {
  steps: SetupStep[];
  /** Steps still outstanding, in display order. */
  outstanding: SetupStep[];
  /** The single step a "Continue" button should act on, if any. */
  next: SetupStep | null;
  completedCount: number;
  percentage: number;
  isComplete: boolean;
}

export function useSetupStatus(user: User | null): SetupStatus {
  return useMemo(() => {
    const steps = getSetupSteps(user);
    const outstanding = steps.filter((s) => !s.complete);
    return {
      steps,
      outstanding,
      next: outstanding[0] ?? null,
      completedCount: steps.length - outstanding.length,
      percentage: steps.length === 0
        ? 100
        : Math.round(((steps.length - outstanding.length) / steps.length) * 100),
      isComplete: outstanding.length === 0,
    };
  }, [user]);
}