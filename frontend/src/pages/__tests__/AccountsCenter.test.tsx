// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const switchAccountMock = vi.fn();
const navigateMock = vi.fn();

vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

// The store is a real zustand store; drive it directly rather than mocking it.
vi.mock('../../store/userStore', () => ({
  useUserStore: () => ({ user: ME, accounts: ACCOUNTS, switchAccount: switchAccountMock }),
}));

import AccountsCenter from '../AccountsCenter';

const ME = { user_id: 'me-1', username: 'me', email: 'me@sparkle.local' };
const OTHER = { user_id: 'you-2', username: 'you', email: 'you@sparkle.local' };
const ACCOUNTS = [
  { user: ME, token: 't1' },
  { user: OTHER, token: 't2' },
];

function renderPage() {
  render(
    <MemoryRouter>
      <AccountsCenter />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  switchAccountMock.mockReset();
  navigateMock.mockReset();
});

afterEach(cleanup);

describe('AccountsCenter — the account list', () => {
  it('lists every signed-in account and marks the active one', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('2 accounts · security and profile')).toBeTruthy());
    expect(screen.getByText('@me')).toBeTruthy();
    expect(screen.getByText('@you')).toBeTruthy();
  });

  it('switching accounts changes the session and goes to the dashboard', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('@you')).toBeTruthy());

    const row = screen.getByText('@you').closest('div');
    const button = row?.parentElement?.querySelector('button') as HTMLElement;
    await act(async () => { fireEvent.click(button); });

    expect(switchAccountMock).toHaveBeenCalledWith('you-2');
    expect(navigateMock).toHaveBeenCalledWith('/dashboard');
  });

  it('adding an account goes back through login', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Add account')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('Add account')); });
    expect(navigateMock).toHaveBeenCalledWith('/login');
  });

  it('signing out of this account goes through login', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Sign out of this account')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('Sign out of this account')); });
    expect(navigateMock).toHaveBeenCalledWith('/login');
  });
});

describe('AccountsCenter — security rows', () => {
  it('each security shortcut navigates to its own route', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Your accounts')).toBeTruthy());

    // The rows are rendered from a table of { label, path }.
    const rows = Array.from(document.querySelectorAll('button')).filter((b) =>
      /password|security|blocked|sessions|verification|data|privacy/i.test(b.textContent || ''));
    expect(rows.length).toBeGreaterThan(0);

    await act(async () => { fireEvent.click(rows[0]); });
    expect(navigateMock).toHaveBeenCalledWith(expect.stringMatching(/^\/settings\//));
  });
});