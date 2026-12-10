import { SettingsStore, SETTINGS_STORAGE_KEY } from './settings';
import type { PaletteName } from './settings';

interface PaletteTokens {
  bg: string;
  fg: string;
  muted: string;
  accent: string;
  bar: string;
  line: string;
  control: string;
}

const PALETTES: Record<PaletteName, PaletteTokens> = {
  Charcoal: {
    bg: '#1b1b1d',
    fg: '#e4e0d8',
    muted: '#a29d94',
    accent: '#e0a458',
    bar: '#242427',
    line: '#3a3a3e',
    control: '#34343a',
  },
  Black: {
    bg: '#000000',
    fg: '#cfcfcf',
    muted: '#8f8f8f',
    accent: '#7fb2ff',
    bar: '#111111',
    line: '#2b2b2b',
    control: '#262626',
  },
  Slate: {
    bg: '#1d222a',
    fg: '#d9dee7',
    muted: '#9aa3b2',
    accent: '#88c0d0',
    bar: '#252b35',
    line: '#3a4250',
    control: '#323a47',
  },
  Warm: {
    bg: '#24201b',
    fg: '#eadfca',
    muted: '#b3a68f',
    accent: '#d9a066',
    bar: '#2d2822',
    line: '#463e34',
    control: '#3d362d',
  },
};

function css(name: string): string {
  return document.documentElement.style.getPropertyValue(name);
}

