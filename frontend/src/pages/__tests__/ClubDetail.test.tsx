// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('../../utils/toast', () => ({ showError: (...a: unknown[]) => showError(...a) }));
vi.mock('../../components/PostCard', () => ({
  default: ({ post }: { post: { post_id: string } }) => <div data-testid={`post-${post.post_id}`} />,
}));

import ClubDetail from '../ClubDetail';

const CLUB = {
  club_id: 'c1', name: 'Drama Club', description: 'Theatre on campus', category: 'Music/Arts',
  campus: 'Main Campus', member_count: 42, is_member: false,
};
const MEMBERS = [
  { user_id: 'u1', username: 'founder', role: 'owner' },
  { user_id: 'u2', username: 'member2', role: 'member' },
];

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/clubs/c1']}>
      <Routes>
        <Route path="/clubs/:id" element={<ClubDetail />} />
        <Route path="/clubs" element={<div>clubs list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Drama Club')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  showError.mockReset();
  apiGet.mockImplementation((path: string) => {
    if (path.endsWith('/members')) return Promise.resolve({ data: { members: MEMBERS } });
    if (path.endsWith('/posts')) return Promise.resolve({ data: { posts: [] } });
    return Promise.resolve({ data: { club: CLUB } });
  });
  apiPost.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('ClubDetail — the page', () => {
  it('shows the club header, description and member count', async () => {
    await loaded();
    expect(screen.getByText('Drama Club')).toBeTruthy();
    expect(screen.getByText('Theatre on campus')).toBeTruthy();
    expect(screen.getByText('Music/Arts')).toBeTruthy();
    expect(screen.getByText('42 members')).toBeTruthy();
  });

  it('offers joining, not leaving, to a non-member', async () => {
    await loaded();
    expect(screen.getByText('Join club')).toBeTruthy();
  });

  it('offers leaving to a member', async () => {
    apiGet.mockImplementation((path: string) => {
      if (path.endsWith('/members')) return Promise.resolve({ data: { members: MEMBERS } });
      if (path.endsWith('/posts')) return Promise.resolve({ data: { posts: [] } });
      return Promise.resolve({ data: { club: { ...CLUB, is_member: true } } });
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('Leave club')).toBeTruthy());
  });

  it('lists the members with their roles when the members tab is open', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Members')); });
    await waitFor(() => expect(screen.getByText('@founder')).toBeTruthy());
    expect(screen.getByText('@member2')).toBeTruthy();
    expect(screen.getByText('owner')).toBeTruthy();
    expect(screen.getByText('member')).toBeTruthy();
  });
});

describe('ClubDetail — joining and leaving', () => {
  it('joining increments the count and flips the control', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Join club')); });

    expect(apiPost).toHaveBeenCalledWith('/clubs/c1/join');
    await waitFor(() => expect(screen.getByText('43 members')).toBeTruthy());
    expect(screen.getByText('Leave club')).toBeTruthy();
  });

  it('leaving decrements the count and flips the control back', async () => {
    apiGet.mockImplementation((path: string) => {
      if (path.endsWith('/members')) return Promise.resolve({ data: { members: MEMBERS } });
      if (path.endsWith('/posts')) return Promise.resolve({ data: { posts: [] } });
      return Promise.resolve({ data: { club: { ...CLUB, is_member: true } } });
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('Leave club')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('Leave club')); });
    expect(apiPost).toHaveBeenCalledWith('/clubs/c1/leave');
    await waitFor(() => expect(screen.getByText('41 members')).toBeTruthy());
  });

  it('reports a failed join and leaves the count alone', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Join club')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not join the club. Try again.'));
    // Not counted as a member: the control still offers joining.
    expect(screen.getByText('42 members')).toBeTruthy();
    expect(screen.getByText('Join club')).toBeTruthy();
  });

  it('reports a failed leave and leaves the count alone', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    apiGet.mockImplementation((path: string) => {
      if (path.endsWith('/members')) return Promise.resolve({ data: { members: MEMBERS } });
      if (path.endsWith('/posts')) return Promise.resolve({ data: { posts: [] } });
      return Promise.resolve({ data: { club: { ...CLUB, is_member: true } } });
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('Leave club')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('Leave club')); });
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not leave the club. Try again.'));
    expect(screen.getByText('42 members')).toBeTruthy();
    expect(screen.getByText('Leave club')).toBeTruthy();
  });
});