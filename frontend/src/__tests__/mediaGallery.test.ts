import { describe, it, expect, beforeEach, vi } from 'vitest';

const { pluginMock, capacitorMock } = vi.hoisted(() => ({
  pluginMock: {
    queryMedia: vi.fn(),
    getThumbnails: vi.fn(),
    exportToCache: vi.fn(),
    pickMedia: vi.fn(),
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

import {
  isNativeGallerySupported,
  queryMediaPage,
  loadMediaThumbnails,
  exportMediaToFile,
  pickMediaFromSystem,
  watchMediaChanges,
  stopWatchingMedia,
  mergeMediaItems,
  formatMediaDuration,
  type MediaGalleryItem,
} from '../services/mediaGallery';

function makeItem(overrides: Partial<MediaGalleryItem> = {}): MediaGalleryItem {
  return {
    id: 1,
    uri: 'content://media/external/images/media/1',
    name: 'IMG_0001.jpg',
    mimeType: 'image/jpeg',
    width: 1080,
    height: 1920,
    size: 2048,
    duration: 0,
    dateAdded: 1_700_000_000,
    dateModified: 1_700_000_000,
    bucket: 'Camera',
    relativePath: 'DCIM/Camera/',
    isVideo: false,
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

    it('queries MediaStore with sensible defaults and normalises the answer', async () => {
      setPlatform('android');
      pluginMock.queryMedia.mockResolvedValue({
        items: [makeItem()],
        hasMore: true,
      });

      const result = await queryMediaPage();

      expect(pluginMock.queryMedia).toHaveBeenCalledWith({
        limit: 60,
        offset: 0,
        includeImages: true,
        includeVideos: true,
      });
      expect(result.items).toHaveLength(1);
      expect(result.hasMore).toBe(true);
    });

    it('survives a plugin that answers with garbage', async () => {
      setPlatform('android');
      pluginMock.queryMedia.mockResolvedValue({ items: 'nope', hasMore: 'yes' });

      const result = await queryMediaPage();

      expect(result.items).toEqual([]);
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

  describe('exportMediaToFile', () => {
    it('copies the item into the app cache and returns a File for the upload pipeline', async () => {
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

    it('refuses to run on the web build', async () => {
      await expect(exportMediaToFile({ uri: 'content://x' })).rejects.toThrow(
        /only available on Android/i
      );
      expect(pluginMock.exportToCache).not.toHaveBeenCalled();
    });

    it('reports a failed cache read instead of posting a broken file', async () => {
      setPlatform('android');
      const fetchMock = vi.fn(async () => ({ ok: false, status: 404 }));
      vi.stubGlobal('fetch', fetchMock);

      await expect(exportMediaToFile({ uri: 'content://x' })).rejects.toThrow(/404/);
      vi.unstubAllGlobals();
    });
  });

  describe('pickMediaFromSystem', () => {
    it('returns an empty list on the web build', async () => {
      expect(await pickMediaFromSystem()).toEqual([]);
      expect(pluginMock.pickMedia).not.toHaveBeenCalled();
    });

    it('returns the items the system picker handed back', async () => {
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
      expect(pluginMock.addListener).toHaveBeenCalledWith('mediaChanged', listener);
      expect(result).toBe(handle);
    });

    it('is a no-op on the web build', async () => {
      expect(await watchMediaChanges(vi.fn())).toBeNull();
      expect(pluginMock.watchMedia).not.toHaveBeenCalled();
    });

    it('never throws when the native observer cannot start', async () => {
      setPlatform('android');
      pluginMock.watchMedia.mockRejectedValue(new Error('no observer'));

      expect(await watchMediaChanges(vi.fn())).toBeNull();
      await expect(stopWatchingMedia()).resolves.toBeUndefined();
    });
  });

  describe('mergeMediaItems', () => {
    it('appends a new page and drops rows that are already on screen', () => {
      const first = [makeItem({ id: 1 }), makeItem({ id: 2 })];
      const second = [makeItem({ id: 2 }), makeItem({ id: 3 })];

      const merged = mergeMediaItems(first, second);

      expect(merged.map((item) => item.id)).toEqual([1, 2, 3]);
      expect(first.map((item) => item.id)).toEqual([1, 2]);
    });

    it('keeps the existing order when nothing is new', () => {
      const first = [makeItem({ id: 7 })];

      expect(mergeMediaItems(first, [makeItem({ id: 7 })])).toHaveLength(1);
    });
  });

  describe('formatMediaDuration', () => {
    it('renders mm:ss for a video badge', () => {
      expect(formatMediaDuration(7_000)).toBe('0:07');
      expect(formatMediaDuration(62_000)).toBe('1:02');
      expect(formatMediaDuration(3_600_000)).toBe('60:00');
    });

    it('renders nothing for a still image', () => {
      expect(formatMediaDuration(0)).toBe('');
      expect(formatMediaDuration(-1)).toBe('');
    });
  });
});
