// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { getSetupSteps, useSetupStatus } from '../useSetupStatus';
import type { User } from '../../types/user';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    user_id: 'u1',
    email: 'kim@campus.edu',
    name: 'Kim',
    username: 'kim',
    avatar_url: 'https://cdn/real.jpg',
    bio: 'Third-year CS',
    campus: 'Main Campus',
    major: 'CS',
    email_verified: true,
    ...overrides,
  } as User;
}

describe('setup steps', () => {
  it('marks a fully set up account as complete across all steps', () => {
    const steps = getSetupSteps(makeUser());
    expect(steps.every((s) => s.complete)).toBe(true);
  });

  it('treats a brand-new account as having every step outstanding', () => {
    const fresh = makeUser({
      email_verified: false,
      avatar_url: '',
      bio: '',
    });
    const steps = getSetupSteps(fresh);

    expect(steps.map((s) => s.id)).toEqual(['email', 'photo', 'bio']);
    expect(steps.every((s) => !s.complete)).toBe(true);
  });

  it('does not count a default/placeholder avatar path as a photo', () => {
    const steps = getSetupSteps(makeUser({ avatar_url: '/uploads/defaults/default-avatar.png' }));
    expect(steps.find((s) => s.id === 'photo')?.complete).toBe(false);
  });

  it('does not count a whitespace-only bio as written', () => {
    const steps = getSetupSteps(makeUser({ bio: '   ' }));
    expect(steps.find((s) => s.id === 'bio')?.complete).toBe(false);
  });

  it('treats an undefined email_verified as unverified', () => {
    const steps = getSetupSteps(makeUser({ email_verified: undefined }));
    expect(steps.find((s) => s.id === 'email')?.complete).toBe(false);
  });

  it('treats a signed-out user as having every step outstanding', () => {
    const status = renderHook(() => useSetupStatus(null)).result.current;
    expect(status.isComplete).toBe(false);
    expect(status.percentage).toBe(0);
    expect(status.next?.id).toBe('email');
  });

  it('reports percentage from the outstanding count', () => {
    const status = renderHook(() =>
      useSetupStatus(makeUser({ email_verified: false, avatar_url: '/uploads/defaults/default-avatar.png', bio: '' })),
    ).result.current;

    expect(status.completedCount).toBe(0);
    expect(status.percentage).toBe(0);
  });

  it('points next at the first outstanding step only', () => {
    const status = renderHook(() => useSetupStatus(makeUser({ email_verified: false, bio: '' }))).result.current;

    expect(status.outstanding.map((s) => s.id)).toEqual(['email', 'bio']);
    expect(status.next?.id).toBe('email');
    expect(status.percentage).toBe(33);
  });

  it('reports isComplete when nothing is outstanding', () => {
    const status = renderHook(() => useSetupStatus(makeUser())).result.current;

    expect(status.isComplete).toBe(true);
    expect(status.percentage).toBe(100);
    expect(status.next).toBeNull();
    expect(status.outstanding).toEqual([]);
  });
});