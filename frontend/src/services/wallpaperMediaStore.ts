/**
 * Device-local chat wallpaper media.
 *
 * A wallpaper is the user's own photo or clip, so it lives on the device as a
 * Blob in IndexedDB. Never as a base64 string in localStorage (roughly a 5 MB
 * quota, and a 10 MB photo becomes about 13 MB of text) and never in a server
 * column. Same rule as reelMediaDB.ts, which stores draft media the same way.
 *
 * A theme points at the stored Blob through `wallpaperMediaKey` on SparkleTheme.
 */
const DB_NAME = 'sparkle-wallpapers';
const DB_VERSION = 1;
const STORE_BLOBS = 'wallpaper-media';

export type WallpaperKind = 'image' | 'video';

export interface WallpaperMediaRecord {
  key: string;
  kind: WallpaperKind;
  name: string;
  bytes: number;
  /** Poster frame stored for a video, so the selector does not decode a whole clip. */
  posterKey?: string;
  created_at: string;
}

/** Large enough for a real phone clip, small enough to keep IndexedDB sane. */
export const WALLPAPER_MAX_MB = 40;

/** 'image', 'video', or null when the file cannot be a wallpaper. */
export function wallpaperKindOf(file: { type: string }): WallpaperKind | null {
  if (typeof file.type === 'string' && file.type.startsWith('image/')) return 'image';
  if (typeof file.type === 'string' && file.type.startsWith('video/')) return 'video';
  return null;
}

/**
 * The gate the picker and the store both use, kept pure so both sides and the
 * tests agree on what is storable.
 */
export function canStoreWallpaper(file: { type: string; size: number }):
  { ok: true; kind: WallpaperKind } | { ok: false; error: string; kind: WallpaperKind } {
  const kind = wallpaperKindOf(file) || 'image';
  if (!wallpaperKindOf(file)) {
    return { ok: false, error: 'Pick an image or a video', kind };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: 'That file is empty', kind };
  }
  if (file.size > WALLPAPER_MAX_MB * 1024 * 1024) {
    return { ok: false, error: `Wallpapers must be under ${WALLPAPER_MAX_MB} MB`, kind };
  }
  return { ok: true, kind };
}

function newKey(): string {
  /* eslint-disable-next-line no-restricted-globals */
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'wp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BLOBS)) db.createObjectStore(STORE_BLOBS, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open the wallpaper store'));
  });
  return dbPromise;
}

/**
 * Run all writes in one transaction, resolving when the transaction commits.
 * Every write must be issued without an await in between: an IndexedDB
 * transaction auto-commits once the event loop turns, and a later write would
 * then silently fail.
 */
function runTx(db: IDBDatabase, mode: IDBTransactionMode, writes: (store: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, mode);
    const store = tx.objectStore(STORE_BLOBS);
    writes(store);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Wallpaper store write failed'));
    tx.onabort = () => reject(tx.error || new Error('Wallpaper store write aborted'));
  });
}

/** Store handle for a one-shot read. */
function txReadStore(db: IDBDatabase): IDBObjectStore {
  return db.transaction(STORE_BLOBS, 'readonly').objectStore(STORE_BLOBS);
}

/** Freeze the first frame of a clip so the selector can show a still. */
async function capturePosterFrame(file: File): Promise<Blob | null> {
  try {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.src = url;
    video.muted = true;
    video.playsInline = true;
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      video.onloadeddata = () => { try { video.currentTime = 0.1; } catch { done(); } };
      video.onseeked = done;
      video.onerror = done;
      video.load();
    });
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.7));
  } catch {
    return null;
  }
}

/** Store the file on the device and return its record. */
export async function saveWallpaperMedia(file: File): Promise<WallpaperMediaRecord> {
  const gate = canStoreWallpaper(file);
  if (!gate.ok) throw new Error('error' in gate ? gate.error : 'That file cannot be a wallpaper');
  const key = newKey();

  // Make the poster frame first. Doing it inside a transaction would let the
  // transaction auto-commit while we wait, and the writes after it would fail.
  let posterBlob: Blob | null = null;
  let posterKey: string | undefined;
  if (gate.kind === 'video') {
    posterBlob = await capturePosterFrame(file);
    if (posterBlob) posterKey = newKey();
  }

  const record: WallpaperMediaRecord = {
    key,
    kind: gate.kind,
    name: file.name || 'Wallpaper',
    bytes: file.size,
    posterKey,
    created_at: new Date().toISOString(),
  };

  const db = await openDb();
  await runTx(db, 'readwrite', (store) => {
    store.put(file, key);
    if (posterBlob && posterKey) store.put(posterBlob, posterKey);
    store.put(record, 'meta:' + key);
  });

  return record;
}

/** Every stored wallpaper, newest first. */
export async function listWallpaperMedia(): Promise<WallpaperMediaRecord[]> {
  const store = txReadStore(await openDb());
  return new Promise((resolve, reject) => {
    const out: WallpaperMediaRecord[] = [];
    const req = store.openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out.sort((a, b) => b.created_at.localeCompare(a.created_at))); return; }
      if (typeof cur.key === 'string' && cur.key.startsWith('meta:') && cur.value) out.push(cur.value as WallpaperMediaRecord);
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Object URL for a stored Blob. The URL lives until the document goes away, so
 * callers set it on an image or video element and should revoke it when they
 * replace it with another one (see revokeWallpaperUrl).
 */
export async function getWallpaperMediaUrl(key: string): Promise<string | null> {
  const store = txReadStore(await openDb());
  const blob = await new Promise<Blob | null>((resolve) => {
    const r = store.get(key);
    r.onsuccess = () => resolve((r.result as Blob) || null);
    r.onerror = () => resolve(null);
  });
  if (!blob) return null;
  return URL.createObjectURL(blob);
}

export function revokeWallpaperUrl(url: string | null | undefined): void {
  if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
}

/** Remove a wallpaper and its poster. Does not throw when already gone. */
export async function deleteWallpaperMedia(key: string, posterKey?: string): Promise<void> {
  const db = await openDb();
  await runTx(db, 'readwrite', (store) => {
    store.delete(key);
    store.delete('meta:' + key);
    if (posterKey) store.delete(posterKey);
  });
}