import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { X, RotateCcw, RotateCw, FlipHorizontal2, FlipVertical2, Eye, Crop, SlidersHorizontal } from 'lucide-react';
import {
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CROP_TRANSFORM,
  type CropAspect,
  type CropTransformState,
  type ImageAdjustments,
} from './storyStudioTypes';

interface StoryEditPanelProps {
  isVideo: boolean;
  initialAdjustments: ImageAdjustments;
  initialCrop: CropTransformState;
  onLivePreview: (adj: ImageAdjustments, crop: CropTransformState) => void;
  onApply: (adj: ImageAdjustments, crop: CropTransformState) => void;
  onCancel: () => void;
}

type AdjKey = keyof ImageAdjustments;

const ADJUSTMENT_CONTROLS: { key: AdjKey; label: string; min: number; max: number; imageOnly?: boolean }[] = [
  { key: 'brightness', label: 'Brightness', min: -50, max: 50 },
  { key: 'contrast', label: 'Contrast', min: -50, max: 50 },
  { key: 'saturation', label: 'Saturation', min: -50, max: 50 },
  { key: 'exposure', label: 'Exposure', min: -50, max: 50 },
  { key: 'warmth', label: 'Warmth', min: -50, max: 50 },
  { key: 'sharpness', label: 'Sharpness', min: 0, max: 50, imageOnly: true },
  { key: 'vignette', label: 'Vignette', min: 0, max: 100 },
];

const CROP_PRESETS: { id: CropAspect; label: string; rect: { x: number; y: number; w: number; h: number } }[] = [
  { id: 'original', label: 'Original', rect: { x: 0, y: 0, w: 1, h: 1 } },
  { id: 'free', label: 'Free', rect: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 } },
  { id: '1:1', label: '1:1', rect: { x: 0.08, y: 0.18, w: 0.84, h: 0.64 } },
  { id: '4:5', label: '4:5', rect: { x: 0.06, y: 0.1, w: 0.88, h: 0.8 } },
  { id: '9:16', label: '9:16', rect: { x: 0.14, y: 0.02, w: 0.72, h: 0.96 } },
];

