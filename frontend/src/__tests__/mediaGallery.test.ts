// @vitest-environment jsdom
/**
 * Coverage for the shipped media gallery contract.
 *
 * This build ships no native "MediaGallery" Capacitor plugin, so
 * `src/services/mediaGallery.ts` deliberately implements the device-library
 * paging helpers (`queryMediaPage`, `loadMediaThumbnails`, `watchMediaChanges`,
 * `stopWatchingMedia`) as no-ops and routes real behaviour through the browser
 * file input on web and `@capacitor/camera` on native. These tests assert that
 * shipped contract — not a plugin API that does not exist in this build.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { capacitorMock, cameraMock } = vi.hoisted(() => ({
  capacitorMock: {
    isNativePlatform: vi.fn(() => false),
    getPlatform: vi.fn(() => 'web'),
  },
  cameraMock: {
    pickImages: vi.fn(),
  },
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: capacitorMock,
}));

vi.mock('@capacitor/camera', () => ({
  Camera: cameraMock,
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
  type MediaItem,
} from '../services/mediaGallery';

function makeItem(id: number, overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id,
    uri: `content://media/external/images/media/${id}`,
    name: `IMG_${String(id).padStart(4, '0')}.jpg`,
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

function fileInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('the picker input was not added to the document');
  return input;
}

function selectFiles(input: HTMLInputElement, files: File[]): void {
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input.dispatchEvent(new Event('change'));
}

const createObjectURL = vi.fn(() => 'blob:sparkle-mock');
const revokeObjectURL = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom implements neither half of the object-URL API the web picker spools
  // through, so stand them in for the duration of the run.
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });
  setPlatform('web');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('mediaGallery — shipped device media access', () => {
  describe('platform detection', () => {
    it('is never supported: this build ships no MediaGallery plugin', () => {
      setPlatform('web');
      expect(isNativeGallerySupported()).toBe(false);

      setPlatform('android');
      expect(isNativeGallerySupported()).toBe(false);
    });
  });

  describe('queryMediaPage', () => {
    it('returns an empty page on every platform', async () => {
      setPlatform('web');
      expect(await queryMediaPage({ limit: 30, offset: 60 })).toEqual({ items: [], hasMore: false });

      setPlatform('android');
      expect(await queryMediaPage({ limit: 60, offset: 0 })).toEqual({ items: [], hasMore: false });
    });
  });

  describe('loadMediaThumbnails', () => {
    it('has no thumbnails without a gallery plugin', async () => {
      setPlatform('android');
      expect(await loadMediaThumbnails([makeItem(1), makeItem(2)])).toEqual({});
    });
  });

  describe('watchMediaChanges', () => {
    it('subscribes to nothing without a gallery plugin', async () => {
      setPlatform('android');
      expect(await watchMediaChanges(vi.fn())).toBeNull();
    });

    it('stopWatchingMedia always resolves', async () => {
      await expect(stopWatchingMedia()).resolves.toBeUndefined();
    });
  });

  describe('pickMediaFromSystem', () => {
    it('opens a file input on the web build and maps the selection', async () => {
      const promise = pickMediaFromSystem();

      const input = fileInput();
      expect(input.accept).toBe('image/*,video/*');
      expect(input.multiple).toBe(true);

      selectFiles(input, [
        new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' }),
        new File([new Uint8Array([4, 5])], 'clip.mp4', { type: 'video/mp4' }),
      ]);
      const picked = await promise;

      expect(createObjectURL).toHaveBeenCalledTimes(2);
      expect(picked).toEqual([
        { uri: 'blob:sparkle-mock', name: 'photo.jpg', mimeType: 'image/jpeg', isVideo: false, duration: 0 },
        { uri: 'blob:sparkle-mock', name: 'clip.mp4', mimeType: 'video/mp4', isVideo: true, duration: 0 },
      ]);
      // The hidden input is torn down once the selection lands.
      expect(document.querySelector('input[type="file"]')).toBeNull();
    });

    it('resolves to an empty list when the picker is cancelled', async () => {
      const promise = pickMediaFromSystem();

      fileInput().dispatchEvent(new Event('cancel'));

      expect(await promise).toEqual([]);
    });

    it('uses the Capacitor camera picker on native and maps its photos', async () => {
      setPlatform('android');
      cameraMock.pickImages.mockResolvedValue({
        photos: [
          { path: 'file:///data/user/0/app/cache/a.jpg', format: 'jpeg' },
          { webPath: 'https://cdn.example/b.png', format: 'png' },
        ],
      });

      const picked = await pickMediaFromSystem();

      expect(cameraMock.pickImages).toHaveBeenCalledWith({ quality: 90 });
      expect(picked).toEqual([
        {
          uri: 'file:///data/user/0/app/cache/a.jpg',
          name: 'a.jpg',
          mimeType: 'image/jpeg',
          isVideo: false,
          duration: 0,
        },
        {
          uri: 'https://cdn.example/b.png',
          name: 'b.png',
          mimeType: 'image/png',
          isVideo: false,
          duration: 0,
        },
      ]);
    });

    it('resolves to an empty list when the native picker returns nothing', async () => {
      setPlatform('android');
      cameraMock.pickImages.mockResolvedValue({});

      expect(await pickMediaFromSystem()).toEqual([]);
    });
  });

  describe('exportMediaToFile', () => {
    it('reads the picked uri and returns a File the uploader can post', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
      }));
      vi.stubGlobal('fetch', fetchMock);

      const file = await exportMediaToFile({
        uri: 'https://cdn.example/a.jpg',
        name: 'a.jpg',
        mimeType: 'image/jpeg',
      });

      expect(fetchMock).toHaveBeenCalledWith('https://cdn.example/a.jpg');
      expect(file).toBeInstanceOf(File);
      expect(file.name).toBe('a.jpg');
      expect(file.type).toBe('image/jpeg');
      expect(file.size).toBe(3);
    });

    it('rejects with the status when the media cannot be read', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));

      await expect(exportMediaToFile({ uri: 'https://cdn.example/gone.jpg' })).rejects.toThrow(/404/);
    });

    it('names an extension-less pick deterministically', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      })));

      const file = await exportMediaToFile({ uri: 'https://cdn.example/avatar', name: 'avatar', mimeType: 'image/png' });

      expect(file.name).toMatch(/^picked-\d+$/);
      expect(file.type).toBe('image/png');
    });

    it('revokes the spooled blob URL once the bytes are in memory', async () => {
      const promise = pickMediaFromSystem();
      selectFiles(fileInput(), [new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' })]);
      const [picked] = await promise;

      vi.stubGlobal('fetch', vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
      })));

      await exportMediaToFile(picked);

      expect(revokeObjectURL).toHaveBeenCalledWith('blob:sparkle-mock');
    });
  });

  describe('mergeMediaItems', () => {
    it('appends a new page after the existing rows without mutating the inputs', () => {
      const first = [makeItem(1), makeItem(2)];
      const second = [makeItem(2), makeItem(3)];

      expect(mergeMediaItems(first, second).map((item) => item.id)).toEqual([1, 2, 3]);
      expect(first.map((item) => item.id)).toEqual([1, 2]);
    });

    it('dedupes by key first, then uri, then id', () => {
      expect(mergeMediaItems([{ key: 'a', uri: 'u1', id: 1 }], [{ key: 'a', uri: 'u2', id: 2 }])).toHaveLength(1);
      expect(mergeMediaItems([{ uri: 'u', id: 1 }], [{ uri: 'u', id: 2 }])).toHaveLength(1);
      expect(mergeMediaItems([{ id: 1 }], [{ id: 1 }])).toHaveLength(1);
    });

    it('keeps rows that carry no identity at all', () => {
      expect(mergeMediaItems([{}, {}], [{}])).toHaveLength(3);
    });
  });

  describe('formatMediaDuration', () => {
    it('renders seconds as mm:ss', () => {
      expect(formatMediaDuration(7)).toBe('0:07');
      expect(formatMediaDuration(62)).toBe('1:02');
      expect(formatMediaDuration(7.4)).toBe('0:07');
    });

    it('renders hours as h:mm:ss', () => {
      expect(formatMediaDuration(3600)).toBe('1:00:00');
      expect(formatMediaDuration(3661)).toBe('1:01:01');
    });

    it('renders nothing for stills and nonsense', () => {
      expect(formatMediaDuration(0)).toBe('');
      expect(formatMediaDuration(-5)).toBe('');
      expect(formatMediaDuration(Number.NaN)).toBe('');
      expect(formatMediaDuration(Number.POSITIVE_INFINITY)).toBe('');
    });
  });
});