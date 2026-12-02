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
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

import ReportListing from '../ReportListing';

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/marketplace/report/L7']}>
      <Routes>
        <Route path="/marketplace/report/:id" element={<ReportListing />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Scam or fraud')).toBeTruthy());
}

const submitReport = () => fireEvent.submit(document.querySelector('form') as HTMLFormElement);

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  showError.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: { listing: { listing_id: 'L7', title: 'Suspicious Textbook', price: 100 } } });
  apiPost.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('ReportListing — the form', () => {
  it('lists the report reasons with their explanations', async () => {
    await loaded();
    expect(screen.getByText('Scam or fraud')).toBeTruthy();
    expect(screen.getByText('The seller or listing appears to be trying to defraud buyers.')).toBeTruthy();
  });

  it('locks the submit control until a reason is chosen', async () => {
    await loaded();
    expect((screen.getByText('Submit Report') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { fireEvent.click(screen.getByText('Spam')); });
    expect((screen.getByText('Submit Report') as HTMLButtonElement).disabled).toBe(false);
  });

  it('sends the chosen reason with any extra context', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Misleading listing')); });
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Add details that will help our moderation team review this listing...'), {
        target: { value: 'Photos are of a different edition' },
      });
    });
    await act(async () => { submitReport(); });

    expect(apiPost).toHaveBeenCalledWith('/marketplace/listings/L7/report', {
      reason: 'misleading',
      details: 'Photos are of a different edition',
    });
  });

  it('sends an empty detail when none was written', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Spam')); });
    await act(async () => { submitReport(); });

    expect(apiPost).toHaveBeenCalledWith('/marketplace/listings/L7/report', { reason: 'spam', details: '' });
  });

  it('confirms the report once it is filed', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Inappropriate content')); });
    await act(async () => { submitReport(); });

    await waitFor(() => expect(screen.getByText('Report Received')).toBeTruthy());
    expect(screen.getByText('Under Review')).toBeTruthy();
  });

  it('reports a failure and stays on the form', async () => {
    apiPost.mockRejectedValue({ response: { data: { message: 'You already reported this listing' } } });
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Duplicate listing')); });
    await act(async () => { submitReport(); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('You already reported this listing'));
    expect(navigateMock).not.toHaveBeenCalled();
  });
});