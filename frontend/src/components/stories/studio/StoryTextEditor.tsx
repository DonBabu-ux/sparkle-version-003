import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { AlignLeft, AlignCenter, AlignRight, Copy, Trash2, Pipette } from 'lucide-react';
import {
  STUDIO_FONTS,
  STUDIO_TEXT_COLORS,
  type StudioFontId,
  type TextBgMode,
  type TextAnimationId,
} from './storyStudioTypes';

export interface TextLayerValue {
  text: string;
  fontId: StudioFontId;
  color: string;
  bgMode: TextBgMode;
  align: 'left' | 'center' | 'right';
  size: number;
  animation: TextAnimationId;
}

interface StoryTextEditorProps {
  initialValue?: Partial<TextLayerValue>;
  isEditingExisting?: boolean;
  onCancel: () => void;
  onConfirm: (val: TextLayerValue) => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
}

const BG_MODES: { id: TextBgMode; label: string }[] = [
  { id: 'transparent', label: 'None' },
  { id: 'semi', label: 'Glass' },
  { id: 'solid', label: 'Solid' },
  { id: 'highlight', label: 'Pink' },
];

const ANIMATIONS: { id: TextAnimationId; label: string }[] = [
  { id: 'none', label: 'Static' },
  { id: 'fade', label: 'Fade' },
  { id: 'pop', label: 'Pop' },
  { id: 'slide', label: 'Slide' },
  { id: 'typewriter', label: 'Type' },
];

