// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const showError = vi.fn();
const showInfo = vi.fn();
const showSuccess = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('../../utils/toast', () => ({
  showError: (...a: unknown[]) => showError(...a),
  showInfo: (...a: unknown[]) => showInfo(...a),
  showSuccess: (...a: unknown[]) => showSuccess(...a),
}));

// AnimatePresence keeps a closing modal mounted under jsdom.
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const strip = (props: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      if (['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover',
        'whileTap', 'layout', 'layoutId', 'drag'].includes(k)) continue;
      out[k] = v;
    }
    return out;
  };
  const motion = new Proxy({}, {
    get: (_t, tag: string) =>
      React.forwardRef((props: Record<string, unknown>, ref: unknown) =>
        React.createElement(tag, { ref, ...strip(props) })),
  });
  const AnimatePresence = ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);
  return { motion, AnimatePresence };
});

import SkillHub from '../SkillHub';

const CLIENT_BOOKINGS = [
  { booking_id: 'b1', title: 'Guitar lesson', provider_name: 'Sam', provider_username: 'sam', status: 'completed', booking_date: '2026-02-01T10:00:00.000Z', my_rating: 0, notes: 'Beginner' },
];
const PROVIDER_BOOKINGS = [
  { booking_id: 'b2', title: 'Math tutoring', client_name: 'Kim', client_username: 'kim', status: 'pending', booking_date: '2026-02-02T10:00:00.000Z', notes: '' },
  { booking_id: 'b3', title: 'Photo edit', client_name: 'Lee', client_username: 'lee', status: 'accepted', booking_date: '2026-02-03T10:00:00.000Z', notes: '' },
];

function renderPage() {
  render(
    <MemoryRouter>
      <SkillHub />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Guitar lesson')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  showError.mockReset();
  showInfo.mockReset();
  showSuccess.mockReset();
  apiGet.mockImplementation((path: string) =>
    path.endsWith('/client')
      ? Promise.resolve({ data: { bookings: CLIENT_BOOKINGS } })
      : Promise.resolve({ data: { bookings: PROVIDER_BOOKINGS } }));
  apiPost.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('SkillHub — my requests', () => {
  it('shows completed bookings with a review call to action', async () => {
    await loaded();
    expect(screen.getByText('Guitar lesson')).toBeTruthy();
    expect(screen.getByText('Sam')).toBeTruthy();
    expect(screen.getByText('Completed')).toBeTruthy();
    expect(screen.getByText('Leave a Review')).toBeTruthy();
  });

  it('shows an existing rating instead of asking again', async () => {
    apiGet.mockImplementation((path: string) =>
      path.endsWith('/client')
        ? Promise.resolve({ data: { bookings: [{ ...CLIENT_BOOKINGS[0], my_rating: 4 }] } })
        : Promise.resolve({ data: { bookings: [] } }));
    renderPage();
    await waitFor(() => expect(screen.getByText('You rated this 4 stars')).toBeTruthy());
    expect(screen.queryByText('Leave a Review')).toBeNull();
  });
});

describe('SkillHub — my services', () => {
  const openServices = async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('My Services')); });
    await waitFor(() => expect(screen.getByText('Math tutoring')).toBeTruthy());
  };

  it('offers accept and decline for a pending booking', async () => {
    await openServices();
    // Only the pending row gets these controls.
    expect(screen.getAllByText('Accept').length).toBe(1);
    expect(screen.getAllByText('Decline').length).toBe(1);
  });

  it('offers completion only for the accepted booking', async () => {
    await openServices();
    expect(screen.getAllByText('Mark as Completed').length).toBe(1);
    // The pending row has no completion control.
    const pendingRow = screen.getByText('Math tutoring').closest('div');
    expect(pendingRow?.textContent).not.toContain('Mark as Completed');
  });

  it('accepting posts the status and updates the row', async () => {
    await openServices();
    await act(async () => { fireEvent.click(screen.getByText('Accept')); });

    expect(apiPost).toHaveBeenCalledWith('/skill-market/bookings/b2/status', { status: 'accepted' });
    await waitFor(() => expect(screen.queryByText('Accept')).toBeNull());
  });

  it('completing posts the completed status', async () => {
    await openServices();
    await act(async () => { fireEvent.click(screen.getByText('Mark as Completed')); });

    expect(apiPost).toHaveBeenCalledWith('/skill-market/bookings/b3/status', { status: 'completed' });
    await waitFor(() => expect(screen.getByText('Completed')).toBeTruthy());
  });

  it('a failed status change reports it and leaves the row as it was', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await openServices();
    await act(async () => { fireEvent.click(screen.getByText('Accept')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Failed to update. Try again.'));
    // Still pending — the booking was not accepted.
    expect(screen.getByText('Accept')).toBeTruthy();
  });
});

describe('SkillHub — leaving a review', () => {
  const openReview = async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Leave a Review')); });
    await waitFor(() => expect(screen.getByPlaceholderText('Write a review (optional)...')).toBeTruthy());
  };

  it('keeps submit disabled until a star is chosen', async () => {
    await openReview();
    // The empty-rating guard inside submitReview is defensive: the control
    // itself is disabled, so there is no way to reach it from the UI.
    expect((screen.getByText('Submit Review') as HTMLButtonElement).disabled).toBe(true);
    expect(showInfo).not.toHaveBeenCalled();
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('locks submit until a star is chosen', async () => {
    await openReview();
    expect((screen.getByText('Submit Review') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { fireEvent.click(screen.getAllByRole('button').filter((b) => b.className.includes('sh-star'))[3]); });
    expect((screen.getByText('Submit Review') as HTMLButtonElement).disabled).toBe(false);
  });

  it('submits the rating and the review text', async () => {
    await openReview();
    await act(async () => { fireEvent.click(screen.getAllByRole('button').filter((b) => b.className.includes('sh-star'))[3]); });
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Write a review (optional)...'), { target: { value: 'Great teacher' } });
    });
    await act(async () => { fireEvent.click(screen.getByText('Submit Review')); });

    expect(apiPost).toHaveBeenCalledWith('/skill-market/bookings/b1/rate', { rating: 4, review: 'Great teacher' });
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Review submitted successfully!'));
  });

  it('a failed review reports it and keeps the modal open', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await openReview();
    await act(async () => { fireEvent.click(screen.getAllByRole('button').filter((b) => b.className.includes('sh-star'))[2]); });
    await act(async () => { fireEvent.click(screen.getByText('Submit Review')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Failed to submit review. Try again.'));
    expect(screen.getByPlaceholderText('Write a review (optional)...')).toBeTruthy();
  });

  it('cancelling closes the modal without submitting', async () => {
    await openReview();
    await act(async () => { fireEvent.click(screen.getByText('Cancel')); });
    expect(screen.queryByPlaceholderText('Write a review (optional)...')).toBeNull();
  });
});