// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));

// PostCard needs a full post and drags in most of the app; the tag page's own
// contract is how many posts it renders and what it asks for.
vi.mock('../../components/PostCard', () => ({
  default: ({ post }: { post: { post_id: string } }) => <div data-testid={`post-${post.post_id}`} />,
}));

import Hashtag from '../Hashtag';

function renderPage(tag = 'examweek') {
  render(
    <MemoryRouter initialEntries={[`/hashtag/${tag}`]}>
      <Routes>
        <Route path="/hashtag/:tag" element={<Hashtag />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** PostCard is heavy and needs a full post; only its presence matters here. */
const POSTS = [
  { post_id: 'p1', content: 'Exam week vibes #examweek' },
  { post_id: 'p2', content: 'Another #examweek post' },
];

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  apiGet.mockResolvedValue({ data: { posts: POSTS } });
  apiPost.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('Hashtag — the tag page', () => {
  it('fetches the posts for the tag in the URL', async () => {
    renderPage('examweek');
    expect(apiGet).toHaveBeenCalledWith('/search?type=posts&q=examweek');
    await waitFor(() => expect(screen.getByText('#examweek')).toBeTruthy());
    expect(screen.getByText('2 posts')).toBeTruthy();
  });

  it('encodes the tag so a space cannot break the query', () => {
    renderPage('final week');
    expect(apiGet).toHaveBeenCalledWith('/search?type=posts&q=final%20week');
  });

  it('accepts a bare array response as well as { posts }', async () => {
    apiGet.mockResolvedValue({ data: POSTS });
    renderPage();
    await waitFor(() => expect(screen.getByText('2 posts')).toBeTruthy());
  });

  it('shows the empty state with an invitation to post', async () => {
    apiGet.mockResolvedValue({ data: { posts: [] } });
    renderPage();
    await waitFor(() => expect(screen.getByText("You've seen it all")).toBeTruthy());
    expect(screen.getByText('0 posts')).toBeTruthy();
  });
});

describe('Hashtag — following the tag', () => {
  it('follows, then offers to unfollow', async () => {
    renderPage();
    const follow = await screen.findByText('Follow tag');

    await act(async () => { fireEvent.click(follow); });
    expect(apiPost).toHaveBeenCalledWith('/search/hashtags/examweek/follow');

    await waitFor(() => expect(screen.getByText('Following')).toBeTruthy());
    // Tapping again toggles the local state; the endpoint is a toggle server-side.
    await act(async () => { fireEvent.click(screen.getByText('Following')); });
    await waitFor(() => expect(screen.getByText('Follow tag')).toBeTruthy());
  });

  it('leaves the follow state untouched when the request fails', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    renderPage();
    const follow = await screen.findByText('Follow tag');
    await act(async () => { fireEvent.click(follow); });

    // Not silently flipped to "Following" — the user is still not following.
    expect(screen.getByText('Follow tag')).toBeTruthy();
  });
});