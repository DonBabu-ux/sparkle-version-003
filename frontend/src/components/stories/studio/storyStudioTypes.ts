export const STORY_VIDEO_MAX_DURATION_SECONDS = 90;
export const SUPPORTED_STORY_VIDEO_EXT_RE = /\.(mp4|m4v|webm|mov|avi|3gp|3gpp)$/i;

export type MagicFilterCategory = 'filters' | 'portrait' | 'light' | 'vintage' | 'cinematic' | 'colour';

export type MagicFilterId =
  | 'original'
  | 'natural'
  | 'warm'
  | 'cool'
  | 'vivid'
  | 'vintage'
  | 'bw'
  | 'cinematic';

export interface MagicFilterDef {
  id: MagicFilterId;
  name: string;
  category: MagicFilterCategory;
  /** CSS filter components at 100% intensity (percentages/numbers relative to neutral). */
  brightness?: number; // delta from 1 (e.g. +0.08)
  contrast?: number;   // delta from 1
  saturate?: number;   // delta from 1
  sepia?: number;      // 0..1
  grayscale?: number;  // 0..1
  hueRotate?: number;  // degrees
}

export const MAGIC_FILTER_CATEGORIES: { id: MagicFilterCategory; label: string }[] = [
  { id: 'filters', label: 'Filters' },
  { id: 'portrait', label: 'Portrait' },
  { id: 'light', label: 'Light' },
  { id: 'vintage', label: 'Vintage' },
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'colour', label: 'Colour' },
];

export const MAGIC_FILTERS: MagicFilterDef[] = [
  { id: 'original', name: 'Original', category: 'filters' },
  { id: 'natural', name: 'Natural', category: 'portrait', brightness: 0.05, contrast: 0.06, saturate: 0.1 },
  { id: 'warm', name: 'Warm', category: 'light', brightness: 0.04, saturate: 0.16, sepia: 0.22 },
  { id: 'cool', name: 'Cool', category: 'light', contrast: 0.06, saturate: -0.08, hueRotate: -12 },
  { id: 'vivid', name: 'Vivid', category: 'colour', contrast: 0.14, saturate: 0.45 },
  { id: 'vintage', name: 'Vintage', category: 'vintage', contrast: 0.1, sepia: 0.45, saturate: -0.15 },
  { id: 'bw', name: 'B&W', category: 'colour', grayscale: 1, contrast: 0.15 },
  { id: 'cinematic', name: 'Cinematic', category: 'cinematic', contrast: 0.18, saturate: -0.12, sepia: 0.14, brightness: -0.04 },
];

export interface ImageAdjustments {
  brightness: number; // -50..50 (0 = neutral)
  contrast: number;   // -50..50
  saturation: number; // -50..50
  exposure: number;   // -50..50
  warmth: number;     // -50..50
  sharpness: number;  // 0..50
  vignette: number;   // 0..100
}

export const DEFAULT_ADJUSTMENTS: ImageAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  exposure: 0,
  warmth: 0,
  sharpness: 0,
  vignette: 0,
};

export type CropAspect = 'free' | '1:1' | '4:5' | '9:16' | 'original';

export interface CropTransformState {
  aspect: CropAspect;
  /** Normalized crop box 0..1 relative to image dimensions */
  rect: { x: number; y: number; w: number; h: number };
  rotation: number; // 0, 90, 180, 270
  flipH: boolean;
  flipV: boolean;
}

export const DEFAULT_CROP_TRANSFORM: CropTransformState = {
  aspect: 'original',
  rect: { x: 0, y: 0, w: 1, h: 1 },
  rotation: 0,
  flipH: false,
  flipV: false,
};

export type StudioFontId = 'classic' | 'modern' | 'bold' | 'serif' | 'handwritten' | 'typewriter';
export type TextBgMode = 'transparent' | 'solid' | 'semi' | 'highlight';
export type TextAnimationId = 'none' | 'fade' | 'typewriter' | 'pop' | 'slide';

export interface StudioFontDef {
  id: StudioFontId;
  name: string;
  className: string;
  canvasFont: string;
}

