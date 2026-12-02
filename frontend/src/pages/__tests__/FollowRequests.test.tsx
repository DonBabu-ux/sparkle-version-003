// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));

import FollowRequests from '../FollowRequests';

const REQUESTS = [
  { id: 'r1', username: 'newfan', name: 'New Fan', avatar_url: '' },
  { id: 'r2', username: 'oldpal', name: 'Old Pal', avatar_url: '' },
];

function renderPage() {
  render(
    <MemoryRouter>
      <FollowRequests />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('newfan')).toBeTruthy());
}

const rowFor = (username: string) => screen.getByText(username).closest('div.fr-card') as HTMLElement;
const buttonsIn = (el: HTMLElement) => Array.from(el.querySelectorAll('button'));

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  apiGet.mockResolvedValue({ data: REQUESTS });
  apiPost.mockResolvedValue({ data: { status: 'success' } });
});

afterEach(cleanup);

describe('FollowRequests — the pending list', () => {
  it('lists who is asking, and counts them', async () => {
    await loaded();
    expect(screen.getByText('newfan')).toBeTruthy();
    expect(screen.getByText('2 pending requests')).toBeTruthy();
  });

  it('uses the singular count for a single request', async () => {
    apiGet.mockResolvedValue({ data: [REQUESTS[0]] });
    renderPage();
    await waitFor(() => expect(screen.getByText('1 pending request')).toBeTruthy());
  });

  it('falls back to a default name when the profile has none', async () => {
    apiGet.mockResolvedValue({ data: [{ id: 'r1', username: 'nameless' }] });
    renderPage();
    await waitFor(() => expect(screen.getByText('Sparkle User')).toBeTruthy());
  });

  it('shows the empty state when nobody is waiting', async () => {
    apiGet.mockResolvedValue({ data: [] });
    renderPage();
    await waitFor(() => expect(screen.getByText('No Pending Requests')).toBeTruthy());
  });
});

describe('FollowRequests — deciding', () => {
  it('confirming posts to the accept route and drops the row', async () => {
    await loaded();
    await act(async () => { fireEvent.click(rowFor('newfan').querySelector('.fr-accept-btn') as HTMLElement); });

    expect(apiPost).toHaveBeenCalledWith('/users/follow-requests/r1/accept');
    await waitFor(() => expect(screen.queryByText('newfan')).toBeNull());
    expect(screen.getByText('oldpal')).toBeTruthy();
  });

  it('rejecting posts to the reject route and drops the row', async () => {
    await loaded();
    await act(async () => { fireEvent.click(rowFor('oldpal').querySelector('.fr-reject-btn') as HTMLElement); });

    expect(apiPost).toHaveBeenCalledWith('/users/follow-requests/r2/reject');
    await waitFor(() => expect(screen.queryByText('oldpal')).toBeNull());
  });

  it('locks both decisions while one is in flight', async () => {
    // Never resolves: the request is still in flight.
    apiPost.mockReturnValue(new Promise(() => {}));
    await loaded();
    const row = rowFor('newfan');
    await act(async () => { fireEvent.click(row.querySelector('.fr-accept-btn') as HTMLElement); });

    const btns = buttonsIn(row);
    expect(btns.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    expect(apiPost).toHaveBeenCalledTimes(1);
  });

  it('keeps the row listed when the decision fails', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(rowFor('newfan').querySelector('.fr-accept-btn') as HTMLElement); });

    expect(screen.getByText('newfan')).toBeTruthy();
    // And the controls come back, so the decision can be retried.
    const btns = buttonsIn(rowFor('newfan'));
    expect(btns.every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
  });

  it('deciding on two rows removes both', async () => {
    await loaded();
    await act(async () => {
      fireEvent.click(rowFor('newfan').querySelector('.fr-accept-btn') as HTMLElement);
      fireEvent.click(rowFor('oldpal').querySelector('.fr-reject-btn') as HTMLElement);
    });

    await waitFor(() => expect(screen.getByText('No Pending Requests')).toBeTruthy());
    expect(screen.queryByText('newfan')).toBeNull();
    expect(screen.queryByText('oldpal')).toBeNull();
  });
});