// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiDelete = vi.fn();
const confirmMock = vi.fn();
const showSuccess = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({
  default: {
    get: (...a: unknown[]) => apiGet(...a),
    delete: (...a: unknown[]) => apiDelete(...a),
  },
}));

vi.mock('../../store/dialogStore', () => ({
  confirmDialog: (...a: unknown[]) => confirmMock(...a),
}));

vi.mock('../../utils/toast', () => ({ showSuccess: (...a: unknown[]) => showSuccess(...a), showError: (...a: unknown[]) => showError(...a) }));

import SearchHistory from '../SearchHistory';

const ROWS = [
  { id: 'h1', query: 'library hours', searched_at: '2026-02-01T09:15:00.000Z' },
  { id: 'h2', query: 'exam timetable', searched_at: '2026-02-01T17:42:00.000Z' },
];

function renderPage() {
  const utils = render(
    <MemoryRouter>
      <SearchHistory />
    </MemoryRouter>,
  );
  return utils;
}

/** Wait for the /search/history fetch to land and the rows to render. */
async function loaded() {
  const utils = renderPage();
  await waitFor(() => expect(screen.getByText('"library hours"')).toBeTruthy());
  return utils;
}

beforeEach(() => {
  apiGet.mockReset();
  apiDelete.mockReset();
  confirmMock.mockReset();
  showSuccess.mockReset();
  showError.mockReset();
  apiGet.mockResolvedValue({ data: { status: 'success', data: ROWS } });
  apiDelete.mockResolvedValue({ data: { status: 'success' } });
  confirmMock.mockResolvedValue(true);
});

afterEach(cleanup);

describe('SearchHistory — listing', () => {
  it('shows the searches grouped under their date', async () => {
    await loaded();
    expect(screen.getByText('"library hours"')).toBeTruthy();
    expect(screen.getByText('"exam timetable"')).toBeTruthy();
    // Both rows share the UTC date the fixture uses.
    expect(screen.getByText(/February 1, 2026/i)).toBeTruthy();
  });

  it('shows the empty state with a route into search when there is nothing', async () => {
    apiGet.mockResolvedValue({ data: { status: 'success', data: [] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('No history')).toBeTruthy());
    expect(screen.queryByText('Clear All')).toBeNull();
  });

  it('keeps the Clear All control hidden until there is something to clear', async () => {
    apiGet.mockResolvedValue({ data: { status: 'success', data: [] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('No history')).toBeTruthy());
    expect(screen.queryByText('Clear All')).toBeNull();
  });
});

/**
 * The delete control is an icon-only button with no accessible name, so it is
 * reached through the row that carries the query text.
 */
function deleteButtonFor(query: string): HTMLElement {
  let el: HTMLElement | null = screen.getByText(`"${query}"`);
  while (el && !el.querySelector('button')) el = el.parentElement;
  const btn = el?.querySelector('button');
  if (!btn) throw new Error(`no delete button for ${query}`);
  return btn as HTMLElement;
}

describe('SearchHistory — deleting one entry', () => {
  it('removes the row and confirms the deletion', async () => {
    await loaded();
    await act(async () => { fireEvent.click(deleteButtonFor('library hours')); });

    // The row is gone without waiting for a refetch.
    await waitFor(() => expect(screen.queryByText('"library hours"')).toBeNull());
    expect(apiDelete).toHaveBeenCalledWith('/search/history/h1');
    expect(showSuccess).toHaveBeenCalledWith('Search deleted.');
  });

  it('keeps the row and reports the failure when the delete fails', async () => {
    apiDelete.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(deleteButtonFor('exam timetable')); });

    expect(showError).toHaveBeenCalledWith('Failed to delete.');
    expect(screen.getByText('"exam timetable"')).toBeTruthy();
  });
});

describe('SearchHistory — clearing everything', () => {
  it('asks first, and deletes nothing when dismissed', async () => {
    confirmMock.mockResolvedValue(false);
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Clear All')); });

    expect(confirmMock).toHaveBeenCalledWith('Delete all search history? This cannot be undone.');
    expect(apiDelete).not.toHaveBeenCalledWith('/search/history');
    expect(screen.getByText('"library hours"')).toBeTruthy();
  });

  it('clears every row once confirmed', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Clear All')); });

    expect(apiDelete).toHaveBeenCalledWith('/search/history');
    await waitFor(() => expect(screen.getByText('No history')).toBeTruthy());
    expect(showSuccess).toHaveBeenCalledWith('History cleared.');
  });

  it('reports a failure instead of emptying the list', async () => {
    apiDelete.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Clear All')); });

    expect(showError).toHaveBeenCalledWith('Failed to clear history.');
    expect(screen.getByText('"library hours"')).toBeTruthy();
  });
});