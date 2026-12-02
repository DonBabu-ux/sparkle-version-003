// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const navigateMock = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateMock };
});

// EditProfileModal saves through the API; these components only route intent.
vi.mock('../../profile/EditProfileModal', () => ({
  default: () => <div data-testid="edit-profile-modal" />,
}));

import ProfileBio from '../ProfileBio';
import ProfileStats from '../ProfileStats';

beforeEach(() => { navigateMock.mockReset(); });
afterEach(cleanup);

const renderBio = (props: Parameters<typeof ProfileBio>[0]) =>
  render(<MemoryRouter><ProfileBio {...props} /></MemoryRouter>);

describe('ProfileBio', () => {
  it('renders the bio verbatim when there is one', () => {
    renderBio({ bio: 'Third-year CS.\nBuilding things.', isOwner: true, onEdit: () => {} });
    expect(screen.getByText(/Third-year CS/)).toBeTruthy();
  });

  it('offers the owner an actionable way to fix a missing bio', async () => {
    const onEdit = vi.fn();
    renderBio({ bio: '', isOwner: true, onEdit });

    const cta = screen.getByText('Add a short bio');
    expect(screen.getByText(/so classmates know who/)).toBeTruthy();
    await act(async () => { fireEvent.click(cta); });
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it('treats whitespace-only as missing and still offers the owner the CTA', () => {
    const onEdit = vi.fn();
    renderBio({ bio: '   ', isOwner: true, onEdit });
    // A blank-but-present bio must not render as content.
    expect(screen.queryByText('   ')).toBeNull();
    expect(screen.getByText('Add a short bio')).toBeTruthy();
  });

  it('tells a visitor there is no bio, with no CTA to act on', () => {
    const onEdit = vi.fn();
    renderBio({ bio: '', isOwner: false, onEdit });

    expect(screen.getByText('No bio yet.')).toBeTruthy();
    expect(screen.queryByText('Add a short bio')).toBeNull();
  });

  it('never invokes the editor callback for a visitor', async () => {
    const onEdit = vi.fn();
    renderBio({ bio: '', isOwner: false, onEdit });
    // Nothing clickable exists, so there is nothing to fire.
    expect(screen.queryByRole('button')).toBeNull();
    expect(onEdit).not.toHaveBeenCalled();
  });
});

describe('ProfileStats', () => {
  it('shows all three counts', () => {
    render(<MemoryRouter><ProfileStats posts={9} followers={14} following={14} onOpenList={() => {}} /></MemoryRouter>);
    expect(screen.getByText('9')).toBeTruthy();
    // Followers and Following share a count here, so query for both.
    expect(screen.getAllByText('14').length).toBe(2);
    expect(screen.getByText('Posts')).toBeTruthy();
    expect(screen.getByText('Followers')).toBeTruthy();
    expect(screen.getByText('Following')).toBeTruthy();
  });

  it('opens the follower list from the Followers count', async () => {
    const onOpenList = vi.fn();
    render(<MemoryRouter><ProfileStats posts={0} followers={3} following={0} onOpenList={onOpenList} /></MemoryRouter>);

    await act(async () => { fireEvent.click(screen.getByText('Followers')); });
    expect(onOpenList).toHaveBeenCalledWith('Followers');
  });

  it('opens the following list from the Following count', async () => {
    const onOpenList = vi.fn();
    render(<MemoryRouter><ProfileStats posts={0} followers={0} following={5} onOpenList={onOpenList} /></MemoryRouter>);

    await act(async () => { fireEvent.click(screen.getByText('Following')); });
    expect(onOpenList).toHaveBeenCalledWith('Following');
  });

  it('post count is not clickable - it is not a list', async () => {
    const onOpenList = vi.fn();
    render(<MemoryRouter><ProfileStats posts={9} followers={0} following={0} onOpenList={onOpenList} /></MemoryRouter>);

    await act(async () => { fireEvent.click(screen.getByText('Posts')); });
    expect(onOpenList).not.toHaveBeenCalled();
  });

  it('renders zero counts rather than blank', () => {
    render(<MemoryRouter><ProfileStats posts={0} followers={0} following={0} onOpenList={() => {}} /></MemoryRouter>);
    expect(screen.getAllByText('0').length).toBe(3);
  });
});