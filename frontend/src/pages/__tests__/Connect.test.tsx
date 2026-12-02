// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: () => Promise.resolve({ data: {} }) },
}));

// UserCard needs a full profile; the discovery page's job is fetching and tabs.
vi.mock('../../components/UserCard', () => ({
  default: ({ u }: { u: { username: string } }) => <div data-testid={`user-${u.username}`} />,
}));

import Connect from '../Connect';

// jsdom has no IntersectionObserver; the page uses one for its infinite sentinel.
class FakeIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
}
(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIntersectionObserver;

const PEOPLE = [
  { user_id: 'u1', username: 'kim', name: 'Kim', major: 'CS' },
  { user_id: 'u2', username: 'lee', name: 'Lee', major: 'Math' },
];

function renderPage() {
  render(
    <MemoryRouter>
      <Connect />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByTestId('user-kim')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiGet.mockImplementation((_path: string, config?: { params?: Record<string, unknown> }) => {
    const q = String(config?.params?.q ?? '');
    const rows = q ? PEOPLE.filter((p) => p.username.includes(q) || (p.name || '').toLowerCase().includes(q.toLowerCase())) : PEOPLE;
    return Promise.resolve({ data: { suggestions: rows } });
  });
});

afterEach(cleanup);

describe('Connect — discovery', () => {
  it('lists the suggested people on the default tab', async () => {
    await loaded();
    expect(screen.getByTestId('user-kim')).toBeTruthy();
    expect(screen.getByTestId('user-lee')).toBeTruthy();
  });

  it('asks for the API value behind each tab label', async () => {
    await loaded();
    expect(apiGet).toHaveBeenCalledWith('/users/suggestions', expect.objectContaining({
      params: expect.objectContaining({ tab: 'for_you', limit: 20, offset: 0 }),
    }));

    await act(async () => { fireEvent.click(screen.getByText('Follow back')); });
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/users/suggestions', expect.objectContaining({
      params: expect.objectContaining({ tab: 'follow_back' }),
    })));
  });

  it('reports a failure with a retry that recovers', async () => {
    apiGet.mockRejectedValueOnce(new Error('offline'));
    renderPage();
    await waitFor(() => expect(screen.getByText(/Could not load people right now/)).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    await waitFor(() => expect(screen.getByTestId('user-kim')).toBeTruthy());
  });
});

describe('Connect — searching', () => {
  it('passes the query through and narrows the results', async () => {
    await loaded();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search by name, major, or campus...'), { target: { value: 'kim' } });
    });

    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/users/suggestions', expect.objectContaining({
      params: expect.objectContaining({ q: 'kim' }),
    })));
    await waitFor(() => expect(screen.queryByTestId('user-lee')).toBeNull());
    expect(screen.getByTestId('user-kim')).toBeTruthy();
  });
});