import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
    ALL_SELECTABLE_THEMES,
    DEFAULT_THEME,
    PERSONAL_WALLPAPER_THEMES,
    PRESET_THEMES,
    THEME_SELECTOR_SECTIONS,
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

describe('personal wallpaper catalog contract', () => {
    const personalDirectory = path.resolve(
        __dirname,
        '..',
        '..',
        'public',
        'assets',
        'wallpapers',
        'personal'
    );

    it('keeps the original default first and personal media immediately after it', () => {
        expect(ALL_SELECTABLE_THEMES[0].id).toBe(PRESET_THEMES[0].id);
        expect(ALL_SELECTABLE_THEMES[0].id).toBe(DEFAULT_THEME.id);
        expect(ALL_SELECTABLE_THEMES.slice(1, 20)).toEqual(PERSONAL_WALLPAPER_THEMES);
    });

    it('registers all 16 images and 3 videos with stable identifiers', () => {
        expect(PERSONAL_WALLPAPER_THEMES).toHaveLength(19);
        expect(PERSONAL_WALLPAPER_THEMES.filter(theme => theme.wallpaperType === 'image')).toHaveLength(16);
        expect(PERSONAL_WALLPAPER_THEMES.filter(theme => theme.wallpaperType === 'video')).toHaveLength(3);
        expect(new Set(PERSONAL_WALLPAPER_THEMES.map(theme => theme.id)).size).toBe(19);
    });

    it('matches every transferred personal media file', () => {
        const transferredFiles = fs.readdirSync(personalDirectory).sort();
        const registeredFiles = PERSONAL_WALLPAPER_THEMES
            .map(theme => path.basename(theme.wallpaperUrl || ''))
            .sort();
        expect(transferredFiles).toHaveLength(19);
        expect(registeredFiles).toEqual(transferredFiles);
    });

    it('preserves every existing theme while applying the required section order', () => {
        expect(THEME_SELECTOR_SECTIONS.map(section => section.name)).toEqual([
            'Default',
            'My Wallpapers',
            'Sparkle Wallpapers',
            'Colors & Other Themes',
        ]);
        const selectableIds = new Set(ALL_SELECTABLE_THEMES.map(theme => theme.id));
        expect(PRESET_THEMES.every(theme => selectableIds.has(theme.id))).toBe(true);
        expect(selectableIds.size).toBe(PRESET_THEMES.length + PERSONAL_WALLPAPER_THEMES.length);
    });
});
