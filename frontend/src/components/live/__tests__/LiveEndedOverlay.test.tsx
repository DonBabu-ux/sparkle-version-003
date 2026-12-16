// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { LiveEndedOverlay } from '../LiveEndedOverlay';

describe('LiveEndedOverlay', () => {
  it('renders host profile, session summary, and navigation actions', () => {
    const onBackToDiscovery = vi.fn();
    const onGoHome = vi.fn();

    render(
      <LiveEndedOverlay
        summary={{
          streamId: 'stream-99',
          hostUsername: 'vivifox',
          hostName: 'Vivi Fox',
          durationSeconds: 185,
          peakViewers: 48,
          totalLikes: 320,
        }}
        onBackToDiscovery={onBackToDiscovery}
        onGoHome={onGoHome}
      />
    );

    expect(screen.getByText('Broadcast has ended')).toBeTruthy();
    expect(screen.getByText('Vivi Fox')).toBeTruthy();
    expect(screen.getByText('3m 5s')).toBeTruthy();
    expect(screen.getByText('48')).toBeTruthy();
    expect(screen.getByText('320')).toBeTruthy();

    fireEvent.click(screen.getByText('Back to LIVE Discovery'));
    expect(onBackToDiscovery).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Go Home'));
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });
});
