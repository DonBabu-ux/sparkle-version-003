/**
 * Device media gallery access for the story composer.
 *
 * On Android the composer shows the phone's real photo library: the
 * "MediaGallery" Capacitor plugin (android/app/src/main/java/com/sparkleapp/
 * plugins/MediaGalleryPlugin.java) queries MediaStore, decodes thumbnails
 * natively and copies a selected item into the app cache so the uploader can
 * post it as a File.
 *
 * Every other platform (and every Android build without the plugin) falls back
 * to the OS picker: a file input on the web, the Capacitor camera picker on
 * native. The composer gates the library grid on `isNativeGallerySupported()`.
 */
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { registerPluginOnce } from '../utils/pluginRegistry';
import { Camera } from '@capacitor/camera';
import { logger } from '../utils/logger';

/** One item in the device library grid, as the composer consumes it. */
export interface MediaItem {
  id: number;
  uri: string;
  name?: string;
  mimeType?: string;
  isVideo: boolean;
  /** Seconds. 0 for still images. */
  duration: number;
}

/** An item the user picked through the OS picker / file input. */
export interface PickedMedia {
  uri: string;
  name: string;
  mimeType: string;
  isVideo: boolean;
  duration: number;
}

/** A subscription handle for live device-library changes. */
export interface MediaWatchHandle {
  remove: () => Promise<void>;
}

/** The media permission state as the native side sees it. */
export interface MediaPermissionStatus {
  /** Full or partial access — the gallery can be read. */
  granted: boolean;
  /** READ_MEDIA_IMAGES is granted. */
  images: boolean;
  /** READ_MEDIA_VIDEO is granted. */
  videos: boolean;
  /** Android 14+ partial access (the user picked a subset of photos). */
  partial: boolean;
}

interface ExportMediaToFileInput {
  uri: string;
  name?: string;
  mimeType?: string;
}

interface AnyMediaItem {
  id?: number | string;
  key?: string;
  uri?: string;
}

interface NativeMediaRow {
  id: number;
  uri: string;
  name: string;
  mimeType: string;
  duration: number;
  isVideo: boolean;
}

interface NativeExportedMedia {
  path: string;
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
  }): Promise<{ items: NativeMediaRow[]; hasMore: boolean }>;
  getThumbnails(options: { ids: number[]; size?: number }): Promise<{ thumbnails: Record<string, string> }>;
  exportToCache(options: { uri: string; name?: string; mimeType?: string }): Promise<NativeExportedMedia>;
  pickMedia(): Promise<{ items: PickedMedia[] }>;
  getPermissionStatus(): Promise<MediaPermissionStatus>;
  watchMedia(): Promise<void>;
  stopWatching(): Promise<void>;
  addListener(
    eventName: 'mediaChanged',
    listenerFunc: (data: { changed: boolean }) => void
  ): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

const MediaGallery = registerPluginOnce<MediaGalleryPlugin>('MediaGallery');

// Blob URLs this module creates for browser file-picked media. Each is revoked
// by `exportMediaToFile` once its bytes are read, so a picked-and-exported item
// leaves no live blob behind.
const spooledBlobUrls = new Set<string>();

const IMAGE_MIME_BY_FORMAT: Record<string, string> = {
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
};

/** Cached result of the native plugin probe (null = not probed yet). */
let nativePluginAvailable: boolean | null = null;

/**
 * True when the running app can talk to the native MediaStore plugin. The
 * composer uses it to decide between the device library and the OS picker.
 */
export function isNativeGallerySupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/**
 * Probe the native plugin once. An older APK without the plugin rejects the
 * call; the composer then simply keeps using the OS picker.
 */
export async function isNativeGalleryAvailable(): Promise<boolean> {
  if (!isNativeGallerySupported()) return false;
  if (nativePluginAvailable !== null) return nativePluginAvailable;
  try {
    await MediaGallery.getPermissionStatus();
    nativePluginAvailable = true;
  } catch {
    nativePluginAvailable = false;
  }
  return nativePluginAvailable;
}

