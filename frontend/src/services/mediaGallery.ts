/**
 * Device media gallery access for the story composer.
 *
 * The composer used to depend on a native "MediaGallery" Capacitor plugin to
 * page through the device's photo library. That plugin was never added to this
 * build, so the device-library grid is unavailable here and the composer falls
 * back to the manual file picker on every platform (see CreateStory.tsx, which
 * gates the grid on `isNativeGallerySupported()`).
 *
 * What actually runs today:
 *  - `pickMediaFromSystem` opens the OS photo picker (browser file input on
 *    web, `Camera.pickImages` on native) and returns files the uploader can
 *    post directly.
 *  - `exportMediaToFile` turns a picked item into a `File`.
 *  - `mergeMediaItems` / `formatMediaDuration` are pure helpers used by the UI.
 *
 * The device-library paging helpers (`queryMediaPage`, `loadMediaThumbnails`,
 * `watchMediaChanges`, `stopWatchingMedia`) are kept with their real contract so
 * the composer still compiles and so a future native plugin can fill them in.
 * They return empty / no-op values because no such plugin is present.
 */
import { Capacitor } from '@capacitor/core';
import { Camera } from '@capacitor/camera';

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

/**
 * True only when a device library can actually be queried. Requires a native
 * device *and* a "MediaGallery" plugin, which this build does not ship — so on
 * every platform the composer uses the manual file picker instead.
 */
export function isNativeGallerySupported(): boolean {
  return false;
}

/** Page through the device library. No-op without a gallery plugin. */
export async function queryMediaPage(
  _opts: { limit: number; offset: number }
): Promise<{ items: MediaItem[]; hasMore: boolean }> {
  return { items: [], hasMore: false };
}

/** Thumbnail URL by item id. No-op without a gallery plugin. */
export async function loadMediaThumbnails(
  _items: MediaItem[]
): Promise<Record<number, string>> {
  return {};
}

/** Subscribe to device-library changes. Returns null without a plugin. */
export async function watchMediaChanges(
  _onChange: () => void
): Promise<MediaWatchHandle | null> {
  return null;
}

/** Tear down any `watchMediaChanges` subscription. */
export async function stopWatchingMedia(): Promise<void> {
  /* no-op: no subscription is ever created */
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
 * On web this uses a file input; on native it uses the Capacitor camera picker.
 */
export async function pickMediaFromSystem(): Promise<PickedMedia[]> {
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
 * Turn a picked item into a `File` the uploader can post. The uri is usually a
 * `webPath` blob/http URL on web or a file path on native; both resolve with a
 * plain fetch under Capacitor's patched fetch.
 */
export async function exportMediaToFile(input: ExportMediaToFileInput): Promise<File> {
  const { uri, name, mimeType } = input;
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