// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const navigateMock = vi.fn();

vi.mock('../../api/api', () => ({ default: { get: (...a: unknown[]) => apiGet(...a) } }));
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

import WalletHistory from '../WalletHistory';

const TXNS = [
  { transaction_id: 't1', type: 'Deposit', amount: 50000, status: 'Completed', reference: 'REF-DEP-1', created_at: new Date().toISOString() },
  { transaction_id: 't2', type: 'Withdrawal', amount: 20000, status: 'Pending', reference: 'REF-WD-2', created_at: new Date().toISOString() },
  { transaction_id: 't3', type: 'Revenue', amount: 1500, status: 'Failed', reference: 'REF-REV-3', created_at: new Date().toISOString() },
];

function renderPage() {
  render(
    <MemoryRouter>
      <WalletHistory />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Deposit')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: { success: true, transactions: TXNS, pagination: { totalPages: 3 } } });
});

afterEach(cleanup);

describe('WalletHistory — the ledger', () => {
  it('lists the transactions with their amounts and statuses', async () => {
    await loaded();
    // References are unique to the ledger rows (the filters also carry labels
    // like "Deposit" and "Completed").
    expect(screen.getByText(/REF-DEP-1/)).toBeTruthy();
    expect(screen.getByText(/REF-WD-2/)).toBeTruthy();
    expect(screen.getByText(/REF-REV-3/)).toBeTruthy();
  });

  it('shows deposits as credits and withdrawals as debits', async () => {
    await loaded();
    // Amount is stored in cents; the sign is glued to the currency.
    expect(screen.getByText('+KES 500.00')).toBeTruthy();
    expect(screen.getByText('\u2212KES 200.00')).toBeTruthy();
    // Revenue is a credit even though it is not a deposit.
    expect(screen.getByText('+KES 15.00')).toBeTruthy();
  });

  it('filters by type through the API', async () => {
    await loaded();
    await act(async () => { fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Withdrawal' } }); });
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/wallet/history', expect.objectContaining({
      params: expect.objectContaining({ type: 'Withdrawal', page: 1, limit: 12 }),
    })));
  });

  it('filters by status through the API', async () => {
    await loaded();
    await act(async () => { fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'Failed' } }); });
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/wallet/history', expect.objectContaining({
      params: expect.objectContaining({ status: 'Failed' }),
    })));
  });

  it('narrows by the local search over reference and type', async () => {
    await loaded();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search reference or transaction type...'), { target: { value: 'REF-WD' } });
    });
    expect(screen.queryByText(/REF-DEP-1/)).toBeNull();
    expect(screen.getByText(/REF-WD-2/)).toBeTruthy();
  });

  it('shows an empty state when nothing matches', async () => {
    apiGet.mockResolvedValue({ data: { success: true, transactions: [], pagination: { totalPages: 1 } } });
    renderPage();
    await waitFor(() => expect(screen.getByText('No transactions found')).toBeTruthy());
  });
});

describe('WalletHistory — paging', () => {
  it('keeps prev disabled on the first page', async () => {
    await loaded();
    expect((screen.getByText('Prev') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText('Next') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();
  });

  it('advances and fetches the next page', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Next')); });

    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/wallet/history', expect.objectContaining({
      params: expect.objectContaining({ page: 2 }),
    })));
    await waitFor(() => expect(screen.getByText('Page 2 of 3')).toBeTruthy());
  });
});