// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiPost = vi.fn();
const showSuccess = vi.fn();
const showError = vi.fn();
const navigateMock = vi.fn();

vi.mock('../../../api/api', () => ({
  default: { post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('../../../utils/toast', () => ({
  showSuccess: (...a: unknown[]) => showSuccess(...a),
  showError: (...a: unknown[]) => showError(...a),
}));
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

import UrgentReportModal from '../UrgentReportModal';

function renderModal() {
  render(
    <MemoryRouter>
      <UrgentReportModal onClose={() => {}} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  apiPost.mockReset();
  showSuccess.mockReset();
  showError.mockReset();
  navigateMock.mockReset();
  apiPost.mockResolvedValue({ data: { success: true, ticketId: 'SPK-TKT-123456', message: 'Ticket created.' } });
});

afterEach(cleanup);

describe('UrgentReportModal', () => {
  it('shows the urgent report header and the submit control is disabled until a description is entered', async () => {
    renderModal();
    expect(screen.getByText('Urgent Report')).toBeTruthy();
    expect((screen.getByText('Send Urgent Report') as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByPlaceholderText(/Describe the issue/), {
      target: { value: 'My payment is stuck.' },
    });
    await waitFor(() =>
      expect((screen.getByText('Send Urgent Report') as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it('files the ticket as an urgent priority', async () => {
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("Short summary of what's wrong"), {
      target: { value: 'Cannot log in' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Describe the issue/), {
      target: { value: 'Account locked after password reset.' },
    });

    await act(async () => { fireEvent.click(screen.getByText('Send Urgent Report')); });

    await waitFor(() => expect(apiPost).toHaveBeenCalled());
    const [url, payload] = apiPost.mock.calls[0];
    expect(url).toBe('/support/tickets');
    // Urgency is the point of this sheet: it must not be dropped.
    expect((payload as Record<string, unknown>).priority).toBe('urgent');
    expect(showSuccess).toHaveBeenCalled();
  });

  it('surfaces a failure and keeps the report open', async () => {
    apiPost.mockRejectedValue({ response: { data: { error: 'Server busy.' } } });
    renderModal();
    fireEvent.change(screen.getByPlaceholderText(/Describe the issue/), {
      target: { value: 'Something is broken.' },
    });

    await act(async () => { fireEvent.click(screen.getByText('Send Urgent Report')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Server busy.'));
    expect(showSuccess).not.toHaveBeenCalled();
    // Still open so the user does not lose what they typed.
    expect(screen.getByText('Urgent Report')).toBeTruthy();
  });
});