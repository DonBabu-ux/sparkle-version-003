import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Globe, Users, Heart, Lock, CheckCircle2, Search, X, Check } from 'lucide-react';
import Spinner from '../../ui/Spinner';

export interface AudienceFollowerRow {
  user_id?: string;
  id?: string;
  username?: string;
  name?: string;
  avatar_url?: string;
}

const AUDIENCE_OPTIONS = [
  { id: 'public', label: 'Everyone', description: 'Anyone permitted by Sparkle account visibility rules', icon: Globe },
  { id: 'followers', label: 'Followers', description: 'Only eligible followers can view this story', icon: Users },
  { id: 'close_friends', label: 'Close Friends', description: 'Only people on your Close Friends list', icon: Heart },
  { id: 'custom', label: 'Custom Audience', description: 'Your saved custom Story audience list', icon: Users },
  { id: 'only_share_with', label: 'Only Share With', description: 'Only specific selected accounts', icon: Users },
  { id: 'only_me', label: 'Only Me', description: 'Private — only visible to you', icon: Lock },
] as const;

interface StoryAudienceSheetProps {
  audience: string;
  followerPool: AudienceFollowerRow[];
  closeFriendIds: Set<string>;
  closeFriendLoading: boolean;
  onToggleCloseFriend: (userId: string) => void;
  onApply: (nextAudience: string) => void;
  onClose: () => void;
}

const StoryAudienceSheet: React.FC<StoryAudienceSheetProps> = ({
  audience,
  followerPool,
  closeFriendIds,
  closeFriendLoading,
  onToggleCloseFriend,
  onApply,
  onClose,
}) => {
  const [draftAudience, setDraftAudience] = useState(audience);
  const [showCustomPicker, setShowCustomPicker] = useState(audience === 'close_friends');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredFollowers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return followerPool;
    return followerPool.filter((f) => {
      const u = (f.username || '').toLowerCase();
      const n = (f.name || '').toLowerCase();
      return u.includes(q) || n.includes(q);
    });
  }, [followerPool, searchQuery]);

  return (
    <div className="fixed inset-0 z-[700] flex items-end sm:items-center justify-center">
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
        drag="y"
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.35 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 110) onClose();
        }}
        role="dialog"
        aria-label="Who can see your story?"
        className="relative w-full sm:max-w-[460px] bg-[#141418] text-white rounded-t-[28px] sm:rounded-[28px] border-t sm:border border-white/10 px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] max-h-[85dvh] flex flex-col shadow-2xl"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20 shrink-0" />

        <div className="flex items-center justify-between mb-4 shrink-0">
          <div>
            <h2 className="text-base font-bold text-white">Who can see your story?</h2>
            <p className="text-xs text-zinc-400">Choose who can view this story on Sparkle</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close audience sheet"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white active:scale-90 transition-all"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto no-scrollbar space-y-2 pr-0.5">
          {!showCustomPicker ? (
            <>
              {AUDIENCE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = draftAudience === opt.id;
                return (
                  <button
                    key={opt.id}
                    onClick={() => {
                      setDraftAudience(opt.id);
                      if (opt.id === 'close_friends') setShowCustomPicker(true);
                    }}
                    className={`w-full flex items-center gap-3.5 p-3.5 rounded-2xl border transition-all active:scale-[0.99] text-left ${
                      active
                        ? 'border-[#ff1493] bg-[#ff1493]/10'
                        : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.07]'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                        active ? 'bg-[#ff1493] text-white' : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      <Icon size={18} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-white">{opt.label}</p>
                        {opt.id === 'close_friends' && (
                          <span className="text-[11px] font-medium text-[#ff1493]">
                            ({closeFriendIds.size})
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 leading-snug">{opt.description}</p>
                    </div>
                    {active && <CheckCircle2 size={20} className="text-[#ff1493] shrink-0" />}
                  </button>
                );
              })}

              {draftAudience === 'close_friends' && (
                <button
                  onClick={() => setShowCustomPicker(true)}
                  className="w-full py-2.5 text-xs font-semibold text-[#ff1493] hover:underline"
                >
                  Edit Close Friends list ({closeFriendIds.size} selected)
                </button>
              )}
            </>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <button
                  onClick={() => setShowCustomPicker(false)}
                  className="text-xs font-semibold text-zinc-300 hover:text-white"
                >
                  &larr; All audience options
                </button>
                <span className="text-xs font-semibold text-[#ff1493]">
                  {closeFriendIds.size} selected
                </span>
              </div>

              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" size={16} />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search followers..."
                  className="w-full bg-white/[0.06] border border-white/10 rounded-full py-2.5 pl-10 pr-4 text-sm text-white placeholder:text-zinc-500 outline-none focus:border-[#ff1493]"
                />
              </div>

              {closeFriendLoading ? (
                <div className="py-8 flex justify-center">
                  <Spinner size="small" />
                </div>
              ) : filteredFollowers.length === 0 ? (
                <p className="text-xs text-zinc-400 text-center py-8">
                  {followerPool.length === 0
                    ? 'No followers yet — invite people to share Close Friends stories.'
                    : 'No matching followers found.'}
                </p>
              ) : (
                <div className="space-y-1.5 max-h-[42dvh] overflow-y-auto no-scrollbar">
                  {filteredFollowers.map((f) => {
                    const id = f.user_id || f.id || '';
                    if (!id) return null;
                    const selected = closeFriendIds.has(id);
                    const display = f.name || f.username || 'Sparkle User';
                    return (
                      <button
                        key={id}
                        onClick={() => onToggleCloseFriend(id)}
                        className={`w-full flex items-center gap-3 p-2.5 rounded-2xl transition-all text-left ${
                          selected ? 'bg-[#ff1493]/10 border border-[#ff1493]/40' : 'bg-white/[0.03] border border-transparent hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="w-10 h-10 rounded-full overflow-hidden bg-white/10 flex items-center justify-center text-sm font-bold text-[#ff1493] shrink-0">
                          {f.avatar_url ? (
                            <img src={f.avatar_url} alt="" className="w-full h-full object-cover" />
                          ) : (
                            display.charAt(0).toUpperCase()
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-white truncate">{display}</p>
                          {f.username && (
                            <p className="text-xs text-zinc-400 truncate">@{f.username}</p>
                          )}
                        </div>
                        <div
                          className={`w-6 h-6 rounded-full flex items-center justify-center border transition-all ${
                            selected
                              ? 'bg-[#ff1493] border-[#ff1493] text-white'
                              : 'border-white/30 bg-transparent'
                          }`}
                        >
                          {selected && <Check size={14} strokeWidth={3} />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mt-4 flex gap-3 shrink-0">
          <button
            onClick={onClose}
            className="h-12 px-5 rounded-full bg-white/10 hover:bg-white/15 text-sm font-semibold text-white active:scale-95 transition-all"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              onApply(draftAudience);
              onClose();
            }}
            className="h-12 flex-1 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-sm font-semibold text-white active:scale-95 transition-all shadow-lg"
          >
            {showCustomPicker ? `Done (${closeFriendIds.size})` : 'Apply'}
          </button>
        </div>
      </motion.div>
    </div>
  );
};

export default StoryAudienceSheet;
