// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const apiPatch = vi.fn();
const apiDelete = vi.fn();
const confirmMock = vi.fn();
const showError = vi.fn();
const showInfo = vi.fn();
const showSuccess = vi.fn();

vi.mock('../../api/api', () => ({
  default: {
    get: (...a: unknown[]) => apiGet(...a),
    post: (...a: unknown[]) => apiPost(...a),
    patch: (...a: unknown[]) => apiPatch(...a),
    delete: (...a: unknown[]) => apiDelete(...a),
  },
}));
vi.mock('../../store/dialogStore', () => ({ confirmDialog: (...a: unknown[]) => confirmMock(...a) }));
vi.mock('../../utils/toast', () => ({
  showError: (...a: unknown[]) => showError(...a),
  showInfo: (...a: unknown[]) => showInfo(...a),
  showSuccess: (...a: unknown[]) => showSuccess(...a),
}));
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams()],
}));

import EventsAdmin from '../EventsAdmin';

const EVENTS = [
  { event_id: 'e1', title: 'Freshers Mixer', location: 'Main Hall', start_time: '2026-03-01T18:00:00.000Z', max_attendees: 100, is_public: true, campus: 'Main' },
  { event_id: 'e2', title: 'Hack Night', location: 'Lab 2', start_time: '2026-03-05T18:00:00.000Z', max_attendees: 40, is_public: false, campus: 'Main' },
];

const ATTENDEES = [
  { user_id: 'u1', username: 'kim', status: 'pending' },
  { user_id: 'u2', username: 'lee', status: 'accepted' },
];

function renderPage() {
  render(
    <MemoryRouter>
      <EventsAdmin />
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
  apiPatch.mockReset();
  apiDelete.mockReset();
  confirmMock.mockReset();
  showError.mockReset();
  showInfo.mockReset();
  showSuccess.mockReset();
  apiGet.mockImplementation((path: string) => {
    if (path.includes('/attendees')) return Promise.resolve({ data: ATTENDEES });
    return Promise.resolve({ data: { events: EVENTS } });
  });
  apiPost.mockResolvedValue({ data: { success: true } });
  apiPatch.mockResolvedValue({ data: { success: true } });
  apiDelete.mockResolvedValue({ data: { success: true } });
  confirmMock.mockResolvedValue(true);
});

afterEach(cleanup);

describe('EventsAdmin — the managed list', () => {
  it('lists the events you manage with their visibility', async () => {
    await loaded();
    expect(screen.getByText('Freshers Mixer')).toBeTruthy();
    expect(screen.getByText('Hack Night')).toBeTruthy();
  });

  it('tells a load failure apart from having no events', async () => {
    // Previously both rendered the same empty message.
    apiGet.mockRejectedValue(new Error('offline'));
    renderPage();
    await waitFor(() => expect(screen.getByText("Couldn't load your events")).toBeTruthy());
    expect(screen.queryByText('No events managed yet.')).toBeNull();
  });
});

describe('EventsAdmin — creating', () => {
  it('broadcasts the event with its parsed capacity', async () => {
    await loaded();
    await act(async () => { fireEvent.click(document.querySelector('svg.lucide-plus')?.closest('button') as HTMLElement); });

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Event title'), { target: { value: 'Study Jam' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Capacity'), { target: { value: '60' } }); });
    await act(async () => { fireEvent.submit(document.querySelector('form') as HTMLFormElement); });

    expect(apiPost).toHaveBeenCalledWith('/events', expect.objectContaining({
      title: 'Study Jam', max_attendees: 60, is_public: true, event_type: 'campus_event',
    }));
    await waitFor(() => expect(showInfo).toHaveBeenCalledWith('Event is now Live!'));
  });

  it('reports a failed broadcast', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(document.querySelector('svg.lucide-plus')?.closest('button') as HTMLElement); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Event title'), { target: { value: 'Nope' } }); });
    await act(async () => { fireEvent.submit(document.querySelector('form') as HTMLFormElement); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Failed to broadcast event.'));
  });
});

