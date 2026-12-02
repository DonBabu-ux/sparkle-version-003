// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const showSuccess = vi.fn();
const navigateMock = vi.fn();

vi.mock('../../api/api', () => ({ default: { get: (...a: unknown[]) => apiGet(...a) } }));
vi.mock('../../utils/toast', () => ({ showSuccess: (...a: unknown[]) => showSuccess(...a) }));
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

import Memories from '../Memories';

const POSTS = [
  { post_id: 'p1', media_url: 'http://cdn/old.jpg', created_at: '2025-06-01T09:00:00.000Z', content: 'A year ago' },
  { post_id: 'p2', media_url: 'http://cdn/recent.jpg', created_at: '2025-09-01T09:00:00.000Z', content: 'Three months ago' },
];

function renderPage() {
  render(
    <MemoryRouter>
      <Memories />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('On this day')).toBeTruthy());
  // 'On this day' is a static heading — it renders before the fetch resolves,
  // so waiting on it alone lets the click below race the request and find no
  // image. Wait for the memories themselves.
  await waitFor(() => expect(document.querySelectorAll('img').length).toBeGreaterThan(0));
}

beforeEach(() => {
  apiGet.mockReset();
  showSuccess.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: { posts: POSTS } });
});

afterEach(cleanup);

describe('Memories — the archive', () => {
  it('renders the on-this-day section and the older memories', async () => {
    await loaded();
    expect(screen.getByText('On this day')).toBeTruthy();
    expect(screen.getByText('On this day in previous years')).toBeTruthy();
    // Two older memories are listed below.
    expect(document.querySelectorAll('img').length).toBeGreaterThan(0);
  });

  it('a failed load leaves the page rather than a broken list', async () => {
    apiGet.mockRejectedValue(new Error('offline'));
    renderPage();
    await waitFor(() => expect(screen.getByText('Memories')).toBeTruthy());
    expect(screen.queryByText('On this day')).toBeTruthy();
  });
});

describe('Memories — sharing and opening', () => {
  it('copies the memories link and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await loaded();

    await act(async () => { fireEvent.click(screen.getByText('Share memories')); });
    expect(writeText).toHaveBeenCalledWith('http://localhost:3000/memories');
    expect(showSuccess).toHaveBeenCalledWith('Memories link copied to clipboard!');
  });

  it('opens a memory in the viewer, and the viewer can go to the post or close', async () => {
    await loaded();
    await act(async () => { fireEvent.click(document.querySelectorAll('img')[0]); });

    expect(screen.getByAltText('Memory')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('View full post')); });
    expect(navigateMock).toHaveBeenCalledWith('/post/p1');

    // Reopen and close with the ✕ control.
    await act(async () => { fireEvent.click(document.querySelectorAll('img')[0]); });
    await act(async () => { fireEvent.click(document.querySelectorAll('.fixed.inset-0 button')[0] as HTMLElement); });
    expect(screen.queryByAltText('Memory')).toBeNull();
  });
});