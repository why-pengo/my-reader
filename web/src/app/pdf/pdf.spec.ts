import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PdfView } from './pdf';
import type { ContentsEntry } from '../documents';
import { SettingsStore } from '../settings';

// The component draws through pdfjs-dist. A vi.mock factory cannot close over a plain
// const declared below it (it fails with "getDocument is not a function"), so the mocks
// live in vi.hoisted. The component imports GlobalWorkerOptions, so the mock exports it.
// The loading task's destroy() belongs to the task object getDocument returns; the
// component does not import it, so it stays out of the vi.mock factory.
const { getDocument, getPage, render, destroy } = vi.hoisted(() => {
  const render = vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
  const getPage = vi.fn(() =>
    Promise.resolve({
      getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
      render,
    }),
  );
  const destroy = vi.fn(() => Promise.resolve());
  const getDocument = vi.fn(() => ({
    promise: Promise.resolve({ numPages: 3, getPage }),
    destroy,
  }));
  return { getDocument, getPage, render, destroy };
});

vi.mock('pdfjs-dist', () => ({ getDocument, GlobalWorkerOptions: { workerSrc: '' } }));

function els<T extends Element>(nodeList: NodeListOf<T>): T[] {
  return Array.from(nodeList);
}

// A promise plus its settles, for tests that hold the component mid-load.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Runs the fixture through two stable cycles so queued renders and scrolls land.
async function settle(fixture: ComponentFixture<PdfView>): Promise<void> {
  await fixture.whenStable();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

interface Doc {
  id: string;
  title: string;
  kind: 'pdf' | 'markdown';
  status: 'queued' | 'converting' | 'ready' | 'failed';
  created_at: string;
  read_status: 'unread' | 'reading' | 'finished';
  error: string | null;
}

function doc(partial: Partial<Doc> = {}): Doc {
  return {
    id: 'd1',
    title: 'Book',
    kind: 'pdf',
    status: 'ready',
    created_at: '2026-12-08T00:00:00Z',
    read_status: 'unread',
    error: null,
    ...partial,
  };
}

interface Progress {
  document_id: string;
  paragraph_index: number;
  pdf_page: number;
  read_status: 'unread' | 'reading' | 'finished';
  view: string;
  updated_at: string;
}

function progress(partial: Partial<Progress> = {}): Progress {
  return {
    document_id: 'd1',
    paragraph_index: 7,
    pdf_page: 1,
    read_status: 'reading',
    view: 'reflow',
    updated_at: '2026-12-08T00:00:00Z',
    ...partial,
  };
}

const PUT_PROGRESS = { method: 'PUT' as const, url: '/api/documents/d1/progress' };

describe('PdfView', () => {
  beforeEach(() => {
    getDocument.mockClear();
    getPage.mockClear();
    render.mockClear();
    destroy.mockClear();
    // jsdom has no scrollIntoView; the component calls it on the saved page when opening.
    Element.prototype.scrollIntoView = vi.fn();
    TestBed.configureTestingModule({
      imports: [PdfView],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id: 'd1' }) } },
        },
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  interface OpenOptions {
    doc?: Partial<Doc>;
    progress?: Partial<Progress>;
    contents?: ContentsEntry[];
  }

  async function openPdfView(options: OpenOptions = {}): Promise<ComponentFixture<PdfView>> {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(PdfView);
    fixture.detectChanges();
    controller.expectOne({ method: 'GET', url: '/api/documents/d1' }).flush(doc(options.doc));
    fixture.detectChanges();
    controller
      .expectOne({ method: 'GET', url: '/api/documents/d1/progress' })
      .flush(progress(options.progress));
    // The view fetches its contents only once #48 lands; drain the request when it
    // exists and leave it alone when it does not, so these tests stay harness-neutral.
    const pendingContents = controller.match({ method: 'GET', url: '/api/documents/d1/contents' });
    for (const request of pendingContents) request.flush(options.contents ?? []);
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  // Replaces getBoundingClientRect on every rendered page so the visible page is the one
  // encoded in `bottoms`, keyed by data-page. Pages without an entry sit far below the fold.
  function stubPageRects(
    fixture: ComponentFixture<PdfView>,
    bottoms: Record<number, number>,
  ): void {
    const pages = fixture.nativeElement.querySelectorAll('.pdf__page');
    expect(pages.length).toBeGreaterThan(0);
    pages.forEach((page: Element) => {
      const element = page as HTMLElement;
      const number = Number(element.getAttribute('data-page'));
      const bottom = bottoms[number] ?? 99999;
      element.getBoundingClientRect = () =>
        ({
          bottom,
          top: bottom - 800,
          left: 0,
          right: 600,
          width: 600,
          height: 800,
          x: 0,
          y: bottom - 800,
          toJSON: () => ({}),
        }) as DOMRect;
    });
  }

  it('opening the PDF view renders the source PDF pages from the source endpoint', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openPdfView();

    expect(getDocument).toHaveBeenCalledWith({ url: '/api/documents/d1/source' });

    const pages = els(fixture.nativeElement.querySelectorAll('.pdf__page'));
    expect(pages).toHaveLength(3);
    expect(pages.map((page) => page.getAttribute('data-page'))).toEqual(['1', '2', '3']);
    pages.forEach((page) => {
      expect(page.querySelector('canvas.pdf__canvas')).not.toBeNull();
    });

    // Lazy rendering: the opening window covers pages 1 and 2; page 3 stays a 0x0
    // placeholder until it enters the window.
    expect(render).toHaveBeenCalledTimes(2);
    const canvases = els(
      fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
    );
    expect(canvases).toHaveLength(3);
    expect(canvases[0].width).toBe(600);
    expect(canvases[0].height).toBe(800);
    expect(canvases[1].width).toBe(600);
    expect(canvases[1].height).toBe(800);
    expect(canvases[2].width).toBe(0);
    expect(canvases[2].height).toBe(0);

    // Scrolling page 3 into view extends the window; it is drawn from the source too.
    stubPageRects(fixture, { 1: 32, 2: 32, 3: 500 });
    window.dispatchEvent(new Event('scroll'));
    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toEqual({
      paragraph_index: 7,
      pdf_page: 3,
      read_status: 'reading',
      view: 'pdf',
    });
    put.flush({
      document_id: 'd1',
      paragraph_index: 7,
      pdf_page: 3,
      read_status: 'reading',
      view: 'pdf',
      updated_at: '2026-12-09T00:00:00Z',
    });
    await settle(fixture);

    expect(render).toHaveBeenCalledTimes(3);
    const afterScroll = els(
      fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
    );
    expect(afterScroll[2].width).toBe(600);
    expect(afterScroll[2].height).toBe(800);

    controller.verify();
  });

  it('changing page saves pdf_page with PUT progress and sets view pdf', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openPdfView();

    // Page 1 ends above the 64px top-bar cutoff, so page 2 is the visible one.
    stubPageRects(fixture, { 1: 32, 2: 500, 3: 99999 });
    window.dispatchEvent(new Event('scroll'));

    const put = controller.expectOne(PUT_PROGRESS);
    // paragraph_index and read_status are copied from the progress GET, not reset.
    expect(put.request.body).toEqual({
      paragraph_index: 7,
      pdf_page: 2,
      read_status: 'reading',
      view: 'pdf',
    });
    put.flush({
      document_id: 'd1',
      paragraph_index: 7,
      pdf_page: 2,
      read_status: 'reading',
      view: 'pdf',
      updated_at: '2026-12-09T00:00:00Z',
    });
    fixture.detectChanges();

    const article = fixture.nativeElement.querySelector('article.pdf');
    expect(article).not.toBeNull();
    expect(article?.getAttribute('data-current-page')).toBe('2');

    controller.verify();
  });

  it('reopening the PDF view opens at the saved page', async () => {
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });

    const fixture = await openPdfView({ progress: { pdf_page: 3 } });

    expect(scrolled).toHaveLength(1);
    expect((scrolled[0] as HTMLElement).getAttribute('data-page')).toBe('3');

    const article = fixture.nativeElement.querySelector('article.pdf');
    expect(article).not.toBeNull();
    expect(article?.getAttribute('data-current-page')).toBe('3');

    // Opening never PUTs; the saved page is only restored.
    const controller = TestBed.inject(HttpTestingController);
    controller.expectNone(PUT_PROGRESS);
    controller.verify();
  });

  it('PDF pages carry the palette page and filtered canvas classes', async () => {
    const fixture = await openPdfView();

    expect(fixture.nativeElement.querySelector('article.pdf')).not.toBeNull();
    const pages = els(fixture.nativeElement.querySelectorAll('.pdf__page'));
    expect(pages).toHaveLength(3);
    pages.forEach((page) => {
      expect(page.querySelector('canvas.pdf__canvas')).not.toBeNull();
    });

    TestBed.inject(HttpTestingController).verify();
  });

  it(
    'sizes the pages before restoring the saved page and ignores scroll until restoration finishes',
    async () => {
      const controller = TestBed.inject(HttpTestingController);
      const page1 = deferred<Awaited<ReturnType<typeof getPage>>>();
      getPage.mockReturnValueOnce(page1.promise);

      const scrolled: Element[] = [];
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
        scrolled.push(this);
      });

      // openPdfView awaits stability, which would block on the pending page 1, so the
      // GET flushes are written by hand.
      const fixture = TestBed.createComponent(PdfView);
      fixture.detectChanges();
      controller.expectOne({ method: 'GET', url: '/api/documents/d1' }).flush(doc());
      fixture.detectChanges();
      controller
        .expectOne({ method: 'GET', url: '/api/documents/d1/progress' })
        .flush(progress({ pdf_page: 3 }));
      const pendingContents = controller.match({ method: 'GET', url: '/api/documents/d1/contents' });
      for (const request of pendingContents) request.flush([]);

      // Page 1's viewport has not resolved: nothing is restored and scrolls are ignored.
      expect(scrolled).toHaveLength(0);
      window.dispatchEvent(new Event('scroll'));
      controller.expectNone(PUT_PROGRESS);

      page1.resolve({
        getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
        render,
      });
      await settle(fixture);

      expect(scrolled).toHaveLength(1);
      expect((scrolled[0] as HTMLElement).getAttribute('data-page')).toBe('3');
      const firstPage = fixture.nativeElement.querySelector('.pdf__page') as HTMLElement;
      // The placeholder is sized from page 1's viewport before the scroll restore.
      expect(firstPage.style.aspectRatio.replace(/\s/g, '')).toBe('600/800');
      controller.expectNone(PUT_PROGRESS);
      controller.verify();
    },
  );

  it('serializes progress saves and coalesces them to the latest page', async () => {
    const controller = TestBed.inject(HttpTestingController);
    getDocument.mockReturnValueOnce({
      promise: Promise.resolve({ numPages: 5, getPage }),
      destroy,
    });
    const fixture = await openPdfView();

    // Page 2 becomes current while its save is in flight; the PUT is not flushed yet.
    stubPageRects(fixture, { 1: 32, 2: 500 });
    window.dispatchEvent(new Event('scroll'));
    const first = controller.expectOne(PUT_PROGRESS);
    expect(first.request.body).toMatchObject({ pdf_page: 2 });

    // Later page changes coalesce instead of piling up PUTs.
    stubPageRects(fixture, { 1: 32, 2: 32, 3: 500 });
    window.dispatchEvent(new Event('scroll'));
    stubPageRects(fixture, { 1: 32, 2: 32, 3: 32, 4: 500 });
    window.dispatchEvent(new Event('scroll'));
    expect(controller.match(PUT_PROGRESS)).toHaveLength(0);

    // Once the in-flight save settles, the coalesced latest page goes out.
    first.flush({
      document_id: 'd1',
      paragraph_index: 7,
      pdf_page: 2,
      read_status: 'reading',
      view: 'pdf',
      updated_at: '2026-12-09T00:00:00Z',
    });
    const coalesced = controller.expectOne(PUT_PROGRESS);
    // paragraph_index and read_status are preserved from the progress GET.
    expect(coalesced.request.body).toEqual({
      paragraph_index: 7,
      pdf_page: 4,
      read_status: 'reading',
      view: 'pdf',
    });
    coalesced.flush({
      document_id: 'd1',
      paragraph_index: 7,
      pdf_page: 4,
      read_status: 'reading',
      view: 'pdf',
      updated_at: '2026-12-09T00:00:00Z',
    });
    controller.verify();
  });

  it('renders only the visible and nearby pages and releases distant canvases', async () => {
    const controller = TestBed.inject(HttpTestingController);
    getDocument.mockReturnValueOnce({
      promise: Promise.resolve({ numPages: 5, getPage }),
      destroy,
    });
    const fixture = await openPdfView();

    // The opening window is pages 1 and 2; the rest are 0x0 placeholders.
    expect(render).toHaveBeenCalledTimes(2);
    const canvases = els(
      fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
    );
    expect(canvases).toHaveLength(5);
    expect(canvases[0].width).toBe(600);
    expect(canvases[0].height).toBe(800);
    expect(canvases[1].width).toBe(600);
    expect(canvases[1].height).toBe(800);
    canvases.slice(2).forEach((canvas) => {
      expect(canvas.width).toBe(0);
      expect(canvas.height).toBe(0);
    });

    // Page 4 becomes current: the window moves to pages 3..5 and the old canvases go.
    stubPageRects(fixture, { 1: 32, 2: 32, 3: 32, 4: 500 });
    window.dispatchEvent(new Event('scroll'));
    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toMatchObject({ pdf_page: 4 });
    put.flush({
      document_id: 'd1',
      paragraph_index: 7,
      pdf_page: 4,
      read_status: 'reading',
      view: 'pdf',
      updated_at: '2026-12-09T00:00:00Z',
    });
    await settle(fixture);

    const afterScroll = els(
      fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
    );
    expect(afterScroll[0].width).toBe(0);
    expect(afterScroll[0].height).toBe(0);
    expect(afterScroll[1].width).toBe(0);
    expect(afterScroll[1].height).toBe(0);
    afterScroll.slice(2).forEach((canvas) => {
      expect(canvas.width).toBe(600);
      expect(canvas.height).toBe(800);
    });
    expect(render).toHaveBeenCalledTimes(5);

    controller.verify();
  });

  it('destroying the view destroys the PDF loading task and ignores a late load', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
    const late = deferred<{ numPages: number; getPage: typeof getPage }>();
    getDocument.mockReturnValueOnce({ promise: late.promise, destroy });

    const fixture = TestBed.createComponent(PdfView);
    fixture.detectChanges();
    controller.expectOne({ method: 'GET', url: '/api/documents/d1' }).flush(doc());
    fixture.detectChanges();
    controller.expectOne({ method: 'GET', url: '/api/documents/d1/progress' }).flush(progress());

    fixture.destroy();
    expect(destroy).toHaveBeenCalledTimes(1);

    // A load that completes after teardown must not render pages or redirect.
    late.resolve({ numPages: 3, getPage });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getPage).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('renders the PDF canvas at the displayed size and device pixel ratio', async () => {
    const controller = TestBed.inject(HttpTestingController);

    const origDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    const origCw = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');
    try {
      Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
      Object.defineProperty(Element.prototype, 'clientWidth', {
        get: () => 640,
        configurable: true,
      });

      const fixture = await openPdfView();

      const canvases = els(
        fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
      );
      expect(canvases[0].width).toBe(1280);
      expect(canvases[0].height).toBe(1706);
      expect(canvases[1].width).toBe(1280);
      expect(canvases[1].height).toBe(1706);
      expect(canvases[2].width).toBe(0);
      expect(canvases[2].height).toBe(0);
      expect(render).toHaveBeenCalledTimes(2);

      controller.verify();
    } finally {
      if (origDpr) Object.defineProperty(window, 'devicePixelRatio', origDpr);
      if (origCw) Object.defineProperty(Element.prototype, 'clientWidth', origCw);
    }
  });

  it('sends the pending page when the view is destroyed mid-save', async () => {
    const controller = TestBed.inject(HttpTestingController);
    getDocument.mockReturnValueOnce({
      promise: Promise.resolve({ numPages: 5, getPage }),
      destroy,
    });
    const fixture = await openPdfView();

    // Page 2 becomes current while its save is in flight; do not flush it yet.
    stubPageRects(fixture, { 1: 32, 2: 500 });
    window.dispatchEvent(new Event('scroll'));
    const first = controller.expectOne(PUT_PROGRESS);
    expect(first.request.body).toMatchObject({ pdf_page: 2 });

    // Pages 3 and 4 become current; no extra PUT is open (coalesced).
    stubPageRects(fixture, { 1: 32, 2: 32, 3: 500 });
    window.dispatchEvent(new Event('scroll'));
    stubPageRects(fixture, { 1: 32, 2: 32, 3: 32, 4: 500 });
    window.dispatchEvent(new Event('scroll'));

    fixture.destroy();
    expect(controller.match(PUT_PROGRESS)).toHaveLength(0);

    // Flushing page 2's PUT completes the in-flight request and sends the pending page.
    first.flush({
      document_id: 'd1',
      paragraph_index: 7,
      pdf_page: 2,
      read_status: 'reading',
      view: 'pdf',
      updated_at: '2026-12-09T00:00:00Z',
    });
    const page4 = controller.expectOne(PUT_PROGRESS);
    expect(page4.request.body).toEqual({
      paragraph_index: 7,
      pdf_page: 4,
      read_status: 'reading',
      view: 'pdf',
    });
    page4.flush({
      document_id: 'd1',
      paragraph_index: 7,
      pdf_page: 4,
      read_status: 'reading',
      view: 'pdf',
      updated_at: '2026-12-09T00:00:00Z',
    });

    controller.verify();
  });

  it(
    "the PDF view shows the reader's top bar with a Text link back to the reader in place of the PDF link, hidden when the conversion failed",
    async () => {
      const fixture = await openPdfView({ doc: { title: 'Deep Work' } });
      const top = fixture.nativeElement.querySelector('header.pdf__top');
      expect(top).not.toBeNull();
      const back = top.querySelector('a.pdf__back') as HTMLAnchorElement;
      expect(back.getAttribute('href')).toBe('/');
      expect(top.querySelector('span.pdf__title')?.textContent?.trim()).toBe('Deep Work');
      const text = top.querySelector('a.pdf__text') as HTMLAnchorElement;
      expect(text).not.toBeNull();
      expect(text.getAttribute('href')).toBe('/read/d1');
      expect(top.querySelector('a.pdf__pdf')).toBeNull();
      expect(top.querySelector('button.pdf__aa')?.textContent?.trim()).toBe('Aa');

      const failed = await openPdfView({ doc: { status: 'failed', error: 'bad source' } });
      expect(failed.nativeElement.querySelector('header.pdf__top')).not.toBeNull();
      expect(failed.nativeElement.querySelector('a.pdf__text')).toBeNull();
      expect(failed.nativeElement.querySelector('a.pdf__back')).not.toBeNull();

      TestBed.inject(HttpTestingController).verify();
    },
  );

  it(
    "the PDF view's bottom bar shows Page N of M, a progress track and the percentage",
    async () => {
      const fixture = await openPdfView({ progress: { pdf_page: 3 } });
      const bottom = fixture.nativeElement.querySelector('footer.pdf__bottom');
      expect(bottom).not.toBeNull();
      expect(bottom.querySelector('span.pdf__page-label')?.textContent?.trim()).toBe('Page 3 of 3');
      expect(bottom.querySelector('div.pdf__track')).not.toBeNull();
      const fill = bottom.querySelector('div.pdf__fill') as HTMLElement;
      expect(fill.style.width).toBe('100%');
      expect(bottom.querySelector('span.pdf__percent')?.textContent?.trim()).toBe('100%');

      const first = await openPdfView({ progress: { pdf_page: 1 } });
      expect(first.nativeElement.querySelector('span.pdf__page-label')?.textContent?.trim()).toBe(
        'Page 1 of 3',
      );
      expect(
        (first.nativeElement.querySelector('div.pdf__fill') as HTMLElement).style.width,
      ).toBe('0%');
      expect(first.nativeElement.querySelector('span.pdf__percent')?.textContent?.trim()).toBe(
        '0%',
      );

      TestBed.inject(HttpTestingController).verify();
    },
  );

  it('tapping the page hides both bars and tapping again shows them', async () => {
    const fixture = await openPdfView({});
    const page = fixture.nativeElement.querySelector('main.pdf__pages') as HTMLElement;
    expect(fixture.nativeElement.querySelector('header.pdf__top')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('footer.pdf__bottom')).not.toBeNull();

    page.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('header.pdf__top')).toBeNull();
    expect(fixture.nativeElement.querySelector('footer.pdf__bottom')).toBeNull();

    page.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('header.pdf__top')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('footer.pdf__bottom')).not.toBeNull();

    TestBed.inject(HttpTestingController).verify();
  });

  it('pressing Space on the pages hides the bars and cancels the browser page scroll', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openPdfView({});

    const pages = fixture.nativeElement.querySelector('main.pdf__pages') as HTMLElement;
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    pages.dispatchEvent(event);
    fixture.detectChanges();

    // The Space keydown toggles the bars but must also preventDefault, or the browser
    // performs its own page-down scroll on top of the toggle.
    expect(event.defaultPrevented).toBe(true);
    expect(fixture.nativeElement.querySelector('header.pdf__top')).toBeNull();
    expect(fixture.nativeElement.querySelector('footer.pdf__bottom')).toBeNull();

    controller.verify();
  });

  it('changing the column width redraws the visible PDF canvases at the new size', async () => {
    localStorage.clear();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openPdfView({});

    const pages = els(fixture.nativeElement.querySelectorAll('.pdf__page')) as HTMLElement[];
    expect(pages).toHaveLength(3);
    // jsdom has no layout: define the width the browser would report from --column-width.
    for (const page of pages) {
      Object.defineProperty(page, 'clientWidth', { value: 480, configurable: true });
    }
    render.mockClear();

    TestBed.inject(SettingsStore).set('columnWidth', 60);
    await settle(fixture);

    // The visible window is pages 1 and 2; both must re-render at the new width.
    expect(render).toHaveBeenCalledTimes(2);
    const canvases = els(
      fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
    );
    expect(canvases[0].width).toBe(480);
    expect(canvases[0].height).toBe(640);
    expect(canvases[1].width).toBe(480);
    expect(canvases[1].height).toBe(640);
    expect(canvases[2].width).toBe(0);

    TestBed.inject(SettingsStore).set('columnWidth', 100);
    controller.verify();
  });

  it('a window width change redraws the visible PDF canvases at the new size', async () => {
    localStorage.clear();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openPdfView({});

    const pages = els(fixture.nativeElement.querySelectorAll('.pdf__page')) as HTMLElement[];
    for (const page of pages) {
      Object.defineProperty(page, 'clientWidth', { value: 480, configurable: true });
    }
    render.mockClear();

    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: width + 200, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle(fixture);
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });

    expect(render).toHaveBeenCalledTimes(2);
    const canvases = els(
      fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
    );
    expect(canvases[0].width).toBe(480);
    expect(canvases[1].width).toBe(480);
    controller.verify();
  });

  async function changeWindowWidth(fixture: ComponentFixture<PdfView>): Promise<void> {
    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: width + 200, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle(fixture);
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  }

  it('a redraw while a page is still drawing cancels that render before drawing it again', async () => {
    localStorage.clear();
    const controller = TestBed.inject(HttpTestingController);
    const pending = deferred<void>();
    const cancel = vi.fn(() => pending.reject(new Error('cancelled')));
    render.mockImplementationOnce(() => ({ promise: pending.promise, cancel }) as never);
    const fixture = await openPdfView({});
    render.mockClear();

    TestBed.inject(SettingsStore).set('columnWidth', 60);
    await settle(fixture);

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(2);
    const canvases = els(
      fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
    );
    expect(canvases[0].width).toBeGreaterThan(0);
    TestBed.inject(SettingsStore).set('columnWidth', 100);
    controller.verify();
  });

  it('a width change moves the page indicator to the page now at the top', async () => {
    localStorage.clear();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openPdfView({});
    expect(fixture.componentInstance.currentPage()).toBe(1);
    // Narrower pages: page 1 has scrolled above the top bar and page 2 starts the screen.
    stubPageRects(fixture, { 1: 10, 2: 500 });

    await changeWindowWidth(fixture);

    expect(fixture.componentInstance.currentPage()).toBe(2);
    controller.match(PUT_PROGRESS);
    controller.verify();
  });

  it('a resize while the PDF is still opening leaves its first pages to draw', async () => {
    localStorage.clear();
    const controller = TestBed.inject(HttpTestingController);
    const first = deferred<unknown>();
    getPage.mockImplementationOnce(() => first.promise as never);
    const fixture = TestBed.createComponent(PdfView);
    fixture.detectChanges();
    controller.expectOne({ method: 'GET', url: '/api/documents/d1' }).flush(doc());
    fixture.detectChanges();
    controller.expectOne({ method: 'GET', url: '/api/documents/d1/progress' }).flush(progress());
    const pendingContents = controller.match({ method: 'GET', url: '/api/documents/d1/contents' });
    for (const request of pendingContents) request.flush([]);
    await fixture.whenStable();

    await changeWindowWidth(fixture);
    first.resolve({
      getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
      render,
    });
    await settle(fixture);
    await settle(fixture);

    const canvases = els(
      fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
    );
    expect(canvases[0].width).toBe(600);
    expect(canvases[1].width).toBe(600);
    controller.verify();
  });

  it('a resize while opening is remembered, so resizing back afterwards redraws', async () => {
    localStorage.clear();
    const controller = TestBed.inject(HttpTestingController);
    const first = deferred<unknown>();
    getPage.mockImplementationOnce(() => first.promise as never);
    const fixture = TestBed.createComponent(PdfView);
    fixture.detectChanges();
    controller.expectOne({ method: 'GET', url: '/api/documents/d1' }).flush(doc());
    fixture.detectChanges();
    controller.expectOne({ method: 'GET', url: '/api/documents/d1/progress' }).flush(progress());
    const pendingContents = controller.match({ method: 'GET', url: '/api/documents/d1/contents' });
    for (const request of pendingContents) request.flush([]);
    await fixture.whenStable();

    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: width + 200, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    first.resolve({
      getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
      render,
    });
    await settle(fixture);
    await settle(fixture);
    render.mockClear();

    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    window.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle(fixture);

    expect(render).toHaveBeenCalledTimes(2);
    controller.verify();
  });

  it('after a column width change, showing or hiding the bars does not redraw', async () => {
    localStorage.clear();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openPdfView({});
    TestBed.inject(SettingsStore).set('columnWidth', 60);
    await settle(fixture);
    render.mockClear();

    fixture.componentInstance.toggleBars();
    await settle(fixture);
    fixture.componentInstance.toggleBars();
    await settle(fixture);

    expect(render).not.toHaveBeenCalled();
    TestBed.inject(SettingsStore).set('columnWidth', 100);
    controller.verify();
  });

  it('every page on screen is drawn, even when a narrow column fits more than the window', async () => {
    localStorage.clear();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openPdfView({});
    // At 40% three short pages fit on screen while reading page 1.
    stubPageRects(fixture, { 1: 300, 2: 600, 3: 760 });
    render.mockClear();

    TestBed.inject(SettingsStore).set('columnWidth', 40);
    await settle(fixture);

    expect(render).toHaveBeenCalledTimes(3);
    TestBed.inject(SettingsStore).set('columnWidth', 100);
    controller.verify();
  });

  it('a resize that keeps the window width, such as a toolbar hiding, does not redraw', async () => {
    localStorage.clear();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openPdfView({});
    render.mockClear();

    window.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle(fixture);

    expect(render).not.toHaveBeenCalled();
    controller.verify();
  });

  it("the PDF view's top bar has a Contents button that opens the contents sheet", async () => {
    const fixture = await openPdfView({
      contents: [{ title: 'One', level: 1, page: 1, heading: 0 }],
    });
    const top = fixture.nativeElement.querySelector('header.pdf__top');
    expect(top).not.toBeNull();
    const contents = top.querySelector('button.pdf__contents') as HTMLButtonElement;
    expect(contents).not.toBeNull();
    expect(contents.textContent?.trim()).toBe('Contents');

    // The Contents button sits in the top bar's button row, before the Aa button.
    const buttons = els(top.querySelectorAll('button'));
    const contentsIndex = buttons.findIndex((button) =>
      button.classList.contains('pdf__contents'),
    );
    const aaIndex = buttons.findIndex((button) => button.classList.contains('pdf__aa'));
    expect(contentsIndex).toBeGreaterThanOrEqual(0);
    expect(contentsIndex).toBeLessThan(aaIndex);

    contents.click();
    fixture.detectChanges();
    const sheet = fixture.nativeElement.querySelector('section.contents-sheet');
    expect(sheet).not.toBeNull();
    expect(sheet.querySelector('h2.contents-sheet__heading')?.textContent?.trim()).toBe('Contents');

    TestBed.inject(HttpTestingController).verify();
  });

  it('the sheet lists only entries with a page, in order, level 2 indented', async () => {
    const fixture = await openPdfView({
      contents: [
        { title: 'Cover', level: 1, page: null, heading: null },
        { title: 'One', level: 1, page: 1, heading: 0 },
        { title: 'sub', level: 2, page: 2, heading: 1 },
        { title: 'Loose', level: 1, page: null, heading: 2 },
      ],
    });
    const contents = fixture.nativeElement.querySelector('button.pdf__contents') as HTMLButtonElement;
    expect(contents).not.toBeNull();
    contents.click();
    fixture.detectChanges();

    const buttons = els(
      fixture.nativeElement.querySelectorAll('button.contents-sheet__entry'),
    ) as HTMLButtonElement[];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['One', 'sub']);
    expect(buttons[1].classList.contains('contents-sheet__entry--level-2')).toBe(true);
    expect(buttons[0].classList.contains('contents-sheet__entry--level-2')).toBe(false);

    TestBed.inject(HttpTestingController).verify();
  });

  it('choosing an entry closes the sheet, scrolls to its page and saves progress at that page', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openPdfView({
      contents: [
        { title: 'One', level: 1, page: 1, heading: 0 },
        { title: 'Two', level: 1, page: 3, heading: 1 },
      ],
    });

    // Installed after the open: the view already scrolled to the saved page while
    // opening, and only the entry's scroll is under test here.
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });

    const contents = fixture.nativeElement.querySelector('button.pdf__contents') as HTMLButtonElement;
    expect(contents).not.toBeNull();
    contents.click();
    fixture.detectChanges();

    const sheet = fixture.nativeElement.querySelector('section.contents-sheet') as HTMLElement;
    expect(sheet).not.toBeNull();
    const two = els(sheet.querySelectorAll('button.contents-sheet__entry')).find(
      (button) => button.textContent?.trim() === 'Two',
    ) as HTMLButtonElement;
    expect(two).toBeDefined();
    two.click();
    fixture.detectChanges();
    await fixture.whenStable();

    // The sheet is gone, page 3 scrolled into view and progress landed exactly there.
    expect(fixture.nativeElement.querySelector('section.contents-sheet')).toBeNull();
    expect(scrolled).toHaveLength(1);
    expect((scrolled[0] as HTMLElement).getAttribute('data-page')).toBe('3');

    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toEqual({
      paragraph_index: 7,
      pdf_page: 3,
      read_status: 'reading',
      view: 'pdf',
    });
    put.flush(null, { status: 204, statusText: 'No Content' });

    controller.verify();
  });

  it('the entry containing the current page is marked current with aria-current="true"', async () => {
    const fixture = await openPdfView({
      progress: { pdf_page: 2 },
      contents: [
        { title: 'One', level: 1, page: 1, heading: 0 },
        { title: 'Loose', level: 1, page: null, heading: 1 },
        { title: 'Two', level: 1, page: 2, heading: 2 },
        { title: 'Three', level: 1, page: 3, heading: 3 },
      ],
    });
    const contents = fixture.nativeElement.querySelector('button.pdf__contents') as HTMLButtonElement;
    expect(contents).not.toBeNull();
    contents.click();
    fixture.detectChanges();

    // 'Loose' has no page, so it is not listed and never carries aria-current.
    const buttons = els(
      fixture.nativeElement.querySelectorAll('button.contents-sheet__entry'),
    ) as HTMLButtonElement[];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['One', 'Two', 'Three']);
    expect(buttons.map((button) => button.getAttribute('aria-current'))).toEqual([
      null,
      'true',
      null,
    ]);

    const first = await openPdfView({
      progress: { pdf_page: 1 },
      contents: [
        { title: 'One', level: 1, page: 1, heading: 0 },
        { title: 'Two', level: 1, page: 2, heading: 1 },
      ],
    });
    const firstContents = first.nativeElement.querySelector('button.pdf__contents') as HTMLButtonElement;
    expect(firstContents).not.toBeNull();
    firstContents.click();
    first.detectChanges();
    const firstButtons = els(
      first.nativeElement.querySelectorAll('button.contents-sheet__entry'),
    ) as HTMLButtonElement[];
    expect(firstButtons.map((button) => button.getAttribute('aria-current'))).toEqual([
      'true',
      null,
    ]);

    TestBed.inject(HttpTestingController).verify();
  });

  it('choosing an entry draws the pages on screen at the destination, not the old viewport', async () => {
    const controller = TestBed.inject(HttpTestingController);
    getDocument.mockReturnValueOnce({
      promise: Promise.resolve({ numPages: 9, getPage }),
      destroy,
    });
    const fixture = await openPdfView({
      contents: [
        { title: 'One', level: 1, page: 1, heading: 0 },
        { title: 'Seven', level: 1, page: 7, heading: 1 },
      ],
    });

    // The sheet is opened while page 1 fills the screen.
    stubPageRects(fixture, { 1: 300 });
    render.mockClear();

    // Installed after the open: the opening restore scroll must not hit it. The stub
    // moves the viewport when the jump lands, so a viewport measured before the scroll
    // still sees page 1.
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      stubPageRects(fixture, { 7: 300, 8: 600, 9: 760 });
    });

    const contents = fixture.nativeElement.querySelector('button.pdf__contents') as HTMLButtonElement;
    expect(contents).not.toBeNull();
    contents.click();
    fixture.detectChanges();

    const seven = els(fixture.nativeElement.querySelectorAll('button.contents-sheet__entry')).find(
      (button) => button.textContent?.trim() === 'Seven',
    ) as HTMLButtonElement;
    expect(seven).toBeDefined();
    seven.click();
    fixture.detectChanges();
    await settle(fixture);

    // The destination viewport is fully drawn: page 7 with its neighbours and the pages
    // now on screen below it. Page 9 must not stay a 0x0 placeholder.
    const canvases = els(
      fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
    );
    expect(canvases).toHaveLength(9);
    expect(canvases[5].width).toBe(600);
    expect(canvases[6].width).toBe(600);
    expect(canvases[7].width).toBe(600);
    expect(canvases[8].width).toBe(600);

    controller.match(PUT_PROGRESS).forEach((request) =>
      request.flush(null, { status: 204, statusText: 'No Content' }),
    );
    controller.verify();
  });

  it('an open contents sheet keeps the bars shown when the page is tapped', async () => {
    const fixture = await openPdfView({
      contents: [{ title: 'One', level: 1, page: 1, heading: 0 }],
    });

    const contents = fixture.nativeElement.querySelector('button.pdf__contents') as HTMLButtonElement;
    expect(contents).not.toBeNull();
    contents.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('section.contents-sheet')).not.toBeNull();

    // Tapping the pages while the sheet is open must not hide the bars.
    const pages = fixture.nativeElement.querySelector('main.pdf__pages') as HTMLElement;
    pages.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('header.pdf__top')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('footer.pdf__bottom')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('section.contents-sheet')).not.toBeNull();

    const done = fixture.nativeElement.querySelector(
      'button.contents-sheet__done',
    ) as HTMLButtonElement;
    expect(done).not.toBeNull();
    done.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('section.contents-sheet')).toBeNull();
    // Focus returns to the Contents button, which is still on screen.
    expect(document.activeElement).toBe(contents);

    TestBed.inject(HttpTestingController).verify();
  });
});
