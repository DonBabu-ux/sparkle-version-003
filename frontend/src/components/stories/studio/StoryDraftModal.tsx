import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Save, FolderOpen, Trash2, X, AlertTriangle } from 'lucide-react';
import * as storyDrafts from '../../../services/storyDrafts';

interface StoryDraftModalProps {
  saving: boolean;
  onSaveDraft: () => Promise<void> | void;
  onLoadDraft: (draft: storyDrafts.StoryDraftRecord) => void;
  onDiscardChanges: () => void;
  onClose: () => void;
}

const StoryDraftModal: React.FC<StoryDraftModalProps> = ({
  saving,
  onSaveDraft,
  onLoadDraft,
  onDiscardChanges,
  onClose,
}) => {
  const [tab, setTab] = useState<'actions' | 'saved'>('actions');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [drafts, setDrafts] = useState<storyDrafts.StoryDraftRecord[]>([]);
  const [loadingDrafts, setLoadingDrafts] = useState(false);

  const loadList = async () => {
    setLoadingDrafts(true);
    try {
      const list = await storyDrafts.listDrafts();
      setDrafts(list);
    } catch {
      setDrafts([]);
    } finally {
      setLoadingDrafts(false);
    }
  };

  useEffect(() => {
    if (tab === 'saved') void loadList();
  }, [tab]);

  const handleDelete = async (draftId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await storyDrafts.deleteStoryDraft(draftId);
    setDrafts((prev) => prev.filter((d) => d.draft_id !== draftId));
  };

  return (
    <div className="fixed inset-0 z-[720] flex items-end sm:items-center justify-center">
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
        aria-label="Save as draft"
        className="relative w-full sm:max-w-[440px] bg-[#141418] text-white rounded-t-[28px] sm:rounded-[28px] border-t sm:border border-white/10 px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />

        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold text-white">Save as draft</h2>
          <button
            onClick={onClose}
            aria-label="Close draft modal"
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white"
          >
            <X size={16} />
          </button>
        </div>

        {/* Switcher */}
        <div className="flex gap-1.5 bg-white/[0.06] rounded-full p-1 mb-4">
          <button
            onClick={() => setTab('actions')}
            className={`flex-1 py-1.5 rounded-full text-xs font-semibold transition-all ${
              tab === 'actions' ? 'bg-[#ff1493] text-white' : 'text-zinc-300'
            }`}
          >
            Current session
          </button>
          <button
            onClick={() => setTab('saved')}
            className={`flex-1 py-1.5 rounded-full text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
              tab === 'saved' ? 'bg-[#ff1493] text-white' : 'text-zinc-300'
            }`}
          >
            <FolderOpen size={13} />
            <span>Saved drafts</span>
          </button>
        </div>

        {tab === 'actions' ? (
          confirmDiscard ? (
            <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 space-y-3">
              <div className="flex items-center gap-2.5 text-red-300">
                <AlertTriangle size={18} />
                <p className="text-sm font-semibold">Discard all unsaved edits?</p>
              </div>
              <p className="text-xs text-zinc-300">
                Text, stickers, drawings, filters, and adjustments from this session will be removed.
              </p>
              <div className="flex gap-2.5">
                <button
                  onClick={() => setConfirmDiscard(false)}
                  className="flex-1 h-10 rounded-full bg-white/10 text-xs font-semibold text-white"
                >
                  Keep editing
                </button>
                <button
                  onClick={onDiscardChanges}
                  className="flex-1 h-10 rounded-full bg-red-500 hover:bg-red-600 text-xs font-semibold text-white"
                >
                  Discard
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <button
                onClick={onSaveDraft}
                disabled={saving}
                className="w-full h-12 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-sm font-semibold text-white flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50"
              >
                <Save size={16} />
                <span>{saving ? 'Saving draft...' : 'Save draft'}</span>
              </button>
              <button
                onClick={onClose}
                className="w-full h-12 rounded-full bg-white/10 hover:bg-white/15 text-sm font-semibold text-white active:scale-95 transition-all"
              >
                Continue editing
              </button>
              <button
                onClick={() => setConfirmDiscard(true)}
                className="w-full h-11 rounded-full bg-transparent hover:bg-red-500/10 text-sm font-semibold text-red-400 active:scale-95 transition-all"
              >
                Discard changes
              </button>
            </div>
          )
        ) : (
          <div className="max-h-[45dvh] overflow-y-auto no-scrollbar space-y-2">
            {loadingDrafts ? (
              <p className="text-xs text-zinc-400 text-center py-8">Loading drafts...</p>
            ) : drafts.length === 0 ? (
              <p className="text-xs text-zinc-400 text-center py-8">No saved story drafts yet.</p>
            ) : (
              drafts.map((d) => (
                <div
                  key={d.draft_id}
                  onClick={() => onLoadDraft(d)}
                  className="flex items-center gap-3 p-2.5 rounded-2xl bg-white/[0.05] hover:bg-white/10 border border-white/10 cursor-pointer transition-all"
                >
                  <div className="w-12 h-16 rounded-xl overflow-hidden bg-zinc-900 shrink-0 flex items-center justify-center">
                    {d.thumbnail_url ? (
                      <img src={d.thumbnail_url} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <FolderOpen size={16} className="text-zinc-500" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{d.title || 'Story Draft'}</p>
                    <p className="text-[11px] text-zinc-400">
                      {new Date(d.updated_at).toLocaleString()}
                    </p>
                  </div>
                  <button
                    onClick={(e) => void handleDelete(d.draft_id, e)}
                    aria-label="Delete draft"
                    className="w-8 h-8 rounded-full bg-white/5 hover:bg-red-500/20 text-zinc-400 hover:text-red-300 flex items-center justify-center"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </motion.div>
    </div>
  );
};

export default StoryDraftModal;