export const STUDIO_FONTS: StudioFontDef[] = [
  { id: 'classic', name: 'Classic', className: 'font-sans font-semibold', canvasFont: '600 48px system-ui, -apple-system, sans-serif' },
  { id: 'modern', name: 'Modern', className: 'font-sans font-black tracking-tight uppercase', canvasFont: '900 48px system-ui, -apple-system, sans-serif' },
  { id: 'bold', name: 'Bold', className: 'font-sans font-extrabold tracking-wide', canvasFont: '800 50px system-ui, -apple-system, sans-serif' },
  { id: 'serif', name: 'Serif', className: 'font-serif font-semibold', canvasFont: '600 48px Georgia, serif' },
  { id: 'handwritten', name: 'Handwritten', className: 'font-serif italic', canvasFont: 'italic 50px Georgia, serif' },
  { id: 'typewriter', name: 'Typewriter', className: 'font-mono font-bold', canvasFont: '700 44px ui-monospace, monospace' },
];

export const STUDIO_TEXT_COLORS = [
  { name: 'White', value: '#FFFFFF' },
  { name: 'Black', value: '#111115' },
  { name: 'Pink', value: '#FF1493' },
  { name: 'Red', value: '#EF4444' },
  { name: 'Orange', value: '#F97316' },
  { name: 'Yellow', value: '#FACC15' },
  { name: 'Green', value: '#22C55E' },
  { name: 'Blue', value: '#3B82F6' },
  { name: 'Purple', value: '#A855F7' },
];

export interface StudioMusicSelection {
  id: string;
  title: string;
  artist: string;
  streamUrl: string;
  thumbnailUrl?: string;
  duration: number;
  startTime: number;
  segmentDuration: number;
  musicVolume: number;         // 0..100
  originalAudioVolume: number; // 0..100
}

