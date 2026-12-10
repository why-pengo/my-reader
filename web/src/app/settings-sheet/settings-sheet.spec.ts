import { TestBed } from '@angular/core/testing';

import { SettingsSheet } from './settings-sheet';

function css(name: string): string {
  return document.documentElement.style.getPropertyValue(name);
}

describe('SettingsSheet', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
  });

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [SettingsSheet] });
  });

  it('shows one slider per setting with its value and unit, one button per palette and a Done button', () => {
    const fixture = TestBed.createComponent(SettingsSheet);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const sliders = el.querySelectorAll('input[type="range"]');
    expect(sliders).toHaveLength(5);
    const dataSettings = Array.from(sliders).map((s) => s.getAttribute('data-setting'));
    expect(dataSettings).toEqual(['textSize', 'lineHeight', 'letterSpacing', 'wordSpacing', 'columnWidth']);

    const rows = el.querySelectorAll('div.settings-sheet__row');
    expect(rows).toHaveLength(5);
    const labels = Array.from(rows).map((r) => r.querySelector('label.settings-sheet__label')?.textContent?.trim());
    expect(labels).toEqual(['Text size', 'Line height', 'Letter spacing', 'Word spacing', 'Column width']);

    const values = Array.from(rows).map((r) => r.querySelector('span.settings-sheet__value')?.textContent?.trim());
    expect(values).toEqual(['22px', '1.7', '0.02em', '0.1em', '640px']);

    const paletteBtns = el.querySelectorAll('button.settings-sheet__palette');
    expect(paletteBtns).toHaveLength(4);
    const paletteTexts = Array.from(paletteBtns).map((b) => b.textContent?.trim());
    expect(paletteTexts).toEqual(['Charcoal', 'Black', 'Slate', 'Warm']);

    const doneBtn = el.querySelector('button.settings-sheet__done');
    expect(doneBtn?.textContent?.trim()).toBe('Done');
  });

  it('each slider uses its setting range and step from the store', () => {
    const fixture = TestBed.createComponent(SettingsSheet);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const sliders = el.querySelectorAll('input[type="range"]');
    const specs = [
      { setting: 'textSize', min: '16', max: '34', step: '1' },
      { setting: 'lineHeight', min: '1.3', max: '2.4', step: '0.05' },
      { setting: 'letterSpacing', min: '0', max: '0.15', step: '0.01' },
      { setting: 'wordSpacing', min: '0', max: '0.5', step: '0.02' },
      { setting: 'columnWidth', min: '480', max: '740', step: '10' },
    ];

    sliders.forEach((slider: Element) => {
      const setting = (slider as HTMLInputElement).getAttribute('data-setting') as string;
      const spec = specs.find((s) => s.setting === setting);
      expect(spec).toBeDefined();
      expect((slider as HTMLInputElement).min).toBe(spec!.min);
      expect((slider as HTMLInputElement).max).toBe(spec!.max);
      expect((slider as HTMLInputElement).step).toBe(spec!.step);
    });
  });

  it('moving a slider changes the setting and its displayed value at once', () => {
    const fixture = TestBed.createComponent(SettingsSheet);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const slider = el.querySelector('input[data-setting="textSize"]') as HTMLInputElement;
    slider.value = '30';
    slider.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(css('--text-size')).toBe('30px');
    const valueSpan = el.querySelector('div[data-setting="textSize"] span.settings-sheet__value');
    expect(valueSpan?.textContent?.trim()).toBe('30px');
  });

  it('choosing a palette applies it at once', () => {
    const fixture = TestBed.createComponent(SettingsSheet);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const blackBtn = Array.from(el.querySelectorAll('button.settings-sheet__palette')).find(
      (b) => b.textContent?.trim() === 'Black',
    ) as HTMLButtonElement;
    blackBtn.click();
    fixture.detectChanges();

    expect(css('--color-bg')).toBe('#000000');
  });

  it("the selected palette's button has the selected class", () => {
    const fixture = TestBed.createComponent(SettingsSheet);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const btns = Array.from(el.querySelectorAll('button.settings-sheet__palette')) as HTMLButtonElement[];
    const charcoalBtn = btns.find((b) => b.textContent?.trim() === 'Charcoal')!;
    const slateBtn = btns.find((b) => b.textContent?.trim() === 'Slate')!;

    expect(charcoalBtn.classList.contains('settings-sheet__palette--selected')).toBe(true);
    expect(charcoalBtn.getAttribute('aria-pressed')).toBe('true');
    btns.filter((b) => b !== charcoalBtn).forEach((b) => {
      expect(b.classList.contains('settings-sheet__palette--selected')).toBe(false);
      expect(b.getAttribute('aria-pressed')).toBe('false');
    });

    slateBtn.click();
    fixture.detectChanges();

    expect(slateBtn.classList.contains('settings-sheet__palette--selected')).toBe(true);
    expect(slateBtn.getAttribute('aria-pressed')).toBe('true');
    btns.filter((b) => b !== slateBtn).forEach((b) => {
      expect(b.classList.contains('settings-sheet__palette--selected')).toBe(false);
      expect(b.getAttribute('aria-pressed')).toBe('false');
    });
  });

  it('Done emits the done output', () => {
    const fixture = TestBed.createComponent<SettingsSheet>(SettingsSheet);
    fixture.detectChanges();
    const componentInstance = fixture.componentInstance;
    const spy = vi.fn();
    componentInstance.done.subscribe(spy);

    const doneBtn = fixture.nativeElement.querySelector('button.settings-sheet__done') as HTMLButtonElement;
    doneBtn.click();

    expect(spy).toHaveBeenCalledTimes(1);
  });
});
