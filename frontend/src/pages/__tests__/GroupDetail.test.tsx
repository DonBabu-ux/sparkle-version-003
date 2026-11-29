// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const navigateMock = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => vi.fn(),
}));
vi.mock('../../components/modals/GroupSettingsModal', () => ({ default: () => <div data-testid="settings-modal" /> }));
vi.mock('../../components/modals/GroupInviteModal', () => ({ default: () => <div data-testid="invite-modal" /> }));
vi.mock('../../components/modals/GroupPostModal', () => ({ default: () => <div data-testid="post-modal" /> }));

import GroupDetail from '../GroupDetail';

const GROUP = {
  group_id: 'g1', name: 'Campus Circle', description: 'A place for campus talk',
  campus: 'Main Campus', category: 'general', is_public: 1, member_count: 12, creator_id: 'admin-user-id',
};
const MEMBERS = [
  { user_id: 'u1', username: 'kim', role: 'member' },
  { user_id: 'u2', username: 'lee', role: 'admin' },
];

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/groups/g1']}>
      <Routes>
        <Route path="/groups/:id" element={<GroupDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Campus Circle')).toBeTruthy());
}

function stubApi(membership: { userRole: string | null; memberStatus: string | null }) {
  apiGet.mockImplementation((path: string) => {
    if (path.endsWith('/members')) return Promise.resolve({ data: { members: MEMBERS } });
    if (path.endsWith('/posts')) return Promise.resolve({ data: { posts: [] } });
    if (path.endsWith('/my-request')) return Promise.reject(new Error('none'));
    return Promise.resolve({ data: { ...GROUP, ...membership } });
  });
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  navigateMock.mockReset();
  stubApi({ userRole: null, memberStatus: null });
  apiPost.mockResolvedValue({ data: { status: 'active' } });
});

afterEach(cleanup);

describe('GroupDetail — the circle', () => {
  it('shows the group header and member count', async () => {
    await loaded();
    expect(screen.getByText('Campus Circle')).toBeTruthy();
    expect(screen.getByText('A place for campus talk')).toBeTruthy();
    expect(screen.getAllByText('Public group').length).toBe(2);
    expect(screen.getByText('12 members')).toBeTruthy();
  });

  it('shows Joined when the user is a member', async () => {
    stubApi({ userRole: 'member', memberStatus: 'active' });
    renderPage();
    await waitFor(() => expect(screen.getByText('Joined')).toBeTruthy());
    expect(screen.queryByText('Join group')).toBeNull();
  });

  it('offers joining to a non-member', async () => {
    stubApi({ userRole: null, memberStatus: null });
    renderPage();
    await waitFor(() => expect(screen.getByText('Join group')).toBeTruthy());
    expect(screen.queryByText('Joined')).toBeNull();
  });

  it('switches to the members tab and shows members', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Campus Circle')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('members')); });
    await waitFor(() => expect(screen.getByText('kim')).toBeTruthy());
    expect(screen.getByText('lee')).toBeTruthy();
  });

  it('shows the about section', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Campus Circle')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('about')); });
    await waitFor(() => expect(screen.getAllByText('A place for campus talk').length).toBeGreaterThan(0));
  });
});

describe('GroupDetail — joining', () => {
  it('joining an open group makes you a member', async () => {
    stubApi({ userRole: null, memberStatus: null });
    let joined = false;
    apiGet.mockImplementation((path: string) => {
      if (path.endsWith('/members')) return Promise.resolve({ data: { members: MEMBERS } });
      if (path.endsWith('/posts')) return Promise.resolve({ data: { posts: [] } });
      return Promise.resolve({ data: { ...GROUP, userRole: joined ? 'member' : null, memberStatus: joined ? 'active' : null } });
    });
    apiPost.mockImplementation(async () => { joined = true; return { data: { status: 'active' } }; });

    renderPage();
    await waitFor(() => expect(screen.getByText('Join group')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('Join group')); });

    expect(apiPost).toHaveBeenCalledWith('/groups/g1/join');
    await waitFor(() => expect(screen.getByText('Joined')).toBeTruthy());
  });

  it('shows the pending state when join request is pending', async () => {
    stubApi({ userRole: null, memberStatus: null });
    apiPost.mockResolvedValue({ data: { status: 'pending' } });
    renderPage();
    await waitFor(() => expect(screen.getByText('Join group')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('Join group')); });
    await waitFor(() => expect(screen.getByText('Requested')).toBeTruthy());
    expect(screen.queryByText('Joined')).toBeNull();
  });

  it('locks the Join button while joining', async () => {
    stubApi({ userRole: null, memberStatus: null });
    apiPost.mockResolvedValue({ data: { status: 'pending' } });
    renderPage();
    await waitFor(() => expect(screen.getByText('Join group')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('Join group')); });
    await waitFor(() => expect(screen.getByText('Requested')).toBeTruthy());
    expect((screen.getByText('Requested') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('GroupDetail — admin actions', () => {
  it('shows Manage for admins and opens settings', async () => {
    stubApi({ userRole: 'admin', memberStatus: 'active' });
    renderPage();
    await waitFor(() => expect(screen.getByText('Campus Circle')).toBeTruthy());
    expect(screen.getByText('Manage')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('Manage')); });
    await waitFor(() => expect(screen.getByTestId('settings-modal')).toBeTruthy());
  });

  it('does not show Manage for a plain member', async () => {
    stubApi({ userRole: 'member', memberStatus: 'active' });
    renderPage();
    await waitFor(() => expect(screen.getByText('Joined')).toBeTruthy());
    expect(screen.queryByText('Manage')).toBeNull();
  });

  it('invites members via the invite modal', async () => {
    stubApi({ userRole: 'member', memberStatus: 'active' });
    renderPage();
    await waitFor(() => expect(screen.getByText('Joined')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getAllByRole('button').filter((b) => b.textContent.includes('Invite'))[0]); });
    await waitFor(() => expect(screen.getByTestId('invite-modal')).toBeTruthy());
  });
});