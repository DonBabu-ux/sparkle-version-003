import { describe, it, expect, beforeEach, vi } from 'vitest';

const { pluginMock, capacitorMock } = vi.hoisted(() => ({
  pluginMock: {
    queryMedia: vi.fn(),
    getThumbnails: vi.fn(),
    exportToCache: vi.fn(),
    pickMedia: vi.fn(),
    getPermissionStatus: vi.fn(),
    watchMedia: vi.fn(),
    stopWatching: vi.fn(),
    addListener: vi.fn(),
    removeAllListeners: vi.fn(),
  },
  capacitorMock: {
    isNativePlatform: vi.fn(() => false),
    getPlatform: vi.fn(() => 'web'),
    convertFileSrc: vi.fn((uri: string) => `app://local/${uri}`),
  },
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: capacitorMock,
  registerPlugin: vi.fn(() => pluginMock),
}));

vi.mock('@capacitor/camera', () => ({
  Camera: { pickImages: vi.fn(async () => ({ photos: [] })) },
}));

import {
  isNativeGallerySupported,
  isNativeGalleryAvailable,
  queryMediaPage,
  loadMediaThumbnails,
  getMediaPermissionStatus,
  exportMediaToFile,
  pickMediaFromSystem,
  watchMediaChanges,
  stopWatchingMedia,
  mergeMediaItems,
  formatMediaDuration,
  type MediaItem,
} from '../services/mediaGallery';

function makeItem(overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id: 1,
    uri: 'content://media/external/images/media/1',
    name: 'IMG_0001.jpg',
    mimeType: 'image/jpeg',
    isVideo: false,
    duration: 0,
    ...overrides,
  };
}

function setPlatform(platform: 'android' | 'web') {
  capacitorMock.isNativePlatform.mockReturnValue(platform === 'android');
  capacitorMock.getPlatform.mockReturnValue(platform);
}

