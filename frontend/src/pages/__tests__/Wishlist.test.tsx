// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('../../utils/toast', () => ({ showError: (...a: unknown[]) => showError(...a) }));

// MarketplaceImageSlider reaches for layout objects jsdom does not implement.
vi.mock('../../components/marketplace/MarketplaceImageSlider', () => ({
  default: () => null,
}));

import Wishlist from '../Wishlist';

const SAVED = [
  { listing_id: 'L1', title: 'Calculus Textbook', price: 25, campus: 'Main Campus' },
  { listing_id: 'L2', title: 'Desk Lamp', price: 8, campus: 'North Campus' },
];

function renderPage() {
  render(
    <MemoryRouter>
      <Wishlist />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('You have 2 items saved for later')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  showError.mockReset();
  apiGet.mockResolvedValue({ data: { success: true, listings: SAVED } });
  apiPost.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('Wishlist — listing saved items', () => {
  it('shows the saved items and the count', async () => {
    await loaded();
    expect(screen.getByText('Calculus Textbook')).toBeTruthy();
    expect(screen.getByText('Desk Lamp')).toBeTruthy();
    expect(screen.getByText('Your Wishlist')).toBeTruthy();
  });

  it('shows the empty state with a route into the market', async () => {
    apiGet.mockResolvedValue({ data: { success: true, listings: [] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('Wishlist is empty')).toBeTruthy());
    expect(screen.getByText('You have 0 items saved for later')).toBeTruthy();
  });
});

describe('Wishlist — removing', () => {
  it('toggles the listing off the wishlist and drops the card', async () => {
    await loaded();
    const removeButtons = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-trash-2'));
    expect(removeButtons.length).toBe(2);

    await act(async () => { fireEvent.click(removeButtons[0]); });
    expect(apiPost).toHaveBeenCalledWith('/marketplace/listings/L1/wishlist');
    await waitFor(() => expect(screen.queryByText('Calculus Textbook')).toBeNull());
    expect(screen.getByText('You have 1 items saved for later')).toBeTruthy();
  });

  it('reports a failure and keeps the item saved', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    const removeButtons = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-trash-2'));

    await act(async () => { fireEvent.click(removeButtons[0]); });

    expect(showError).toHaveBeenCalledWith('Failed to remove item.');
    expect(screen.getByText('Calculus Textbook')).toBeTruthy();
  });

  it('removing two items quickly drops both, not just the last', async () => {
    await loaded();
    const removeButtons = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-trash-2'));
    await act(async () => {
      fireEvent.click(removeButtons[0]);
      fireEvent.click(removeButtons[1]);
    });

    await waitFor(() => expect(screen.queryByText('Desk Lamp')).toBeNull());
    expect(screen.queryByText('Calculus Textbook')).toBeNull();
    expect(screen.getByText('Wishlist is empty')).toBeTruthy();
  });
});

describe('Wishlist — failures', () => {
  it('offers a retry after a failed fetch, and the retry works', async () => {
    apiGet.mockRejectedValueOnce(new Error('offline'));
    renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy());

    // A second call succeeds.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /try again/i })); });
    await waitFor(() => expect(screen.getByText('Calculus Textbook')).toBeTruthy());
  });

  it('a response without success:true shows the empty state, not a stale list', async () => {
    apiGet.mockResolvedValue({ data: { success: false } });
    renderPage();
    await waitFor(() => expect(screen.getByText('Wishlist is empty')).toBeTruthy());
  });
});