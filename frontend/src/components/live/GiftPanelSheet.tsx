import React, { useMemo, useState } from 'react';
import { X, Sparkles, Heart } from 'lucide-react';
import Spinner from '../ui/Spinner';
import type { LiveGift } from './types';

interface GiftPanelSheetProps {
  open: boolean;
  gifts: LiveGift[];
  frequentGiftIds: string[];
  selectedGift: LiveGift;
  coinsBalance: number;
  sending: boolean;
  onSelectGift: (gift: LiveGift) => void;
  onSendGift: () => void;
  onSendEmote: (emote: string) => void;
  onOpenRecharge: () => void;
  onClose: () => void;
}

const QUICK_EMOTES = ['💖', '🔥', '👏', '😂', '💎', '🎉', '👑', '✨'];

export const GiftPanelSheet: React.FC<GiftPanelSheetProps> = ({
  open,
  gifts,
  frequentGiftIds,
  selectedGift,
  coinsBalance,
  sending,
  onSelectGift,
  onSendGift,
  onSendEmote,
  onOpenRecharge,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<string>('all');

  const tabs = useMemo(() => {
    const base: { id: string; label: string }[] = [];
    if (frequentGiftIds.length > 0) {
      base.push({ id: 'frequent', label: 'Frequently used' });
    }
    base.push({ id: 'all', label: 'Gifts' });
    const categories = Array.from(new Set(gifts.map((g) => g.category).filter(Boolean))) as string[];
    const labelMap: Record<string, string> = {
      gifts: 'Classic',
      interactive: 'Interactive',
      fest: 'LIVE Fest',
      exclusive: 'Exclusive',
    };
    categories.forEach((cat) => {
      if (cat !== 'gifts') {
        base.push({ id: cat, label: labelMap[cat] || cat });
      }
    });
    return base;
  }, [gifts, frequentGiftIds]);

  const visibleGifts = useMemo(() => {
    if (activeTab === 'frequent') {
      const freqSet = new Set(frequentGiftIds);
      return gifts.filter((g) => freqSet.has(g.id));
    }
    if (activeTab === 'all') return gifts;
    return gifts.filter((g) => g.category === activeTab);
  }, [gifts, frequentGiftIds, activeTab]);

  if (!open) return null;

  const insufficient = coinsBalance < selectedGift.coins;

  return (
    <div
      className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-[#141420] border-t border-white/10 rounded-t-3xl w-full max-w-lg p-5 pb-[calc(var(--safe-area-inset-bottom,0px)+20px)] space-y-3.5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-black text-white flex items-center gap-2">
              Sparkle LIVE Gifts <Sparkles size={15} className="text-[#ff1493]" />
            </h3>
            <p className="text-[11px] text-white/50">Support the creator in real time</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center text-white/60 hover:text-white"
            aria-label="Close gifts"
          >
            <X size={16} />
          </button>
        </div>

        {/* Heart Me & Quick Emotes Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          <button
            type="button"
            onClick={() => onSendEmote('💖 Heart Me!')}
            className="shrink-0 px-3 py-1.5 rounded-full bg-[#ff1493]/15 border border-[#ff1493]/40 text-[#ff70b8] text-xs font-bold flex items-center gap-1 active:scale-95"
          >
            <Heart size={12} fill="#ff1493" className="text-[#ff1493]" />
            <span>Heart Me</span>
          </button>
          {QUICK_EMOTES.map((em) => (
            <button
              key={em}
              type="button"
              onClick={() => onSendEmote(em)}
              className="shrink-0 w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-base active:scale-90 transition-transform"
              aria-label={`Send emote ${em}`}
            >
              {em}
            </button>
          ))}
        </div>

        {/* Category Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-white/10 pb-2">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-colors ${
                  active ? 'bg-[#ff1493] text-white' : 'text-white/60 hover:text-white bg-white/5'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Wallet Balance Strip */}
        <div className="bg-white/5 border border-white/10 rounded-2xl px-3.5 py-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-base">🪙</span>
            <div>
              <p className="text-[10px] text-white/45 uppercase font-bold tracking-wider">Balance</p>
              <p className="text-sm font-black text-white">{coinsBalance.toLocaleString()} Coins</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenRecharge}
            className="px-3.5 py-1.5 rounded-xl bg-[#ff1493]/20 hover:bg-[#ff1493]/30 border border-[#ff1493]/40 text-xs font-bold text-[#ff70b8] transition-colors"
          >
            Recharge
          </button>
        </div>

        {/* Gifts Grid */}
        <div className="grid grid-cols-4 gap-2 max-h-56 overflow-y-auto no-scrollbar pr-0.5">
          {visibleGifts.map((gift) => {
            const isSelected = selectedGift.id === gift.id;
            return (
              <button
                key={gift.id}
                type="button"
                onClick={() => onSelectGift(gift)}
                className={`flex flex-col items-center justify-center p-2.5 rounded-2xl border transition-all ${
                  isSelected
                    ? 'bg-[#ff1493]/15 border-[#ff1493]'
                    : 'bg-white/5 border-white/5 hover:border-white/15'
                }`}
              >
                <span className="text-2xl mb-1">{gift.icon}</span>
                <span className="text-[11px] font-bold text-white truncate w-full text-center">
                  {gift.name}
                </span>
                <span className="text-[10px] font-black text-[#ff1493]">{gift.coins} Coins</span>
              </button>
            );
          })}
        </div>

        {/* Send Button */}
        <button
          type="button"
          onClick={onSendGift}
          disabled={sending || insufficient}
          className="w-full py-3.5 rounded-2xl bg-[#ff1493] hover:bg-[#ff2d87] disabled:opacity-40 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-[#ff1493]/25 active:scale-95 transition-all"
        >
          {sending ? (
            <Spinner size="small" />
          ) : insufficient ? (
            <span>Insufficient Coins ({selectedGift.coins} needed)</span>
          ) : (
            <span>Send {selectedGift.name} ({selectedGift.coins} Coins)</span>
          )}
        </button>
      </div>
    </div>
  );
};