describe('mediaGallery — native MediaStore bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setPlatform('web');
    pluginMock.getPermissionStatus.mockResolvedValue({
      granted: true,
      images: true,
      videos: true,
      partial: false,
    });
    pluginMock.queryMedia.mockResolvedValue({ items: [], hasMore: false });
    pluginMock.getThumbnails.mockResolvedValue({ thumbnails: {} });
    pluginMock.exportToCache.mockResolvedValue({
      path: '/data/cache/sparkle_media/IMG_0001.jpg',
      fileUri: 'file:///data/cache/sparkle_media/IMG_0001.jpg',
      mimeType: 'image/jpeg',
      name: 'IMG_0001.jpg',
      size: 2048,
    });
    pluginMock.pickMedia.mockResolvedValue({ items: [] });
    pluginMock.addListener.mockResolvedValue({ remove: vi.fn() });
  });

  describe('platform detection', () => {
    it('is only supported on a native Android build', () => {
      setPlatform('web');
      expect(isNativeGallerySupported()).toBe(false);

      setPlatform('android');
      expect(isNativeGallerySupported()).toBe(true);
    });
  });

  describe('queryMediaPage', () => {
    it('never touches the plugin on the web build', async () => {
      const result = await queryMediaPage({ limit: 30, offset: 60 });

      expect(result).toEqual({ items: [], hasMore: false });
      expect(pluginMock.queryMedia).not.toHaveBeenCalled();
    });

    it('queries MediaStore and converts the duration to seconds', async () => {
      setPlatform('android');
      pluginMock.queryMedia.mockResolvedValue({
        items: [
          {
            id: 7,
            uri: 'content://media/external/video/media/7',
            name: 'VID_0007.mp4',
            mimeType: 'video/mp4',
            duration: 7000,
            isVideo: true,
          },
        ],
        hasMore: true,
      });

      const result = await queryMediaPage({ limit: 60, offset: 0 });

      expect(pluginMock.queryMedia).toHaveBeenCalledWith({
        limit: 60,
        offset: 0,
        includeImages: true,
        includeVideos: true,
      });
      expect(result.items).toHaveLength(1);
      expect(result.items[0].duration).toBe(7);
      expect(result.items[0].isVideo).toBe(true);
      expect(result.hasMore).toBe(true);
    });
  });

  describe('loadMediaThumbnails', () => {
    it('asks the native side for a batch of thumbnails and keys them by media id', async () => {
      setPlatform('android');
      pluginMock.getThumbnails.mockResolvedValue({
        thumbnails: {
          '1@256': 'data:image/jpeg;base64,AAA',
          '2@256': 'data:image/jpeg;base64,BBB',
        },
      });

      const thumbs = await loadMediaThumbnails([makeItem({ id: 1 }), makeItem({ id: 2 })], 256);

      expect(pluginMock.getThumbnails).toHaveBeenCalledWith({ ids: [1, 2], size: 256 });
      expect(thumbs[1]).toBe('data:image/jpeg;base64,AAA');
      expect(thumbs[2]).toBe('data:image/jpeg;base64,BBB');
    });

    it('does nothing on the web build or with an empty page', async () => {
      expect(await loadMediaThumbnails([makeItem()])).toEqual({});
      expect(pluginMock.getThumbnails).not.toHaveBeenCalled();

      setPlatform('android');
      expect(await loadMediaThumbnails([])).toEqual({});
      expect(pluginMock.getThumbnails).not.toHaveBeenCalled();
    });

    it('keeps working when the thumbnail batch fails', async () => {
      setPlatform('android');
      pluginMock.getThumbnails.mockRejectedValue(new Error('boom'));

      await expect(loadMediaThumbnails([makeItem()])).resolves.toEqual({});
    });
  });

  describe('getMediaPermissionStatus', () => {
    it('reports the native permission state', async () => {
      setPlatform('android');
      pluginMock.getPermissionStatus.mockResolvedValue({
        granted: true,
        images: true,
        videos: false,
        partial: true,
      });

      const status = await getMediaPermissionStatus();

      expect(status).toEqual({ granted: true, images: true, videos: false, partial: true });
    });

    it('is null without the native plugin', async () => {
      expect(await getMediaPermissionStatus()).toBeNull();
    });
  });

  describe('exportMediaToFile', () => {
    it('copies a content:// item into the app cache and returns a File', async () => {
      setPlatform('android');
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
      }));
      vi.stubGlobal('fetch', fetchMock);

      const file = await exportMediaToFile({
        uri: 'content://media/external/images/media/1',
        name: 'IMG_0001.jpg',
        mimeType: 'image/jpeg',
      });

      expect(pluginMock.exportToCache).toHaveBeenCalledWith({
        uri: 'content://media/external/images/media/1',
        name: 'IMG_0001.jpg',
        mimeType: 'image/jpeg',
      });
      expect(fetchMock).toHaveBeenCalledWith('app://local/file:///data/cache/sparkle_media/IMG_0001.jpg');
      expect(file).toBeInstanceOf(File);
      expect(file.name).toBe('IMG_0001.jpg');
      expect(file.type).toBe('image/jpeg');
      expect(file.size).toBe(3);

      vi.unstubAllGlobals();
    });

    it('reports a failed cache read instead of posting a broken file', async () => {
      setPlatform('android');
      const fetchMock = vi.fn(async () => ({ ok: false, status: 404 }));
      vi.stubGlobal('fetch', fetchMock);

      await expect(exportMediaToFile({ uri: 'content://x' })).rejects.toThrow(/404/);
      vi.unstubAllGlobals();
    });

    it('fetches a plain web uri directly', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([7])], { type: 'image/png' }),
      }));
      vi.stubGlobal('fetch', fetchMock);

      const file = await exportMediaToFile({ uri: 'blob:https://sparkle.test/abc', name: 'a.png' });

      expect(fetchMock).toHaveBeenCalledWith('blob:https://sparkle.test/abc');
      expect(pluginMock.exportToCache).not.toHaveBeenCalled();
      expect(file.name).toBe('a.png');

      vi.unstubAllGlobals();
    });
  });

  describe('pickMediaFromSystem', () => {
    it('opens a browser file picker on the web instead of the native plugin', async () => {
      const input = {
        type: '',
        accept: '',
        multiple: false,
        style: {} as Record<string, string>,
        files: [] as File[],
        addEventListener: (event: string, cb: () => void) => {
          if (event === 'cancel') setTimeout(cb, 0);
        },
        removeEventListener: () => {},
        remove: () => {},
        click: () => {},
      };
      vi.stubGlobal('document', {
        createElement: () => input,
        addEventListener: () => {},
        removeEventListener: () => {},
        body: { appendChild: () => {} },
      });

      expect(await pickMediaFromSystem()).toEqual([]);
      expect(pluginMock.pickMedia).not.toHaveBeenCalled();

      vi.unstubAllGlobals();
    });

    it('returns the items the Android photo picker handed back', async () => {
      setPlatform('android');
      pluginMock.pickMedia.mockResolvedValue({
        items: [
          {
            uri: 'content://picker/1',
            name: 'picked.jpg',
            mimeType: 'image/jpeg',
            size: 10,
            duration: 0,
            isVideo: false,
          },
        ],
      });

      const picked = await pickMediaFromSystem();

      expect(picked).toHaveLength(1);
      expect(picked[0].uri).toBe('content://picker/1');
    });
  });

  describe('watchMediaChanges', () => {
    it('subscribes to the native MediaStore observer on Android', async () => {
      setPlatform('android');
      const listener = vi.fn();
      const handle = { remove: vi.fn() };
      pluginMock.addListener.mockResolvedValue(handle);

      const result = await watchMediaChanges(listener);

      expect(pluginMock.watchMedia).toHaveBeenCalled();
      expect(pluginMock.addListener).toHaveBeenCalledWith('mediaChanged', expect.any(Function));
      expect(result).not.toBeNull();

      await result?.remove();
      expect(handle.remove).toHaveBeenCalled();
    });

    it('is a no-op on the web build', async () => {
      expect(await watchMediaChanges(vi.fn())).toBeNull();
      expect(pluginMock.watchMedia).not.toHaveBeenCalled();
    });

    it('tears the observer down again', async () => {
      setPlatform('android');
      await watchMediaChanges(vi.fn());
      await stopWatchingMedia();

      expect(pluginMock.stopWatching).toHaveBeenCalled();
    });
  });

  describe('isNativeGalleryAvailable', () => {
    it('probes the plugin once and remembers the answer', async () => {
      vi.resetModules();
      const fresh = await import('../services/mediaGallery');
      setPlatform('android');

      expect(await fresh.isNativeGalleryAvailable()).toBe(true);
      expect(await fresh.isNativeGalleryAvailable()).toBe(true);
      expect(pluginMock.getPermissionStatus).toHaveBeenCalledTimes(1);
    });

    it('is false on the web build', async () => {
      setPlatform('web');
      expect(await isNativeGalleryAvailable()).toBe(false);
    });
  });

  describe('mergeMediaItems', () => {
    it('appends a new page and drops rows that are already on screen', () => {
      const first = [{ key: 'media-1', id: 1 }, { key: 'media-2', id: 2 }];
      const second = [{ key: 'media-2', id: 2 }, { key: 'media-3', id: 3 }];

      const merged = mergeMediaItems(first, second);

      expect(merged.map((item) => item.id)).toEqual([1, 2, 3]);
      expect(first.map((item) => item.id)).toEqual([1, 2]);
    });

    it('falls back to the uri when an item has no key', () => {
      const merged = mergeMediaItems([{ uri: 'content://a' }], [{ uri: 'content://a' }]);

      expect(merged).toHaveLength(1);
    });
  });

  describe('formatMediaDuration', () => {
    it('renders mm:ss for a video badge', () => {
      expect(formatMediaDuration(7)).toBe('0:07');
      expect(formatMediaDuration(62)).toBe('1:02');
      expect(formatMediaDuration(599)).toBe('9:59');
    });

    it('renders hh:mm:ss for a long video', () => {
      expect(formatMediaDuration(3661)).toBe('1:01:01');
    });

    it('renders nothing for a still image', () => {
      expect(formatMediaDuration(0)).toBe('');
      expect(formatMediaDuration(-1)).toBe('');
    });
  });
});
