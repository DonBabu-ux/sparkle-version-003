import React, { useState } from 'react';
import { Send, Smile, Users, Gift, Heart, Star, Delete } from 'lucide-react';

const RECENT_EMOJIS_KEY = 'sparkle_live_recent_emojis';
const DEFAULT_RECENT = ['🔥', '❤️', '👏', '😂', '💎', '🎉'];

const EMOJI_CATEGORIES: { id: string; label: string; emojis: string[] }[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    emojis: ['😀', '😂', '🥹', '😍', '🥰', '😎', '🤩', '🥳', '😭', '🤯', '🔥', '💯'],
  },
  {
    id: 'gestures',
    label: 'Gestures',
    emojis: ['👏', '🙌', '🫶', '👍', '✌️', '🤝', '💪', '🙏', '👋', '🫡', '💅', '👀'],
  },
  {
    id: 'hearts',
    label: 'Sparkle',
    emojis: ['❤️', '🩷', '💖', '💘', '✨', '🌟', '💎', '👑', '🎉', '🎊', '🎶', '🚀'],
  },
];

function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMOJIS_KEY);
    if (!raw) return DEFAULT_RECENT;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed.slice(0, 8) : DEFAULT_RECENT;
  } catch {
    return DEFAULT_RECENT;
  }
}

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
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [emojiCategory, setEmojiCategory] = useState('smileys');
  const [recentEmojis, setRecentEmojis] = useState<string[]>(loadRecentEmojis);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && value.trim()) {
      e.preventDefault();
      onSend();
      setShowEmojiPicker(false);
    }
  };

  const insertEmoji = (emoji: string) => {
    onChange(value + emoji);
    const next = [emoji, ...recentEmojis.filter((e) => e !== emoji)].slice(0, 8);
    setRecentEmojis(next);
    try {
      localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next));
    } catch {}
  };

  const handleBackspace = () => {
    const chars = Array.from(value);
    chars.pop();
    onChange(chars.join(''));
  };

  const activeCategoryEmojis =
    EMOJI_CATEGORIES.find((c) => c.id === emojiCategory)?.emojis || EMOJI_CATEGORIES[0].emojis;

  return (
    <div className="absolute bottom-[calc(var(--ime-height,0px)+var(--safe-area-inset-bottom,0px)+10px)] left-3 right-3 z-30 flex flex-col gap-2 transition-[bottom] duration-150">
      {/* Categorized Emoji Picker Drawer */}
      {showEmojiPicker && allowComments && (
        <div className="bg-[#141420]/95 backdrop-blur-xl border border-white/10 rounded-2xl p-3 space-y-2.5 shadow-2xl">
          {/* Recent Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <span className="text-[10px] font-bold text-white/40 uppercase mr-1">Recent</span>
              {recentEmojis.map((emoji) => (
                <button
                  key={`rec_${emoji}`}
                  type="button"
                  onClick={() => insertEmoji(emoji)}
                  className="w-7 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center text-base active:scale-90 transition-transform"
                  aria-label={`Insert ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleBackspace}
              className="w-8 h-7 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center text-white/80 shrink-0"
              aria-label="Backspace"
              title="Delete"
            >
              <Delete size={14} />
            </button>
          </div>

          {/* Category Tabs */}
          <div className="flex items-center gap-1.5 border-b border-white/10 pb-1.5">
            {EMOJI_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setEmojiCategory(cat.id)}
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-colors ${
                  emojiCategory === cat.id
                    ? 'bg-[#ff1493] text-white'
                    : 'text-white/55 hover:text-white bg-white/5'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Emoji Grid */}
          <div className="grid grid-cols-6 gap-1.5">
            {activeCategoryEmojis.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => insertEmoji(emoji)}
                className="h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-lg active:scale-90 transition-transform"
                aria-label={`Emoji ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>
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
              onClick={() => setShowEmojiPicker((s) => !s)}
              className={`p-1 rounded-full transition-colors ${
                showEmojiPicker ? 'text-[#ff1493]' : 'text-white/60 hover:text-white'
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
                setShowEmojiPicker(false);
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
