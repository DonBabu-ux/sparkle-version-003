// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));

import DataCentre from '../DataCentre';
import { useUserStore } from '../../store/userStore';

const ME = { user_id: 'me-1', id: 'me-1', email: 'me@sparkle.local' };

function renderPage() {
  render(
    <MemoryRouter>
      <DataCentre />
    </MemoryRouter>,
  );
}

/** Wait for the page to settle past its initial fetches. */
async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Request Personal Data Export')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  apiGet.mockResolvedValue({ data: { history: [], success: true } });
  apiPost.mockResolvedValue({ data: { success: true, message: 'Queued' } });
  useUserStore.setState({ user: ME });
});

afterEach(cleanup);

describe('DataCentre — requesting an export', () => {
  it('queues the export and confirms it', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Request Personal Data Export')); });

    expect(apiPost).toHaveBeenCalledWith('/users/data-centre/export', expect.objectContaining({
      deliveryEmail: 'me@sparkle.local',
      isAlternate: false,
    }));
    await waitFor(() => expect(screen.getByText('Queued')).toBeTruthy());
  });

  it('refuses an alternate delivery address that is not an email', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByRole('radio')[1]); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Enter alternative email address'), { target: { value: 'not-an-email' } }); });
    await act(async () => { fireEvent.click(screen.getByText('Request Personal Data Export')); });

    expect(apiPost).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText('Please provide a valid alternate email address.')).toBeTruthy());
  });

  it('sends the alternate address when one is given', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByRole('radio')[1]); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Enter alternative email address'), { target: { value: 'other@sparkle.local' } }); });
    await act(async () => { fireEvent.click(screen.getByText('Request Personal Data Export')); });

    expect(apiPost).toHaveBeenCalledWith('/users/data-centre/export', expect.objectContaining({
      deliveryEmail: 'other@sparkle.local',
      isAlternate: true,
    }));
  });

  it('a rejected request reports the error', async () => {
    apiPost.mockRejectedValue({ response: { data: { error: 'Export limit reached' } } });
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Request Personal Data Export')); });

    await waitFor(() => expect(screen.getByText('Export limit reached')).toBeTruthy());
  });

  it('a 200 that did not queue anything is not shown as success', async () => {
    // The endpoint answered, but with nothing queued — that must read as a
    // failure rather than silence.
    apiPost.mockResolvedValue({ data: { success: false, message: 'Nothing to export' } });
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Request Personal Data Export')); });

    await waitFor(() => expect(screen.getByText('Nothing to export')).toBeTruthy());
  });

  it('a bare 200 with no message still says the export failed', async () => {
    apiPost.mockResolvedValue({ data: {} });
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Request Personal Data Export')); });

    await waitFor(() => expect(screen.getByText('Export could not be queued. Try again.')).toBeTruthy());
  });
});

describe('DataCentre — category selection', () => {
  it('sends the selected categories with the export', async () => {
    await loaded();
    // Default selection is the full set; drop one and it must be excluded.
    const chips = screen.getAllByRole('button').filter((b) => /Profile Information|Posts & Captions|Authored Comments|Sent Direct Messages|Moments & Stories|Groups & Clubs|Marketplace History|Preferences & Settings/.test(b.textContent || ''));
    expect(chips.length).toBeGreaterThan(1);
    await act(async () => { fireEvent.click(chips[1]); });
    await act(async () => { fireEvent.click(screen.getByText('Request Personal Data Export')); });

    const payload = apiPost.mock.calls[0][1] as { categories: string[] };
    expect(payload.categories.length).toBeLessThan(chips.length);
  });
});