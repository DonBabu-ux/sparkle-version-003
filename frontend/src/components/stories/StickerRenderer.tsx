import React, { useRef, type FC, useState } from 'react';
import { motion, useMotionValue } from 'framer-motion';
import { useGesture } from '@use-gesture/react';
import { Music3 } from 'lucide-react';
import AddYoursSticker from './AddYoursSticker';
import PollSticker from './PollSticker';
import QuizSticker from './QuizSticker';
import ReactionSticker from './ReactionSticker';
import AvatarLoopSticker from './AvatarLoopSticker';

export interface StoryLayer {
  id: string;
  type: 'text' | 'music' | 'gif' | 'emoji' | 'mention' | 'poll' | 'quiz' | 'drawing' | 'reaction' | 'add_yours' | 'avatar_loop' | 'location';
  x: number;
  y: number;
  /** Normalized 0..1 coordinates relative to the Story canvas. */
  nx?: number;
  ny?: number;
  scale: number;
  rotation: number;
  opacity?: number;
  zIndex?: number;
  locked?: boolean;
  hidden?: boolean;
  data: any;
  config?: Record<string, unknown>;
}

interface StickerRendererProps {
  stickers: StoryLayer[];
  isEditing?: boolean;
  selectedId?: string | null;
  /**
   * Story the stickers belong to. Optional so call sites that only render
   * stickers (the composer) compile unchanged; interactive stickers disable
   * themselves while it is absent because they have nothing to record against.
   */
  storyId?: string;
  onSelect?: (stickerId: string | null) => void;
  onInteract?: (stickerId: string, data: any) => void;
  onUpdate?: (stickerId: string, updates: any) => void;
  onDelete?: (stickerId: string) => void;
  onDuplicate?: (stickerId: string) => void;
  onBringForward?: (stickerId: string) => void;
  onSendBackward?: (stickerId: string) => void;
  onEdit?: (sticker: StoryLayer) => void;
}

const clampPct = (val: number) => Math.max(6, Math.min(94, val));