const StoryTextEditor: React.FC<StoryTextEditorProps> = ({
  initialValue,
  isEditingExisting = false,
  onCancel,
  onConfirm,
  onDuplicate,
  onDelete,
}) => {
  const [text, setText] = useState(initialValue?.text || '');
  const [fontId, setFontId] = useState<StudioFontId>((initialValue?.fontId as StudioFontId) || 'classic');
  const [color, setColor] = useState(initialValue?.color || '#FFFFFF');
  const [bgMode, setBgMode] = useState<TextBgMode>(initialValue?.bgMode || 'transparent');
  const [align, setAlign] = useState<'left' | 'center' | 'right'>(initialValue?.align || 'center');
  const [size, setSize] = useState<number>(initialValue?.size || 28);
  const [animation, setAnimation] = useState<TextAnimationId>(initialValue?.animation || 'none');

  const activeFont = STUDIO_FONTS.find((f) => f.id === fontId) || STUDIO_FONTS[0];

  const bgClass =
    bgMode === 'solid'
      ? 'bg-[#141418] px-4 py-2 rounded-2xl shadow-lg'
      : bgMode === 'semi'
      ? 'bg-black/55 backdrop-blur-md px-4 py-2 rounded-2xl'
      : bgMode === 'highlight'
      ? 'bg-[#ff1493] px-4 py-2 rounded-2xl shadow-lg'
      : '';

  const handleDone = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      onCancel();
      return;
    }
    onConfirm({ text: trimmed, fontId, color, bgMode, align, size, animation });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[720] bg-black/55 backdrop-blur-[3px] flex flex-col justify-between pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      role="dialog"
      aria-label="Text editor"
    >
      {/* Top Bar */}
      <div className="px-4 flex items-center justify-between gap-2 shrink-0">
        <button
          onClick={onCancel}
          className="h-10 px-4 rounded-full bg-black/45 border border-white/15 text-sm font-semibold text-white active:scale-95 transition-all"
        >
          Cancel
        </button>

        <div className="flex items-center gap-1.5">
          {isEditingExisting && onDuplicate && (
            <button
              onClick={onDuplicate}
              aria-label="Duplicate text"
              className="w-10 h-10 rounded-full bg-black/45 border border-white/15 flex items-center justify-center text-white active:scale-90 transition-all"
            >
              <Copy size={16} />
            </button>
          )}
          {isEditingExisting && onDelete && (
            <button
              onClick={onDelete}
              aria-label="Delete text"
              className="w-10 h-10 rounded-full bg-red-500/20 border border-red-400/40 flex items-center justify-center text-red-300 active:scale-90 transition-all"
            >
              <Trash2 size={16} />
            </button>
          )}
          <button
            onClick={handleDone}
            className="h-10 px-5 rounded-full bg-[#ff1493] hover:bg-[#ff2d87] text-sm font-semibold text-white active:scale-95 transition-all shadow-lg"
          >
            Done
          </button>
        </div>
      </div>

      {/* Live Canvas Input */}
      <div className="flex-1 flex items-center justify-center px-6 overflow-y-auto">
        <div className={`w-full max-w-[440px] transition-all ${bgClass}`}>
          <textarea
            autoFocus
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Tap to type..."
            className={`w-full bg-transparent border-none outline-none resize-none placeholder-white/45 leading-snug ${activeFont.className}`}
            style={{
              color,
              textAlign: align,
              fontSize: `${size}px`,
              textShadow: bgMode === 'transparent' ? '0 2px 12px rgba(0,0,0,0.65)' : 'none',
            }}
          />
        </div>
      </div>

      {/* Floating Controls */}
      <div className="px-4 flex flex-col gap-2.5 shrink-0 max-w-[560px] w-full mx-auto">
        {/* Size slider */}
        <div className="flex items-center gap-3 bg-black/50 backdrop-blur-xl border border-white/10 rounded-2xl px-3.5 py-2">
          <span className="text-[11px] font-semibold text-zinc-300 w-9">Size</span>
          <input
            type="range"
            min={16}
            max={56}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
            aria-label="Text size"
            className="flex-1 accent-[#ff1493]"
          />
          <span className="text-[11px] font-semibold text-white tabular-nums w-8 text-right">{size}</span>
        </div>

        {/* Font selector */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {STUDIO_FONTS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFontId(f.id)}
              aria-pressed={fontId === f.id}
              className={`shrink-0 px-3.5 py-1.5 rounded-full border text-xs transition-all ${
                fontId === f.id
                  ? 'bg-[#ff1493] border-[#ff1493] text-white'
                  : 'bg-black/45 border-white/15 text-zinc-200'
              }`}
            >
              <span className={f.className}>{f.name}</span>
            </button>
          ))}
        </div>

        {/* Background + Alignment + Animation */}
        <div className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1 bg-black/45 border border-white/15 rounded-full p-1 shrink-0">
            {(['left', 'center', 'right'] as const).map((a) => (
              <button
                key={a}
                onClick={() => setAlign(a)}
                aria-label={`Align ${a}`}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
                  align === a ? 'bg-[#ff1493] text-white' : 'text-zinc-300'
                }`}
              >
                {a === 'left' ? <AlignLeft size={15} /> : a === 'center' ? <AlignCenter size={15} /> : <AlignRight size={15} />}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 bg-black/45 border border-white/15 rounded-full p-1 shrink-0">
            {BG_MODES.map((m) => (
              <button
                key={m.id}
                onClick={() => setBgMode(m.id)}
                className={`px-2.5 h-8 rounded-full text-[11px] font-semibold transition-all ${
                  bgMode === m.id ? 'bg-[#ff1493] text-white' : 'text-zinc-300'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 bg-black/45 border border-white/15 rounded-full p-1 shrink-0">
            {ANIMATIONS.map((an) => (
              <button
                key={an.id}
                onClick={() => setAnimation(an.id)}
                className={`px-2.5 h-8 rounded-full text-[11px] font-semibold transition-all ${
                  animation === an.id ? 'bg-white text-black' : 'text-zinc-300'
                }`}
              >
                {an.label}
              </button>
            ))}
          </div>
        </div>

        {/* Color palette + Custom color picker */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
          <label
            className="w-8 h-8 rounded-full bg-white/15 border border-white/30 flex items-center justify-center shrink-0 cursor-pointer text-white"
            title="Custom color"
          >
            <Pipette size={14} />
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="sr-only"
              aria-label="Custom text color"
            />
          </label>
          {STUDIO_TEXT_COLORS.map((c) => (
            <button
              key={c.value}
              onClick={() => setColor(c.value)}
              aria-label={c.name}
              className={`w-7 h-7 rounded-full shrink-0 border-2 transition-transform ${
                color.toLowerCase() === c.value.toLowerCase() ? 'border-[#ff1493] scale-115' : 'border-white/40'
              }`}
              style={{ backgroundColor: c.value }}
            />
          ))}
        </div>
      </div>
    </motion.div>
  );
};

export default StoryTextEditor;
