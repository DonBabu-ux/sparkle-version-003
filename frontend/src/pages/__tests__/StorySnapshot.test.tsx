// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const apiGet = vi.fn();
const navigateMock = vi.fn();

vi.mock('../../api/api', () => ({ default: { get: (...a: unknown[]) => apiGet(...a) } }));
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

import StorySnapshot from '../StorySnapshot';

const STORY = {
  user_name: 'Friend',
  username: 'friend',
  like_count: 4,
  story_id: 's1',
  user_id: 'u9',
  media_url: 'http://cdn/story.jpg',
  media_type: 'image',
  created_at: '2026-01-02T10:00:00.000Z',
  is_expired: true,
};

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/story/s1']}>
      <Routes>
        <Route path="/story/:storyId" element={<StorySnapshot />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Expired')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: { story: STORY } });
});

afterEach(cleanup);

describe('StorySnapshot — the frozen frame', () => {
  it('renders the story image as the background', async () => {
    await loaded();
    const frame = document.querySelector('[style*="story.jpg"]');
    expect(frame).toBeTruthy();
  });

  it('offers a route back to notifications', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByRole('button')[0]); });
    expect(navigateMock).toHaveBeenCalledWith('/notifications');
  });

  it('offers the profile of whoever posted it', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('View Profile')); });
    expect(navigateMock).toHaveBeenCalledWith('/profile/u9');
  });
});

describe('StorySnapshot — a story that is still live', () => {
  it('sends you to the real viewer instead of a still frame', async () => {
    apiGet.mockResolvedValue({ data: { story: { ...STORY, is_expired: false } } });
    renderPage();
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/stories/u9'));
  });
});

describe('StorySnapshot — missing or broken stories', () => {
  it('shows the gone state when the story cannot be loaded', async () => {
    apiGet.mockRejectedValue(new Error('offline'));
    renderPage();
    await waitFor(() => expect(screen.getByText('Content Unavailable')).toBeTruthy());
  });

  it('shows the gone state when the story is not there', async () => {
    apiGet.mockResolvedValue({ data: {} });
    renderPage();
    await waitFor(() => expect(screen.getByText('Content Unavailable')).toBeTruthy());
  });
});