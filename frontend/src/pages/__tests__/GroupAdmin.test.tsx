// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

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

import GroupAdmin from '../GroupAdmin';

const GROUP = { group_id: 'g1', name: 'Campus Circle', userRole: 'owner' };
const REQUESTS = [
  { request_id: 'rq1', username: 'applicant1', name: 'Applicant One', avatar_url: '', created_at: '2026-02-01T09:00:00.000Z' },
  { request_id: 'rq2', username: 'applicant2', name: 'Applicant Two', avatar_url: '', created_at: '2026-02-02T09:00:00.000Z' },
];

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/groups/g1/settings']}>
      <Routes>
        <Route path="/groups/:id/settings" element={<GroupAdmin />} />
        <Route path="/groups/:id" element={<div>group detail</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Applicant One')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  navigateMock.mockReset();
  showError.mockReset();
  apiGet.mockImplementation((path: string) => {
    if (path.endsWith('/requests')) return Promise.resolve({ data: REQUESTS });
    return Promise.resolve({ data: { ...GROUP, userRole: 'owner' } });
  });
  apiPost.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('GroupAdmin — access', () => {
  it('sends a non-admin back to the group page', async () => {
    apiGet.mockImplementation((path: string) =>
      path.endsWith('/requests')
        ? Promise.resolve({ data: [] })
        : Promise.resolve({ data: { userRole: 'member', name: 'Campus Circle' } }));
    renderPage();
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/groups/g1'));
    // No requests are shown to someone who cannot act on them.
    expect(screen.queryByText('Applicant One')).toBeNull();
  });

  it('shows the pending count and the group name for an admin', async () => {
    await loaded();
    expect(screen.getByText('Campus Circle')).toBeTruthy();
    expect(screen.getByText('2 PENDING')).toBeTruthy();
  });
});

describe('GroupAdmin — deciding requests', () => {
  it('approving drops the request and posts to the approve route', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByText('Approve')[0]); });

    expect(apiPost).toHaveBeenCalledWith('/groups/requests/rq1/approve');
    await waitFor(() => expect(screen.queryByText('Applicant One')).toBeNull());
    expect(screen.getByText('Applicant Two')).toBeTruthy();
    expect(screen.getByText('1 PENDING')).toBeTruthy();
  });

  it('rejecting drops the request and posts to the reject route', async () => {
    await loaded();
    const rejectButtons = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-x'));
    await act(async () => { fireEvent.click(rejectButtons[1]); });

    expect(apiPost).toHaveBeenCalledWith('/groups/requests/rq2/reject');
    await waitFor(() => expect(screen.queryByText('Applicant Two')).toBeNull());
  });

  it('reports the failure and keeps the request waiting', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByText('Approve')[0]); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not approve this request. Try again.'));
    expect(screen.getByText('Applicant One')).toBeTruthy();
    expect(screen.getByText('2 PENDING')).toBeTruthy();
  });

  it('a failed rejection is reported too', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    const rejectButtons = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-x'));
    await act(async () => { fireEvent.click(rejectButtons[0]); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not reject this request. Try again.'));
    expect(screen.getByText('Applicant One')).toBeTruthy();
  });

  it('shows the empty state once everything is decided', async () => {
    apiPost.mockResolvedValue({ data: { success: true } });
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByText('Approve')[0]); });
    await waitFor(() => expect(screen.queryByText('Applicant One')).toBeNull());
    await act(async () => { fireEvent.click(screen.getAllByText('Approve')[0]); });

    await waitFor(() => expect(screen.getByText('No pending requests')).toBeTruthy());
    expect(screen.getByText('0 PENDING')).toBeTruthy();
  });
});