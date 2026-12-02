// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const navigateMock = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateMock };
});

// ProfileCompletionModal saves through the API; the banner's job is only routing
// to the right field. Stubbing it keeps this about the banner's own behaviour.
vi.mock('../../profile/ProfileCompletionModal', () => ({
  default: ({ isOpen, focusItemId }: { isOpen: boolean; focusItemId?: string | null }) =>
    isOpen ? <div data-testid="completion-modal" data-focus={focusItemId ?? ''} /> : null,
}));

import SetupNudgeBanner from '../SetupNudgeBanner';
import { useUserStore } from '../../../store/userStore';
import type { User } from '../../../types/user';

const INCOMPLETE = {
  user_id: 'u1', email: 'kim@campus.edu', name: 'Kim', username: 'kim',
  avatar_url: '/uploads/defaults/default-avatar.png', bio: '',
  campus: 'Main Campus', major: 'CS', email_verified: false,
} as User;

const COMPLETE = {
  ...INCOMPLETE,
  email_verified: true,
  avatar_url: 'https://cdn/real.jpg',
  bio: 'Third-year CS',
} as User;

function renderBanner() {
  return render(
    <MemoryRouter>
      <SetupNudgeBanner />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  navigateMock.mockReset();
  useUserStore.setState({ user: INCOMPLETE });
});

afterEach(cleanup);

describe('SetupNudgeBanner — what it shows', () => {
  it('lists every outstanding step for a brand-new account', async () => {
    renderBanner();
    expect(screen.getByText('Set up your account')).toBeTruthy();
    expect(screen.getByText('Verify your email')).toBeTruthy();
    expect(screen.getByText('Add a profile photo')).toBeTruthy();
    expect(screen.getByText('Write a short bio')).toBeTruthy();
    // 0% because none of the three are done.
    expect(screen.getByText('0%')).toBeTruthy();
    expect(screen.getByText('3 steps left')).toBeTruthy();
  });

  it('shows only what is actually missing', async () => {
    useUserStore.setState({ user: { ...INCOMPLETE, email_verified: true } as User });
    renderBanner();

    expect(screen.queryByText('Verify your email')).toBeNull();
    expect(screen.getByText('Add a profile photo')).toBeTruthy();
    expect(screen.getByText('Write a short bio')).toBeTruthy();
    expect(screen.getByText('2 steps left')).toBeTruthy();
    expect(screen.getByText('33%')).toBeTruthy();
  });

  it('renders nothing once the account is fully set up', async () => {
    useUserStore.setState({ user: COMPLETE });
    renderBanner();
    expect(screen.queryByText('Set up your account')).toBeNull();
  });

  it('renders nothing for a signed-out visitor', async () => {
    useUserStore.setState({ user: null });
    renderBanner();
    expect(screen.queryByText('Set up your account')).toBeNull();
  });
});

describe('SetupNudgeBanner — acting on a step', () => {
  it('sends the email step to verification', async () => {
    renderBanner();
    await act(async () => { fireEvent.click(screen.getByText('Verify your email')); });
    expect(navigateMock).toHaveBeenCalledWith('/verify-email');
  });

  it('opens the editor focused on the photo step', async () => {
    useUserStore.setState({ user: { ...INCOMPLETE, email_verified: true } as User });
    renderBanner();

    await act(async () => { fireEvent.click(screen.getByText('Add a profile photo')); });
    await waitFor(() => expect(screen.getByTestId('completion-modal')).toBeTruthy());
    expect(screen.getByTestId('completion-modal').getAttribute('data-focus')).toBe('avatar');
  });

  it('opens the editor focused on the bio step', async () => {
    useUserStore.setState({
      user: { ...INCOMPLETE, email_verified: true, avatar_url: 'https://cdn/real.jpg' } as User,
    });
    renderBanner();

    await act(async () => { fireEvent.click(screen.getByText('Write a short bio')); });
    await waitFor(() => expect(screen.getByTestId('completion-modal')).toBeTruthy());
    expect(screen.getByTestId('completion-modal').getAttribute('data-focus')).toBe('bio');
  });

  it('the primary CTA targets the first outstanding step', async () => {
    renderBanner();
    // "Verify" appears twice - the header CTA and the email step's own row - so
    // match the button by accessible name to hit the CTA specifically.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Verify' })); });
    expect(navigateMock).toHaveBeenCalledWith('/verify-email');
  });
});

describe('SetupNudgeBanner — dismissal', () => {
  it('snoozes until tomorrow and hides the banner', async () => {
    renderBanner();
    await act(async () => { fireEvent.click(screen.getByLabelText('Dismiss')); });
    await act(async () => { fireEvent.click(screen.getByText('Remind tomorrow')); });

    expect(screen.queryByText('Set up your account')).toBeNull();
    const until = Number(localStorage.getItem('profileCompletionDismissedUntil'));
    expect(until).toBeGreaterThan(Date.now());
  });

  it('snoozes for a week', async () => {
    renderBanner();
    await act(async () => { fireEvent.click(screen.getByLabelText('Dismiss')); });
    await act(async () => { fireEvent.click(screen.getByText('Remind in 7 days')); });

    const until = Number(localStorage.getItem('profileCompletionDismissedUntil'));
    const weekMs = 7 * 24 * 60 * 60 * 1000;
    expect(until - Date.now()).toBeGreaterThan(weekMs - 5000);
  });

  it('dismisses permanently and survives a remount', async () => {
    renderBanner();
    await act(async () => { fireEvent.click(screen.getByLabelText('Dismiss')); });
    await act(async () => { fireEvent.click(screen.getByText("Don't show again")); });

    expect(localStorage.getItem('profileCompletionCardDismissed')).toBe('true');
    cleanup();
    renderBanner();
    expect(screen.queryByText('Set up your account')).toBeNull();
  });

  it('respects a dismissal made in an earlier visit', async () => {
    localStorage.setItem('profileCompletionDismissedUntil', String(Date.now() + 60 * 60 * 1000));
    renderBanner();
    expect(screen.queryByText('Set up your account')).toBeNull();
  });

  it('an expired dismissal does not suppress the banner', async () => {
    localStorage.setItem('profileCompletionDismissedUntil', String(Date.now() - 1000));
    renderBanner();
    expect(screen.getByText('Set up your account')).toBeTruthy();
  });
});