// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiDelete = vi.fn();
const showSuccess = vi.fn();
const showError = vi.fn();
const setActiveModal = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), delete: (...a: unknown[]) => apiDelete(...a) },
}));
vi.mock('../../utils/toast', () => ({ showSuccess: (...a: unknown[]) => showSuccess(...a), showError: (...a: unknown[]) => showError(...a) }));
vi.mock('../../store/modalStore', () => ({ useModalStore: () => ({ setActiveModal }) }));

// The editor needs the whole create-poll stack; only its presence matters here.
vi.mock('../../components/modals/PollModal', () => ({
  default: ({ poll }: { poll: { question: string } }) => <div data-testid="poll-modal">{poll.question}</div>,
}));
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => vi.fn(),
}));

import Polls from '../Polls';

const MINE = [
  { poll_id: 'p1', question: 'Best study spot?', total_votes: 12, created_at: '2026-02-01T09:00:00.000Z', is_anonymous: false, creator_name: 'Me' },
  { poll_id: 'p2', question: 'Cafeteria hours?', total_votes: 0, created_at: '2026-02-02T09:00:00.000Z', is_anonymous: true },
];

const FEED = [
  {
    poll_id: 'q1', question: 'Favourite sport?', total_votes: 30, created_at: '2026-02-03T09:00:00.000Z',
    campus: 'Main', is_anonymous: false, creator_name: 'Kim', username: 'kim',
    options: [{ option_id: 'o1', option_text: 'Football', vote_count: 20 }, { option_id: 'o2', option_text: 'Basketball', vote_count: 10 }],
  },
  {
    poll_id: 'q2', question: 'Should the library stay open late?', total_votes: 4, created_at: '2026-02-04T09:00:00.000Z',
    campus: 'North', is_anonymous: true, is_expired: true, options: [{ option_id: 'o3', option_text: 'Yes', vote_count: 3 }, { option_id: 'o4', option_text: 'No', vote_count: 1 }],
  },
];

function renderPage() {
  render(
    <MemoryRouter>
      <Polls />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Favourite sport?')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiDelete.mockReset();
  showSuccess.mockReset();
  showError.mockReset();
  apiGet.mockImplementation((_path: string, config?: { params?: Record<string, string> }) => {
    // Own polls are requested with creator=me; the browse feed is not.
    if (config?.params?.creator === 'me') return Promise.resolve({ data: { polls: MINE } });
    return Promise.resolve({ data: { polls: FEED, hasMore: false } });
  });
  apiDelete.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('Polls — the feed', () => {
  it('shows the polls with vote totals and option splits', async () => {
    await loaded();
    expect(screen.getByText('Favourite sport?')).toBeTruthy();
    expect(screen.getByText('30 votes')).toBeTruthy();
    expect(screen.getByText('Football')).toBeTruthy();
    expect(screen.getByText('67%')).toBeTruthy();
  });

  it('offers results instead of voting on a closed poll', async () => {
    await loaded();
    expect(screen.getByText('View results')).toBeTruthy();
  });

  it('credits named creators and hides anonymous ones', async () => {
    await loaded();
    expect(screen.getByText('Kim')).toBeTruthy();
    expect(screen.getByText('Anonymous')).toBeTruthy();
  });
});

describe('Polls — my polls', () => {
  it('lists your own polls with edit and take-down controls', async () => {
    await loaded();
    await waitFor(() => expect(screen.getByText('Best study spot?')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Edit Best study spot?' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Take down Best study spot?' })).toBeTruthy();
  });

  it('taking one down removes it immediately and confirms', async () => {
    await loaded();
    await waitFor(() => expect(screen.getByText('Best study spot?')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Take down Best study spot?' })); });

    expect(apiDelete).toHaveBeenCalledWith('/polls/p1');
    await waitFor(() => expect(screen.queryByText('Best study spot?')).toBeNull());
    expect(showSuccess).toHaveBeenCalledWith('Poll taken down.');
  });

  it('a failed takedown puts the poll back and says it is still live', async () => {
    apiDelete.mockRejectedValue({ response: { data: { error: 'Poll is locked' } } });
    await loaded();
    await waitFor(() => expect(screen.getByText('Best study spot?')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Take down Best study spot?' })); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Poll is locked'));
    // It never left: a poll that failed to come down must not look removed.
    expect(screen.getByText('Best study spot?')).toBeTruthy();
  });

  it('editing opens the editor with that poll', async () => {
    await loaded();
    await waitFor(() => expect(screen.getByText('Best study spot?')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Edit Best study spot?' })); });
    expect(screen.getByTestId('poll-modal')).toBeTruthy();
  });
 });