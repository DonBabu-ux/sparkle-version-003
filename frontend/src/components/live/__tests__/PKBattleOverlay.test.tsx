// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PKBattleOverlay } from '../PKBattleOverlay';

describe('Batch 8 PKBattleOverlay', () => {
  it('renders split-screen scores, countdown, and completed winner banner', () => {
    const onDismiss = vi.fn();
    const opponentRef = React.createRef<HTMLVideoElement>();

    const { rerender } = render(
      <PKBattleOverlay
        battle={{
          battleId: 'pk-1',
          state: 'ACTIVE',
          hostA: { streamId: 'sA', userId: 'uA', username: 'alice', score: 150 },
          hostB: { streamId: 'sB', userId: 'uB', username: 'bob', score: 50 },
          remainingSeconds: 125,
        }}
        opponentVideoRef={opponentRef}
        onDismissResult={onDismiss}
      />
    );

    expect(screen.getByText('2:05')).toBeTruthy();
    expect(screen.getByText(/@alice • 150/)).toBeTruthy();
    expect(screen.getByText(/50 • @bob/)).toBeTruthy();

    rerender(
      <PKBattleOverlay
        battle={{
          battleId: 'pk-1',
          state: 'COMPLETED',
          hostA: { streamId: 'sA', userId: 'uA', username: 'alice', score: 300 },
          hostB: { streamId: 'sB', userId: 'uB', username: 'bob', score: 120 },
          remainingSeconds: 0,
          winner: 'hostA',
        }}
        opponentVideoRef={opponentRef}
        onDismissResult={onDismiss}
      />
    );

    expect(screen.getByText('@alice Wins!')).toBeTruthy();
    fireEvent.click(screen.getByText('Return to LIVE'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
