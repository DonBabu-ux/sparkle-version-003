// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const navigateMock = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('../../utils/toast', () => ({ showError: (...a: unknown[]) => showError(...a) }));
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateMock };
});

import Clubs from '../Clubs';
import { useUserStore } from '../../store/userStore';

const CLUBS = [
  { club_id: 'c1', name: 'Drama Club', description: 'Theatre on campus', category: 'Music/Arts', campus: 'Main', member_count: 42, logo_url: '' },
  { club_id: 'c2', name: 'Chess Club', description: 'Weekly matches', category: 'Academic', campus: 'Main', member_count: 12, logo_url: '' },
];

function renderPage() {
  render(
    <MemoryRouter>
      <Clubs />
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
  navigateMock.mockReset();
  showError.mockReset();
  apiGet.mockResolvedValue({ data: { clubs: CLUBS } });
  apiPost.mockResolvedValue({ data: { club_id: 'c9' } });
  useUserStore.setState({ user: { user_id: 'me-1', campus: 'Main Campus' } });
});

afterEach(cleanup);

describe('Clubs — browsing', () => {
  it('lists the clubs with their member counts', async () => {
    await loaded();
    expect(screen.getByText('Drama Club')).toBeTruthy();
    expect(screen.getByText('42 members')).toBeTruthy();
    expect(screen.getByText('Chess Club')).toBeTruthy();
  });

  it('asks for the selected category, mapping "All" to the API value', async () => {
    await loaded();
    expect(apiGet).toHaveBeenCalledWith('/clubs?category=all');

    await act(async () => { fireEvent.click(screen.getAllByText('Academic')[0]); });
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/clubs?category=Academic'));
  });

  it('filters by the local search box', async () => {
    await loaded();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search clubs...'), { target: { value: 'chess' } });
    });
    expect(screen.queryByText('Drama Club')).toBeNull();
    expect(screen.getByText('Chess Club')).toBeTruthy();
  });

  it('shows the empty state with a shortcut into creating one', async () => {
    apiGet.mockResolvedValue({ data: { clubs: [] } });
    renderPage();
    await waitFor(() => expect(screen.getByText('No clubs yet')).toBeTruthy());
    expect(screen.getByText('Nothing in this category yet. Start the first club and your campus can join.')).toBeTruthy();
  });
});

describe('Clubs — creating', () => {
  const openForm = async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByText('Create club')[0]); });
    expect(screen.getByText('Create a club')).toBeTruthy();
  };

  it('creates the club and navigates to it', async () => {
    await openForm();
    apiPost.mockResolvedValue({ data: { club_id: 'c9' } });

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Drama Club, Chess Club...'), { target: { value: 'Photo Club' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Tell people what your club is about...'), { target: { value: 'Film photography' } }); });
    await act(async () => { fireEvent.submit(document.querySelector('form') as HTMLFormElement); });

    expect(apiPost).toHaveBeenCalledWith('/clubs', expect.objectContaining({ name: 'Photo Club', description: 'Film photography' }));
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/clubs/c9'));
  });

  it('prefills the campus from the signed-in user', async () => {
    await openForm();
    expect((screen.getByDisplayValue('Main Campus') as HTMLInputElement).readOnly).toBe(true);
  });

  it('reports a failure instead of silently doing nothing', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await openForm();

    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Drama Club, Chess Club...'), { target: { value: 'Denied Club' } }); });
    await act(async () => { fireEvent.submit(document.querySelector('form') as HTMLFormElement); });

    expect(apiPost).toHaveBeenCalled();
    await waitFor(() => expect(showError).toHaveBeenCalledWith('Could not create the club. Please try again.'));
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('closes the modal from the cancel control', async () => {
    await openForm();
    await act(async () => { fireEvent.click(screen.getByText('Cancel')); });
    await waitFor(() => expect(screen.queryByText('Create a club')).toBeNull());
  });
});