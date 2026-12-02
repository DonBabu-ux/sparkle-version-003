import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { logger } from '../utils/logger';

/**
 * Native MediaStore bridge for the "Add to Story" gallery.
 *
 * The phone's media library only exists on the device, so the grid is filled
 * from MediaStore through the MediaGallery Capacitor plugin (see
 * android/app/src/main/java/com/sparkleapp/plugins/MediaGalleryPlugin.java).
 * Nothing here ever touches the server: rows are queried on the phone,
 * thumbnails are decoded natively, and a selected item is copied into the app
 * cache only when it is about to be published.
 */

export interface MediaGalleryItem {
  /** MediaStore row id — stable and unique, used to de-duplicate pages. */
  id: number;
  /** content:// URI of the original media. */
  uri: string;
  name: string;
  mimeType: string;
  width: number;
  height: number;
  size: number;
  /** Video duration in milliseconds (0 for stills). */
  duration: number;
  /** Seconds since epoch, as MediaStore reports it. */
  dateAdded: number;
  dateModified: number;
  /** Album / bucket name ("Camera", "Screenshots", "Download", ...). */
  bucket: string;
  relativePath: string;
  isVideo: boolean;
}

export interface PickedMediaItem {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
  duration: number;
  isVideo: boolean;
}

export interface ExportedMedia {
  /** Absolute path inside the app cache. */
  path: string;
  /** file:// URI — feed it through Capacitor.convertFileSrc() to read it. */
  fileUri: string;
  mimeType: string;
  name: string;
  size: number;
}

interface MediaGalleryPlugin {
  queryMedia(options: {
    limit?: number;
    offset?: number;
    includeImages?: boolean;
    includeVideos?: boolean;
  }): Promise<{ items: MediaGalleryItem[]; hasMore: boolean }>;
  getThumbnails(options: { ids: number[]; size?: number }): Promise<{ thumbnails: Record<string, string> }>;
  exportToCache(options: { uri: string; name?: string; mimeType?: string }): Promise<ExportedMedia>;
  pickMedia(): Promise<{ items: PickedMediaItem[] }>;
  watchMedia(): Promise<void>;
  stopWatching(): Promise<void>;
  addListener(
    eventName: 'mediaChanged',
    listenerFunc: (data: { changed: boolean }) => void
  ): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

const MediaGallery = registerPlugin<MediaGalleryPlugin>('MediaGallery');

/** True when the running app can talk to the native MediaStore plugin. */
export function isNativeGallerySupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/**
 * One page of the device gallery, newest first.
 */
export async function queryMediaPage(options: {
  limit?: number;
  offset?: number;
  includeImages?: boolean;
  includeVideos?: boolean;
} = {}): Promise<{ items: MediaGalleryItem[]; hasMore: boolean }> {
  if (!isNativeGallerySupported()) {
    return { items: [], hasMore: false };
  }
  const result = await MediaGallery.queryMedia({
    limit: options.limit ?? 60,
    offset: options.offset ?? 0,
    includeImages: options.includeImages ?? true,
    includeVideos: options.includeVideos ?? true,
  });
  return {
    items: Array.isArray(result?.items) ? result.items : [],
    hasMore: Boolean(result?.hasMore),
  };
}

/**
 * Decode thumbnails for a page of items. Returns a map keyed by MediaStore id.
 * Thumbnails are produced and cached natively — the WebView never decodes a
 * full-resolution photo just to paint a 100 px tile.
 */
export async function loadMediaThumbnails(
  items: MediaGalleryItem[],
  size = 256
): Promise<Record<number, string>> {
  const result: Record<number, string> = {};
  if (!isNativeGallerySupported() || items.length === 0) return result;

  const ids = items.map((item) => item.id).filter((id) => typeof id === 'number');
  if (ids.length === 0) return result;

  try {
    const response = await MediaGallery.getThumbnails({ ids, size });
    const thumbnails = response?.thumbnails || {};
    for (const [key, value] of Object.entries(thumbnails)) {
      const id = Number(key.split('@')[0]);
      if (Number.isFinite(id) && typeof value === 'string') {
        result[id] = value;
      }
    }
  } catch (err) {
    logger.warn('[mediaGallery] Thumbnail batch failed:', err);
  }
  return result;
}

/**
 * Copy a MediaStore item into the app cache and turn it into a File the
 * existing upload pipeline can post (FormData wants a File/Blob, not a
 * content:// URI).
 */
export async function exportMediaToFile(item: {
  uri: string;
  name?: string;
  mimeType?: string;
}): Promise<File> {
  if (!isNativeGallerySupported()) {
    throw new Error('Native gallery is only available on Android');
  }
  const exported = await MediaGallery.exportToCache({
    uri: item.uri,
    name: item.name,
    mimeType: item.mimeType,
  });
  const url = Capacitor.convertFileSrc(exported.fileUri);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not read the exported media (HTTP ${response.status})`);
  }
  const blob = await response.blob();
  const type = exported.mimeType || blob.type || 'application/octet-stream';
  const name = exported.name || `media-${Date.now()}`;
  return new File([blob], name, { type });
}

/**
 * Open the system photo picker — the fallback when the full library
 * permission was declined or only partially granted.
 */
export async function pickMediaFromSystem(): Promise<PickedMediaItem[]> {
  if (!isNativeGallerySupported()) return [];
  const response = await MediaGallery.pickMedia();
  return Array.isArray(response?.items) ? response.items : [];
}

/**
 * Subscribe to MediaStore changes (a new photo, a deleted file, a download).
 * The native side debounces the notifications.
 */
export async function watchMediaChanges(
  listener: (data: { changed: boolean }) => void
): Promise<PluginListenerHandle | null> {
  if (!isNativeGallerySupported()) return null;
  try {
    await MediaGallery.watchMedia();
    return await MediaGallery.addListener('mediaChanged', listener);
  } catch (err) {
    logger.warn('[mediaGallery] Could not watch MediaStore:', err);
    return null;
  }
}

export async function stopWatchingMedia(): Promise<void> {
  if (!isNativeGallerySupported()) return;
  try {
    await MediaGallery.stopWatching();
  } catch (err) {
    logger.debug('[mediaGallery] stopWatching failed:', err);
  }
}

/**
 * Merge a freshly loaded page into the gallery, keeping the newest-first
 * order and dropping rows that are already on screen (MediaStore ids are
 * unique, so the same photo can never appear twice).
 */
export function mergeMediaItems<T extends { id: number }>(
  existing: T[],
  incoming: T[]
): T[] {
  const seen = new Set(existing.map((item) => item.id));
  const merged = existing.slice();
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

/** "0:07" / "1:02" — the badge shown on video tiles. */
export function formatMediaDuration(durationMs: number): string {
  if (!durationMs || durationMs <= 0) return '';
  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
