// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const navigateMock = vi.fn();
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

import HelpCategory from '../HelpCategory';

function renderPage(categoryId = 'account') {
  render(
    <MemoryRouter initialEntries={[`/help/category/${categoryId}`]}>
      <Routes>
        <Route path="/help/category/:categoryId" element={<HelpCategory />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  navigateMock.mockReset();
});

afterEach(cleanup);

describe('HelpCategory — the Account & Security category', () => {
  it('lists its articles with reading times', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Account & Security')).toBeTruthy());
    expect(screen.getByText('How to recover access to your account')).toBeTruthy();
    expect(screen.getAllByText('3 min read').length).toBeGreaterThan(0);
  });

  it('opens an article', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('How to recover access to your account')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('How to recover access to your account')); });
    expect(navigateMock).toHaveBeenCalledWith('/help/article/recover-account');
  });

  it('filters by title and by summary', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('How to recover access to your account')).toBeTruthy());

    // By title.
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search Account & Security...'), { target: { value: 'privacy' } });
    });
    expect(screen.queryByText('How to recover access to your account')).toBeNull();
    expect(screen.getByText('Managing your privacy and visibility')).toBeTruthy();

    // By summary text.
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search Account & Security...'), { target: { value: 'Ghost Mode' } });
    });
    expect(screen.getByText('Suspending or deleting your Sparkle account')).toBeTruthy();
  });

  it('says so when the search matches nothing', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('How to recover access to your account')).toBeTruthy());

    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search Account & Security...'), { target: { value: 'zzzz' } });
    });
    expect(screen.getByText('No articles found')).toBeTruthy();
  });

  it('goes back to the help centre', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Account & Security')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getAllByRole('button')[0]); });
    expect(navigateMock).toHaveBeenCalledWith('/help');
  });
});

describe('HelpCategory — an unknown category', () => {
  it('falls back to a titled empty state instead of crashing', async () => {
    renderPage('no-such-category');
    await waitFor(() => expect(screen.getByText('Help Category')).toBeTruthy());
    expect(screen.queryByText('How to recover access to your account')).toBeNull();
  });
});