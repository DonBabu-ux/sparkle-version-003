// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPut = vi.fn();
const apiPost = vi.fn();
const apiDelete = vi.fn();
const navigateMock = vi.fn();

vi.mock('../../api/api', () => ({
  default: {
    get: (...a: unknown[]) => apiGet(...a),
    put: (...a: unknown[]) => apiPut(...a),
    post: (...a: unknown[]) => apiPost(...a),
    delete: (...a: unknown[]) => apiDelete(...a),
  },
}));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateMock };
});

import Notifications, { isNotificationRead } from '../Notifications';

const yesterday = new Date(Date.now() - 3 * 86400_000).toISOString();
const today = new Date().toISOString();

const ROWS = [
  { notification_id: 'n1', id: 'n1', type: 'follow', actor_username: 'newfriend', actor_name: 'New Friend', content: 'started following you', created_at: today, is_read: 0 },
  { notification_id: 'n2', id: 'n2', type: 'spark', actor_username: 'sparker', actor_name: 'Spark Guy', content: 'sparked your post', created_at: today, is_read: 1 },
  { notification_id: 'n3', id: 'n3', type: 'comment', actor_username: 'oldcommenter', actor_name: 'Old Commenter', content: 'commented on your post', created_at: yesterday, is_read: 1 },
];

function renderPage() {
  render(
    <MemoryRouter>
      <Notifications />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('New Friend')).toBeTruthy());
}

/** The "⋯" control on a row opens the action sheet. */
const moreButtonFor = (id: string) => {
  const row = document.querySelector(`[data-notif-id="${id}"]`) as HTMLElement;
  const btn = row.querySelector('button.shrink-0.w-8') as HTMLElement;
  if (!btn) throw new Error(`no ⋯ button for ${id}`);
  return btn;
};

/** The row itself — clicking the actor name is a separate, deliberate action. */
const rowFor = (id: string) => document.querySelector(`[data-notif-id="${id}"]`) as HTMLElement;

beforeEach(() => {
  apiGet.mockReset();
  apiPut.mockReset();
  apiPost.mockReset();
  apiDelete.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: { success: true, notifications: ROWS } });
  apiPut.mockResolvedValue({ data: { success: true } });
  apiPost.mockResolvedValue({ data: { success: true } });
  apiDelete.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('isNotificationRead', () => {
  it('reads every shape the backend and the client use', () => {
    expect(isNotificationRead({ is_read: 1 } as never)).toBe(true);
    expect(isNotificationRead({ is_read: true } as never)).toBe(true);
    expect(isNotificationRead({ is_read: 0, isRead: true } as never)).toBe(true);
    expect(isNotificationRead({ is_read: 0 } as never)).toBe(false);
    expect(isNotificationRead({} as never)).toBe(false);
  });
});

describe('Notifications — grouping', () => {
  it('splits the list into New, Today and Earlier', async () => {
    await loaded();
    expect(screen.getByText('New')).toBeTruthy();
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByText('Earlier')).toBeTruthy();
    expect(screen.getByText('New Friend')).toBeTruthy();
    expect(screen.getByText('Old Commenter')).toBeTruthy();
  });

  it('shows the unread count on the mark-all control', async () => {
    await loaded();
    const btn = screen.getByTitle('Mark all as read');
    expect(btn.textContent).toContain('1');
  });

  it('disables mark-all when nothing is unread', async () => {
    apiGet.mockResolvedValue({ data: { success: true, notifications: [ROWS[1]] } });
    renderPage();
    await waitFor(() => expect(screen.getByTitle('All caught up')).toBeTruthy());
    expect((screen.getByTitle('All caught up') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Notifications — opening', () => {
  it('clicking a row goes to the actor profile and does not mark it read', async () => {
    await loaded();
    await act(async () => { fireEvent.click(rowFor('n1')); });

    expect(navigateMock).toHaveBeenCalledWith('/profile/newfriend');
    // Opening is not reading — only the explicit action changes read state.
    expect(apiPut).not.toHaveBeenCalled();
    expect(screen.getByText('New Friend')).toBeTruthy();
  });

  it('a legacy /posts/ url is normalised to /post/', async () => {
    apiGet.mockResolvedValue({
      data: { success: true, notifications: [{ ...ROWS[1], action_url: '/posts/p123' }] },
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('Spark Guy')).toBeTruthy());
    await act(async () => { fireEvent.click(rowFor('n2')); });
    expect(navigateMock).toHaveBeenCalledWith('/post/p123');
  });

  it('a marketplace listing path is normalised', async () => {
    apiGet.mockResolvedValue({
      data: { success: true, notifications: [{ ...ROWS[1], action_url: '/marketplace/listing/l9' }] },
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('Spark Guy')).toBeTruthy());
    await act(async () => { fireEvent.click(rowFor('n2')); });
    expect(navigateMock).toHaveBeenCalledWith('/marketplace/listings/l9');
  });

  it('the actor name is its own control, separate from opening the row', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('New Friend')); });
    expect(navigateMock).toHaveBeenCalledWith('/profile/newfriend');
  });
});

