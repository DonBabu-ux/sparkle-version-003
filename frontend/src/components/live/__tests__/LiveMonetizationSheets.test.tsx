// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { StarCommentSheet } from '../StarCommentSheet';
import { GiftPanelSheet } from '../GiftPanelSheet';
import { CoinRechargeSheet } from '../CoinRechargeSheet';
import type { LiveGift } from '../types';

const SAMPLE_GIFTS: LiveGift[] = [
  { id: 'heart', name: 'Heart', coins: 10, icon: '💖', category: 'gifts' },
  { id: 'confetti', name: 'Confetti', coins: 30, icon: '🎉', category: 'interactive' },
  { id: 'diamond', name: 'Diamond', coins: 250, icon: '💎', category: 'exclusive' },
];

describe('Batches 5-7 Monetization & Gifting Sheets', () => {
  it('StarCommentSheet supports Standard/Premium selection, counter, and send', () => {
    const onSend = vi.fn();
    render(
      <StarCommentSheet
        open={true}
        viewerCount={42}
        coinsBalance={100}
        sending={false}
        onSend={onSend}
        onOpenRecharge={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const input = screen.getByPlaceholderText('Write a highlighted Star Comment...');
    fireEvent.change(input, { target: { value: 'Shoutout from Nairobi!' } });
    fireEvent.click(screen.getByText(/Premium · 90s/));
    fireEvent.click(screen.getByText('Send Star Comment (50 Coins)'));

    expect(onSend).toHaveBeenCalledWith('Shoutout from Nairobi!', 'premium');
  });

  it('GiftPanelSheet shows Frequently used and triggers Send', () => {
    const onSendGift = vi.fn();

    render(
      <GiftPanelSheet
        open={true}
        gifts={SAMPLE_GIFTS}
        frequentGiftIds={['heart']}
        selectedGift={SAMPLE_GIFTS[0]}
        coinsBalance={500}
        sending={false}
        onSelectGift={vi.fn()}
        onSendGift={onSendGift}
        onOpenRecharge={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText('Frequently used')).toBeTruthy();
    fireEvent.click(screen.getByText('Send Heart (10)'));
    expect(onSendGift).toHaveBeenCalledTimes(1);
  });

  it('CoinRechargeSheet renders KSh packages and payment methods', () => {
    render(
      <CoinRechargeSheet
        open={true}
        coinsBalance={25}
        onBalanceUpdated={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Recharge' })).toBeTruthy();
    expect(screen.getByText('KSh 350')).toBeTruthy();
    expect(screen.getByText('M-Pesa')).toBeTruthy();
    expect(screen.getByText('Card / Bank')).toBeTruthy();
  });
});
