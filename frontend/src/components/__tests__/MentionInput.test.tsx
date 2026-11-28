// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';

const searchResults = vi.fn();
const apiGet = vi.fn();

vi.mock('../../hooks/useMentionSearch', () => ({
  useMentionSearch: (query: string, opts: unknown) => {
    const list = searchResults(query, opts);
    return { options: list ?? [], loading: false };
  },
}));

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a) },
}));

import MentionInput from '../MentionInput';

const ann = { user_id: 'u9', username: 'anna', name: 'Anna Nine', avatar_url: '', follower_count: 1200 };
const ben = { user_id: 'u8', username: 'ben', name: 'Ben Eight', avatar_url: '' };

interface HarnessProps {
  value?: string;
  replyingToUsername?: string | null;
  onSubmit?: () => void;
}

function Harness({ value = '', replyingToUsername = null, onSubmit = () => {} }: HarnessProps) {
  const [val, setVal] = useState(value);
  return (
    <MentionInput
      value={val}
      onChange={setVal}
      onSubmit={onSubmit}
      replyingToUsername={replyingToUsername}
      placeholder="Write a comment"
    />
  );
}

const input = () => screen.getByPlaceholderText('Write a comment') as HTMLInputElement;

/** Type into the composer, positioning the caret where the text ends. */
async function type(text: string, caret = text.length) {
  const el = input();
  await act(async () => {
    fireEvent.change(el, { target: { value: text, selectionStart: caret } });
  });
}

const panelOpen = () => Boolean(screen.queryByText('Mention someone')) ||
  Boolean(screen.queryByText(/Results for/));

beforeEach(() => {
  searchResults.mockReset();
  apiGet.mockReset();
  apiGet.mockResolvedValue({ data: { users: [] } });
  // Anything mentioning a bare "@" returns two people.
  searchResults.mockImplementation((q: string) => (q.startsWith('@') ? [ann, ben] : []));
});

afterEach(cleanup);

describe('MentionInput — panel trigger', () => {
  it('opens on a bare @ and offers the broadcast specials', async () => {
    render(<Harness />);
    expect(panelOpen()).toBe(false);

    await type('hi @');
    expect(screen.getByText('Mention someone')).toBeTruthy();
    for (const label of ['@highlight', '@followers', '@recent', '@everyone']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });

  it('shows the typed query in the header and queries users', async () => {
    render(<Harness />);
    await type('hi @ann');

    expect(screen.getByText('Results for "@ann"')).toBeTruthy();
    expect(searchResults).toHaveBeenCalledWith('@ann', expect.objectContaining({ followingsOnBareAt: true }));
  });

  it('hides the specials once the query is no longer bare', async () => {
    render(<Harness />);
    await type('hi @');
    expect(screen.getByText('@everyone')).toBeTruthy();

    await type('hi @ann');
    expect(screen.queryByText('@everyone')).toBeNull();
  });

  it('closes the panel when the text stops being a mention', async () => {
    render(<Harness />);
    await type('hi @');
    expect(panelOpen()).toBe(true);

    await type('hi there');
    expect(panelOpen()).toBe(false);
  });

  it('reports no users for a query with no matches', async () => {
    searchResults.mockImplementation(() => []);
    render(<Harness />);
    await type('hi @zz');
    expect(screen.getByText('No users found for "zz"')).toBeTruthy();
  });
});

describe('MentionInput — inserting a mention', () => {
  it('replaces the @token at the caret and keeps the text after it', async () => {
    render(<Harness />);
    await type('hey @an', 7);
    await act(async () => { fireEvent.mouseDown(screen.getByText('Anna Nine')); });

    await waitFor(() => expect(input().value).toBe('hey @anna '));
    expect(panelOpen()).toBe(false);
  });

  it('keeps text typed after the token when the mention replaces it', async () => {
    render(<Harness />);
    await type('@an ok', 3);
    await act(async () => { fireEvent.mouseDown(screen.getByText('Anna Nine')); });

    // The space the user already typed is kept as the separator, not doubled.
    await waitFor(() => expect(input().value).toBe('@anna ok'));
  });

  it('selecting a broadcast special inserts its literal token', async () => {
    render(<Harness />);
    await type('ping ');
    await type('ping @', 6);
    await act(async () => { fireEvent.mouseDown(screen.getByText('@followers')); });

    await waitFor(() => expect(input().value).toBe('ping @followers '));
  });

  it('still opens the panel for a fresh @ typed after a mention', async () => {
    render(<Harness />);
    await type('hi @an');
    await act(async () => { fireEvent.mouseDown(screen.getByText('Anna Nine')); });
    await waitFor(() => expect(panelOpen()).toBe(false));

    await type('hi @anna @be', 12);
    expect(panelOpen()).toBe(true);
    expect(screen.getByText(/Results for "@be"/)).toBeTruthy();
  });
});

describe('MentionInput — submit and dismiss', () => {
  it('Enter submits', async () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    await act(async () => {
      fireEvent.keyDown(input(), { key: 'Enter', shiftKey: false });
    });
    expect(onSubmit).toHaveBeenCalled();
  });

  it('Shift+Enter does not submit', async () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    await act(async () => {
      fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true });
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Escape closes the panel without clearing the draft', async () => {
    render(<Harness />);
    await type('hi @an');
    expect(panelOpen()).toBe(true);

    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(panelOpen()).toBe(false);
    expect(input().value).toBe('hi @an');
  });

  it('clicking the backdrop closes the panel', async () => {
    render(<Harness />);
    await type('hi @');
    expect(panelOpen()).toBe(true);

    const backdrop = document.querySelector('.fixed.inset-0');
    expect(backdrop).toBeTruthy();
    await act(async () => { fireEvent.mouseDown(backdrop as Element); });
    expect(panelOpen()).toBe(false);
  });
});

