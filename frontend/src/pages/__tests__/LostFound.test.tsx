// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const apiDelete = vi.fn();
const confirmMock = vi.fn();
const showSuccess = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a), delete: (...a: unknown[]) => apiDelete(...a) },
}));
vi.mock('../../store/dialogStore', () => ({ confirmDialog: (...a: unknown[]) => confirmMock(...a) }));
vi.mock('../../utils/toast', () => ({ showSuccess: (...a: unknown[]) => showSuccess(...a), showError: (...a: unknown[]) => showError(...a) }));

import LostFound from '../LostFound';
import { useUserStore } from '../../store/userStore';

const ME = { user_id: 'me-1', id: 'me-1', username: 'me' };
const MINE = { id: 'f1', title: 'Lost student card', description: 'Blue lanyard', type: 'lost', category: 'Cards', location: 'Library', reporter_id: 'me-1', reporter_username: 'me' };
const THEIRS = { id: 'f2', title: 'Found umbrella', description: 'Black, near the canteen', type: 'found', category: 'Accessories', location: 'Canteen', reporter_id: 'you-9', reporter_username: 'kim' };

function renderPage() {
  render(
    <MemoryRouter>
      <LostFound />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Lost student card')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  apiDelete.mockReset();
  confirmMock.mockReset();
  showSuccess.mockReset();
  showError.mockReset();
  apiGet.mockResolvedValue({ data: { items: [MINE, THEIRS] } });
  apiPost.mockResolvedValue({ data: { success: true } });
  apiDelete.mockResolvedValue({ data: { success: true } });
  confirmMock.mockResolvedValue(true);
  useUserStore.setState({ user: ME });
});

afterEach(cleanup);

describe('LostFound — the board', () => {
  it('lists both kinds with their badges and metadata', async () => {
    await loaded();
    // 'Lost'/'Found' are both the filter tabs and the item badges.
    expect(screen.getByRole('button', { name: 'Lost' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Found' })).toBeTruthy();
    expect(screen.getAllByText('Lost').length).toBeGreaterThan(1);
    expect(screen.getAllByText('Found').length).toBeGreaterThan(1);
    expect(screen.getByText('Library')).toBeTruthy();
    expect(screen.getByText('@kim')).toBeTruthy();
  });

  it('shows placeholders for the fields an item is missing', async () => {
    apiGet.mockResolvedValue({ data: { items: [{ id: 'f3', title: 'Bare item', type: 'lost', reporter_username: 'someone' }] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('General')).toBeTruthy());
    expect(screen.getByText('Campus-wide')).toBeTruthy();
    expect(screen.getByText('No details provided.')).toBeTruthy();
    expect(screen.getByText('No photo')).toBeTruthy();
  });

  it('filters by the local search box across title, description and category', async () => {
    await loaded();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search items...'), { target: { value: 'umbrella' } });
    });
    expect(screen.queryByText('Lost student card')).toBeNull();
    expect(screen.getByText('Found umbrella')).toBeTruthy();
  });

  it('matching is case-insensitive', async () => {
    await loaded();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search items...'), { target: { value: 'UMBRELLA' } });
    });
    expect(screen.getByText('Found umbrella')).toBeTruthy();
  });
});

describe('LostFound — filters refetch', () => {
  it('asks the API for the selected type', async () => {
    await loaded();
    expect(apiGet).toHaveBeenCalledWith('/lost-found?type=all');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Lost' })); });
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/lost-found?type=lost'));

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Found' })); });
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/lost-found?type=found'));
  });
});

