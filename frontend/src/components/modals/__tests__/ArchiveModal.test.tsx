// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';

const apiGet = vi.fn();
const apiDelete = vi.fn();
const confirmMock = vi.fn();

vi.mock('../../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), delete: (...a: unknown[]) => apiDelete(...a) },
}));
vi.mock('../../../store/dialogStore', () => ({ confirmDialog: (...a: unknown[]) => confirmMock(...a) }));

import ArchiveModal from '../ArchiveModal';

const ARCHIVED = [
  { id: 's1', media_url: 'http://cdn/one.jpg', media_type: 'image', created_at: '2026-01-05T10:00:00.000Z' },
  { id: 's2', media_url: 'http://cdn/two.mp4', media_type: 'video', created_at: '2026-01-06T10:00:00.000Z' },
];

function renderModal(props: Partial<{ isOpen: boolean; onClose: () => void }> = {}) {
  const onClose = vi.fn();
  render(<ArchiveModal isOpen onClose={onClose} {...props} />);
  return { onClose };
}

async function loaded() {
  const utils = renderModal();
  await waitFor(() => expect(screen.getByText('2 Items')).toBeTruthy());
  return utils;
}

/** The vault grid cells are plain divs; the thumbnail inside opens the preview. */
async function openStory() {
  await act(async () => { fireEvent.click(document.querySelector('img') as HTMLElement); });
}

beforeEach(() => {
  apiGet.mockReset();
  apiDelete.mockReset();
  confirmMock.mockReset();
  apiGet.mockResolvedValue({ data: { stories: ARCHIVED } });
  apiDelete.mockResolvedValue({ data: { status: 'success' } });
  confirmMock.mockResolvedValue(true);
});

afterEach(cleanup);

describe('ArchiveModal — the vault', () => {
  it('lists the archived stories and counts them', async () => {
    await loaded();
    expect(screen.getByText('Archived Afterglows')).toBeTruthy();
    expect(screen.getByText('2 Items')).toBeTruthy();
    expect(screen.getByAltText('')).toBeTruthy();
  });

  it('shows the empty state when nothing was ever archived', async () => {
    apiGet.mockResolvedValue({ data: { stories: [] } });
    renderModal();
    await waitFor(() => expect(screen.getByText('Vault Empty')).toBeTruthy());
  });

  it('renders a closed modal as nothing at all', async () => {
    renderModal({ isOpen: false });
    expect(screen.queryByText('The Vault')).toBeNull();
    expect(apiGet).not.toHaveBeenCalled();
  });
});

describe('ArchiveModal — previewing a story', () => {
  it('opens the story with its capture date and a raw link', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    await loaded();

    await openStory();
    // The first grid cell opens the preview.
    await waitFor(() => expect(screen.getByText('Delete Forever')).toBeTruthy());
    expect(screen.getByText(/Captured /)).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByTitle('Open Raw')); });
    expect(openSpy).toHaveBeenCalledWith('http://cdn/one.jpg', '_blank', 'noopener,noreferrer');
    openSpy.mockRestore();
  });

  it('Back to Vault closes the preview and returns to the grid', async () => {
    await loaded();
    await openStory();
    await waitFor(() => expect(screen.getByText('Delete Forever')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('Back to Vault')); });
    await waitFor(() => expect(screen.queryByText('Delete Forever')).toBeNull());
    expect(screen.getByText('2 Items')).toBeTruthy();
  });
});

describe('ArchiveModal — deleting from the archive', () => {
  it('asks, then removes the story and closes the preview', async () => {
    await loaded();
    await openStory();
    await waitFor(() => expect(screen.getByText('Delete Forever')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('Delete Forever')); });
    expect(confirmMock).toHaveBeenCalledWith('Delete this story from your archive forever?');
    expect(apiDelete).toHaveBeenCalledWith('/stories/s1');

    await waitFor(() => expect(screen.getByText('1 Items')).toBeTruthy());
    expect(screen.queryByText('Delete Forever')).toBeNull();
  });

  it('does nothing when the confirmation is dismissed', async () => {
    confirmMock.mockResolvedValue(false);
    await loaded();
    await openStory();
    await waitFor(() => expect(screen.getByText('Delete Forever')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('Delete Forever')); });
    expect(apiDelete).not.toHaveBeenCalled();
    expect(screen.getByText('2 Items')).toBeTruthy();
  });

  it('keeps the story and the preview open when the delete fails', async () => {
    apiDelete.mockRejectedValue(new Error('offline'));
    await loaded();
    await openStory();
    await waitFor(() => expect(screen.getByText('Delete Forever')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByText('Delete Forever')); });

    // A story that failed to delete must stay in the vault, not vanish and
    // look deleted while the server still holds it.
    await waitFor(() => expect(screen.getByText('2 Items')).toBeTruthy());
    expect(screen.getByText('Delete Forever')).toBeTruthy();
  });

  it('dropping to the last item shows the empty vault', async () => {
    apiGet.mockResolvedValue({ data: { stories: [ARCHIVED[0]] } });
    renderModal();
    await waitFor(() => expect(screen.getByText('1 Items')).toBeTruthy());
    await openStory();
    await waitFor(() => expect(screen.getByText('Delete Forever')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('Delete Forever')); });

    await waitFor(() => expect(screen.getByText('Vault Empty')).toBeTruthy());
  });
});

describe('ArchiveModal — closing', () => {
  it('Escape closes the modal', async () => {
    const { onClose } = await loaded();
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(onClose).toHaveBeenCalled();
  });
});