describe('MentionInput — reply target', () => {
  const target = { user_id: 'u7', username: 'cee', name: 'Cee Seven', avatar_url: '' };

  beforeEach(() => {
    apiGet.mockResolvedValue({ data: { users: [target] } });
    searchResults.mockImplementation((q: string) => (q.startsWith('@') ? [ann, ben] : []));
  });

  it('pins the reply target above the results on a bare @', async () => {
    render(<Harness replyingToUsername="cee" />);
    await type('@');

    await waitFor(() => {
      const rows = screen.getAllByRole('option');
      expect(rows[0].textContent).toContain('@cee');
    });
    const rows = screen.getAllByRole('option');
    // Reply target + the two following results, not duplicated.
    expect(rows.length).toBe(3);
    expect(rows[0].textContent).toContain('Cee Seven');
    expect(rows[1].textContent).toContain('Anna Nine');
    expect(rows[2].textContent).toContain('Ben Eight');
    expect(screen.getByText('Reply target')).toBeTruthy();
  });

  it('labels the section "Replying to" while pinning', async () => {
    render(<Harness replyingToUsername="cee" />);
    await type('@');
    await waitFor(() => expect(screen.getAllByRole('option').length).toBe(3));
    expect(screen.getByText('Replying to')).toBeTruthy();
  });
});

describe('MentionInput — option row detail', () => {
  it('labels mutual, following-only and follower-only relations', async () => {
    searchResults.mockImplementation((q: string) => (q.startsWith('@') ? [
      { user_id: 'a', username: 'mut', name: 'Mut Ual', avatar_url: '', is_following: true, is_follower: true },
      { user_id: 'b', username: 'fol', name: 'Fol Lowing', avatar_url: '', is_following: true },
      { user_id: 'c', username: 'folwed', name: 'Fol Wed', avatar_url: '', is_follower: true },
      { user_id: 'd', username: 'none', name: 'No Relation', avatar_url: '' },
    ] : []));

    render(<Harness />);
    await type('@x');

    expect(screen.getByText('Mutual')).toBeTruthy();
    expect(screen.getByText('Following')).toBeTruthy();
    expect(screen.getByText('Follows you')).toBeTruthy();
    expect(screen.queryByText('No Relation')).toBeTruthy();
  });

  it('formats follower counts (1.2K, 1.5M, and plain small numbers)', async () => {
    searchResults.mockImplementation((q: string) => (q.startsWith('@') ? [
      { user_id: 'a', username: 'k', name: 'Kilo', avatar_url: '', follower_count: 1200 },
      { user_id: 'b', username: 'm', name: 'Mega', avatar_url: '', follower_count: 1_500_000 },
      { user_id: 'c', username: 's', name: 'Small', avatar_url: '', follower_count: 999 },
      { user_id: 'd', username: 'z', name: 'Zero', avatar_url: '', follower_count: 0 },
    ] : []));

    render(<Harness />);
    await type('@x');

    expect(screen.getByText('1.2K followers')).toBeTruthy();
    expect(screen.getByText('1.5M followers')).toBeTruthy();
    expect(screen.getByText('999 followers')).toBeTruthy();
    expect(screen.getByText('0 followers')).toBeTruthy();
  });
});