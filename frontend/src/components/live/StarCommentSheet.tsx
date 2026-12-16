import React, { useState } from 'react';
import { X, Star, Eye, Sparkles } from 'lucide-react';
import Spinner from '../ui/Spinner';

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
  coins: number;
  badge: string;
}[] = [
  {
    id: 'standard',
    label: 'Standard',
    durationLabel: 'Pinned for 30s',
    coins: 15,
    badge: 'Highlighted card',
  },
  {
    id: 'premium',
    label: 'Premium',
    durationLabel: 'Pinned for 90s',
    coins: 50,
    badge: 'Sparkle glow',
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
      className="fixed inset-0 z-[55] bg-black/75 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-[#141420] border-t border-white/10 rounded-t-3xl w-full max-w-lg p-5 pb-[calc(var(--safe-area-inset-bottom,0px)+20px)] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-[#ff1493]/20 flex items-center justify-center text-[#ff1493]">
              <Star size={16} fill="#ff1493" />
            </div>
            <div>
              <h3 className="text-base font-black text-white">Star Comment</h3>
              <p className="text-[11px] text-white/50 flex items-center gap-1">
                <Eye size={11} className="text-[#ff1493]" />
                <span>Visible to {viewerCount.toLocaleString()} viewers</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center text-white/60 hover:text-white"
            aria-label="Close Star Comment"
          >
            <X size={16} />
          </button>
        </div>

        {/* Input & Counter */}
        <div className="bg-white/5 border border-white/10 rounded-2xl p-3">
          <textarea
            value={text}
            maxLength={150}
            rows={2}
            onChange={(e) => setText(e.target.value)}
            placeholder="Write a highlighted Star Comment..."
            className="w-full bg-transparent text-sm text-white placeholder-white/40 outline-none resize-none"
          />
          <div className="flex items-center justify-between pt-1 border-t border-white/5 text-[10px]">
            <span className="text-white/45">
              Balance: <strong className="text-white">{coinsBalance.toLocaleString()} Coins</strong>
              {insufficient && (
                <button
                  type="button"
                  onClick={onOpenRecharge}
                  className="ml-2 text-[#ff1493] font-bold underline"
                >
                  Recharge
                </button>
              )}
            </span>
            <span className="text-white/45 font-mono">{text.length}/150</span>
          </div>
        </div>

        {/* Standard vs Premium Options */}
        <div className="grid grid-cols-2 gap-2.5">
          {TIERS.map((opt) => {
            const active = tier === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTier(opt.id)}
                className={`p-3.5 rounded-2xl border text-left transition-all ${
                  active
                    ? 'bg-[#ff1493]/15 border-[#ff1493]'
                    : 'bg-white/5 border-white/5 hover:border-white/15'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-black text-white flex items-center gap-1">
                    {opt.id === 'premium' && <Sparkles size={13} className="text-[#ff1493]" />}
                    {opt.label}
                  </span>
                  <span className="text-xs font-black text-[#ff1493]">🪙 {opt.coins}</span>
                </div>
                <p className="text-[11px] text-white/65 mt-1">{opt.durationLabel}</p>
                <p className="text-[10px] text-white/40 mt-0.5">{opt.badge}</p>
              </button>
            );
          })}
        </div>

        {/* Send Button */}
        <button
          type="button"
          onClick={handleSubmit}
          disabled={sending || !text.trim() || insufficient}
          className="w-full py-3.5 rounded-2xl bg-[#ff1493] hover:bg-[#ff2d87] disabled:opacity-45 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-[#ff1493]/25 active:scale-95 transition-all"
        >
          {sending ? (
            <Spinner size="small" />
          ) : (
            <span>Send Star Comment ({selectedTier.coins} Coins)</span>
          )}
        </button>

        <p className="text-[10px] text-center text-white/40">
          Star Comments follow Sparkle&apos;s Virtual Items &amp; Community Guidelines.
        </p>
      </div>
    </div>
  );
};
