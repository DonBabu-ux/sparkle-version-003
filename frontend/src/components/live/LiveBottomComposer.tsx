import React, { useState } from 'react';
import { Send, Smile, Users, Gift, Heart, Star } from 'lucide-react';

const QUICK_EMOJIS = ['🔥', '❤️', '👏', '😂', '💎', '🎉', '🙌', '✨'];

interface LiveBottomComposerProps {
  value: string;
  onChange: (text: string) => void;
  onSend: (overrideText?: string) => void;
  onLike: () => void;
  onOpenGifts: () => void;
  onOpenStarComment?: () => void;
  onRequestGuest?: () => void;
  showGuestButton?: boolean;
  guestRequestPending?: boolean;
  allowComments?: boolean;
}

export const LiveBottomComposer: React.FC<LiveBottomComposerProps> = React.memo(({
  value,
  onChange,
  onSend,
  onLike,
  onOpenGifts,
  onOpenStarComment,
  onRequestGuest,
  showGuestButton = true,
  guestRequestPending = false,
  allowComments = true,
}) => {
  const [showQuickEmojis, setShowQuickEmojis] = useState(false);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && value.trim()) {
      e.preventDefault();
      onSend();
    }
  };

  return (
    <div className="absolute bottom-[calc(var(--ime-height,0px)+var(--safe-area-inset-bottom,0px)+10px)] left-3 right-3 z-30 flex flex-col gap-2 transition-[bottom] duration-150">
      {/* Quick Emoji Tray */}
      {showQuickEmojis && allowComments && (
        <div className="flex items-center gap-1.5 bg-[#141420]/90 backdrop-blur-md border border-white/10 rounded-full px-2.5 py-1.5 self-start shadow-xl">
          {QUICK_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => {
                onChange(value + emoji);
              }}
              className="w-7 h-7 rounded-full hover:bg-white/10 flex items-center justify-center text-base active:scale-90 transition-transform"
              aria-label={`Insert ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {/* Main Composer Row */}
      <div className="flex items-center gap-2">
        <div className="flex-1 bg-black/55 backdrop-blur-md border border-white/15 rounded-full flex items-center px-3 py-1.5 min-w-0">
          <input
            type="text"
            value={value}
            maxLength={300}
            disabled={!allowComments}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={allowComments ? 'Add comment...' : 'Comments are turned off'}
            className="flex-1 bg-transparent text-xs text-white placeholder-white/45 outline-none min-w-0 disabled:opacity-50"
          />
          {allowComments && (
            <button
              type="button"
              onClick={() => setShowQuickEmojis((s) => !s)}
              className={`p-1 rounded-full transition-colors ${
                showQuickEmojis ? 'text-[#ff1493]' : 'text-white/60 hover:text-white'
              }`}
              title="Emoji tray"
              aria-label="Toggle emoji tray"
            >
              <Smile size={16} />
            </button>
          )}
          {value.trim() && allowComments && (
            <button
              type="button"
              onClick={() => {
                onSend();
                setShowQuickEmojis(false);
              }}
              className="text-[#ff1493] p-1 ml-0.5 active:scale-90 transition-transform"
              title="Send comment"
              aria-label="Send comment"
            >
              <Send size={15} />
            </button>
          )}
        </div>

        {showGuestButton && onRequestGuest && (
          <button
            type="button"
            onClick={onRequestGuest}
            disabled={guestRequestPending}
            className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center border transition-all ${
              guestRequestPending
                ? 'bg-white/10 border-white/20 text-white/50'
                : 'bg-black/55 backdrop-blur-md border-white/15 text-white hover:text-[#ff1493] active:scale-95'
            }`}
            title={guestRequestPending ? 'Guest Request Pending' : 'Request to join as Guest'}
            aria-label="Request to join as Guest"
          >
            <Users size={17} />
          </button>
        )}

        {onOpenStarComment && (
          <button
            type="button"
            onClick={onOpenStarComment}
            className="w-10 h-10 shrink-0 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-amber-400 flex items-center justify-center hover:border-[#ff1493] active:scale-95 transition-all"
            title="Star Comment"
            aria-label="Open Star Comment"
          >
            <Star size={17} fill="currentColor" />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenGifts}
          className="w-10 h-10 shrink-0 rounded-full bg-[#ff1493] text-white flex items-center justify-center shadow-lg shadow-[#ff1493]/30 active:scale-95 transition-transform"
          title="Send Gift"
          aria-label="Send Gift"
        >
          <Gift size={18} />
        </button>

        <button
          type="button"
          onClick={onLike}
          className="w-10 h-10 shrink-0 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-[#ff1493] flex items-center justify-center active:scale-125 transition-transform"
          title="Send Like"
          aria-label="Send Like"
        >
          <Heart size={19} fill="#ff1493" />
        </button>
      </div>
    </div>
  );
});
