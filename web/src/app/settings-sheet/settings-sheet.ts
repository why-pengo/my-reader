import {
  afterNextRender,
  Component,
  ElementRef,
  inject,
  Injector,
  output,
} from '@angular/core';

import {
  PALETTE_NAMES,
  SETTING_NAMES,
  SETTING_SPECS,
  SettingsStore,
} from '../settings';
import type { PaletteName, SettingName } from '../settings';

/**
 * The reader settings sheet (docs/design.md): a bottom sheet with one slider
 * per setting and the palette buttons. All state lives in the SettingsStore;
 * the sheet writes through it and never owns a value itself.
 */
@Component({
  selector: 'app-settings-sheet',
  standalone: true,
  imports: [],
  templateUrl: './settings-sheet.html',
})
export class SettingsSheet {
  private readonly store = inject(SettingsStore);
  private readonly host = inject(ElementRef<HTMLElement>);

  constructor() {
    const injector = inject(Injector);
    afterNextRender(
      () => {
        const first = this.host.nativeElement.querySelector(
          'input.settings-sheet__slider',
        ) as HTMLInputElement | null;
        first?.focus();
      },
      { injector },
    );
  }

  /** Emitted when Done is pressed so the reader can close the sheet. */
  readonly done = output<void>();

  readonly settingNames: readonly SettingName[] = SETTING_NAMES;
  readonly paletteNames: readonly PaletteName[] = PALETTE_NAMES;

  spec(name: SettingName) {
    return SETTING_SPECS[name];
  }

  value(name: SettingName): string {
    return `${this.store[name]()}`;
  }

  display(name: SettingName): string {
    return `${this.value(name)}${SETTING_SPECS[name].unit}`;
  }

  onSliderInput(name: SettingName, event: Event): void {
    const input = event.target as HTMLInputElement;
    this.store.set(name, Number(input.value));
  }

  isPalette(name: PaletteName): boolean {
    return this.store.palette() === name;
  }

  onPaletteClick(name: PaletteName): void {
    this.store.setPalette(name);
  }
}