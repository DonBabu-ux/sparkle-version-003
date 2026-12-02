import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
    ALL_SELECTABLE_THEMES,
    DEFAULT_THEME,
    PERSONAL_WALLPAPER_THEMES,
    PRESET_THEMES,
    THEME_SELECTOR_SECTIONS,
  deviceWallpaperTheme,
  themeSectionsWith,
} from '../store/themeStore';

const css = fs.readFileSync(path.resolve(__dirname, '..', 'index.css'), 'utf8');
const messagesSource = fs.readFileSync(
    path.resolve(__dirname, '..', 'pages', 'Messages.tsx'),
    'utf8'
);
const chatBackgroundSource = fs.readFileSync(
    path.resolve(__dirname, '..', 'components', 'chat', 'ChatBackground.tsx'),
    'utf8'
);
const chatSettingsSource = fs.readFileSync(
    path.resolve(__dirname, '..', 'components', 'chat', 'ChatSettingsModal.tsx'),
    'utf8'
);
const messagesSettingsSource = fs.readFileSync(
    path.resolve(__dirname, '..', 'pages', 'MessagesSettings.tsx'),
    'utf8'
);

describe('message bubble layout contract', () => {
    it('caps the bubble width on phones', () => {
        const rule = css.match(/\.message-bubble-shell\s*\{([^}]*)\}/);
        expect(rule).not.toBeNull();
        expect(rule![1]).toMatch(/max-width:\s*82%/);
        expect(rule![1]).toMatch(/width:\s*fit-content/);
    });

    it('tightens the bubble width on wide screens', () => {
        expect(css).toMatch(/@media \(min-width: 768px\)[\s\S]*\.message-bubble-shell\s*\{[^}]*max-width:\s*68%/);
    });

    it('keeps long words inside the bubble', () => {
        const rule = css.match(/\.message-bubble-content\s*\{([^}]*)\}/);
        expect(rule).not.toBeNull();
        expect(rule![1]).toMatch(/overflow-wrap:\s*anywhere/);
        expect(rule![1]).toMatch(/word-break:\s*normal/);
    });

    it('applies the shell class to the outgoing and incoming bubbles', () => {
        expect(messagesSource).toContain('message-bubble-shell');
    });

    it('does not hard-code a fixed bubble width in the message list', () => {
        expect(messagesSource).not.toMatch(/max-w-\[75%\]/);
    });
});

describe('chat wallpaper contract', () => {
    it('renders the wallpaper on its own layer instead of the scrolling list', () => {
        expect(chatBackgroundSource).toContain('absolute');
        expect(chatBackgroundSource).toContain('inset-0');
    });

    it('keeps the wallpaper from being repainted while scrolling', () => {
        expect(chatBackgroundSource).toContain('translateZ(0)');
        expect(chatBackgroundSource).toContain('contain');
    });

    it('uses safe inline video playback with lifecycle controls', () => {
        expect(chatBackgroundSource).toContain('muted');
        expect(chatBackgroundSource).toContain('loop');
        expect(chatBackgroundSource).toContain('playsInline');
        expect(chatBackgroundSource).toContain('autoPlay');
        expect(chatBackgroundSource).toContain('visibilitychange');
        expect(chatBackgroundSource).toContain('prefers-reduced-motion');
    });

    it('keeps Apply and Cancel as separate preview actions', () => {
        expect(chatSettingsSource).toContain('handleApplyTheme');
        expect(chatSettingsSource).toContain('handleCancelTheme');
        expect(chatSettingsSource).toContain('Apply');
        expect(chatSettingsSource).toContain('Cancel');
    });

    it('keeps global and per-chat wallpaper commits explicit', () => {
        expect(messagesSettingsSource).toContain('handleApplyGlobalChatTheme');
        expect(messagesSettingsSource).toContain('pendingGlobalChatThemeId');
        expect(messagesSettingsSource).toContain('Cancel');
        expect(messagesSettingsSource).toContain('Apply');
    });
});

describe('personal wallpaper contract', () => {
    // The app used to ship 22 wallpaper files (one a 31 MB clip) in
    // public/assets/wallpapers, copied into every build and APK. Those were one
    // developer's phone photos. A user's wallpapers now live on their own device
    // in the wallpaper media store, so a fresh install ships none.
    it('ships no personal wallpaper media', () => {
        expect(PERSONAL_WALLPAPER_THEMES).toEqual([]);
        expect(fs.existsSync(path.resolve(__dirname, '..', '..', 'public', 'assets', 'wallpapers', 'personal'))).toBe(false);
    });

  it('builds a device wallpaper theme that points at the media store, not a URL', () => {
        const theme = deviceWallpaperTheme({
            mediaKey: 'key-1',
            posterKey: 'poster-1',
            name: 'My photo',
            kind: 'video',
        });
        expect(theme.wallpaperMediaKey).toBe('key-1');
        expect(theme.wallpaperPosterKey).toBe('poster-1');
        expect(theme.wallpaperUrl).toBeUndefined();
        expect(theme.wallpaperType).toBe('video');
    });

    it("puts the user's wallpapers first and hides the section when they have none", () => {
        expect(THEME_SELECTOR_SECTIONS.map((s) => s.name)).toEqual([
            'Default',
            'Sparkle Wallpapers',
            'Colors & Other Themes',
        ]);

        const mine = deviceWallpaperTheme({ mediaKey: 'key-1', name: 'Mine', kind: 'image' });
        expect(themeSectionsWith([mine]).map((s) => s.name)).toEqual([
            'My Wallpapers',
            'Default',
            'Sparkle Wallpapers',
            'Colors & Other Themes',
        ]);
        expect(themeSectionsWith([mine])[0].themes).toEqual([mine]);
        expect(themeSectionsWith([]).some((s) => s.name === 'My Wallpapers')).toBe(false);
    });

    it('preserves every shipped theme', () => {
        const selectableIds = new Set(ALL_SELECTABLE_THEMES.map((theme) => theme.id));
        expect(PRESET_THEMES.every((theme) => selectableIds.has(theme.id))).toBe(true);
        expect(ALL_SELECTABLE_THEMES[0].id).toBe(DEFAULT_THEME.id);
        expect(selectableIds.size).toBe(PRESET_THEMES.length);
    });
});
