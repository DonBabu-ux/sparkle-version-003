// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const navigateMock = vi.fn();

vi.mock('../../api/api', () => ({ default: { get: (...a: unknown[]) => apiGet(...a) } }));
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateMock };
});

import Orders from '../Orders';
import { useUserStore } from '../../store/userStore';

const ME = { user_id: 'me-1', id: 'me-1', username: 'me' };

const ORDERS = [
  {
    order_id: 'ORD123456', listing_id: 'L1', listing_title: 'Physics Notes', amount: 1200,
    currency: 'KES', buyer_id: 'me-1', buyer_username: 'me', seller_id: 'you-2', seller_username: 'samira',
    status: 'completed', created_at: '2026-02-02T09:00:00.000Z',
  },
  {
    order_id: 'ORD999999', listing_id: 'L2', amount: 350, agreed_price: 400, currency: 'USD',
    buyer_id: 'buy-9', buyer_username: 'leo', seller_id: 'me-1', seller_username: 'me',
    status: 'cancelled', created_at: '2026-02-01T09:00:00.000Z',
  },
];

function renderPage() {
  render(
    <MemoryRouter>
      <Orders />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Physics Notes')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: { orders: ORDERS } });
  useUserStore.setState({ user: ME });
});

afterEach(cleanup);

describe('Orders — history', () => {
  it('lists the orders with short ids and statuses', async () => {
    await loaded();
    expect(screen.getByText('#123456')).toBeTruthy();
    expect(screen.getByText('completed')).toBeTruthy();
    expect(screen.getByText('cancelled')).toBeTruthy();
  });

  it('shows the price, preferring the agreed price over the original', async () => {
    await loaded();
    expect(screen.getByText(/KES\s*1,200/)).toBeTruthy();
    expect(screen.getByText(/USD\s*400/)).toBeTruthy();
  });

  it('names the counterparty from whichever side is not me', async () => {
    await loaded();
    // I bought from samira…
    expect(screen.getByText('With @samira')).toBeTruthy();
    // …and sold to leo.
    expect(screen.getByText('With @leo')).toBeTruthy();
  });

  it('falls back to a generic title and status when the order has neither', async () => {
    // No listing_title and no status: the row must still read as an order.
    apiGet.mockResolvedValue({ data: { orders: [{ order_id: 'X1', created_at: new Date().toISOString() }] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('Marketplace Item')).toBeTruthy());
    expect(screen.getByText('Pending')).toBeTruthy();
  });

  it('opens the order detail on click', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Physics Notes')); });
    expect(navigateMock).toHaveBeenCalledWith('/marketplace/orders/ORD123456');
  });
});

describe('Orders — empty and failed states', () => {
  it('offers a route into the market when there is no history', async () => {
    apiGet.mockResolvedValue({ data: { orders: [] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('No orders found')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('Start Shopping')); });
    expect(navigateMock).toHaveBeenCalledWith('/marketplace');
  });

  it('offers a retry after a failed fetch, and the retry works', async () => {
    apiGet.mockRejectedValueOnce(new Error('offline'));
    renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /try again/i })); });
    await waitFor(() => expect(screen.getByText('Physics Notes')).toBeTruthy());
  });

  it('the back control goes to the market', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByRole('button')[0]); });
    expect(navigateMock).toHaveBeenCalledWith('/marketplace');
  });
});