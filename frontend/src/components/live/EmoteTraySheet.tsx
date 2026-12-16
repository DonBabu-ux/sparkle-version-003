import React from 'react';
import { Lock, X } from 'lucide-react';
import { EmoteStickerArt, LIVE_EMOTE_STICKERS } from './SparkleLiveArtwork';

interface EmoteTraySheetProps {
  open: boolean;
  onSelectEmote: (text: string) => void;
  onUnlock: () => void;
  onClose: () => void;
}

export const EmoteTraySheet: React.FC<EmoteTraySheetProps> = ({
  open,
  onSelectEmote,
  onUnlock,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-white text-gray-900 rounded-t-3xl w-full max-w-lg p-4 pb-[calc(var(--safe-area-inset-bottom,0px)+16px)] space-y-3 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-extrabold text-gray-800">LIVE Emotes</span>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-gray-100 flex items-center justify-center text-gray-500 hover:text-gray-900"
            aria-label="Close emotes"
          >
            <X size={14} />
          </button>
        </div>

        {/* 2-Row Emote Sticker Grid (Reference 1000500301) */}
        <div className="grid grid-cols-4 gap-3 py-1">
          {LIVE_EMOTE_STICKERS.map((emote) => (
            <button
              key={emote.id}
              type="button"
              onClick={() => {
                if (emote.locked) {
                  onUnlock();
                } else {
                  onSelectEmote(emote.text);
                  onClose();
                }
              }}
              className="relative flex flex-col items-center justify-center p-1.5 rounded-2xl hover:bg-gray-50 active:scale-95 transition-transform"
            >
              <EmoteStickerArt id={emote.id} size={46} locked={emote.locked} />
              <span className="text-[10px] font-semibold text-gray-600 mt-1">{emote.label}</span>
              {emote.locked && (
                <span className="absolute top-1 right-2 w-4 h-4 rounded-full bg-gray-800 text-white flex items-center justify-center">
                  <Lock size={9} />
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Unlock Fan Club Footer */}
        <div className="border-t border-gray-100 pt-2.5 flex items-center justify-between gap-2">
          <p className="text-[11px] text-gray-600 leading-snug">
            Send a <strong className="text-gray-900">Heart Me</strong> to join the Fan Club and unlock emotes
          </p>
          <button
            type="button"
            onClick={onUnlock}
            className="shrink-0 px-3.5 py-1.5 rounded-full bg-[#ff1493] hover:bg-[#e6007e] text-white text-xs font-bold shadow-sm"
          >
            Unlock
          </button>
        </div>
      </div>
    </div>
  );
};
