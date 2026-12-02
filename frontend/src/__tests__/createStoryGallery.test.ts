import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const createStorySource = fs.readFileSync(
  path.resolve(__dirname, '..', 'pages', 'CreateStory.tsx'),
  'utf8'
);
const mediaGallerySource = fs.readFileSync(
  path.resolve(__dirname, '..', 'services', 'mediaGallery.ts'),
  'utf8'
);

describe('CreateStory gallery wiring', () => {
  it('no longer scans a couple of folders with @capacitor/filesystem', () => {
    expect(createStorySource).not.toMatch(/@capacitor\/filesystem/);
    expect(createStorySource).not.toMatch(/readdir\(/);
  });

  it('fills the grid from the native MediaStore bridge', () => {
    expect(createStorySource).toMatch(/queryMediaPage\(/);
    expect(createStorySource).toMatch(/loadMediaThumbnails\(/);
    expect(createStorySource).toMatch(/mergeMediaItems\(/);
  });

  it('keeps a system-picker escape hatch for declined or partial access', () => {
    expect(createStorySource).toMatch(/pickMediaFromSystem\(/);
    expect(createStorySource).toMatch(/openAppSettings\(/);
  });

  it('resolves a selected item into a real File before it is uploaded', () => {
    expect(createStorySource).toMatch(/exportMediaToFile\(/);
    expect(mediaGallerySource).toMatch(/new File\(/);
  });

  it('watches MediaStore so a new photo shows up without a manual reload', () => {
    expect(createStorySource).toMatch(/watchMediaChanges\(/);
    expect(createStorySource).toMatch(/stopWatchingMedia\(/);
  });
});
