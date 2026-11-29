// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('../../utils/toast', () => ({ showError: (...a: unknown[]) => showError(...a) }));
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => vi.fn(),
}));

import Events from '../Events';
import { useUserStore } from '../../store/userStore';

const EVENTS = [
  { event_id: 'e1', title: 'Freshers Mixer', description: 'Meet the cohort', campus: 'Main', start_time: '2026-03-01T18:00:00.000Z', user_status: null, is_creator: false },
  { event_id: 'e2', title: 'Hack Night', description: 'Build all night', campus: 'North', start_time: '2026-03-05T18:00:00.000Z', user_status: 'accepted', is_creator: true },
];

function renderPage() {
  render(
    <MemoryRouter>
      <Events />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Freshers Mixer')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  showError.mockReset();
  // After an RSVP the page refetches; the server is the source of truth, so
  // answer with the status that was last posted.
  let lastStatus: string | null = null;
  apiGet.mockImplementation((path: string) => {
    if (path.includes('/qr')) return Promise.resolve({ data: { qr: 'data:image/png;base64,AAA' } });
    const events = EVENTS.map((e) => (e.event_id === 'e1' ? { ...e, user_status: lastStatus } : e));
    return Promise.resolve({ data: { events } });
  });
  apiPost.mockImplementation((_path: string, body: { status: string }) => {
    lastStatus = body.status;
    return Promise.resolve({ data: { success: true } });
  });
  useUserStore.setState({ user: { user_id: 'me-1', campus: 'Main Campus' } });
});

afterEach(cleanup);

describe('Events — the list', () => {
  it('lists the events with an RSVP control for each status', async () => {
    await loaded();
    expect(screen.getByText('Freshers Mixer')).toBeTruthy();
    expect(screen.getByText('Hack Night')).toBeTruthy();
    // No RSVP yet → request to join. Accepted → show a pass. Creator → manage.
    expect(screen.getByText('Request to join')).toBeTruthy();
    expect(screen.getByText('Show pass')).toBeTruthy();
    expect(screen.getByText('Manage')).toBeTruthy();
  });

  it('filters by the local search box', async () => {
    await loaded();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search events...'), { target: { value: 'hack' } });
    });
    expect(screen.queryByText('Freshers Mixer')).toBeNull();
    expect(screen.getByText('Hack Night')).toBeTruthy();
  });

  it('asks for the managed filter on the my-events tab', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('My events')); });
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/events', { params: { filter: 'managed' } }));
  });

  it('asks for my campus on the my-campus tab', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('My campus')); });
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/events', { params: { campus: 'Main Campus' } }));
  });
});

describe('Events — RSVP', () => {
  it('requesting to join posts and shows the pending state', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Request to join')); });

    expect(apiPost).toHaveBeenCalledWith('/events/e1/rsvp', { status: 'pending' });
    await waitFor(() => expect(screen.getByText('Cancel request')).toBeTruthy());
  });

  it('cancelling posts the not_going status', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Request to join')); });
    await waitFor(() => expect(screen.getByText('Request pending')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('Cancel request')); });

    expect(apiPost).toHaveBeenCalledWith('/events/e1/rsvp', { status: 'not_going' });
    // The server keeps a not_going status, so the row stops offering "Request
    // to join" but still shows the cancel control.
    await waitFor(() => expect(screen.getByText('not_going')).toBeTruthy());
    expect(screen.queryByText('Request to join')).toBeNull();
  });

  it('a failed request rolls the status back and says so', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Request to join')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('RSVP failed. Please try again.'));
    // Not left looking like a requested slot that does not exist.
    expect(screen.getByText('Request to join')).toBeTruthy();
  });
});

describe('Events — access pass', () => {
  it('shows the pass once the QR arrives', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Show pass')); });

    await waitFor(() => expect(screen.getByAltText('Access pass QR code')).toBeTruthy());
  });

  it('reports a failure instead of showing nothing', async () => {
    apiGet.mockImplementation((path: string) =>
      path.includes('/qr') ? Promise.reject(new Error('offline')) : Promise.resolve({ data: { events: EVENTS } }));
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Show pass')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not load your access pass. Please try again.'));
    expect(screen.queryByAltText('Access pass QR code')).toBeNull();
  });
});