// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const navigateMock = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('../../utils/toast', () => ({ showError: (...a: unknown[]) => showError(...a) }));
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateMock };
});

import Support from '../Support';

const TICKETS = [
  { ticket_id: 'T1', subject: 'Seller never replied', category: 'marketplace', status: 'open', created_at: '2026-02-02T10:00:00.000Z' },
  { ticket_id: 'T2', subject: 'Cannot log in', category: 'account', status: 'in_progress', created_at: '2026-01-30T10:00:00.000Z' },
  { ticket_id: 'T3', subject: 'Payout missing', category: 'billing', status: 'resolved', created_at: '2026-01-20T10:00:00.000Z' },
];

function renderPage() {
  render(
    <MemoryRouter>
      <Support />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Seller never replied')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  navigateMock.mockReset();
  showError.mockReset();
  apiGet.mockResolvedValue({ data: { success: true, tickets: TICKETS } });
  apiPost.mockResolvedValue({ data: { success: true, ticketId: 'T9' } });
});

afterEach(cleanup);

describe('Support — ticket list', () => {
  it('lists the tickets with their status', async () => {
    await loaded();
    expect(screen.getByText('Seller never replied')).toBeTruthy();
    expect(screen.getByText('open')).toBeTruthy();
    expect(screen.getByText('in progress')).toBeTruthy();
    expect(screen.getByText('resolved')).toBeTruthy();
    // Category and date are shown together.
    expect(screen.getByText(/marketplace •/)).toBeTruthy();
  });

  it('opens the ticket detail on click', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Seller never replied')); });
    expect(navigateMock).toHaveBeenCalledWith('/support/ticket/T1');
  });

  it('shows the empty state with a shortcut into the form', async () => {
    apiGet.mockResolvedValue({ data: { success: true, tickets: [] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('No active support tickets')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('Need help? Create one now')); });
    expect(screen.getByText('Need a hand?')).toBeTruthy();
  });

  it('renders the FAQ', async () => {
    await loaded();
    expect(screen.getByText('How do I reset my password?')).toBeTruthy();
    expect(screen.getByText(/Settings → Security → Change Password/)).toBeTruthy();
  });
});

describe('Support — creating a ticket', () => {
  const openForm = async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Create Ticket')); });
  };

  it('toggles the form open and closed', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Create Ticket')); });
    expect(screen.getByText('Need a hand?')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('Create Ticket')); });
    expect(screen.queryByText('Need a hand?')).toBeNull();
  });

  it('submits the filled form, closes it, and refetches the list', async () => {
    await openForm();
    apiGet.mockResolvedValue({ data: { success: true, tickets: [...TICKETS, { ticket_id: 'T9', subject: 'App crashes', category: 'other', status: 'open', created_at: new Date().toISOString() }] } });

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Short summary of the issue'), { target: { value: 'App crashes' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Give us as much detail as possible...'), { target: { value: 'It crashes on open' } }); });
    // First combobox is the category, second is the priority.
    await act(async () => { fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'other' } }); });
    await act(async () => { fireEvent.click(screen.getByText('Send Support Request')); });

    expect(apiPost).toHaveBeenCalledWith('/support/tickets', expect.objectContaining({
      subject: 'App crashes',
      description: 'It crashes on open',
      category: 'other',
    }));
    await waitFor(() => expect(screen.queryByText('Need a hand?')).toBeNull());
    // The refetched list includes the new ticket.
    await waitFor(() => expect(screen.getByText('App crashes')).toBeTruthy());
  });

  it('keeps the form open and reports the failure when the submit fails', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await openForm();

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Short summary of the issue'), { target: { value: 'Broken' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Give us as much detail as possible...'), { target: { value: 'Very broken' } }); });
    await act(async () => { fireEvent.click(screen.getByText('Send Support Request')); });

    expect(showError).toHaveBeenCalledWith('Failed to submit ticket. Please try again.');
    expect(screen.getByText('Need a hand?')).toBeTruthy();
  });

  it('a response without success does not close the form', async () => {
    apiPost.mockResolvedValue({ data: { success: false } });
    await openForm();

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Short summary of the issue'), { target: { value: 'Rejected' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Give us as much detail as possible...'), { target: { value: 'Nope' } }); });
    await act(async () => { fireEvent.click(screen.getByText('Send Support Request')); });

    expect(screen.getByText('Need a hand?')).toBeTruthy();
  });

  it('the submit control is busy while the request is in flight', async () => {
    apiPost.mockReturnValue(new Promise(() => {}));
    await openForm();

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Short summary of the issue'), { target: { value: 'Pending' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Give us as much detail as possible...'), { target: { value: 'Waiting' } }); });
    await act(async () => { fireEvent.click(screen.getByText('Send Support Request')); });

    const btn = screen.getByText('Submitting...') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
});