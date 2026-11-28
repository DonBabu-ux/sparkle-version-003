// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';

const apiGet = vi.fn();
const apiPost = vi.fn();
const showSuccess = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a) },
}));
vi.mock('../../utils/toast', () => ({ showSuccess: (...a: unknown[]) => showSuccess(...a), showError: (...a: unknown[]) => showError(...a) }));

import StorageIntelligencePanel from '../StorageIntelligencePanel';

const STATS = {
  total_assets: 1240,
  total_bytes: 5 * 1024 * 1024 * 1024,
  categories: [{ category: 'avatars', count: 300, bytes: 1024 * 1024 }],
  lifecycles: [{ lifecycle_state: 'pending_cleanup', count: 25 }, { lifecycle_state: 'active', count: 900 }],
  cleanup: [{ cleanup_priority: 'stale', count: 25 }],
};

function renderPanel() {
  render(<StorageIntelligencePanel />);
}

async function loaded() {
  renderPanel();
  await waitFor(() => expect(screen.getByText('Execute Safe Cleanup')).toBeTruthy());
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  showSuccess.mockReset();
  showError.mockReset();
  apiGet.mockResolvedValue({ data: { data: STATS } });
  apiPost.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('StorageIntelligencePanel — the stats', () => {
  it('renders the headline totals', async () => {
    await loaded();
    expect(screen.getByText('1240 Indexed Assets')).toBeTruthy();
    expect(screen.getByText('5 GB')).toBeTruthy();
  });

  it('shows how much is pending cleanup', async () => {
    await loaded();
    expect(screen.getByText('Pending Cleanup')).toBeTruthy();
    expect(screen.getByText('avatars')).toBeTruthy();
  });
});

describe('StorageIntelligencePanel — running cleanup', () => {
  it('runs the cleanup and refetches the stats', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Execute Safe Cleanup')); });

    expect(apiPost).toHaveBeenCalledWith('/admin/media/cleanup');
    await waitFor(() => expect(showSuccess).toHaveBeenCalledWith('Cleanup run complete.'));
    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2));
  });

  it('reports the failure instead of pretending it worked', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Execute Safe Cleanup')); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Cleanup failed. Try again.'));
    expect(showSuccess).not.toHaveBeenCalled();
  });

  it('locks the control while a cleanup is in flight', async () => {
    apiPost.mockReturnValue(new Promise(() => {}));
    await loaded();
    await act(async () => { fireEvent.click(screen.getByText('Execute Safe Cleanup')); });

    const btn = screen.getByText('Cleaning...') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
});