/** Page through the device library. Empty without a gallery plugin. */
export async function queryMediaPage(
  opts: { limit: number; offset: number }
): Promise<{ items: MediaItem[]; hasMore: boolean }> {
  if (!(await isNativeGalleryAvailable())) return { items: [], hasMore: false };

  const result = await MediaGallery.queryMedia({
    limit: opts.limit,
    offset: opts.offset,
    includeImages: true,
    includeVideos: true,
  });

  const items = (Array.isArray(result?.items) ? result.items : []).map((row) => ({
    id: row.id,
    uri: row.uri,
    name: row.name,
    mimeType: row.mimeType,
    isVideo: Boolean(row.isVideo),
    // MediaStore reports milliseconds; the UI works in seconds.
    duration: Math.max(0, Math.round((row.duration ?? 0) / 1000)),
  }));

  return { items, hasMore: Boolean(result?.hasMore) };
}

/** Thumbnail URL by item id. Empty without a gallery plugin. */
export async function loadMediaThumbnails(
  items: MediaItem[],
  size = 256
): Promise<Record<number, string>> {
  const thumbnails: Record<number, string> = {};
  if (items.length === 0 || !(await isNativeGalleryAvailable())) return thumbnails;

  const ids = items.map((item) => item.id).filter((id) => typeof id === 'number');
  if (ids.length === 0) return thumbnails;

  try {
    const response = await MediaGallery.getThumbnails({ ids, size });
    const raw = response?.thumbnails || {};
    for (const [key, value] of Object.entries(raw)) {
      const id = Number(key.split('@')[0]);
      if (Number.isFinite(id) && typeof value === 'string') {
        thumbnails[id] = value;
      }
    }
  } catch (err) {
    logger.warn('[mediaGallery] Thumbnail batch failed:', err);
  }
  return thumbnails;
}

/** The media permission state, or null when there is no native plugin. */
export async function getMediaPermissionStatus(): Promise<MediaPermissionStatus | null> {
  if (!(await isNativeGalleryAvailable())) return null;
  try {
    return await MediaGallery.getPermissionStatus();
  } catch (err) {
    logger.warn('[mediaGallery] Could not read the permission state:', err);
    return null;
  }
}

/** Subscribe to device-library changes. Returns null without a plugin. */
export async function watchMediaChanges(
  onChange: () => void
): Promise<MediaWatchHandle | null> {
  if (!(await isNativeGalleryAvailable())) return null;
  try {
    await MediaGallery.watchMedia();
    const handle = await MediaGallery.addListener('mediaChanged', () => onChange());
    return {
      remove: async () => {
        await handle.remove();
      },
    };
  } catch (err) {
    logger.warn('[mediaGallery] Could not watch MediaStore:', err);
    return null;
  }
}

/** Tear down any `watchMediaChanges` subscription. */
export async function stopWatchingMedia(): Promise<void> {
  if (!nativePluginAvailable) return;
  try {
    await MediaGallery.stopWatching();
  } catch (err) {
    logger.debug('[mediaGallery] stopWatching failed:', err);
  }
}

/**
 * Merge two library lists. Items already present (matched by `key`, falling
 * back to `uri`, then `id`) are kept once, in `prev`'s order.
 */
export function mergeMediaItems<T extends AnyMediaItem>(prev: T[], next: T[]): T[] {
  const identity = (item: T): string =>
    item.key ?? item.uri ?? (item.id !== undefined ? String(item.id) : '');
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of [...prev, ...next]) {
    const id = identity(item);
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    out.push(item);
  }
  return out;
}

/** "1:05", "1:02:03", or "" for a falsy/zero length. */
export function formatMediaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return h > 0 ? `${h}:${mm}:${String(s).padStart(2, '0')}` : `${mm}:${String(s).padStart(2, '0')}`;
}

function fileNameFromUri(uri: string, fallback: string): string {
  try {
    const clean = uri.split('?')[0].split('#')[0];
    const last = clean.split('/').pop() ?? '';
    return last.includes('.') ? last : fallback;
  } catch {
    return fallback;
  }
}

function mimeFromNameOrType(name: string, type: string): string {
  if (type) return type;
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  return IMAGE_MIME_BY_FORMAT[ext] ?? 'image/jpeg';
}

