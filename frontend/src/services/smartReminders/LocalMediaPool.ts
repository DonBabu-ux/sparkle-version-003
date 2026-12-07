import { deviceContextService } from '../intelligence/DeviceContextService';
import { localMomentsBridge } from './LocalMomentsBridge';

export type MomentMediaCategory =
  | 'morning_greetings'
  | 'motivation'
  | 'afternoon_engagement'
  | 'evening_reflections'
  | 'personal_milestones'
  | 'welcome_back'
  | 'interactive_challenges'
  | 'seasonal_occasions';

export interface CachedMomentMedia {
  id: string;
  category: MomentMediaCategory;
  localPath: string;
  mimeType: 'image/png';
  bytes: number;
  sha256: string;
  cachedAt: number;
}

const STORAGE_KEY_MEDIA_POOL = 'sparkle_local_media_pool_v1';
const MAX_LOCAL_MEDIA_BYTES = 1_500_000;

const CATEGORY_PALETTES: Record<MomentMediaCategory, { bg: string; accent: string; badge: string }> = {
  morning_greetings: { bg: '#18141e', accent: '#ff1493', badge: 'GOOD MORNING' },
  motivation: { bg: '#121820', accent: '#ff2d87', badge: 'SPARKLE MOMENT' },
  afternoon_engagement: { bg: '#1a141c', accent: '#ff1493', badge: 'MIDDAY CHECK-IN' },
  evening_reflections: { bg: '#10121c', accent: '#c084fc', badge: 'EVENING REFLECTION' },
  personal_milestones: { bg: '#1a1510', accent: '#f59e0b', badge: 'MILESTONE' },
  welcome_back: { bg: '#1c1218', accent: '#ff1493', badge: 'WELCOME BACK' },
  interactive_challenges: { bg: '#111a18', accent: '#10b981', badge: 'DAILY PROMPT' },
  seasonal_occasions: { bg: '#191320', accent: '#ec4899', badge: 'SPECIAL MOMENT' },
};

/**
 * LocalMediaPool — prepares and stores verified, compact notification media cards
 * inside Sparkle's private application storage before delivery time so
 * notifications never depend on remote image URLs when offline.
 */
class LocalMediaPoolService {
  private index: Record<string, CachedMomentMedia> = this.loadIndex();

  private loadIndex(): Record<string, CachedMomentMedia> {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_MEDIA_POOL);
      return raw ? (JSON.parse(raw) as Record<string, CachedMomentMedia>) : {};
    } catch {
      return {};
    }
  }

  private saveIndex(): void {
    try {
      localStorage.setItem(STORAGE_KEY_MEDIA_POOL, JSON.stringify(this.index));
    } catch {
      // ignore storage quota errors
    }
  }

  public getCachedAsset(id: string): CachedMomentMedia | null {
    return this.index[id] || null;
  }

  public listCachedAssets(): CachedMomentMedia[] {
    return Object.values(this.index);
  }

  public async prepareTypographyCard(opts: {
    id: string;
    category: MomentMediaCategory;
    headline: string;
    subline?: string;
  }): Promise<CachedMomentMedia | null> {
    const existing = this.index[opts.id];
    if (existing?.localPath) return existing;

    const policy = deviceContextService.getAdaptiveDataPolicy();
    if (policy.preferredMediaQuality === 'low' && policy.preferLightweightPreviews) {
      // Under critical battery/constrained mode, skip generating/storing new media cards
      return null;
    }

    const base64Png = this.renderCardPngBase64(opts.category, opts.headline, opts.subline);
    if (!base64Png) return null;

    // Approximate byte check from base64 length
    const approxBytes = Math.floor((base64Png.length * 3) / 4);
    if (approxBytes <= 0 || approxBytes > MAX_LOCAL_MEDIA_BYTES) return null;

    const stored = await localMomentsBridge.saveMediaAsset({
      id: opts.id,
      base64Data: base64Png,
      mimeType: 'image/png',
    });

    if (!stored?.path) return null;

    const record: CachedMomentMedia = {
      id: opts.id,
      category: opts.category,
      localPath: stored.path,
      mimeType: 'image/png',
      bytes: stored.bytes,
      sha256: stored.sha256,
      cachedAt: Date.now(),
    };
    this.index[opts.id] = record;
    this.saveIndex();
    return record;
  }

  private renderCardPngBase64(category: MomentMediaCategory, headline: string, subline?: string): string | null {
    if (typeof document === 'undefined') return null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      const pal = CATEGORY_PALETTES[category] || CATEGORY_PALETTES.motivation;
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Subtle Sparkle accent bar
      ctx.fillStyle = pal.accent;
      ctx.fillRect(40, 44, 88, 6);

      // Category badge
      ctx.fillStyle = pal.accent;
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(pal.badge, 40, 88);

      // Headline text (wrapped cleanly)
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 34px sans-serif';
      const words = headline.split(/\s+/);
      let line = '';
      let y = 152;
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width > 640) {
          ctx.fillText(line, 40, y);
          line = word;
          y += 44;
          if (y > 270) break;
        } else {
          line = test;
        }
      }
      if (line && y <= 270) ctx.fillText(line, 40, y);

      if (subline) {
        ctx.fillStyle = '#A1A1AA';
        ctx.font = '20px sans-serif';
        ctx.fillText(subline.slice(0, 60), 40, 318);
      }

      return canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }
}

export const localMediaPool = new LocalMediaPoolService();