const StoryEditPanel: React.FC<StoryEditPanelProps> = ({
  isVideo,
  initialAdjustments,
  initialCrop,
  onLivePreview,
  onApply,
  onCancel,
}) => {
  const [tab, setTab] = useState<'adjust' | 'crop'>('adjust');
  const [adj, setAdj] = useState<ImageAdjustments>({ ...initialAdjustments });
  const [crop, setCrop] = useState<CropTransformState>({ ...initialCrop, rect: { ...initialCrop.rect } });
  const [selectedAdj, setSelectedAdj] = useState<AdjKey>('brightness');
  const [comparing, setComparing] = useState(false);

  const visibleControls = ADJUSTMENT_CONTROLS.filter((c) => !isVideo || !c.imageOnly);
  const activeCtrl = visibleControls.find((c) => c.key === selectedAdj) || visibleControls[0];

  const updateAdj = (key: AdjKey, val: number) => {
    const next = { ...adj, [key]: val };
    setAdj(next);
    onLivePreview(next, crop);
  };

  const updateCrop = (next: CropTransformState) => {
    setCrop(next);
    onLivePreview(adj, next);
  };

  const handleResetAll = () => {
    const nextAdj = { ...DEFAULT_ADJUSTMENTS };
    const nextCrop = { ...DEFAULT_CROP_TRANSFORM, rect: { ...DEFAULT_CROP_TRANSFORM.rect } };
    setAdj(nextAdj);
    setCrop(nextCrop);
    onLivePreview(nextAdj, nextCrop);
  };

  return (
    <div className="fixed inset-0 z-[700] flex items-end justify-center pointer-events-none">
      <div className="absolute inset-0 pointer-events-auto" onClick={onCancel} aria-hidden="true" />

      {/* Crop Frame Visual Overlay when Crop tab is active (images only) */}
      {!isVideo && tab === 'crop' && (
        <div className="fixed inset-x-6 top-20 bottom-[310px] pointer-events-none flex items-center justify-center z-[690]">
          <div
            className="border-2 border-[#ff1493] rounded-xl shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] transition-all duration-200"
            style={{
              width: `${Math.round(crop.rect.w * 100)}%`,
              height: `${Math.round(crop.rect.h * 100)}%`,
            }}
          >
            <div className="w-full h-full grid grid-cols-3 grid-rows-3">
              {[...Array(9)].map((_, idx) => (
                <div key={idx} className="border border-white/20" />
              ))}
            </div>
          </div>
        </div>
      )}

      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 320 }}
        role="dialog"
        aria-label="Edit and adjustments"
        onClick={(e) => e.stopPropagation()}
        className="relative z-[700] pointer-events-auto w-full sm:max-w-[540px] bg-[#141418]/95 backdrop-blur-xl text-white rounded-t-[28px] border-t border-white/10 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />

        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-1.5 bg-white/[0.07] rounded-full p-1">
            <button
              onClick={() => setTab('adjust')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all ${
                tab === 'adjust' ? 'bg-[#ff1493] text-white' : 'text-zinc-300'
              }`}
            >
              <SlidersHorizontal size={13} />
              <span>Adjust</span>
            </button>
            {!isVideo && (
              <button
                onClick={() => setTab('crop')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  tab === 'crop' ? 'bg-[#ff1493] text-white' : 'text-zinc-300'
                }`}
              >
                <Crop size={13} />
                <span>Crop & Rotate</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onPointerDown={() => {
                setComparing(true);
                onLivePreview(DEFAULT_ADJUSTMENTS, DEFAULT_CROP_TRANSFORM);
              }}
              onPointerUp={() => {
                setComparing(false);
                onLivePreview(adj, crop);
              }}
              onPointerLeave={() => {
                if (comparing) {
                  setComparing(false);
                  onLivePreview(adj, crop);
                }
              }}
              className={`h-8 px-3 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-all ${
                comparing ? 'bg-[#ff1493] border-[#ff1493] text-white' : 'bg-white/10 border-white/15 text-zinc-200'
              }`}
            >
              <Eye size={13} />
              <span>{comparing ? 'Original' : 'Compare'}</span>
            </button>
            <button
              onClick={handleResetAll}
              aria-label="Reset adjustments"
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-zinc-200 active:scale-90"
            >
              <RotateCcw size={15} />
            </button>
            <button
              onClick={onCancel}
              aria-label="Close edit panel"
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white active:scale-90"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {tab === 'adjust' ? (
          <>
            {/* Active adjustment slider */}
            <div className="bg-white/[0.05] border border-white/10 rounded-2xl px-3.5 py-2.5 mb-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-white">{activeCtrl.label}</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#ff1493] tabular-nums">
                    {adj[activeCtrl.key] > 0 ? `+${adj[activeCtrl.key]}` : adj[activeCtrl.key]}
                  </span>
                  {adj[activeCtrl.key] !== 0 && (
                    <button
                      onClick={() => updateAdj(activeCtrl.key, 0)}
                      className="text-[11px] text-zinc-400 hover:text-white underline"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
              <input
                type="range"
                min={activeCtrl.min}
                max={activeCtrl.max}
                value={adj[activeCtrl.key]}
                onChange={(e) => updateAdj(activeCtrl.key, Number(e.target.value))}
                aria-label={activeCtrl.label}
                className="w-full accent-[#ff1493]"
              />
            </div>

            {/* Adjustment selector pills */}
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              {visibleControls.map((ctrl) => {
                const active = selectedAdj === ctrl.key;
                const modified = adj[ctrl.key] !== 0;
                return (
                  <button
                    key={ctrl.key}
                    onClick={() => setSelectedAdj(ctrl.key)}
                    className={`shrink-0 px-3.5 py-2 rounded-2xl border text-xs font-semibold transition-all flex items-center gap-1.5 ${
                      active
                        ? 'bg-[#ff1493]/15 border-[#ff1493] text-white'
                        : 'bg-white/[0.05] border-white/10 text-zinc-300'
                    }`}
                  >
                    <span>{ctrl.label}</span>
                    {modified && <span className="w-1.5 h-1.5 rounded-full bg-[#ff1493]" />}
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <div className="space-y-3">
            {/* Aspect ratios */}
            <div className="flex gap-2 overflow-x-auto no-scrollbar">
              {CROP_PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => updateCrop({ ...crop, aspect: p.id, rect: { ...p.rect } })}
                  className={`shrink-0 px-4 py-2 rounded-full text-xs font-semibold border transition-all ${
                    crop.aspect === p.id
                      ? 'bg-[#ff1493] border-[#ff1493] text-white'
                      : 'bg-white/[0.06] border-white/10 text-zinc-300'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* Free crop size sliders when in Free mode */}
            {crop.aspect === 'free' && (
              <div className="grid grid-cols-2 gap-2.5 bg-white/[0.05] border border-white/10 rounded-2xl p-3">
                <div>
                  <span className="text-[11px] text-zinc-400">Width ({Math.round(crop.rect.w * 100)}%)</span>
                  <input
                    type="range"
                    min={0.35}
                    max={1}
                    step={0.02}
                    value={crop.rect.w}
                    onChange={(e) => {
                      const w = Number(e.target.value);
                      updateCrop({ ...crop, rect: { ...crop.rect, w, x: Math.max(0, (1 - w) / 2) } });
                    }}
                    className="w-full accent-[#ff1493]"
                  />
                </div>
                <div>
                  <span className="text-[11px] text-zinc-400">Height ({Math.round(crop.rect.h * 100)}%)</span>
                  <input
                    type="range"
                    min={0.35}
                    max={1}
                    step={0.02}
                    value={crop.rect.h}
                    onChange={(e) => {
                      const h = Number(e.target.value);
                      updateCrop({ ...crop, rect: { ...crop.rect, h, y: Math.max(0, (1 - h) / 2) } });
                    }}
                    className="w-full accent-[#ff1493]"
                  />
                </div>
              </div>
            )}

            {/* Rotate + Flip */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => updateCrop({ ...crop, rotation: (crop.rotation + 90) % 360 })}
                className="flex-1 h-10 rounded-2xl bg-white/[0.07] hover:bg-white/15 border border-white/10 text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <RotateCw size={14} />
                <span>Rotate ({crop.rotation}°)</span>
              </button>
              <button
                onClick={() => updateCrop({ ...crop, flipH: !crop.flipH })}
                className={`h-10 px-4 rounded-2xl border text-xs font-semibold flex items-center gap-1.5 ${
                  crop.flipH ? 'bg-[#ff1493] border-[#ff1493] text-white' : 'bg-white/[0.07] border-white/10 text-zinc-200'
                }`}
              >
                <FlipHorizontal2 size={14} />
                <span>Flip H</span>
              </button>
              <button
                onClick={() => updateCrop({ ...crop, flipV: !crop.flipV })}
                className={`h-10 px-4 rounded-2xl border text-xs font-semibold flex items-center gap-1.5 ${
                  crop.flipV ? 'bg-[#ff1493] border-[#ff1493] text-white' : 'bg-white/[0.07] border-white/10 text-zinc-200'
                }`}
              >
                <FlipVertical2 size={14} />
                <span>Flip V</span>
              </button>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="mt-3 flex gap-3">
          <button
            onClick={onCancel}
            className="h-11 px-5 rounded-full bg-white/10 hover:bg-white/15 text-sm font-semibold text-white active:scale-95 transition-all"
          >
            Cancel
          </button>
          <button
            onClick={() => onApply(adj, crop)}
            className="h-11 flex-1 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-sm font-semibold text-white active:scale-95 transition-all shadow-lg"
          >
            Apply
          </button>
        </div>
      </motion.div>
    </div>
  );
};

export default StoryEditPanel;