/** Open a browser file picker and map the selection to `PickedMedia`. */
function pickViaFileInput(): Promise<PickedMedia[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*,video/*';
    input.multiple = true;
    input.style.display = 'none';
    let settled = false;

    const cleanup = () => {
      input.remove();
      document.removeEventListener('focus', onFocus);
    };
    const finish = (items: PickedMedia[]) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(items);
    };
    // A cancelled picker never fires `change`; treating window re-focus as
    // cancel keeps the promise from hanging forever.
    const onFocus = () => setTimeout(() => finish([]), 300);
    document.addEventListener('focus', onFocus, { once: true });

    input.addEventListener('change', () => {
      const files = Array.from(input.files ?? []);
      if (files.length === 0) {
        finish([]);
        return;
      }
      document.removeEventListener('focus', onFocus);
      finish(
        files.map((file, i) => {
          const uri = URL.createObjectURL(file);
          spooledBlobUrls.add(uri);
          return {
            uri,
            name: file.name || `picked-${i}`,
            mimeType: file.type || 'image/jpeg',
            isVideo: file.type.startsWith('video/'),
            duration: 0,
          };
        })
      );
    });
    input.addEventListener('cancel', () => finish([]));

    document.body.appendChild(input);
    input.click();
  });
}

/**
 * Open the system photo picker. Returns an empty array if the user cancels.
 *
 * On Android the native plugin opens the system photo picker, which can hand
 * back photos *and* videos. The web uses a file input, and an Android build
 * without the plugin falls back to the Capacitor camera picker.
 */
export async function pickMediaFromSystem(): Promise<PickedMedia[]> {
  if (await isNativeGalleryAvailable()) {
    try {
      const response = await MediaGallery.pickMedia();
      const picked = Array.isArray(response?.items) ? response.items : [];
      if (picked.length > 0) {
        return picked.map((item, i) => ({
          uri: item.uri,
          name: item.name || `picked-${i}`,
          mimeType: item.mimeType || 'image/jpeg',
          isVideo: Boolean(item.isVideo),
          duration: Math.max(0, Math.round((item.duration ?? 0) / 1000)),
        }));
      }
      return [];
    } catch (err) {
      logger.warn('[mediaGallery] The system picker failed, falling back:', err);
    }
  }

  if (!Capacitor.isNativePlatform()) {
    return pickViaFileInput();
  }

  const { photos } = await Camera.pickImages({ quality: 90 });
  return (photos ?? []).map((photo, i) => {
    const uri = photo.path ?? photo.webPath;
    const ext = (photo.format ?? 'jpeg').toLowerCase();
    const name = fileNameFromUri(uri, `picked-${i}.${ext}`);
    return {
      uri,
      name,
      mimeType: IMAGE_MIME_BY_FORMAT[ext] ?? 'image/jpeg',
      isVideo: false,
      duration: 0,
    };
  });
}

/**
 * Turn a picked item into a `File` the uploader can post.
 *
 * A MediaStore item is a content:// URI: the native plugin copies it into the
 * app cache and hands back a file:// URI that Capacitor can serve. Everything
 * else (blob:, http:, file:) is fetched directly.
 */
export async function exportMediaToFile(input: ExportMediaToFileInput): Promise<File> {
  const { uri, name, mimeType } = input;

  if (uri.startsWith('content://') && (await isNativeGalleryAvailable())) {
    const exported = await MediaGallery.exportToCache({
      uri,
      name,
      mimeType,
    });
    const response = await fetch(Capacitor.convertFileSrc(exported.fileUri));
    if (!response.ok) {
      throw new Error(`Could not read the exported media (HTTP ${response.status})`);
    }
    const blob = await response.blob();
    const type = exported.mimeType || blob.type || mimeType || 'application/octet-stream';
    const fileName = exported.name || (name && name.includes('.') ? name : `media-${Date.now()}`);
    return new File([blob], fileName, { type });
  }

  const response = await fetch(uri);
  if (!response.ok) {
    throw new Error(`Could not read the selected media (${response.status})`);
  }
  const blob = await response.blob();
  // Bytes are now in memory; release the spooled blob URL we created for it.
  if (spooledBlobUrls.has(uri)) {
    spooledBlobUrls.delete(uri);
    URL.revokeObjectURL(uri);
  }
  const type = mimeFromNameOrType(name ?? '', mimeType ?? '') || blob.type || 'image/jpeg';
  const fileName = name && name.includes('.') ? name : `picked-${Date.now()}`;
  return new File([blob], fileName, { type });
}