const StickerItem: FC<{
  sticker: StoryLayer;
  isEditing: boolean;
  isSelected: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  storyId?: string;
  onSelect?: (id: string | null) => void;
  onUpdate?: (id: string, updates: any) => void;
  onInteract?: (id: string, data: any) => void;
  onDelete?: (id: string) => void;
  onDuplicate?: (id: string) => void;
  onBringForward?: (id: string) => void;
  onSendBackward?: (id: string) => void;
  onEdit?: (sticker: StoryLayer) => void;
}> = ({
  sticker,
  isEditing,
  isSelected,
  containerRef,
  storyId,
  onSelect,
  onUpdate,
  onInteract,
  onDelete,
  onDuplicate,
  onBringForward,
  onSendBackward,
  onEdit,
}) => {
  const [active, setActive] = useState(false);
  const tapStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const baseX = typeof sticker.nx === 'number' ? sticker.nx * 100 : (sticker.x ?? 50);
  const baseY = typeof sticker.ny === 'number' ? sticker.ny * 100 : (sticker.y ?? 50);

  // Motion values for high-performance updates
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const scale = useMotionValue(sticker.scale || 1);
  const rotate = useMotionValue(sticker.rotation || 0);

  const bind = useGesture(
    {
      onDrag: ({ offset: [dx, dy] }) => {
        if (!isEditing || sticker.locked) return;
        x.set(dx);
        y.set(dy);
      },
      onPinch: ({ offset: [s, r] }) => {
        if (!isEditing || sticker.locked) return;
        scale.set(s);
        rotate.set(r);
      },
      onDragEnd: ({ offset: [dx, dy] }) => {
        if (!isEditing || sticker.locked || !containerRef.current) return;
        const container = containerRef.current.getBoundingClientRect();
        const width = Math.max(1, container.width);
        const height = Math.max(1, container.height);

        // Convert to clamped percentage + normalized 0..1 coordinates
        const rawX = ((dx + (baseX / 100) * width) / width) * 100;
        const rawY = ((dy + (baseY / 100) * height) / height) * 100;
        const newX = clampPct(rawX);
        const newY = clampPct(rawY);

        onUpdate?.(sticker.id, {
          x: newX,
          y: newY,
          nx: Number((newX / 100).toFixed(4)),
          ny: Number((newY / 100).toFixed(4)),
        });
        // Persisted position now lives in sticker.x/y (left/top %) — clear the
        // transient drag offsets so the two don't double-apply on re-render.
        x.set(0);
        y.set(0);
      },
      onPinchEnd: ({ offset: [s, r] }) => {
        if (!isEditing || sticker.locked) return;
        onUpdate?.(sticker.id, { scale: s, rotation: r });
      }
    },
    {
      drag: { from: () => [0, 0], filterTaps: true },
      pinch: { scaleBounds: { min: 0.4, max: 3 }, from: () => [scale.get(), rotate.get()] }
    }
  );

  if (sticker.hidden) return null;

  return (
    <motion.div
      {...(isEditing ? (bind() as Record<string, unknown>) : {})}
      style={{
        position: 'absolute',
        left: `${baseX}%`,
        top: `${baseY}%`,
        x,
        y,
        scale,
        rotate,
        touchAction: 'none',
        zIndex: sticker.zIndex || (active || isSelected ? 50 : 20),
        opacity: sticker.opacity !== undefined ? sticker.opacity : 1,
      }}
      onPointerDown={(e) => {
        if (isEditing) {
          e.stopPropagation();
          onSelect?.(sticker.id);
        }
        setActive(true);
        tapStartRef.current = { x: e.clientX, y: e.clientY, time: Date.now() };
      }}
      onPointerUp={(e) => {
        setActive(false);
        const tapStart = tapStartRef.current;
        tapStartRef.current = null;
        if (!tapStart || !isEditing || sticker.locked || !onEdit) return;
        const distance = Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y);
        if (distance > 8 || Date.now() - tapStart.time > 500) return;
        if (e.target instanceof Element && e.target.closest('button[data-sticker-control]')) return;
        onEdit(sticker);
      }}
      className={`pointer-events-auto -translate-x-1/2 -translate-y-1/2 ${isEditing ? 'cursor-grab active:cursor-grabbing' : ''}`}
    >
      <div
        className={`relative group rounded-2xl transition-shadow ${
          isEditing && isSelected ? 'ring-2 ring-[#ff1493] ring-offset-2 ring-offset-black/40 p-1' : ''
        }`}
      >
        <div className={isEditing ? 'pointer-events-none' : undefined}>
          {renderStickerContent(sticker, onInteract, storyId)}
        </div>

        {isEditing && !sticker.locked && isSelected && (
          <div
            className="absolute -bottom-11 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-black/80 backdrop-blur-xl border border-white/20 rounded-full px-2 py-1 shadow-2xl whitespace-nowrap"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              data-sticker-control="true"
              onClick={(e) => {
                e.stopPropagation();
                const nextScale = Math.max(0.5, Number(((sticker.scale || 1) - 0.15).toFixed(2)));
                scale.set(nextScale);
                onUpdate?.(sticker.id, { scale: nextScale });
              }}
              className="px-1.5 py-0.5 text-[11px] font-bold text-white/90 hover:text-white"
              title="Smaller"
            >
              A-
            </button>
            <button
              type="button"
              data-sticker-control="true"
              onClick={(e) => {
                e.stopPropagation();
                const nextScale = Math.min(2.8, Number(((sticker.scale || 1) + 0.15).toFixed(2)));
                scale.set(nextScale);
                onUpdate?.(sticker.id, { scale: nextScale });
              }}
              className="px-1.5 py-0.5 text-[11px] font-bold text-white/90 hover:text-white"
              title="Larger"
            >
              A+
            </button>
            <button
              type="button"
              data-sticker-control="true"
              onClick={(e) => {
                e.stopPropagation();
                const nextRot = ((sticker.rotation || 0) + 15) % 360;
                rotate.set(nextRot);
                onUpdate?.(sticker.id, { rotation: nextRot });
              }}
              className="px-1.5 py-0.5 text-[11px] font-bold text-white/90 hover:text-white"
              title="Rotate 15°"
            >
              ↻
            </button>
            {onDuplicate && (
              <button
                type="button"
                data-sticker-control="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onDuplicate(sticker.id);
                }}
                className="px-1.5 py-0.5 text-[11px] font-bold text-white/90 hover:text-white"
                title="Duplicate"
              >
                ⧉
              </button>
            )}
            {onBringForward && (
              <button
                type="button"
                data-sticker-control="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onBringForward(sticker.id);
                }}
                className="px-1.5 py-0.5 text-[11px] font-bold text-white/90 hover:text-white"
                title="Bring forward"
              >
                ↑
              </button>
            )}
            {onSendBackward && (
              <button
                type="button"
                data-sticker-control="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onSendBackward(sticker.id);
                }}
                className="px-1.5 py-0.5 text-[11px] font-bold text-white/90 hover:text-white"
                title="Send backward"
              >
                ↓
              </button>
            )}
            <button
              type="button"
              data-sticker-control="true"
              onClick={(e) => {
                e.stopPropagation();
                onDelete?.(sticker.id);
              }}
              className="px-1.5 py-0.5 text-[11px] font-bold text-rose-400 hover:text-rose-300"
              title="Delete"
            >
              ✕
            </button>
          </div>
        )}

        {isEditing && !sticker.locked && !isSelected && (
          <motion.button
            type="button"
            data-sticker-control="true"
            initial={{ opacity: 0, scale: 0 }}
            animate={{ opacity: 1, scale: 1 }}
            onClick={(e) => {
              e.stopPropagation();
              onDelete?.(sticker.id);
            }}
            className="absolute -top-5 -right-5 w-7 h-7 bg-black/65 backdrop-blur-xl border border-white/20 rounded-full flex items-center justify-center text-white text-[12px] shadow-2xl active:scale-75 transition-all"
          >
            ✕
          </motion.button>
        )}
      </div>
    </motion.div>
  );
};

