import React, { useState } from 'react';
import { X, HelpCircle } from 'lucide-react';
import Spinner from '../ui/Spinner';
import { SparkleCoinIcon } from './SparkleLiveArtwork';

interface StarCommentSheetProps {
  open: boolean;
  viewerCount: number;
  coinsBalance: number;
  sending: boolean;
  onSend: (content: string, tier: 'standard' | 'premium') => void;
  onOpenRecharge: () => void;
  onClose: () => void;
}

const TIERS: {
  id: 'standard' | 'premium';
  label: string;
  durationLabel: string;
  description: string;
  coins: number;
}[] = [
  {
    id: 'standard',
    label: 'Standard',
    durationLabel: '30s',
    description: 'Displaying your comment now.',
    coins: 15,
  },
  {
    id: 'premium',
    label: 'Premium',
    durationLabel: '90s',
    description: 'Highlighted Sparkle glow at the top.',
    coins: 50,
  },
];

export const StarCommentSheet: React.FC<StarCommentSheetProps> = ({
  open,
  viewerCount,
  coinsBalance,
  sending,
  onSend,
  onOpenRecharge,
  onClose,
}) => {
  const [text, setText] = useState('');
  const [tier, setTier] = useState<'standard' | 'premium'>('standard');

  if (!open) return null;

  const selectedTier = TIERS.find((t) => t.id === tier) || TIERS[0];
  const insufficient = coinsBalance < selectedTier.coins;

  const handleSubmit = () => {
    if (!text.trim() || sending || insufficient) return;
    onSend(text.trim(), tier);
    setText('');
  };

  return (
    <div
      className="fixed inset-0 z-[55] bg-black/65 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-[#16161e] border-t border-white/10 rounded-t-3xl w-full max-w-lg p-5 pb-[calc(var(--safe-area-inset-bottom,0px)+18px)] space-y-3.5 shadow-2xl text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header (Reference 1000500302) */}
        <div className="relative flex items-center justify-center">
          <h3 className="text-base font-bold text-white">Star Comment</h3>
          <div className="absolute right-0 flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenRecharge}
              className="w-7 h-7 rounded-full flex items-center justify-center text-white/60 hover:text-white"
              title="Balance & Recharge"
              aria-label="Recharge"
            >
              <HelpCircle size={17} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-full flex items-center justify-center text-white/60 hover:text-white"
              aria-label="Close Star Comment"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Input Box */}
        <div className="bg-white/[0.06] border border-white/10 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
          <input
            type="text"
            value={text}
            maxLength={150}
            onChange={(e) => setText(e.target.value)}
            placeholder="Write a highlighted Star Comment..."
            className="flex-1 bg-transparent text-sm text-white placeholder-white/40 outline-none"
          />
          <span className="text-[11px] text-white/40 font-mono shrink-0">{text.length}/150</span>
        </div>

        {/* Viewer count & Balance line */}
        <div className="flex items-center justify-between text-xs text-white/55 px-0.5">
          <span>{viewerCount.toLocaleString()} viewers are watching the LIVE now</span>
          <button
            type="button"
            onClick={onOpenRecharge}
            className="flex items-center gap-1 text-white/85 font-semibold hover:text-[#ff70b8]"
          >
            <SparkleCoinIcon size={13} />
            <span>{coinsBalance.toLocaleString()}</span>
          </button>
        </div>

        {/* Stacked Standard & Premium Radio Cards */}
        <div className="space-y-2.5">
          {TIERS.map((opt) => {
            const active = tier === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTier(opt.id)}
                className={`w-full px-4 py-3.5 rounded-2xl border text-left flex items-center justify-between transition-all ${
                  active
                    ? 'bg-white/[0.08] border-[#ff1493]'
                    : 'bg-white/[0.03] border-white/10 hover:border-white/20'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-4 h-4 rounded-full border-2 mt-0.5 flex items-center justify-center shrink-0 ${
                      active ? 'border-[#ff1493]' : 'border-white/35'
                    }`}
                  >
                    {active && <div className="w-2 h-2 rounded-full bg-[#ff1493]" />}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-white">
                      {opt.label} · {opt.durationLabel}
                    </p>
                    <p className="text-[11px] text-white/50 mt-0.5">{opt.description}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1 text-sm font-bold text-white shrink-0">
                  <SparkleCoinIcon size={14} />
                  <span>{opt.coins}</span>
                </div>
              </button>
            );
          })}
        </div>

        <p className="text-[11px] text-white/45 px-0.5">
          By continuing, you agree to the Sparkle Virtual Item Policy.
        </p>

        {/* Send Button */}
        <button
          type="button"
          onClick={handleSubmit}
          disabled={sending || !text.trim() || insufficient}
          className="w-full py-3 rounded-xl bg-[#ff1493] hover:bg-[#ff2d87] disabled:bg-white/10 disabled:text-white/35 text-white font-bold text-sm flex items-center justify-center gap-2 transition-all"
        >
          {sending ? (
            <Spinner size="small" />
          ) : insufficient ? (
            <span>Insufficient Coins ({selectedTier.coins} needed)</span>
          ) : (
            <span>Send Star Comment ({selectedTier.coins} Coins)</span>
          )}
        </button>
      </div>
    </div>
  );
};
