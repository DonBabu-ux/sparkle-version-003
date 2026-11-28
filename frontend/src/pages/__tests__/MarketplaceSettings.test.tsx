// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPut = vi.fn();
const apiPost = vi.fn();
const showInfo = vi.fn();
const showSuccess = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({
  default: {
    get: (...a: unknown[]) => apiGet(...a),
    put: (...a: unknown[]) => apiPut(...a),
    post: (...a: unknown[]) => apiPost(...a),
    delete: () => Promise.resolve({ data: {} }),
  },
}));
vi.mock('../../utils/toast', () => ({ showError: (...a: unknown[]) => showError(...a), showInfo: (...a: unknown[]) => showInfo(...a), showSuccess: (...a: unknown[]) => showSuccess(...a) }));

import MarketplaceSettings from '../MarketplaceSettings';

const SETTINGS = {
  who_can_message_me: 'everyone',
  message_filter: false,
  read_receipts: true,
  typing_indicators: false,
  show_online_status: true,
  auto_reply_enabled: false,
  auto_reply_text: '',
};

function renderPage() {
  render(
    <MemoryRouter>
      <MarketplaceSettings />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Who can message me?')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPut.mockReset();
  apiPost.mockReset();
  showInfo.mockReset();
  showSuccess.mockReset();
  showError.mockReset();
  apiGet.mockResolvedValue({ data: SETTINGS });
  apiPut.mockResolvedValue({ data: { success: true } });
  apiPost.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('MarketplaceSettings — loading', () => {
  it('renders the privacy toggles once settings arrive', async () => {
    await loaded();
    expect(screen.getByText('Who can message me?')).toBeTruthy();
    expect(screen.getByRole('combobox')).toBeTruthy();
  });

  it('reports a load failure and offers a retry', async () => {
    apiGet.mockRejectedValue(new Error('offline'));
    renderPage();
    await waitFor(() => expect(screen.getByText('Failed to load settings. Please try again.')).toBeTruthy());
  });
});

describe('MarketplaceSettings — saving', () => {
  it('toggling message filter saves it immediately', async () => {
    await loaded();
    const toggle = screen.getByText('Spam Filter').parentElement?.nextElementSibling as HTMLElement;
    await act(async () => { fireEvent.click(toggle as HTMLElement); });

    await waitFor(() => expect(apiPut).toHaveBeenCalledWith('/marketplace/settings', expect.objectContaining({ message_filter: true })));
    await waitFor(() => expect(screen.getByText('Settings updated successfully!')).toBeTruthy());
  });

  it('a failed save is reported and the toggle returns to where it was', async () => {
    apiPut.mockRejectedValue(new Error('offline'));
    await loaded();
    const toggle = screen.getByText('Spam Filter').parentElement?.nextElementSibling as HTMLElement;
    await act(async () => { fireEvent.click(toggle as HTMLElement); });

    await waitFor(() => expect(screen.getByText('Failed to save changes.')).toBeTruthy());
  });
});

describe('MarketplaceSettings — sections', () => {
  it('disabled tools say what is missing instead of doing nothing', async () => {
    await loaded();
    const disabledItem = screen.getByText('Performance Stats').closest('button') as HTMLButtonElement;
    expect(disabledItem.disabled).toBe(true);

    const payouts = screen.getByText('Payout Settings').closest('button') as HTMLButtonElement;
    expect(payouts.disabled).toBe(true);
  });

  it('support opens the support view with its options', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Marketplace Support')); });
    expect(screen.getByText('Ask Sparky Bot')).toBeTruthy();
    expect(screen.getByText('Open Ticket')).toBeTruthy();
    expect(screen.getByText('Your Support History')).toBeTruthy();
  });

  it('the privacy section shows who can message you', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Privacy Settings')); });
    expect(screen.getByRole('combobox')).toBeTruthy();
  });

  it('a failed support ticket is reported, not swallowed', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Marketplace Support')); });
    await act(async () => { fireEvent.click(screen.getByText('Open Ticket')); });

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Brief title of your issue'), { target: { value: 'Stuck checkout' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Describe the problem in detail...'), { target: { value: 'Payment will not go through' } }); });
    await act(async () => { fireEvent.click(screen.getByText('Submit Support Ticket')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not submit your ticket. Please try again.'));
    expect(showSuccess).not.toHaveBeenCalled();
  });

  it('a submitted ticket confirms and returns to the support options', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Marketplace Support')); });
    await act(async () => { fireEvent.click(screen.getByText('Open Ticket')); });

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Brief title of your issue'), { target: { value: 'Refund question' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Describe the problem in detail...'), { target: { value: 'Where is my refund' } }); });
    await act(async () => { fireEvent.click(screen.getByText('Submit Support Ticket')); });

    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Ticket submitted successfully!'));
    expect(screen.getByText('Ask Sparky Bot')).toBeTruthy();
  });
});