describe('EventsAdmin — moderating the guest list', () => {
  const openGuests = async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByText('Manage guests')[0]); });
    await waitFor(() => expect(screen.getByText('kim')).toBeTruthy());
  };

  it('loads the attendees for the event', async () => {
    await openGuests();
    expect(apiGet).toHaveBeenCalledWith('/events/e1/attendees');
    expect(screen.getByText('lee')).toBeTruthy();
  });

  it('approving posts to the approve route, not the old 404 path', async () => {
    await openGuests();
    const approve = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-check'))[0];
    await act(async () => { fireEvent.click(approve as HTMLElement); });

    expect(apiPost).toHaveBeenCalledWith('/events/rsvp/approve', { eventId: 'e1', userId: 'u1', status: 'accepted' });
    expect(apiPatch).not.toHaveBeenCalled();
  });

  it('rejecting sends the rejected status', async () => {
    await openGuests();
    const reject = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-x'))[0];
    await act(async () => { fireEvent.click(reject as HTMLElement); });

    expect(apiPost).toHaveBeenCalledWith('/events/rsvp/approve', { eventId: 'e1', userId: 'u1', status: 'rejected' });
  });

  it('checking an attendee in confirms it', async () => {
    await loaded();
    await act(async () => { fireEvent.click(document.querySelector('svg.lucide-qr-code')?.closest('button') as HTMLElement); });
    await waitFor(() => expect(screen.getByText('Manual check-in')).toBeTruthy());

    // Pick the event, which loads its attendees into the check-in list.
    await act(async () => { fireEvent.change(screen.getByRole('combobox'), { target: { value: 'e1' } }); });
    await waitFor(() => expect(screen.getAllByText('lee').length).toBeGreaterThan(0));

    const checkIn = screen.getAllByRole('button').filter((b) => /check in/i.test(b.textContent || ''))[0];
    await act(async () => { fireEvent.click(checkIn as HTMLElement); });

    expect(apiPost).toHaveBeenCalledWith('/events/checkin', { userId: 'u2', eventId: 'e1' });
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Attendee checked in'));
  });

  it('a failed check-in reports the server message', async () => {
    apiPost.mockRejectedValue({ response: { data: { error: 'Attendee is not approved' } } });
    await loaded();
    await act(async () => { fireEvent.click(document.querySelector('svg.lucide-qr-code')?.closest('button') as HTMLElement); });
    await act(async () => { fireEvent.change(screen.getByRole('combobox'), { target: { value: 'e1' } }); });
    await waitFor(() => expect(screen.getAllByText('lee').length).toBeGreaterThan(0));

    const checkIn = screen.getAllByRole('button').filter((b) => /check in/i.test(b.textContent || ''))[0];
    await act(async () => { fireEvent.click(checkIn as HTMLElement); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Attendee is not approved'));
  });
});

describe('EventsAdmin — event lifecycle', () => {
  it('toggling visibility patches the status', async () => {
    await loaded();
    const toggle = document.querySelector('svg.lucide-power')?.closest('button') as HTMLElement;
    await act(async () => { fireEvent.click(toggle); });

    expect(apiPatch).toHaveBeenCalledWith('/events/e1/status', { is_public: false });
  });

  it('deleting asks first, then deletes', async () => {
    await loaded();
    const del = document.querySelector('svg.lucide-trash-2')?.closest('button') as HTMLElement;
    await act(async () => { fireEvent.click(del); });

    expect(confirmMock).toHaveBeenCalledWith('Permanently remove this event?');
    expect(apiDelete).toHaveBeenCalledWith('/events/e1');
  });

  it('a dismissed confirmation deletes nothing', async () => {
    confirmMock.mockResolvedValue(false);
    await loaded();
    const del = document.querySelector('svg.lucide-trash-2')?.closest('button') as HTMLElement;
    await act(async () => { fireEvent.click(del); });

    expect(apiDelete).not.toHaveBeenCalled();
  });
});