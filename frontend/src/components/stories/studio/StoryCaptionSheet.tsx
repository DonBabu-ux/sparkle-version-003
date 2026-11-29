import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { X, Hash, AtSign, Trash2 } from 'lucide-react';
import { useMentionSearch } from '../../../hooks/useMentionSearch';

interface StoryCaptionSheetProps {
  initialCaption: string;
  onApply: (caption: string) => void;
  onClose: () => void;
}

const SUGGESTED_HASHTAGS = ['#Sparkle', '#CampusLife', '#Vibes', '#Mood', '#Weekend', '#OOTD'];

const StoryCaptionSheet: React.FC<StoryCaptionSheetProps> = ({
  initialCaption,
  onApply,
  onClose,
}) => {
  const [text, setText] = useState(initialCaption);
  const activeMentionQuery = useMemo(() => {
    const match = text.match(/(?:^|\s)@([a-zA-Z0-9_]*)$/);
    return match ? `@${match[1]}` : '';
  }, [text]);

  const { options: mentionOptions } = useMentionSearch(activeMentionQuery, {
    followingsOnBareAt: true,
  });

  const insertHashtag = (tag: string) => {
    const prefix = text.length > 0 && !text.endsWith(' ') ? ' ' : '';
    const next = `${text}${prefix}${tag} `.slice(0, 200);
    setText(next);
  };

  const insertMention = (username: string) => {
    const replaced = text.replace(/@([a-zA-Z0-9_]*)$/, `@${username} `);
    setText(replaced.slice(0, 200));
  };

  return (
    <div className="fixed inset-0 z-[720] flex items-end justify-center">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-black/65 backdrop-blur-sm"
      />

      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 320 }}
        role="dialog"
        aria-label="Edit story caption"
        className="relative w-full sm:max-w-[520px] bg-[#141418] text-white rounded-t-[28px] border-t border-white/10 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />

        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-bold text-white">Caption</h2>
          <div className="flex items-center gap-2">
            {text.length > 0 && (
              <button
                onClick={() => setText('')}
                aria-label="Clear caption"
                className="h-8 px-3 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-zinc-200 flex items-center gap-1"
              >
                <Trash2 size={13} />
                <span>Clear</span>
              </button>
            )}
            <button
              onClick={onClose}
              aria-label="Close caption editor"
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <textarea
          autoFocus
          rows={3}
          maxLength={200}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write a caption... Use #hashtags or @mention someone"
          className="w-full bg-white/[0.06] border border-white/15 focus:border-[#ff1493] rounded-2xl p-3.5 text-sm text-white placeholder:text-zinc-500 outline-none resize-none"
        />

        <div className="flex items-center justify-between mt-1.5 mb-3">
          <span className="text-[11px] text-zinc-400">Type @ to search accounts</span>
          <span className="text-[11px] text-zinc-400 tabular-nums">{text.length}/200</span>
        </div>

        {/* Live Mention Suggestions */}
        {activeMentionQuery && mentionOptions.length > 0 && (
          <div className="mb-3 max-h-36 overflow-y-auto no-scrollbar space-y-1 bg-white/[0.04] rounded-2xl p-2 border border-white/10">
            {mentionOptions.slice(0, 6).map((u) => (
              <button
                key={u.user_id || u.id || u.username}
                onClick={() => insertMention(u.username)}
                className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-white/10 text-left"
              >
                <img
                  src={u.avatar_url || '/uploads/avatars/no-profile.png'}
                  alt=""
                  className="w-7 h-7 rounded-full object-cover"
                />
                <span className="text-xs font-semibold text-white truncate">{u.name || u.username}</span>
                <span className="text-xs text-zinc-400 truncate">@{u.username}</span>
              </button>
            ))}
          </div>
        )}

        {/* Hashtag & @ quick chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-3">
          <button
            onClick={() => setText((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}@`.slice(0, 200))}
            className="shrink-0 px-3 py-1.5 rounded-full bg-white/10 text-xs font-semibold text-[#ff1493] flex items-center gap-1"
          >
            <AtSign size={12} />
            <span>Mention</span>
          </button>
          {SUGGESTED_HASHTAGS.map((tag) => (
            <button
              key={tag}
              onClick={() => insertHashtag(tag)}
              className="shrink-0 px-3 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/15 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center gap-1"
            >
              <Hash size={11} className="text-[#ff1493]" />
              <span>{tag.slice(1)}</span>
            </button>
          ))}
        </div>

        <button
          onClick={() => {
            onApply(text.trim());
            onClose();
          }}
          className="h-12 w-full rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-sm font-semibold text-white active:scale-95 transition-all"
        >
          Done
        </button>
      </motion.div>
    </div>
  );
};

export default StoryCaptionSheet;
