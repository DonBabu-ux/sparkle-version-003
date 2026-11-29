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

import Ads from '../Ads';

function renderPage() {
  render(
    <MemoryRouter>
      <Ads />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Available balance')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: { wallet: { available_balance: 250000 } } });
});

afterEach(cleanup);

describe('Ads — the campaign page', () => {
  it('shows the wallet balance in whole shillings', async () => {
    await loaded();
    // The wallet counts cents; the page divides by 100 before display.
    expect(screen.getByText('KES 2,500.00')).toBeTruthy();
  });

  it('a zero balance is shown as zero, not blank', async () => {
    apiGet.mockResolvedValue({ data: { wallet: { available_balance: 0 } } });
    renderPage();
    await waitFor(() => expect(screen.getByText('KES 0.00')).toBeTruthy());
  });

  it('a missing wallet falls back to a zero balance', async () => {
    apiGet.mockResolvedValue({ data: {} });
    renderPage();
    await waitFor(() => expect(screen.getByText('KES 0.00')).toBeTruthy());
  });

  it('a failed wallet load still renders the page at zero', async () => {
    apiGet.mockRejectedValue(new Error('offline'));
    renderPage();
    await waitFor(() => expect(screen.getByText('KES 0.00')).toBeTruthy());
  });

  it('routes to the wallet to top up', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Add funds')); });
    expect(navigateMock).toHaveBeenCalledWith('/professional-dashboard');
  });
});