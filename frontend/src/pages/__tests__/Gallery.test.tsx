// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const apiGet = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: () => Promise.resolve({ data: {} }) },
}));

// jsdom has no IntersectionObserver; LazyMediaCard uses one for fade-in.
class FakeIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
}
(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIntersectionObserver;

import Gallery from '../Gallery';

const POSTS = [
  { post_id: 'p1', media_url: '/uploads/photo1.png', media_type: 'image', sparks: 10, comments: 2 },
  { post_id: 'p2', media_url: '/uploads/video1.mp4', media_type: 'video', sparks: 5, comments: 1 },
];

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/gallery']}>
      <Routes>
        <Route path="/gallery" element={<Gallery />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  apiGet.mockReset();
  apiGet.mockResolvedValue({ data: { posts: POSTS } });
});

afterEach(cleanup);

describe('Gallery', () => {
  it('shows the gallery heading and loads media cards', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Media Gallery')).toBeTruthy());
    await waitFor(() => expect(screen.getAllByText('Everything').length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getByText('10')).toBeTruthy());
  });

  it('renders media cards with sparks and comments counts', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Media Gallery')).toBeTruthy());
    expect(screen.getByText('10')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('filters to photos only, hiding videos', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Media Gallery')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('Photos')); });
    await waitFor(() => expect(screen.getByText('10')).toBeTruthy());
    expect(screen.queryByText('5')).toBeNull();
  });

  it('filters to videos only, hiding photos', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Media Gallery')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('Videos')); });
    await waitFor(() => expect(screen.getByText('5')).toBeTruthy());
    expect(screen.queryByText('10')).toBeNull();
  });

  it('shows an empty state when there is no media', async () => {
    apiGet.mockResolvedValue({ data: { posts: [] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('Media Gallery')).toBeTruthy());
    await waitFor(() => expect(screen.getByText('Nothing here yet')).toBeTruthy());
  });
});