describe('SettingsStore', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
  });

  it('defaults to text size 22px, line height 1.7, letter spacing 0.02em, word spacing 0.1em, column width 100% and the Charcoal palette', () => {
    const store = new SettingsStore();
    expect(store.textSize()).toBe(22);
    expect(store.lineHeight()).toBe(1.7);
    expect(store.letterSpacing()).toBe(0.02);
    expect(store.wordSpacing()).toBe(0.1);
    expect(store.columnWidth()).toBe(100);
    expect(store.palette()).toBe('Charcoal');
  });

  it('setting a value updates its CSS custom property on the document root at once', () => {
    const store = new SettingsStore();
    store.set('textSize', 26);
    expect(css('--text-size')).toBe('26px');
    store.set('lineHeight', 2);
    expect(css('--line-height')).toBe('2');
    store.set('letterSpacing', 0.08);
    expect(css('--letter-spacing')).toBe('0.08em');
    store.set('wordSpacing', 0.3);
    expect(css('--word-spacing')).toBe('0.3em');
    store.set('columnWidth', 70);
    expect(css('--column-width')).toBe('70%');
  });

  it('each setting is clamped to its range and snapped to its step', () => {
    const store = new SettingsStore();

    store.set('textSize', 10);
    expect(store.textSize()).toBe(16);
    expect(css('--text-size')).toBe('16px');
    store.set('textSize', 40);
    expect(store.textSize()).toBe(34);
    expect(css('--text-size')).toBe('34px');
    store.set('textSize', 23.6);
    expect(store.textSize()).toBe(24);
    expect(css('--text-size')).toBe('24px');

    store.set('lineHeight', 1);
    expect(store.lineHeight()).toBe(1.3);
    expect(css('--line-height')).toBe('1.3');
    store.set('lineHeight', 3);
    expect(store.lineHeight()).toBe(2.4);
    expect(css('--line-height')).toBe('2.4');
    store.set('lineHeight', 1.72);
    expect(store.lineHeight()).toBe(1.7);
    expect(css('--line-height')).toBe('1.7');

    store.set('letterSpacing', -1);
    expect(store.letterSpacing()).toBe(0);
    expect(css('--letter-spacing')).toBe('0em');
    store.set('letterSpacing', 1);
    expect(store.letterSpacing()).toBe(0.15);
    expect(css('--letter-spacing')).toBe('0.15em');
    store.set('letterSpacing', 0.024);
    expect(store.letterSpacing()).toBe(0.02);
    expect(css('--letter-spacing')).toBe('0.02em');

    store.set('wordSpacing', -1);
    expect(store.wordSpacing()).toBe(0);
    expect(css('--word-spacing')).toBe('0em');
    store.set('wordSpacing', 1);
    expect(store.wordSpacing()).toBe(0.5);
    expect(css('--word-spacing')).toBe('0.5em');
    store.set('wordSpacing', 0.11);
    expect(store.wordSpacing()).toBe(0.12);
    expect(css('--word-spacing')).toBe('0.12em');

    store.set('columnWidth', 10);
    expect(store.columnWidth()).toBe(40);
    expect(css('--column-width')).toBe('40%');
    store.set('columnWidth', 999);
    expect(store.columnWidth()).toBe(100);
    expect(css('--column-width')).toBe('100%');
    store.set('columnWidth', 63);
    expect(store.columnWidth()).toBe(65);
    expect(css('--column-width')).toBe('65%');
  });

  it('the four palettes Charcoal, Black, Slate and Warm set the colour tokens in docs/design.md', () => {
    const store = new SettingsStore();
    for (const name of Object.keys(PALETTES) as PaletteName[]) {
      store.setPalette(name);
      const tokens = PALETTES[name];
      expect(css('--color-bg')).toBe(tokens.bg);
      expect(css('--color-fg')).toBe(tokens.fg);
      expect(css('--color-muted')).toBe(tokens.muted);
      expect(css('--color-accent')).toBe(tokens.accent);
      expect(css('--color-bar')).toBe(tokens.bar);
      expect(css('--color-line')).toBe(tokens.line);
      expect(css('--color-control')).toBe(tokens.control);
      expect(css('--color-on-accent')).toBe(tokens.bg);
      expect(css('--color-warn')).toBe('#f0a08a');
    }
  });

  it('settings and palette survive a reload (a new store reads what the last one saved)', () => {
    const first = new SettingsStore();
    first.set('textSize', 30);
    first.set('wordSpacing', 0.3);
    first.setPalette('Warm');

    expect(localStorage.getItem(SETTINGS_STORAGE_KEY)).not.toBeNull();

    const second = new SettingsStore();
    expect(second.textSize()).toBe(30);
    expect(second.wordSpacing()).toBe(0.3);
    expect(second.palette()).toBe('Warm');
    expect(css('--text-size')).toBe('30px');
    expect(css('--color-bg')).toBe('#24201b');
  });

  it('a column width saved in pixels before the percent change loads as the full page width', () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ columnWidth: 640 }));
    const store = new SettingsStore();
    expect(store.columnWidth()).toBe(100);
    expect(css('--column-width')).toBe('100%');
  });

  it('a missing or corrupt localStorage entry falls back to the defaults', () => {
    const missing = new SettingsStore();
    expect(missing.textSize()).toBe(22);
    expect(missing.lineHeight()).toBe(1.7);
    expect(missing.letterSpacing()).toBe(0.02);
    expect(missing.wordSpacing()).toBe(0.1);
    expect(missing.columnWidth()).toBe(100);
    expect(missing.palette()).toBe('Charcoal');

    localStorage.setItem(SETTINGS_STORAGE_KEY, '{not json');

    const corrupt = new SettingsStore();
    expect(corrupt.textSize()).toBe(22);
    expect(corrupt.lineHeight()).toBe(1.7);
    expect(corrupt.letterSpacing()).toBe(0.02);
    expect(corrupt.wordSpacing()).toBe(0.1);
    expect(corrupt.columnWidth()).toBe(100);
    expect(corrupt.palette()).toBe('Charcoal');
    expect(css('--text-size')).toBe('22px');
  });

  it('does not expose writable signals that bypass clamping, CSS updates and persistence', () => {
    const store = new SettingsStore();
    const readings = [
      store.textSize,
      store.lineHeight,
      store.letterSpacing,
      store.wordSpacing,
      store.columnWidth,
      store.palette,
    ];
    for (const reading of readings) {
      expect('set' in reading).toBe(false);
      expect('update' in reading).toBe(false);
    }
    store.set('textSize', 26);
    expect(store.textSize()).toBe(26);
    expect(css('--text-size')).toBe('26px');
    expect(localStorage.getItem(SETTINGS_STORAGE_KEY)).toContain('"textSize":26');
  });
});