// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GuestRequestSheet } from '../GuestRequestSheet';
import type { LiveStream } from '../types';

const mockStream: LiveStream = {
  stream_id: 's1',
  streamer_id: 'h1',
  title: 'Host Stream',
  username: 'hostuser',
  viewer_count: 10,
  started_at: new Date().toISOString(),
};

describe('Batch 3 GuestRequestSheet', () => {
  it('renders host and requester profiles and triggers Request', () => {
    const onRequestJoin = vi.fn();
    render(
      <GuestRequestSheet
        open={true}
        stream={mockStream}
        currentUser={{ username: 'viewer1', name: 'Viewer One' }}
        guestState="IDLE"
        activeGuest={null}
        guestMicOn={true}
        guestCamOn={true}
        onRequestJoin={onRequestJoin}
        onCancelRequest={vi.fn()}
        onLeaveGuest={vi.fn()}
        onToggleGuestMic={vi.fn()}
        onToggleGuestCam={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText(/@hostuser/)).toBeTruthy();
    expect(screen.getByText(/Viewer One/)).toBeTruthy();
    fireEvent.click(screen.getByText('Request'));
    expect(onRequestJoin).toHaveBeenCalledTimes(1);
  });

  it('shows Cancel Request when REQUESTED and Leave Guest Seat when CONNECTED', () => {
    const onCancelRequest = vi.fn();
    const onLeaveGuest = vi.fn();

    const { rerender } = render(
      <GuestRequestSheet
        open={true}
        stream={mockStream}
        currentUser={{ username: 'viewer1' }}
        guestState="REQUESTED"
        activeGuest={null}
        guestMicOn={true}
        guestCamOn={true}
        onRequestJoin={vi.fn()}
        onCancelRequest={onCancelRequest}
        onLeaveGuest={vi.fn()}
        onToggleGuestMic={vi.fn()}
        onToggleGuestCam={vi.fn()}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByText('Cancel Request'));
    expect(onCancelRequest).toHaveBeenCalledTimes(1);

    rerender(
      <GuestRequestSheet
        open={true}
        stream={mockStream}
        currentUser={{ username: 'viewer1' }}
        guestState="CONNECTED"
        activeGuest={null}
        guestMicOn={true}
        guestCamOn={true}
        onRequestJoin={vi.fn()}
        onCancelRequest={vi.fn()}
        onLeaveGuest={onLeaveGuest}
        onToggleGuestMic={vi.fn()}
        onToggleGuestCam={vi.fn()}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByText('Leave Guest Seat'));
    expect(onLeaveGuest).toHaveBeenCalledTimes(1);
  });
});
