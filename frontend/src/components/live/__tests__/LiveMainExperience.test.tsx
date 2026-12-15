// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { LiveTopBar } from '../LiveTopBar';
import { LiveCommentFeed } from '../LiveCommentFeed';
import { LiveBottomComposer } from '../LiveBottomComposer';
import type { LiveStream, StreamComment } from '../types';

const mockStream: LiveStream = {
  stream_id: 'stream-1',
  streamer_id: 'host-1',
  title: 'Test Live',
  username: 'sparklehost',
  name: 'Sparkle Host',
  viewer_count: 142,
  category: 'music',
  started_at: new Date().toISOString(),
};

const mockComments: StreamComment[] = [
  {
    id: 'c1',
    streamId: 'stream-1',
    userId: 'u1',
    username: 'alice',
    content: 'Hello Sparkle!',
    timestamp: Date.now(),
  },
  {
    id: 'c2',
    streamId: 'stream-1',
    userId: 'u2',
    username: 'bob',
    content: 'joined the LIVE',
    isSystem: true,
    systemType: 'user_joined',
    timestamp: Date.now(),
  },
];

describe('Batch 1 LIVE Viewer Components', () => {
  it('LiveTopBar renders host info, viewer count, likes, and triggers follow/leave', () => {
    const onToggleFollow = vi.fn();
    const onShare = vi.fn();
    const onLeave = vi.fn();

    render(
      <LiveTopBar
        stream={mockStream}
        viewerCount={1420}
        likesCount={3500}
        isFollowing={false}
        followPending={false}
        onToggleFollow={onToggleFollow}
        onShare={onShare}
        onLeave={onLeave}
      />
    );

    expect(screen.getByText('Sparkle Host')).toBeTruthy();
    expect(screen.getByText('1.4K')).toBeTruthy();
    expect(screen.getByText('3.5K')).toBeTruthy();

    fireEvent.click(screen.getByText('Follow'));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Leave LIVE'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('LiveCommentFeed renders comments, system events, and pinned comment', () => {
    render(
      <LiveCommentFeed
        comments={mockComments}
        pinnedComment={mockComments[0]}
      />
    );

    expect(screen.getByText('Pinned')).toBeTruthy();
    expect(screen.getAllByText('Hello Sparkle!').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('joined the LIVE')).toBeTruthy();
  });

  it('LiveBottomComposer supports input, emoji insertion, send, gift, and like', () => {
    const onChange = vi.fn();
    const onSend = vi.fn();
    const onLike = vi.fn();
    const onOpenGifts = vi.fn();

    render(
      <LiveBottomComposer
        value="Nice stream"
        onChange={onChange}
        onSend={onSend}
        onLike={onLike}
        onOpenGifts={onOpenGifts}
      />
    );

    fireEvent.click(screen.getByLabelText('Toggle emoji tray'));
    fireEvent.click(screen.getByLabelText('Insert 🔥'));
    expect(onChange).toHaveBeenCalledWith('Nice stream🔥');

    fireEvent.click(screen.getByLabelText('Send comment'));
    expect(onSend).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Send Gift'));
    expect(onOpenGifts).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Send Like'));
    expect(onLike).toHaveBeenCalledTimes(1);
  });
});
