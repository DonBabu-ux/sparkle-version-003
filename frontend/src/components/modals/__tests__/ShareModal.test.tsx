// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const navigateMock = vi.fn();
const apiGet = vi.fn();
const apiPost = vi.fn();

vi.mock('../../../api/api', () => ({
  default: {
    get: (...a: unknown[]) => apiGet(...a),
    post: (...a: unknown[]) => apiPost(...a),
  },
}));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateMock };
});

import ShareModal from '../ShareModal';
import { useModalStore } from '../../../store/modalStore';

const alice = { user_id: 'u1', username: 'alice', name: 'Alice A', avatar_url: '', is_online: true };
const bob = { user_id: 'u2', username: 'bobby', name: 'Bob B', avatar_url: '', is_online: false };

function renderModal(props: Record<string, unknown> = {}) {
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      <ShareModal onClose={onClose} {...props} />
    </MemoryRouter>,
  );
  return { onClose };
}

/** Wait for the /users/following fetch to land and render the chips. */
async function rendered() {
  const utils = renderModal();
  await waitFor(() => expect(screen.getByText('alice')).toBeTruthy());
  return utils;
}

/** Stub the clipboard so writeText can be spied on (jsdom has none). */
function stubClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
}

const typeSearch = async (text: string) => {
  await act(async () => {
    fireEvent.change(screen.getByPlaceholderText('Search for friends...'), { target: { value: text } });
  });
};

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: { following: [alice, bob] } });
  apiPost.mockResolvedValue({ data: {} });
  useModalStore.getState().closeModal();
  // Default payload: a real post, so the resolved link is deterministic.
  useModalStore.getState().setActiveModal('share', null, { post: { post_id: 'p9' } });
  stubClipboard();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ShareModal — recipients', () => {
  it('lists who you follow and narrows the list as you search', async () => {
    await rendered();

    expect(screen.getByText('alice')).toBeTruthy();
    expect(screen.getByText('bobby')).toBeTruthy();

    await typeSearch('BOB');
    expect(screen.queryByText('alice')).toBeNull();
    expect(screen.getByText('bobby')).toBeTruthy();
  });

  it('shows an empty state when the search matches nobody', async () => {
    await rendered();
    await typeSearch('zzz');
    expect(screen.getByText('No friends found')).toBeTruthy();
  });

  it('sends the resolved link as a message and closes', async () => {
    const { onClose } = await rendered();
    await act(async () => { fireEvent.click(screen.getByText('alice')); });

    expect(apiPost).toHaveBeenCalledWith('/messages', {
      receiver_id: 'u1',
      content: 'Check this out: http://localhost:3000/post/p9',
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the modal open when sending the message fails', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    const { onClose } = await rendered();
    await act(async () => { fireEvent.click(screen.getByText('alice')); });

    expect(onClose).not.toHaveBeenCalled();
    // The user is not told it failed, but they are still looking at the sheet
    // so they can retry — the important part is that it did not silently close.
    expect(screen.getByText('alice')).toBeTruthy();
  });
});

describe('ShareModal — copy link', () => {
  it('copies the resolved url and confirms for two seconds', async () => {
    await rendered();
    vi.useFakeTimers();
    const writeText = stubClipboard();

    await act(async () => { fireEvent.click(screen.getByText('Copy')); });
    expect(writeText).toHaveBeenCalledWith('http://localhost:3000/post/p9');
    expect(screen.getByText('Copied')).toBeTruthy();

    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(screen.getByText('Copy')).toBeTruthy();
  });

  it('falls back to copying the link when there is no native share sheet', async () => {
    await rendered();
    const writeText = stubClipboard();

    await act(async () => { fireEvent.click(screen.getByText('More')); });
    expect(writeText).toHaveBeenCalledWith('http://localhost:3000/post/p9');
    expect(screen.getByText('Copied')).toBeTruthy();
  });
});

describe('ShareModal — save, republish, add to story', () => {
  const post = { post_id: 'p9', media_url: 'http://cdn/photo.jpg' } as never;

  const seedPost = () => useModalStore.getState().setActiveModal('share', null, { post });

  it('saves the post, confirms, then closes', async () => {
    vi.useFakeTimers();
    seedPost();
    const { onClose } = renderModal();

    await act(async () => { fireEvent.click(screen.getByText('Save post')); });
    expect(apiPost).toHaveBeenCalledWith('/posts/p9/save');
    expect(screen.getByText('Saved')).toBeTruthy();

    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(onClose).toHaveBeenCalled();
  });

  it('does not claim Saved when there is no post to save', async () => {
    // Anonymous confessions open the sheet with { contentUrl, isAnonymous } and
    // no post, yet "Save post" is rendered for them.
    useModalStore.getState().setActiveModal('share', null, { contentUrl: 'http://x/c/1', isAnonymous: true });
    const { onClose } = renderModal();

    await act(async () => { fireEvent.click(screen.getByText('Save post')); });

    expect(apiPost).not.toHaveBeenCalled();
    expect(screen.queryByText('Saved')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('hands the post to the reshare modal', async () => {
    seedPost();
    renderModal();

    await act(async () => { fireEvent.click(screen.getByText('Republish')); });
    expect(useModalStore.getState().activeModal).toBe('reshare');
    expect(useModalStore.getState().modalData).toEqual({ post });
  });

  it('adds the post media to a story', async () => {
    seedPost();
    renderModal();

    await act(async () => { fireEvent.click(screen.getByText('Add to story')); });
    expect(navigateMock).toHaveBeenCalledWith('/afterglow/create?imageUrl=http%3A%2F%2Fcdn%2Fphoto.jpg');
  });

  it('adds a story without a media param when the post has no media', async () => {
    useModalStore.getState().setActiveModal('share', null, { post: { post_id: 'p9' } as never });
    renderModal();

    await act(async () => { fireEvent.click(screen.getByText('Add to story')); });
    expect(navigateMock).toHaveBeenCalledWith('/afterglow/create');
  });

  it('hides republish and add-to-story for an anonymous share', async () => {
    useModalStore.getState().setActiveModal('share', null, { contentUrl: 'http://x/c/1', isAnonymous: true });
    renderModal();

    expect(screen.queryByText('Republish')).toBeNull();
    expect(screen.queryByText('Add to story')).toBeNull();
  });
});

describe('ShareModal — external targets', () => {
  it('opens the platform share url with the resolved link', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    useModalStore.getState().setActiveModal('share', null, { contentUrl: 'http://x/thing' });
    renderModal();

    await act(async () => { fireEvent.click(screen.getByText('WhatsApp')); });
    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining('wa.me/?text='),
      '_blank',
      'noopener,noreferrer',
    );
    const url = decodeURIComponent(openSpy.mock.calls[0][0] as string);
    expect(url).toContain('http://x/thing');

    openSpy.mockRestore();
  });
});