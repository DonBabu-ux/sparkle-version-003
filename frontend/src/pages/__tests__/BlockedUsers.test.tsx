// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiDelete = vi.fn();
const confirmMock = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), delete: (...a: unknown[]) => apiDelete(...a) },
}));

vi.mock('../../store/dialogStore', () => ({ confirmDialog: (...a: unknown[]) => confirmMock(...a) }));

import BlockedUsers from '../BlockedUsers';

const BLOCKED = [
  { user_id: 'u1', username: 'spammer', name: 'Spam Account', avatar_url: '' },
  { user_id: 'u2', username: 'troll', name: 'Troll Face', avatar_url: '' },
];

function renderPage() {
  render(
    <MemoryRouter>
      <BlockedUsers />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Spam Account')).toBeTruthy());
}

/**
 * Icon-only / label-only controls are reached through the row that carries the
 * text: climb to the first ancestor that contains a button.
 */
function controlForText(text: string): HTMLElement {
  let el: HTMLElement | null = screen.getByText(text);
  while (el && !el.querySelector('button')) el = el.parentElement;
  const btn = el?.querySelector('button');
  if (!btn) throw new Error(`no control found for ${text}`);
  return btn as HTMLElement;
}

const unblockFor = (name: string) => controlForText(name);

beforeEach(() => {
  apiGet.mockReset();
  apiDelete.mockReset();
  confirmMock.mockReset();
  apiGet.mockResolvedValue({ data: BLOCKED });
  apiDelete.mockResolvedValue({ data: { status: 'success' } });
  confirmMock.mockResolvedValue(true);
});

afterEach(cleanup);

describe('BlockedUsers — list and search', () => {
  it('lists blocked users', async () => {
    await loaded();
    expect(screen.getByText('Spam Account')).toBeTruthy();
    expect(screen.getByText('@troll')).toBeTruthy();
  });

  it('filters by name and by username', async () => {
    await loaded();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search blocked users...'), { target: { value: 'TROLL' } });
    });
    expect(screen.queryByText('Spam Account')).toBeNull();
    expect(screen.getByText('Troll Face')).toBeTruthy();
  });

  it('distinguishes "no matches" from "no blocked users at all"', async () => {
    await loaded();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search blocked users...'), { target: { value: 'ghost' } });
    });
    expect(screen.getByText(/No users matching "ghost"/)).toBeTruthy();
    // Clearing the search brings the whole list back — it was never empty.
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search blocked users...'), { target: { value: '' } });
    });
    expect(screen.getByText('Spam Account')).toBeTruthy();
    expect(screen.getByText('Troll Face')).toBeTruthy();
  });

  it('shows the empty state without a search query when nobody is blocked', async () => {
    apiGet.mockResolvedValue({ data: [] });
    renderPage();
    await waitFor(() => expect(screen.getByText('No Blocked Users')).toBeTruthy());
    expect(screen.getByText(/haven't blocked any users yet/)).toBeTruthy();
  });
});

describe('BlockedUsers — unblocking', () => {
  it('asks for confirmation and removes the user once confirmed', async () => {
    await loaded();
    await act(async () => { fireEvent.click(unblockFor('Spam Account')); });

    expect(confirmMock).toHaveBeenCalledWith('Are you sure you want to unblock this user?');
    expect(apiDelete).toHaveBeenCalledWith('/users/block/u1');
    await waitFor(() => expect(screen.queryByText('Spam Account')).toBeNull());
    expect(screen.getByText('Troll Face')).toBeTruthy();
  });

  it('does nothing when the confirmation is dismissed', async () => {
    confirmMock.mockResolvedValue(false);
    await loaded();
    await act(async () => { fireEvent.click(unblockFor('Spam Account')); });

    expect(apiDelete).not.toHaveBeenCalled();
    expect(screen.getByText('Spam Account')).toBeTruthy();
  });

  it('keeps the user listed when the unblock request fails', async () => {
    apiDelete.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(unblockFor('Spam Account')); });

    // Silent failure: the row must stay, otherwise the user looks unblocked
    // when they are still blocked.
    expect(screen.getByText('Spam Account')).toBeTruthy();
  });

  it('unblocking two people in a row removes both', async () => {
    await loaded();
    // Two clicks before either request resolves — both handlers read the same
    // rendered list, so only a functional state update keeps both removals.
    await act(async () => {
      fireEvent.click(unblockFor('Spam Account'));
      fireEvent.click(unblockFor('Troll Face'));
    });

    await waitFor(() => expect(screen.queryByText('Troll Face')).toBeNull());
    expect(screen.queryByText('Spam Account')).toBeNull();
    expect(screen.getByText('No Blocked Users')).toBeTruthy();
  });
});