describe('Notifications — marking read', () => {
  it('marks one as read from the action sheet', async () => {
    await loaded();
    await act(async () => { fireEvent.click(moreButtonFor('n1')); });
    await act(async () => { fireEvent.click(screen.getByText('Mark as read')); });

    expect(apiPut).toHaveBeenCalledWith('/notifications/n1/read');
    await waitFor(() => expect(screen.getByTitle('All caught up')).toBeTruthy());
  });

  it('falls back to POST when PUT is rejected', async () => {
    apiPut.mockRejectedValue(new Error('method not allowed'));
    await loaded();
    await act(async () => { fireEvent.click(moreButtonFor('n1')); });
    await act(async () => { fireEvent.click(screen.getByText('Mark as read')); });

    expect(apiPut).toHaveBeenCalledWith('/notifications/n1/read');
    expect(apiPost).toHaveBeenCalledWith('/notifications/n1/read');
  });

  it('restores the unread badge and reports the error when marking fails', async () => {
    apiPut.mockRejectedValue(new Error('offline'));
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(moreButtonFor('n1')); });
    await act(async () => { fireEvent.click(screen.getByText('Mark as read')); });

    await waitFor(() => expect(screen.getByText("Couldn't mark as read. Try again.")).toBeTruthy());
    expect(screen.getByTitle('Mark all as read')).toBeTruthy();
  });

  it('marks everything read at once', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByTitle('Mark all as read')); });

    expect(apiPut).toHaveBeenCalledWith('/notifications/read-all');
    await waitFor(() => expect(screen.getByTitle('All caught up')).toBeTruthy());
  });

  it('rolls the whole list back when mark-all fails', async () => {
    apiPut.mockRejectedValue(new Error('offline'));
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(screen.getByTitle('Mark all as read')); });

    await waitFor(() => expect(screen.getByText("Couldn't mark all as read. Try again.")).toBeTruthy());
    expect(screen.getByTitle('Mark all as read')).toBeTruthy();
  });

  it('locks the mark-all control while the first is in flight', async () => {
    apiPut.mockReturnValue(new Promise(() => {}));
    await loaded();
    await act(async () => { fireEvent.click(screen.getByTitle('Mark all as read')); });

    // Optimistic: the list is already read, so the control is disabled.
    await waitFor(() => expect(screen.getByTitle('All caught up')).toBeTruthy());
    expect((screen.getByTitle('All caught up') as HTMLButtonElement).disabled).toBe(true);
    expect(apiPut).toHaveBeenCalledTimes(1);
  });

  it('the error banner offers a retry that refetches', async () => {
    apiPut.mockRejectedValueOnce(new Error('offline'));
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(moreButtonFor('n1')); });
    await act(async () => { fireEvent.click(screen.getByText('Mark as read')); });
    await waitFor(() => expect(screen.getByText("Couldn't mark as read. Try again.")).toBeTruthy());

    // A retry succeeds: the banner clears and the item is read.
    apiPost.mockResolvedValue({ data: { success: true } });
    await act(async () => { fireEvent.click(screen.getByText('Try again')); });
    await waitFor(() => expect(screen.queryByText("Couldn't mark as read. Try again.")).toBeNull());
  });
});

describe('Notifications — removing', () => {
  it('removes a notification from the list', async () => {
    await loaded();
    await act(async () => { fireEvent.click(moreButtonFor('n3')); });
    await act(async () => { fireEvent.click(screen.getByText('Remove this notification')); });

    expect(apiDelete).toHaveBeenCalledWith('/notifications/n3');
    await waitFor(() => expect(screen.queryByText('Old Commenter')).toBeNull());
    expect(screen.getByText('New Friend')).toBeTruthy();
  });
});