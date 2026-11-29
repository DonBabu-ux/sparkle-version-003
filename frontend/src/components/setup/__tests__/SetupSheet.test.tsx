// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const STORAGE_KEY = 'setupSheetLastSeenAt';

const navigateMock = vi.fn();

vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

// ProfileCompletionModal saves through the API; the sheet's job is only routing.
vi.mock('../../../components/profile/ProfileCompletionModal', () => ({
  default: ({ isOpen, focusItemId }: { isOpen: boolean; focusItemId?: string | null }) =>
    isOpen ? <div data-testid="profile-completion-modal" data-focus={focusItemId ?? ''} /> : null,
}));

import SetupSheet, { shouldPrompt, SETUP_SHEET_COOLDOWN_DAYS } from '../SetupSheet';
import { useUserStore } from '../../../store/userStore';

const INCOMPLETE = {
  user_id: 'u1',
  email: 'kim@campus.edu',
  name: 'Kim',
  username: 'kim',
  avatar_url: '/uploads/defaults/default-avatar.png',
  bio: '',
  campus: 'Main Campus',
  major: 'CS',
  email_verified: false,
};

function renderSheet() {
  return render(
    <MemoryRouter>
      <SetupSheet />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  navigateMock.mockReset();
  useUserStore.setState({ user: INCOMPLETE as never });
});

afterEach(cleanup);

describe('SetupSheet prompt gating', () => {
  it('prompts when it has never been dismissed', () => {
    expect(shouldPrompt()).toBe(true);
  });

  it('does not prompt while inside the cooldown after being dismissed', () => {
    localStorage.setItem(STORAGE_KEY, String(Date.now()));
    expect(shouldPrompt()).toBe(false);
  });

  it('prompts again once the cooldown has expired with steps still outstanding', () => {
    const elapsedMs = (SETUP_SHEET_COOLDOWN_DAYS + 1) * 24 * 60 * 60 * 1000;
    localStorage.setItem(STORAGE_KEY, String(Date.now() - elapsedMs));
    expect(shouldPrompt()).toBe(true);
  });
});

describe('SetupSheet rendering', () => {
  it('lists the outstanding steps and stays hidden once dismissed', async () => {
    renderSheet();

    expect(screen.getByText('Finish setting up')).toBeTruthy();
    expect(screen.getByText('Verify your email')).toBeTruthy();
    expect(screen.getByText('Add a profile photo')).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByText("I'll do this later")); });
    expect(screen.queryByText('Finish setting up')).toBeNull();

    // The dismissal is persisted, so a remount does not re-prompt.
    expect(localStorage.getItem(STORAGE_KEY)).toBeTruthy();
    cleanup();
    renderSheet();
    expect(screen.queryByText('Finish setting up')).toBeNull();
  });

  it('routes the email step to verification', async () => {
    renderSheet();
    await act(async () => { fireEvent.click(screen.getByText('Verify your email')); });
    expect(navigateMock).toHaveBeenCalledWith('/verify-email');
  });

  it('opens the profile editor focused on the photo step', async () => {
    renderSheet();
    await act(async () => { fireEvent.click(screen.getByText('Add a profile photo')); });
    await waitFor(() => expect(screen.getByTestId('profile-completion-modal')).toBeTruthy());
    expect(screen.getByTestId('profile-completion-modal').getAttribute('data-focus')).toBe('avatar');
  });

  it('renders nothing when the account is already set up', () => {
    useUserStore.setState({
      user: { ...INCOMPLETE, email_verified: true, avatar_url: 'https://cdn/real.jpg', bio: 'Third-year CS' } as never,
    });
    renderSheet();
    expect(screen.queryByText('Finish setting up')).toBeNull();
  });
});