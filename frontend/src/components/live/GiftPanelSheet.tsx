import React, { useMemo, useState } from 'react';
import { X, ChevronRight, Sparkles } from 'lucide-react';
import Spinner from '../ui/Spinner';
import type { LiveGift } from './types';
import { GiftArtwork, SparkleCoinIcon } from './SparkleLiveArtwork';

interface GiftPanelSheetProps {
  open: boolean;
  gifts: LiveGift[];
  frequentGiftIds: string[];
  selectedGift: LiveGift;
  coinsBalance: number;
  sending: boolean;
  onSelectGift: (gift: LiveGift) => void;
  onSendGift: () => void;
  onSendEmote?: (emote: string) => void;
  onOpenRecharge: () => void;
  onClose: () => void;
}

export const GiftPanelSheet: React.FC<GiftPanelSheetProps> = ({
  open,
  gifts,
  frequentGiftIds,
  selectedGift,
  coinsBalance,
  sending,
  onSelectGift,
  onSendGift,
  onOpenRecharge,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<string>('gifts');

  const frequentGifts = useMemo(() => {
    if (frequentGiftIds.length === 0) return [];
    const set = new Set(frequentGiftIds);
    return gifts.filter((g) => set.has(g.id)).slice(0, 4);
  }, [gifts, frequentGiftIds]);

  const tabs = useMemo(() => {
    const base: { id: string; label: string }[] = [{ id: 'gifts', label: 'Gifts' }];
    const categories = Array.from(new Set(gifts.map((g) => g.category).filter(Boolean))) as string[];
    const labelMap: Record<string, string> = {
      fest: 'LIVE Fest',
      interactive: 'Interactive',
      exclusive: 'Exclusive',
    };
    categories.forEach((cat) => {
      if (cat !== 'gifts') {
        base.push({ id: cat, label: labelMap[cat] || cat });
      }
    });
    return base;
  }, [gifts]);

  const visibleGifts = useMemo(() => {
    if (activeTab === 'gifts') return gifts;
    return gifts.filter((g) => g.category === activeTab);
  }, [gifts, activeTab]);

  if (!open) return null;

  const insufficient = coinsBalance < selectedGift.coins;

  return (
    <div
      className="fixed inset-0 bg-black/65 backdrop-blur-xs z-50 flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-[#14141c] border-t border-white/10 rounded-t-3xl w-full max-w-lg px-4 pt-3.5 pb-[calc(var(--safe-area-inset-bottom,0px)+16px)] space-y-3 shadow-2xl text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Progression Strip & Close (Reference 1000500305) */}
        <div className="flex items-center justify-between gap-2 bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles size={14} className="text-[#ff1493] shrink-0" />
            <p className="text-[11px] font-semibold text-white/85 truncate">
              Send gifts to support the creator &amp; earn fan points
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 rounded-full bg-white/10 flex items-center justify-center text-white/70 hover:text-white shrink-0"
            aria-label="Close gifts"
          >
            <X size={14} />
          </button>
        </div>

        {/* Frequently Used Row */}
        {frequentGifts.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold text-white/60 px-0.5">Frequently used</p>
            <div className="grid grid-cols-4 gap-2">
              {frequentGifts.map((gift) => {
                const isSelected = selectedGift.id === gift.id;
                return (
                  <div
                    key={`freq_${gift.id}`}
                    onClick={() => onSelectGift(gift)}
                    className={`rounded-2xl p-2 flex flex-col items-center cursor-pointer border transition-all ${
                      isSelected
                        ? 'bg-white/[0.08] border-[#ff1493]'
                        : 'bg-white/[0.03] border-white/5'
                    }`}
                  >
                    <GiftArtwork giftId={gift.id} size={34} />
                    <span className="text-[10px] font-semibold text-white truncate w-full text-center mt-1">
                      {gift.name}
                    </span>
                    {isSelected ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSendGift();
                        }}
                        disabled={sending || insufficient}
                        className="mt-1 w-full py-1 rounded-full bg-[#ff1493] text-white text-[10px] font-bold disabled:opacity-40"
                      >
                        Send
                      </button>
                    ) : (
                      <span className="text-[10px] text-white/75 font-bold flex items-center gap-0.5 mt-0.5">
                        <SparkleCoinIcon size={10} />
                        {gift.coins}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Category Tabs */}
        <div className="flex items-center gap-4 overflow-x-auto no-scrollbar border-b border-white/10 pb-2 px-1">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`text-xs font-bold whitespace-nowrap pb-0.5 border-b-2 transition-colors ${
                  active
                    ? 'text-white border-[#ff1493]'
                    : 'text-white/50 hover:text-white border-transparent'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Gifts Grid */}
        <div className="grid grid-cols-4 gap-2 max-h-52 overflow-y-auto no-scrollbar">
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
                    : 'bg-white/[0.03] border-white/5 hover:border-white/15'
                }`}
              >
                <GiftArtwork giftId={gift.id} size={36} />
                <span className="text-[11px] font-semibold text-white truncate w-full text-center mt-1">
                  {gift.name}
                </span>
                <span className="text-[10px] font-bold text-white/80 flex items-center gap-1 mt-0.5">
                  <SparkleCoinIcon size={11} />
                  {gift.coins}
                </span>
              </button>
            );
          })}
        </div>

        {/* Bottom Balance + Send Bar */}
        <div className="flex items-center justify-between gap-3 pt-1 border-t border-white/10">
          <button
            type="button"
            onClick={onOpenRecharge}
            className="flex items-center gap-1.5 text-xs font-bold text-white hover:text-[#ff70b8]"
          >
            <SparkleCoinIcon size={15} />
            <span>{coinsBalance.toLocaleString()}</span>
            <span className="text-[#ff70b8] ml-1 flex items-center">
              Recharge <ChevronRight size={13} />
            </span>
          </button>

          <button
            type="button"
            onClick={onSendGift}
            disabled={sending || insufficient}
            className="px-5 py-2.5 rounded-full bg-[#ff1493] hover:bg-[#e6007e] disabled:opacity-40 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-md shadow-[#ff1493]/25 active:scale-95 transition-all"
          >
            {sending ? (
              <Spinner size="small" />
            ) : insufficient ? (
              <span>Need {selectedGift.coins} Coins</span>
            ) : (
              <span>Send {selectedGift.name} ({selectedGift.coins})</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
