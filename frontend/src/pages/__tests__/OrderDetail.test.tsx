// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const apiGet = vi.fn();
const apiPatch = vi.fn();
const apiPost = vi.fn();
const showSuccess = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), patch: (...a: unknown[]) => apiPatch(...a), post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('../../utils/toast', () => ({ showSuccess: (...a: unknown[]) => showSuccess(...a), showError: (...a: unknown[]) => showError(...a) }));
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useParams: () => ({ orderId: 'O1' }),
  useNavigate: () => vi.fn(),
}));

import OrderDetail from '../OrderDetail';
import { useUserStore } from '../../store/userStore';

const ME = { user_id: 'me-1', id: 'me-1', username: 'me' };
const SELLER = { user_id: 'them-2', username: 'samira' };

const order = (over: Record<string, unknown> = {}) => ({
  order_id: 'O1',
  listing_id: 'L1',
  listing_title: 'Calculator',
  amount: 1200,
  buyer_id: ME.user_id,
  buyer_username: 'me',
  seller_id: SELLER.user_id,
  seller_username: 'samira',
  status: 'pending',
  created_at: new Date().toISOString(),
  ...over,
});

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/marketplace/orders/O1']}>
      <Routes>
        <Route path="/marketplace/orders/:orderId" element={<OrderDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Calculator')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPatch.mockReset();
  apiPost.mockReset();
  showSuccess.mockReset();
  showError.mockReset();
  apiGet.mockResolvedValue({ data: { order: order() } });
  apiPatch.mockResolvedValue({ data: { order: order() } });
  apiPost.mockResolvedValue({ data: { bothConfirmed: false } });
  useUserStore.setState({ user: ME });
});

afterEach(cleanup);

describe('OrderDetail — who sees what', () => {
  it('a seller gets accept and reject, not cancel', async () => {
    apiGet.mockResolvedValue({ data: { order: order({ buyer_id: SELLER.user_id, seller_id: ME.user_id }) } });
    renderPage();
    await waitFor(() => expect(screen.getByText('Waiting for seller')).toBeTruthy());

    expect(screen.getByText('Accept order')).toBeTruthy();
    expect(screen.getByText('Reject')).toBeTruthy();
    expect(screen.queryByText('Cancel request')).toBeNull();
  });

  it('a buyer gets cancel while the order waits', async () => {
    await loaded();
    expect(screen.getByRole('button', { name: /Cancel request/i })).toBeTruthy();
    expect(screen.queryByText('Accept')).toBeNull();
  });

  it('completion is locked until both sides confirm the meetup', async () => {
    apiGet.mockResolvedValue({ data: { order: order({ status: 'accepted', meetup_confirmed_by_buyer: 1 }) } });
    await loaded();

    expect(screen.getByText('You confirmed the meetup')).toBeTruthy();
    const complete = screen.getByText('Both people must confirm the meetup first') as HTMLButtonElement;
    expect(complete.disabled).toBe(true);
  });

  it('completing unlocks once both sides confirmed', async () => {
    apiGet.mockResolvedValue({
      data: { order: order({ status: 'accepted', meetup_confirmed_by_buyer: 1, meetup_confirmed_by_seller: 1 }) },
    });
    await loaded();
    expect((screen.getByText('Complete order') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('OrderDetail — acting', () => {
  it('a seller accepting patches the status and confirms', async () => {
    apiGet.mockResolvedValue({ data: { order: order({ buyer_id: SELLER.user_id, seller_id: ME.user_id }) } });
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Accept order')); });

    expect(apiPatch).toHaveBeenCalledWith('/marketplace/orders/O1/status', { status: 'accepted', reason: undefined });
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Order accepted'));
  });

  it('confirming a meetup says which side you are on', async () => {
    apiGet.mockResolvedValue({ data: { order: order({ status: 'accepted' }) } });
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('I met the other person')); });

    expect(apiPost).toHaveBeenCalledWith('/marketplace/orders/O1/confirm-meetup');
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Meetup confirmed. Waiting for the other person.'));
  });

  it('a two-sided confirmation is reported as such', async () => {
    apiGet.mockResolvedValue({ data: { order: order({ status: 'accepted' }) } });
    apiPost.mockResolvedValue({ data: { bothConfirmed: true } });
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('I met the other person')); });

    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Both sides confirmed the meetup. You can now complete the order.'));
  });

  it('a failed status change is reported', async () => {
    apiPatch.mockRejectedValue({ response: { data: { message: 'Order is already closed' } } });
    await loaded();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Cancel request/i })); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Order is already closed'));
  });
});

describe('OrderDetail — disputes', () => {
  const openDisputeSheet = async () => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Report problem/i })); });
  };

  it('opens a dispute with the reason picked and the description typed', async () => {
    apiGet.mockResolvedValue({ data: { order: order({ status: 'accepted' }) } });
    await loaded();
    await openDisputeSheet();

    fireEvent.change(screen.getByPlaceholderText(/what happened/i), {
      target: { value: 'Seller never showed up' },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Submit dispute/i })); });

    expect(apiPost).toHaveBeenCalledWith('/marketplace/orders/O1/dispute', {
      reason: 'item_not_as_described',
      description: 'Seller never showed up',
    });
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Dispute opened. Our team will review it.'));
  });

  it('sends the real reason instead of always reporting other', async () => {
    apiGet.mockResolvedValue({ data: { order: order({ status: 'accepted' }) } });
    await loaded();
    await openDisputeSheet();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Safety concern/i })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Submit dispute/i })); });

    expect(apiPost).toHaveBeenCalledWith('/marketplace/orders/O1/dispute', {
      reason: 'safety_concern',
      description: '',
    });
  });

  it('a sheet closed without sending opens nothing', async () => {
    apiGet.mockResolvedValue({ data: { order: order({ status: 'accepted' }) } });
    await loaded();
    await openDisputeSheet();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Not now/i })); });

    expect(apiPost).not.toHaveBeenCalled();
  });

  it('a failed dispute is reported', async () => {
    apiPost.mockRejectedValue({ response: { data: { message: 'Disputes are closed for this order' } } });
    apiGet.mockResolvedValue({ data: { order: order({ status: 'accepted' }) } });
    await loaded();
    await openDisputeSheet();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Submit dispute/i })); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Disputes are closed for this order'));
  });
});