describe('LostFound — claiming someone else’s item', () => {
  it('sends the claim and confirms who was notified', async () => {
    await loaded();
    const claim = screen.getAllByRole('button').find((b) => b.textContent?.includes('Claim item'));
    expect(claim).toBeTruthy();

    await act(async () => { fireEvent.click(claim as HTMLElement); });
    expect(apiPost).toHaveBeenCalledWith('/lost-found/f2/claim');
    expect(showSuccess).toHaveBeenCalledWith('Claim request sent to kim! They will be notified.');
  });

  it('reports a failure instead of claiming success', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    const claim = screen.getAllByRole('button').find((b) => b.textContent?.includes('Claim item'));
    await act(async () => { fireEvent.click(claim as HTMLElement); });

    expect(showError).toHaveBeenCalledWith('Failed to send claim request');
    expect(showSuccess).not.toHaveBeenCalled();
  });
});

describe('LostFound — resolving your own report', () => {
  it('asks first, then deletes and refetches', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Mark as resolved')); });

    expect(confirmMock).toHaveBeenCalledWith('Mark this item as resolved? It will be removed from the list.');
    expect(apiDelete).toHaveBeenCalledWith('/lost-found/f1');
    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2));
  });

  it('does nothing when the confirmation is dismissed', async () => {
    confirmMock.mockResolvedValue(false);
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Mark as resolved')); });

    expect(apiDelete).not.toHaveBeenCalled();
    expect(screen.getByText('Lost student card')).toBeTruthy();
  });

  it('reports a failure when the delete fails', async () => {
    apiDelete.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Mark as resolved')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Failed to resolve item'));
    expect(screen.getByText('Lost student card')).toBeTruthy();
  });

  it('shows resolve only on your own items', async () => {
    apiGet.mockResolvedValue({ data: { items: [THEIRS] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('Found umbrella')).toBeTruthy());
    expect(screen.queryByText('Mark as resolved')).toBeNull();
    expect(screen.getByText('Claim item')).toBeTruthy();
  });
});

describe('LostFound — reporting', () => {
  /** Step 1: what kind of report. */
  const openStep1 = async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByText('Report an item')[0]); });
    expect(screen.getByText('I lost something')).toBeTruthy();
  };

  /** Steps 1 → 2, choosing the category and the report type. */
  const toStep2 = async () => {
    await openStep1();
    await act(async () => { fireEvent.click(screen.getByText('I found something')); });
    await act(async () => { fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Keys' } }); });
    await act(async () => { fireEvent.click(screen.getAllByText('Continue')[0]); });
  };

  it('refetches the board with the new item after posting', async () => {
    await toStep2();
    apiGet.mockResolvedValue({ data: { items: [MINE, THEIRS, { id: 'f9', title: 'Keys', type: 'found', reporter_username: 'me' }] } });

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Silver laptop'), { target: { value: 'Keys' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Describe unique marks, colors, or details...'), { target: { value: 'Two keys on a ring' } }); });
    await act(async () => { fireEvent.click(screen.getAllByText('Continue')[0]); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Main Library, Blue Cafe...'), { target: { value: 'Gate B' } }); });
    await act(async () => { fireEvent.click(screen.getByText('Post report')); });

    expect(apiPost).toHaveBeenCalledWith('/lost-found', expect.objectContaining({
      title: 'Keys', location: 'Gate B', type: 'found', category: 'Keys',
    }));
    await waitFor(() => expect(screen.getByText('Keys')).toBeTruthy());
  });

  it('will not leave step 2 without an item name', async () => {
    await toStep2();
    const cont = screen.getAllByText('Continue')[0] as HTMLButtonElement;
    expect(cont.disabled).toBe(true);

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Silver laptop'), { target: { value: 'Notebook' } }); });
    expect((screen.getAllByText('Continue')[0] as HTMLButtonElement).disabled).toBe(false);
  });

  it('reports a failure and keeps the form open', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await toStep2();
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Silver laptop'), { target: { value: 'Wallet' } }); });
    await act(async () => { fireEvent.click(screen.getAllByText('Continue')[0]); });
    await act(async () => { fireEvent.click(screen.getByText('Post report')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Failed to post your report. Please try again.'));
    expect(screen.getByPlaceholderText('e.g. Main Library, Blue Cafe...')).toBeTruthy();
  });
});