// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const showError = vi.fn();
const navigateMock = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('../../utils/toast', () => ({ showError: (...a: unknown[]) => showError(...a) }));
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateMock, useParams: () => ({ listingId: 'L7' }) };
});

import MarketplaceOrder from '../MarketplaceOrder';
import { useUserStore } from '../../store/userStore';

const LISTING = { listing_id: 'L7', title: 'Scientific Calculator', price: 1200, seller_username: 'samira', image_url: '' };

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/marketplace/order?listingId=L7']}>
      <Routes>
        <Route path="/marketplace/order" element={<MarketplaceOrder />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Scientific Calculator')).toBeTruthy());
}

const submit = () => screen.getByRole('button', { name: /Send Request to Seller/i });

/** The meetup time control has no accessible name, so it is found by type. */
const timeInput = () => document.querySelector('input[type="datetime-local"]') as HTMLInputElement;

/**
 * A datetime-local value in the machine's own timezone — a UTC-sliced string
 * lands in the past east of Greenwich and gets rejected.
 */
function localDateTime(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  showError.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: { success: true, listing: LISTING } });
  apiPost.mockResolvedValue({ data: { success: true, order_id: 'O1' } });
  useUserStore.setState({ user: { user_id: 'me-1', campus: 'Main Campus' } });
});

afterEach(cleanup);

describe('MarketplaceOrder — the request form', () => {
  it('prefills the agreed price from the listing and the campus from the user', async () => {
    await loaded();
    expect((screen.getByDisplayValue('1200') as HTMLInputElement).value).toBe('1200');
    expect((screen.getByDisplayValue('Main Campus') as HTMLInputElement).value).toBe('Main Campus');
  });

  it('will not send a request without a meetup location', async () => {
    await loaded();
    expect((submit() as HTMLButtonElement).disabled).toBe(true);
  });

  it('reports a listing that has gone away', async () => {
    apiGet.mockResolvedValue({ data: { success: false } });
    renderPage();
    await waitFor(() => expect(screen.getByText('This listing is no longer available.')).toBeTruthy());
  });
});

describe('MarketplaceOrder — placing it', () => {
  const fillLocation = async () => {
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Student Union, Library Gate'), { target: { value: 'Library Gate' } }); });
  };

  it('sends the agreed price, location and campus', async () => {
    await loaded();
    await fillLocation();
    await act(async () => { fireEvent.click(submit()); });

    expect(apiPost).toHaveBeenCalledWith('/marketplace/order', expect.objectContaining({
      listingId: 'L7', agreedPrice: 1200, location: 'Library Gate', campus: 'Main Campus', scheduledTime: null,
    }));
    await waitFor(() => expect(screen.getByText('Request Sent')).toBeTruthy());
  });

  it('refuses a meetup time in the past', async () => {
    await loaded();
    await fillLocation();
    await act(async () => { fireEvent.change(timeInput(), { target: { value: '2020-01-01T10:00' } }); });
    await act(async () => { fireEvent.click(submit()); });

    await waitFor(() => expect(screen.getByText('Choose a meetup time in the future.')).toBeTruthy());
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('converts a valid meetup time to an ISO instant', async () => {
    await loaded();
    await fillLocation();
    const soon = localDateTime(new Date(Date.now() + 2 * 3600_000));
    await act(async () => { fireEvent.change(timeInput(), { target: { value: soon } }); });
    await act(async () => { fireEvent.click(submit()); });

    const payload = apiPost.mock.calls[0][1] as { scheduledTime: string };
    expect(payload.scheduledTime).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('reports a rejected request', async () => {
    apiPost.mockRejectedValue({ response: { data: { message: 'You cannot buy your own listing' } } });
    await loaded();
    await fillLocation();
    await act(async () => { fireEvent.click(submit()); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('You cannot buy your own listing'));
  });

  it('reports a response that did not place the order', async () => {
    // A 200 that queued nothing must not leave the buyer with no feedback.
    apiPost.mockResolvedValue({ data: { success: false, message: 'Seller paused new orders' } });
    await loaded();
    await fillLocation();
    await act(async () => { fireEvent.click(submit()); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Seller paused new orders'));
    expect(screen.queryByText(/Request sent/i)).toBeNull();
  });
});