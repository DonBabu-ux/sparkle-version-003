// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import { ProgressiveImage } from '../ProgressiveImage';

// imageUtils calls are pure URL math, but they consult the network store, so
// stub the store's hook to keep the ladder deterministic.
const mockNetwork = { saveDataMode: false, quality: 'strong' as string };
vi.mock('../../store/networkStore', () => ({
  useNetworkStore: () => mockNetwork,
}));

const IMG = 'https://ik.imagekit.io/demo/sparkle_posts/abc.jpg';

const getImg = () => document.querySelector('img') as HTMLImageElement;

beforeEach(() => {
  vi.useFakeTimers();
  mockNetwork.saveDataMode = false;
  mockNetwork.quality = 'strong';
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ProgressiveImage — Instagram-style silent retry', () => {
  it('silently advances to the next rendition instead of showing an error', () => {
    render(<ProgressiveImage src={IMG} alt="post" />);
    const img = getImg();
    const firstSrc = img.src;
    expect(firstSrc).toContain('tr=');

    act(() => {
      img.dispatchEvent(new Event('error'));
    });
    // Not errored yet — a retry is scheduled, not an error banner.
    expect(screen.queryByText('Failed to load media')).toBeNull();
    expect(img.src).toBe(firstSrc);

    act(() => { vi.advanceTimersByTime(400); });
    expect(getImg().src).not.toBe(firstSrc);
  });

  it('shows the error only once every rendition has failed', () => {
    render(<ProgressiveImage src={IMG} alt="post" />);
    // Fail the first two renditions.
    act(() => { getImg().dispatchEvent(new Event('error')); });
    act(() => { vi.advanceTimersByTime(400); });
    act(() => { getImg().dispatchEvent(new Event('error')); });
    expect(screen.queryByText('Failed to load media')).toBeNull();

    // The last candidate is the raw original — fail it too, error appears.
    act(() => { vi.advanceTimersByTime(400); });
    const lastSrc = getImg().src;
    expect(lastSrc).not.toContain('tr='); // raw original, no transforms
    act(() => { getImg().dispatchEvent(new Event('error')); });

    expect(screen.getByText('Failed to load media')).toBeTruthy();
  });

  it('recovers when a later rendition loads — no error ever shows', () => {
    render(<ProgressiveImage src={IMG} alt="post" />);
    act(() => { getImg().dispatchEvent(new Event('error')); });
    act(() => { vi.advanceTimersByTime(400); });

    act(() => { getImg().dispatchEvent(new Event('load')); });
    expect(screen.queryByText('Failed to load media')).toBeNull();
    expect(getImg()).toBeTruthy();
  });

  it('the manual Retry button starts the ladder over with a cache-buster', () => {
    render(<ProgressiveImage src={IMG} alt="post" />);
    // Exhaust the ladder to reach the error state.
    for (let i = 0; i < 3; i++) {
      act(() => { getImg().dispatchEvent(new Event('error')); });
      act(() => { vi.advanceTimersByTime(400); });
    }
    expect(screen.getByText('Failed to load media')).toBeTruthy();

    act(() => {
      screen.getByText('Retry').click();
    });
    // Back to a live <img>, and the URL carries the cache-bust marker.
    expect(screen.queryByText('Failed to load media')).toBeNull();
    expect(getImg().src).toMatch(/[?&]_=1/);
  });

  it('a successful first load never retries', () => {
    render(<ProgressiveImage src={IMG} alt="post" />);
    const src = getImg().src;
    act(() => { getImg().dispatchEvent(new Event('load')); });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(getImg().src).toBe(src);
    expect(screen.queryByText('Failed to load media')).toBeNull();
  });
});