// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiDelete = vi.fn();
const apiPut = vi.fn();
const apiPost = vi.fn();
const confirmMock = vi.fn();
const showError = vi.fn();
const navigateMock = vi.fn();

vi.mock('../../api/api', () => ({
  default: {
    get: (...a: unknown[]) => apiGet(...a),
    delete: (...a: unknown[]) => apiDelete(...a),
    put: (...a: unknown[]) => apiPut(...a),
    post: (...a: unknown[]) => apiPost(...a),
  },
}));
vi.mock('../../store/dialogStore', () => ({ confirmDialog: (...a: unknown[]) => confirmMock(...a) }));
vi.mock('../../utils/toast', () => ({ showError: (...a: unknown[]) => showError(...a) }));
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateMock };
});
vi.mock('../../components/marketplace/MarketplaceImageSlider', () => ({ default: () => null }));

import MyListings from '../MyListings';

const ACTIVE = { listing_id: 'L1', title: 'Active Lamp', price: 30, status: 'active' };
const SOLD = { listing_id: 'L2', title: 'Sold Desk', price: 90, status: 'sold' };

function renderPage() {
  render(
    <MemoryRouter>
      <MyListings />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Active Lamp')).toBeTruthy());
}

/** The manage card keeps its actions in a 2-column grid below the title. */
const actionButton = (title: string, label: string) => {
  const card = screen.getByText(title).closest('div') as HTMLElement;
  let el: HTMLElement | null = card;
  while (el && !el.textContent?.includes('Mark Sold') && !el.textContent?.includes('Relist')) el = el.parentElement;
  const btn = Array.from((el as HTMLElement).querySelectorAll('button')).find((b) => b.textContent?.includes(label));
  if (!btn) throw new Error(`no ${label} button for ${title}`);
  return btn as HTMLElement;
};

beforeEach(() => {
  apiGet.mockReset();
  apiDelete.mockReset();
  apiPut.mockReset();
  apiPost.mockReset();
  confirmMock.mockReset();
  showError.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: { listings: [ACTIVE, SOLD] } });
  apiDelete.mockResolvedValue({ data: { success: true } });
  apiPut.mockResolvedValue({ data: { success: true } });
  apiPost.mockResolvedValue({ data: { success: true } });
  confirmMock.mockResolvedValue(true);
});

afterEach(cleanup);

describe('MyListings — the seller view', () => {
  it('lists the active and sold items with the right actions for each', async () => {
    await loaded();
    expect(screen.getByText('Active Lamp')).toBeTruthy();
    expect(screen.getByText('Sold Desk')).toBeTruthy();
    // Active items can be marked sold; sold items can be relisted.
    expect(screen.getByText('Mark Sold')).toBeTruthy();
    expect(screen.getByText('Relist')).toBeTruthy();
  });

  it('shows the empty state with a route into the sell flow', async () => {
    apiGet.mockResolvedValue({ data: { listings: [] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('No listings yet')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('Create First Listing')); });
    expect(navigateMock).toHaveBeenCalledWith('/marketplace/sell');
  });
});

describe('MyListings — actions', () => {
  it('View opens the listing', async () => {
    await loaded();
    await act(async () => { fireEvent.click(actionButton('Active Lamp', 'View')); });
    expect(navigateMock).toHaveBeenCalledWith('/marketplace/listings/L1');
  });

  it('Edit opens the sell flow with the listing to edit', async () => {
    await loaded();
    await act(async () => { fireEvent.click(actionButton('Active Lamp', 'Edit')); });
    expect(navigateMock).toHaveBeenCalledWith('/marketplace/sell?edit=L1');
  });

  it('Mark sold PUTs and refetches', async () => {
    await loaded();
    await act(async () => { fireEvent.click(actionButton('Active Lamp', 'Mark Sold')); });

    expect(apiPut).toHaveBeenCalledWith('/marketplace/listings/L1/sold');
    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2));
  });

  it('Relist POSTs and refetches', async () => {
    await loaded();
    await act(async () => { fireEvent.click(actionButton('Sold Desk', 'Relist')); });

    expect(apiPost).toHaveBeenCalledWith('/marketplace/listings/L2/relist');
    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2));
  });

  it('Delete asks first, then deletes and refetches', async () => {
    await loaded();
    await act(async () => { fireEvent.click(actionButton('Sold Desk', 'Delete')); });

    expect(confirmMock).toHaveBeenCalledWith('Are you sure you want to remove this listing?');
    expect(apiDelete).toHaveBeenCalledWith('/marketplace/listings/L2');
    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2));
  });

  it('a dismissed confirmation deletes nothing', async () => {
    confirmMock.mockResolvedValue(false);
    await loaded();
    await act(async () => { fireEvent.click(actionButton('Sold Desk', 'Delete')); });

    expect(apiDelete).not.toHaveBeenCalled();
  });

  it('surfaces the backend message when an action fails', async () => {
    apiPut.mockRejectedValue({ response: { data: { message: 'Listing is locked' } } });
    await loaded();
    await act(async () => { fireEvent.click(actionButton('Active Lamp', 'Mark Sold')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Listing is locked'));
  });

  it('falls back to a generic message when the failure has no body', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(actionButton('Sold Desk', 'Relist')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Failed to relist item'));
  });
});