const StickerRenderer: FC<StickerRendererProps> = ({
  stickers,
  isEditing = false,
  selectedId = null,
  storyId,
  onSelect,
  onInteract,
  onUpdate,
  onDelete,
  onDuplicate,
  onBringForward,
  onSendBackward,
  onEdit
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  return (
    <div ref={containerRef} className="absolute inset-0 z-20 pointer-events-none overflow-hidden">
      {stickers.map((sticker) => (
        <StickerItem
          key={sticker.id}
          sticker={sticker}
          isEditing={isEditing}
          isSelected={selectedId === sticker.id}
          containerRef={containerRef}
          storyId={storyId}
          onSelect={onSelect}
          onUpdate={onUpdate}
          onInteract={onInteract}
          onDelete={onDelete}
          onDuplicate={onDuplicate}
          onBringForward={onBringForward}
          onSendBackward={onSendBackward}
          onEdit={onEdit}
        />
      ))}
    </div>
  );
};

// `storyId` gates the live interactions: without it the stickers render exactly
// as they did before (tap = local state only), which keeps the composer inert.
const renderStickerContent = (sticker: StoryLayer, onInteract?: (id: string, data: any) => void, storyId?: string) => {
  // Persisted story layers carry their payload in `data`; the story editor keeps
  // the same payload under `config`, so accept either.
  const config = sticker.data ?? sticker.config ?? {};

  switch (sticker.type) {
    case 'quiz':
      // Read-only by design: the author pins the correct answer while placing the
      // sticker. POST /api/stickers/quiz/answer exists (see answerQuiz) so the
      // sticker can become answerable, but QuizSticker.tsx is owned elsewhere —
      // until it wires storyStickerApi.quizAnswer the render stays inert.
      return <QuizSticker config={config} />;
    case 'add_yours':
      return <AddYoursSticker config={config} stickerId={sticker.id} storyId={storyId} onInteract={(data) => onInteract?.(sticker.id, data)} />;
    case 'poll':
      return <PollSticker config={config} stickerId={sticker.id} storyId={storyId} onInteract={(data) => onInteract?.(sticker.id, data)} />;
    case 'reaction':
      return <ReactionSticker config={config} stickerId={sticker.id} storyId={storyId} onInteract={(data) => onInteract?.(sticker.id, data)} />;
    case 'avatar_loop':
      return <AvatarLoopSticker config={config} />;
    case 'gif': {
      // Giphy payload: `url` is the animation, `still` the poster frame kept in
      // the layer config for cheap fallbacks and prefetch hints.
      const gifUrl = config.url || config.gif || '';
      if (!gifUrl) return null;
      return (
        <img
          src={gifUrl}
          alt={config.title || 'GIF sticker'}
          className="max-w-[220px] max-h-[220px] w-auto h-auto object-contain drop-shadow-[0_20px_50px_rgba(0,0,0,0.45)] select-none"
        />
      );
    }
    case 'drawing': {
      // Freehand canvas output: a PNG data-URL with a transparent background.
      const drawingUrl = config.dataUrl || config.url || '';
      if (!drawingUrl) return null;
      return (
        <img
          src={drawingUrl}
          alt="Drawing"
          className="max-w-[280px] max-h-[280px] w-auto h-auto object-contain drop-shadow-[0_20px_50px_rgba(0,0,0,0.35)] select-none"
        />
      );
    }
    case 'mention': {
      const mentionUser = config.username || config.text || '';
      // Viewers: tap the pill to open the mentioned profile. The composer
      // leaves it inert (no onInteract is bound from there).
      const openProfile = () => {
        if (!onInteract || !config.user_id) return;
        onInteract(sticker.id, { action: 'open_profile', user_id: config.user_id, username: mentionUser });
      };
      return (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); openProfile(); }}
          disabled={!onInteract}
          className="bg-white/95 backdrop-blur-3xl px-6 py-3 rounded-full shadow-[0_20px_50px_rgba(0,0,0,0.3)] border border-white/20 flex items-center gap-2 min-w-[120px] justify-center select-none active:scale-95 transition-transform"
        >
          <span className="text-primary font-black italic uppercase tracking-tighter text-[20px]">@</span>
          <span className="text-[#18181b] dark:text-white font-black italic uppercase tracking-tighter text-[20px]">{mentionUser}</span>
        </button>
      );
    }
    case 'emoji': {
      const emojiVal = config.emoji || config.text || '';
      return <div className="text-[80px] drop-shadow-[0_20px_50px_rgba(0,0,0,0.3)] select-none leading-none">{emojiVal}</div>;
    }
    case 'text':
      return (
        <div 
          className={`px-6 py-3 rounded-2xl text-center leading-tight shadow-xl whitespace-pre-wrap select-none ${config.font?.class || 'font-sans font-bold text-[24px]'}`}
          style={{
            color: config.color || '#FFFFFF',
            backgroundColor: config.highlight ? 'rgba(0,0,0,0.5)' : 'transparent',
            textShadow: '0 2px 8px rgba(0,0,0,0.5)'
          }}
        >
          {config.text || ''}
        </div>
      );
    case 'music':
      return (
        <div className="bg-black/60 backdrop-blur-3xl p-4 rounded-3xl border border-white/20 flex items-center gap-3 min-w-[210px] shadow-2xl relative overflow-hidden text-white select-none">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-rose-500 to-pink-600 flex items-center justify-center shadow-md overflow-hidden shrink-0">
            {config.thumbnailUrl ? (
              <img src={config.thumbnailUrl} alt="" className="w-full h-full object-cover" />
            ) : (
              <Music3 size={18} className="text-white" />
            )}
          </div>
          <div className="flex flex-col flex-1 min-w-0 pr-2">
            <span className="text-[12px] font-black italic uppercase tracking-tight truncate">{config.title || 'Unknown Track'}</span>
            <span className="text-[9px] font-bold text-white/50 uppercase tracking-widest truncate">{config.artist || 'Unknown Artist'}</span>
          </div>
          {/* Dynamic equalizer decoration */}
          <div className="flex gap-0.5 items-end h-4 pr-1 shrink-0">
            {[...Array(5)].map((_, i) => (
              <div
                key={i}
                className="w-0.5 rounded-full bg-rose-500 animate-pulse"
                style={{
                  height: `${30 + Math.random() * 70}%`,
                  animationDuration: `${0.4 + Math.random() * 0.4}s`
                }}
              />
            ))}
          </div>
        </div>
      );
    case 'location':
      return (
        <div className="bg-white/90 backdrop-blur-3xl px-5 py-2.5 rounded-full shadow-[0_20px_50px_rgba(0,0,0,0.3)] border border-white/20 flex items-center gap-2 select-none text-[#18181b] dark:text-white font-black uppercase italic text-[12px]">
          📍 {config.name || 'Current Location'}
        </div>
      );
    default:
      return null;
  }
};

export default StickerRenderer;
