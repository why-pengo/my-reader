import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';

import { App } from './app';

describe('App', () => {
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
});
