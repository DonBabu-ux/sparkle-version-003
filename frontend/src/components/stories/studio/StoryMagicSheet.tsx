import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { X, RotateCcw, Eye } from 'lucide-react';
import {
  MAGIC_FILTER_CATEGORIES,
  MAGIC_FILTERS,
  buildMediaFilterCss,
  DEFAULT_ADJUSTMENTS,
  type MagicFilterCategory,
  type MagicFilterId,
} from './storyStudioTypes';

interface StoryMagicSheetProps {
  previewUrl: string | null;
  isVideo: boolean;
  initialFilterId: MagicFilterId;
  initialIntensity: number;
  onLivePreview: (filterId: MagicFilterId, intensity: number) => void;
  onApply: (filterId: MagicFilterId, intensity: number) => void;
  onCancel: () => void;
}

const StoryMagicSheet: React.FC<StoryMagicSheetProps> = ({
  previewUrl,
  isVideo,
  initialFilterId,
  initialIntensity,
  onLivePreview,
  onApply,
  onCancel,
}) => {
  const [category, setCategory] = useState<MagicFilterCategory>('filters');
  const [filterId, setFilterId] = useState<MagicFilterId>(initialFilterId);
  const [intensity, setIntensity] = useState<number>(initialIntensity);
  const [showBefore, setShowBefore] = useState(false);

  const visibleFilters = useMemo(() => {
    if (category === 'filters') return MAGIC_FILTERS;
    const filtered = MAGIC_FILTERS.filter((f) => f.category === category || f.id === 'original');
    return filtered;
  }, [category]);

  const selectFilter = (id: MagicFilterId) => {
    setFilterId(id);
    const nextIntensity = id === 'original' ? 100 : intensity || 85;
    if (id !== 'original' && intensity === 0) setIntensity(85);
    onLivePreview(id, nextIntensity);
  };

  const handleIntensity = (val: number) => {
    setIntensity(val);
    onLivePreview(filterId, val);
  };

  const handleReset = () => {
    setFilterId('original');
    setIntensity(100);
    onLivePreview('original', 100);
  };

  return (
    <div className="fixed inset-0 z-[700] flex items-end justify-center pointer-events-none">
      {/* Top comparison / cancel tap zone keeps media unobstructed */}
      <div
        className="absolute inset-0 pointer-events-auto"
        onClick={onCancel}
        aria-hidden="true"
      />

      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 320 }}
        role="dialog"
        aria-label="Magic effects"
        onClick={(e) => e.stopPropagation()}
        className="relative pointer-events-auto w-full sm:max-w-[540px] bg-[#141418]/95 backdrop-blur-xl text-white rounded-t-[28px] border-t border-white/10 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />

        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-bold text-white">Magic effects</h2>
          <div className="flex items-center gap-2">
            <button
              onPointerDown={() => {
                setShowBefore(true);
                onLivePreview('original', 100);
              }}
              onPointerUp={() => {
                setShowBefore(false);
                onLivePreview(filterId, intensity);
              }}
              onPointerLeave={() => {
                if (showBefore) {
                  setShowBefore(false);
                  onLivePreview(filterId, intensity);
                }
              }}
              className={`h-8 px-3 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-all ${
                showBefore ? 'bg-[#ff1493] border-[#ff1493] text-white' : 'bg-white/10 border-white/15 text-zinc-200'
              }`}
            >
              <Eye size={13} />
              <span>{showBefore ? 'Original' : 'Compare'}</span>
            </button>
            <button
              onClick={handleReset}
              aria-label="Reset filter"
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-zinc-200 active:scale-90"
            >
              <RotateCcw size={15} />
            </button>
            <button
              onClick={onCancel}
              aria-label="Close magic effects"
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white active:scale-90"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Category tabs */}
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar mb-3">
          {MAGIC_FILTER_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setCategory(cat.id)}
              className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all ${
                category === cat.id
                  ? 'bg-[#ff1493] text-white'
                  : 'bg-white/[0.07] text-zinc-300 hover:bg-white/15'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Filter thumbnails */}
        <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-2">
          {visibleFilters.map((f) => {
            const active = filterId === f.id;
            const thumbCss = buildMediaFilterCss(f.id, 100, DEFAULT_ADJUSTMENTS);
            return (
              <button
                key={f.id}
                onClick={() => selectFilter(f.id)}
                className="shrink-0 flex flex-col items-center gap-1.5 group"
              >
                <div
                  className={`w-16 h-20 rounded-xl overflow-hidden border-2 transition-all bg-zinc-900 ${
                    active ? 'border-[#ff1493] scale-[1.03]' : 'border-white/10 opacity-85 group-hover:opacity-100'
                  }`}
                >
                  {previewUrl && !isVideo ? (
                    <img
                      src={previewUrl}
                      alt={f.name}
                      className="w-full h-full object-cover"
                      style={{ filter: thumbCss }}
                    />
                  ) : (
                    <div
                      className="w-full h-full bg-gradient-to-br from-zinc-700 via-rose-500/40 to-zinc-900"
                      style={{ filter: thumbCss }}
                    />
                  )}
                </div>
                <span className={`text-[11px] font-semibold ${active ? 'text-[#ff1493]' : 'text-zinc-300'}`}>
                  {f.name}
                </span>
              </button>
            );
          })}
        </div>

        {/* Intensity slider */}
        {filterId !== 'original' && (
          <div className="mt-2 flex items-center gap-3 bg-white/[0.05] rounded-2xl px-3.5 py-2 border border-white/10">
            <span className="text-xs font-semibold text-zinc-300 w-16">Intensity</span>
            <input
              type="range"
              min={0}
              max={100}
              value={intensity}
              onChange={(e) => handleIntensity(Number(e.target.value))}
              aria-label="Filter intensity"
              className="flex-1 accent-[#ff1493]"
            />
            <span className="text-xs font-semibold text-white tabular-nums w-9 text-right">{intensity}%</span>
          </div>
        )}

        {/* Footer actions */}
        <div className="mt-3 flex gap-3">
          <button
            onClick={onCancel}
            className="h-11 px-5 rounded-full bg-white/10 hover:bg-white/15 text-sm font-semibold text-white active:scale-95 transition-all"
          >
            Cancel
          </button>
          <button
            onClick={() => onApply(filterId, intensity)}
            className="h-11 flex-1 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-sm font-semibold text-white active:scale-95 transition-all shadow-lg"
          >
            Apply
          </button>
        </div>
      </motion.div>
    </div>
  );
};

export default StoryMagicSheet;
