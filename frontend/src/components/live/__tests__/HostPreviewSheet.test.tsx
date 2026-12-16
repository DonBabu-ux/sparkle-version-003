// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { HostPreviewSheet } from '../HostPreviewSheet';

describe('Batch 2 HostPreviewSheet', () => {
  it('renders preview controls, title, category, and triggers start/close/toggles', () => {
    const onChangeTitle = vi.fn();
    const onChangeCategory = vi.fn();
    const onToggleMic = vi.fn();
    const onToggleCam = vi.fn();
    const onFlipCamera = vi.fn();
    const onSelectDevice = vi.fn();
    const onStartBroadcast = vi.fn();
    const onClose = vi.fn();

    render(
      <HostPreviewSheet
        hostState="PREVIEW"
        previewStream={null}
        liveTitle="Campus Acoustic Session"
        liveCategory="music"
        liveVisibility="everyone"
        micOn={true}
        camOn={true}
        videoDevices={[]}
        selectedDeviceId=""
        onChangeTitle={onChangeTitle}
        onChangeCategory={onChangeCategory}
        onOpenPrivacy={vi.fn()}
        onToggleMic={onToggleMic}
        onToggleCam={onToggleCam}
        onFlipCamera={onFlipCamera}
        onSelectDevice={onSelectDevice}
        onStartBroadcast={onStartBroadcast}
        onClose={onClose}
      />
    );

    expect(screen.getByText('everyone')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Mute Mic'));
    expect(onToggleMic).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Turn Camera Off'));
    expect(onToggleCam).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Go LIVE'));
    expect(onStartBroadcast).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Close Go Live preview'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