/** Build a CSS filter string combining the active Magic filter + Adjustments. */
export function buildMediaFilterCss(
  filterId: MagicFilterId,
  intensity: number,
  adj: ImageAdjustments
): string {
  const def = MAGIC_FILTERS.find((f) => f.id === filterId) || MAGIC_FILTERS[0];
  const t = Math.max(0, Math.min(100, intensity)) / 100;

  const brightness = 1 + (def.brightness || 0) * t + adj.brightness / 100 + adj.exposure / 140;
  const contrast = 1 + (def.contrast || 0) * t + adj.contrast / 100 + adj.sharpness / 250;
  const saturate = 1 + (def.saturate || 0) * t + adj.saturation / 100;
  const sepia = Math.max(0, Math.min(1, (def.sepia || 0) * t + Math.max(0, adj.warmth) / 100));
  const grayscale = Math.max(0, Math.min(1, (def.grayscale || 0) * t));
  const hueRotate = (def.hueRotate || 0) * t + (adj.warmth < 0 ? adj.warmth * 0.45 : 0);

  const parts: string[] = [];
  if (Math.abs(brightness - 1) > 0.005) parts.push(`brightness(${Math.max(0.2, brightness).toFixed(3)})`);
  if (Math.abs(contrast - 1) > 0.005) parts.push(`contrast(${Math.max(0.2, contrast).toFixed(3)})`);
  if (Math.abs(saturate - 1) > 0.005) parts.push(`saturate(${Math.max(0, saturate).toFixed(3)})`);
  if (sepia > 0.005) parts.push(`sepia(${sepia.toFixed(3)})`);
  if (grayscale > 0.005) parts.push(`grayscale(${grayscale.toFixed(3)})`);
  if (Math.abs(hueRotate) > 0.5) parts.push(`hue-rotate(${hueRotate.toFixed(1)}deg)`);

  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function isDefaultAdjustments(adj: ImageAdjustments): boolean {
  return (
    adj.brightness === 0 &&
    adj.contrast === 0 &&
    adj.saturation === 0 &&
    adj.exposure === 0 &&
    adj.warmth === 0 &&
    adj.sharpness === 0 &&
    adj.vignette === 0
  );
}

export function isDefaultCrop(crop: CropTransformState): boolean {
  return (
    crop.aspect === 'original' &&
    crop.rotation === 0 &&
    !crop.flipH &&
    !crop.flipV &&
    Math.abs(crop.rect.x) < 0.001 &&
    Math.abs(crop.rect.y) < 0.001 &&
    Math.abs(crop.rect.w - 1) < 0.001 &&
    Math.abs(crop.rect.h - 1) < 0.001
  );
}

/**
 * Render an edited image onto an offscreen canvas, applying crop, rotation,
 * flips, CSS filter, vignette, and optional drawing/sticker overlays (for
 * Save-to-device export).
 */
export async function exportEditedImageFile(opts: {
  sourceUrl: string;
  fileName: string;
  filterCss: string;
  vignette: number;
  crop: CropTransformState;
  stickersForBake?: Array<{
    type: string;
    x: number;
    y: number;
    scale: number;
    rotation: number;
    config?: Record<string, unknown>;
  }>;
}): Promise<File> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not load image for export'));
    el.src = opts.sourceUrl;
  });

  const srcX = Math.round(opts.crop.rect.x * img.naturalWidth);
  const srcY = Math.round(opts.crop.rect.y * img.naturalHeight);
  const srcW = Math.max(1, Math.round(opts.crop.rect.w * img.naturalWidth));
  const srcH = Math.max(1, Math.round(opts.crop.rect.h * img.naturalHeight));

  const rotated90 = opts.crop.rotation === 90 || opts.crop.rotation === 270;
  const outW = rotated90 ? srcH : srcW;
  const outH = rotated90 ? srcW : srcH;

  // Cap max dimension at 2160px to keep entry-level Android memory safe
  const maxDim = 2160;
  const scaleDown = Math.min(1, maxDim / Math.max(outW, outH));
  const canvasW = Math.max(1, Math.round(outW * scaleDown));
  const canvasH = Math.max(1, Math.round(outH * scaleDown));

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.save();
  ctx.filter = opts.filterCss !== 'none' ? opts.filterCss : 'none';
  ctx.translate(canvasW / 2, canvasH / 2);
  ctx.rotate((opts.crop.rotation * Math.PI) / 180);
  ctx.scale(opts.crop.flipH ? -1 : 1, opts.crop.flipV ? -1 : 1);

  const drawW = rotated90 ? canvasH : canvasW;
  const drawH = rotated90 ? canvasW : canvasH;
  ctx.drawImage(img, srcX, srcY, srcW, srcH, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  // Vignette overlay
  if (opts.vignette > 0) {
    const r = Math.hypot(canvasW, canvasH) / 2;
    const grad = ctx.createRadialGradient(canvasW / 2, canvasH / 2, r * 0.35, canvasW / 2, canvasH / 2, r);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.85, (opts.vignette / 100) * 0.85)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvasW, canvasH);
  }

  // Bake drawings and text/emoji overlays when exporting to device
  if (opts.stickersForBake && opts.stickersForBake.length > 0) {
    for (const st of opts.stickersForBake) {
      const cx = ((st.x ?? 50) / 100) * canvasW;
      const cy = ((st.y ?? 50) / 100) * canvasH;
      const sc = st.scale || 1;
      const rot = ((st.rotation || 0) * Math.PI) / 180;

      if (st.type === 'drawing' && typeof st.config?.dataUrl === 'string') {
        try {
          const dImg = await new Promise<HTMLImageElement>((res, rej) => {
            const d = new Image();
            d.onload = () => res(d);
            d.onerror = rej;
            d.src = String(st.config?.dataUrl);
          });
          ctx.save();
          ctx.drawImage(dImg, 0, 0, canvasW, canvasH);
          ctx.restore();
        } catch { /* skip broken drawing */ }
      } else if (st.type === 'text' && typeof st.config?.text === 'string') {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.scale(sc, sc);
        const fontSize = Math.round(((Number(st.config?.size) || 28) / 390) * canvasW);
        ctx.font = `700 ${Math.max(18, fontSize)}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = (st.config?.align as CanvasTextAlign) || 'center';
        ctx.textBaseline = 'middle';
        const text = String(st.config.text);
        const bgMode = String(st.config?.bgMode || 'transparent');
        if (bgMode === 'solid' || bgMode === 'semi' || bgMode === 'highlight') {
          const metrics = ctx.measureText(text);
          const padX = fontSize * 0.5;
          const padY = fontSize * 0.35;
          ctx.fillStyle = bgMode === 'solid' ? '#141418' : bgMode === 'highlight' ? '#FF1493' : 'rgba(0,0,0,0.55)';
          ctx.fillRect(-metrics.width / 2 - padX, -fontSize / 2 - padY, metrics.width + padX * 2, fontSize + padY * 2);
        }
        ctx.fillStyle = String(st.config?.color || '#FFFFFF');
        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = 8;
        ctx.fillText(text, 0, 0);
        ctx.restore();
      } else if (st.type === 'emoji' && typeof st.config?.emoji === 'string') {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.scale(sc, sc);
        const emojiSize = Math.max(48, Math.round(canvasW * 0.14));
        ctx.font = `${emojiSize}px serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(st.config.emoji), 0, 0);
        ctx.restore();
      }
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode exported image'))),
      'image/jpeg',
      0.92
    );
  });

  const cleanName = opts.fileName.replace(/\.[^.]+$/, '') || 'sparkle-story';
  return new File([blob], `${cleanName}-studio.jpg`, { type: 'image/jpeg' });
}
