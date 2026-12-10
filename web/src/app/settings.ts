import { Injectable, signal } from '@angular/core';
import type { Signal, WritableSignal } from '@angular/core';

export type PaletteName = 'Charcoal' | 'Black' | 'Slate' | 'Warm';
export type SettingName =
  | 'textSize'
  | 'lineHeight'
  | 'letterSpacing'
  | 'wordSpacing'
  | 'columnWidth';

export const SETTINGS_STORAGE_KEY = 'my-reader.settings';

export interface SettingSpec {
  label: string;
  default: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  property: string;
}

export const SETTING_SPECS: Record<SettingName, SettingSpec> = {
  textSize: {
    label: 'Text size',
    default: 22,
    min: 16,
    max: 34,
    step: 1,
    unit: 'px',
    property: '--text-size',
  },
  lineHeight: {
    label: 'Line height',
    default: 1.7,
    min: 1.3,
    max: 2.4,
    step: 0.05,
    unit: '',
    property: '--line-height',
  },
  letterSpacing: {
    label: 'Letter spacing',
    default: 0.02,
    min: 0,
    max: 0.15,
    step: 0.01,
    unit: 'em',
    property: '--letter-spacing',
  },
  wordSpacing: {
    label: 'Word spacing',
    default: 0.1,
    min: 0,
    max: 0.5,
    step: 0.02,
    unit: 'em',
    property: '--word-spacing',
  },
  columnWidth: {
    label: 'Column width',
    // A share of the page width, so the text fills it by default and narrows from there.
    // A pixel value saved before this clamps to 100.
    default: 100,
    min: 40,
    max: 100,
    step: 5,
    unit: '%',
    property: '--column-width',
  },
};

export const SETTING_NAMES: readonly SettingName[] = Object.keys(
  SETTING_SPECS,
) as SettingName[];

interface PaletteTokens {
  bg: string;
  fg: string;
  muted: string;
  accent: string;
  bar: string;
  line: string;
  control: string;
}

// The palettes from docs/design.md, in the order bg, fg, muted, accent, bar, line, control.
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

export const PALETTE_NAMES: readonly PaletteName[] = ['Charcoal', 'Black', 'Slate', 'Warm'];

const PALETTE_ENTRIES: readonly (readonly [keyof PaletteTokens, string])[] = [
  ['bg', '--color-bg'],
  ['fg', '--color-fg'],
  ['muted', '--color-muted'],
  ['accent', '--color-accent'],
  ['bar', '--color-bar'],
  ['line', '--color-line'],
  ['control', '--color-control'],
];

const WARN_COLOUR = '#f0a08a';

interface StoredSettings {
  textSize: number;
  lineHeight: number;
  letterSpacing: number;
  wordSpacing: number;
  columnWidth: number;
  palette: PaletteName;
}

function isPaletteName(value: string): value is PaletteName {
  return PALETTE_NAMES.includes(value as PaletteName);
}

function defaultSettings(): StoredSettings {
  return {
    textSize: SETTING_SPECS.textSize.default,
    lineHeight: SETTING_SPECS.lineHeight.default,
    letterSpacing: SETTING_SPECS.letterSpacing.default,
    wordSpacing: SETTING_SPECS.wordSpacing.default,
    columnWidth: SETTING_SPECS.columnWidth.default,
    palette: 'Charcoal',
  };
}

@Injectable({ providedIn: 'root' })
export class SettingsStore {
  private readonly textSizeState: WritableSignal<number> = signal(SETTING_SPECS.textSize.default);
  private readonly lineHeightState: WritableSignal<number> = signal(
    SETTING_SPECS.lineHeight.default,
  );
  private readonly letterSpacingState: WritableSignal<number> = signal(
    SETTING_SPECS.letterSpacing.default,
  );
  private readonly wordSpacingState: WritableSignal<number> = signal(
    SETTING_SPECS.wordSpacing.default,
  );
  private readonly columnWidthState: WritableSignal<number> = signal(
    SETTING_SPECS.columnWidth.default,
  );
  private readonly paletteState: WritableSignal<PaletteName> = signal('Charcoal');

  readonly textSize: Signal<number> = this.textSizeState.asReadonly();
  readonly lineHeight: Signal<number> = this.lineHeightState.asReadonly();
  readonly letterSpacing: Signal<number> = this.letterSpacingState.asReadonly();
  readonly wordSpacing: Signal<number> = this.wordSpacingState.asReadonly();
  readonly columnWidth: Signal<number> = this.columnWidthState.asReadonly();
  readonly palette: Signal<PaletteName> = this.paletteState.asReadonly();

  private readonly setters: Record<SettingName, WritableSignal<number>> = {
    textSize: this.textSizeState,
    lineHeight: this.lineHeightState,
    letterSpacing: this.letterSpacingState,
    wordSpacing: this.wordSpacingState,
    columnWidth: this.columnWidthState,
  };

  constructor() {
    const stored = this.readStored();
    for (const name of SETTING_NAMES) {
      const value = this.normalise(name, stored[name]);
      this.setters[name].set(value);
      this.applySetting(name, value);
    }
    this.paletteState.set(stored.palette);
    this.applyPalette(stored.palette);
  }

  set(name: SettingName, value: number): void {
    const normalised = this.normalise(name, value);
    this.setters[name].set(normalised);
    this.applySetting(name, normalised);
    this.persist();
  }

  setPalette(name: PaletteName): void {
    this.paletteState.set(name);
    this.applyPalette(name);
    this.persist();
  }

  private normalise(name: SettingName, value: number): number {
    const spec = SETTING_SPECS[name];
    if (!Number.isFinite(value)) {
      return spec.default;
    }
    const clamped = Math.min(spec.max, Math.max(spec.min, value));
    const snapped = Math.round((clamped - spec.min) / spec.step) * spec.step + spec.min;
    // Round away floating-point tails so stored and rendered values stay clean.
    return Math.round(snapped * 100) / 100;
  }

  private applySetting(name: SettingName, value: number): void {
    const spec = SETTING_SPECS[name];
    document.documentElement.style.setProperty(spec.property, `${value}${spec.unit}`);
  }

  private applyPalette(name: PaletteName): void {
    const tokens = PALETTES[name];
    const style = document.documentElement.style;
    for (const [key, property] of PALETTE_ENTRIES) {
      style.setProperty(property, tokens[key]);
    }
    style.setProperty('--color-on-accent', tokens.bg);
    style.setProperty('--color-warn', WARN_COLOUR);
  }

  private readStored(): StoredSettings {
    const stored = defaultSettings();
    let raw: string | null;
    try {
      raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    } catch {
      return stored;
    }
    if (raw === null) {
      return stored;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return stored;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return stored;
    }
    const record = parsed as Record<string, unknown>;
    for (const name of SETTING_NAMES) {
      const value = record[name];
      if (typeof value === 'number' && Number.isFinite(value)) {
        stored[name] = value;
      }
    }
    const palette = record['palette'];
    if (typeof palette === 'string' && isPaletteName(palette)) {
      stored.palette = palette;
    }
    return stored;
  }

  private persist(): void {
    const data: StoredSettings = {
      textSize: this.textSize(),
      lineHeight: this.lineHeight(),
      letterSpacing: this.letterSpacing(),
      wordSpacing: this.wordSpacing(),
      columnWidth: this.columnWidth(),
      palette: this.palette(),
    };
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Storage can throw (private mode, quota exceeded); the settings still apply in memory.
    }
  }
}