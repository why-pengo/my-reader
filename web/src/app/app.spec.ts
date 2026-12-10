import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';

import { App } from './app';
import { SETTINGS_STORAGE_KEY } from './settings';

describe('App', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
  });

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
  });

  it('shows the API status once /api/health answers', async () => {
    const fixture = TestBed.createComponent(App);
    TestBed.inject(HttpTestingController).expectOne('/api/health').flush({ status: 'ok' });
    await fixture.whenStable();
    const status = fixture.nativeElement.querySelector('[data-testid="api-status"]');
    expect(status.textContent).toContain('API: ok');
  });

  it('shows the API as down when /api/health fails', async () => {
    const fixture = TestBed.createComponent(App);
    TestBed.inject(HttpTestingController)
      .expectOne('/api/health')
      .flush('', { status: 502, statusText: 'Bad Gateway' });
    await fixture.whenStable();
    const status = fixture.nativeElement.querySelector('[data-testid="api-status"]');
    expect(status.textContent).toContain('API: down');
  });

  it('saved settings and palette apply when the app starts, before the sheet is opened', async () => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        textSize: 30,
        lineHeight: 2,
        letterSpacing: 0.08,
        wordSpacing: 0.3,
        columnWidth: 700,
        palette: 'Warm',
      }),
    );

    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();

    const style = document.documentElement.style;
    expect(style.getPropertyValue('--text-size')).toBe('30px');
    expect(style.getPropertyValue('--line-height')).toBe('2');
    expect(style.getPropertyValue('--letter-spacing')).toBe('0.08em');
    expect(style.getPropertyValue('--word-spacing')).toBe('0.3em');
    expect(style.getPropertyValue('--column-width')).toBe('700px');
    expect(style.getPropertyValue('--color-bg')).toBe('#24201b');

    const sheet = fixture.nativeElement.querySelector('section.settings-sheet');
    expect(sheet).toBeNull();
  });
});
