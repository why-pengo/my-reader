import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PdfView } from './pdf';

// The component draws through pdfjs-dist. A vi.mock factory cannot close over a plain
// const declared below it (it fails with "getDocument is not a function"), so the mocks
// live in vi.hoisted. The component imports GlobalWorkerOptions, so the mock exports it.
const { getDocument, getPage, render } = vi.hoisted(() => {
  const render = vi.fn(() => ({ promise: Promise.resolve() }));
  const getPage = vi.fn(() =>
    Promise.resolve({
      getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
      render,
    }),
  );
  const getDocument = vi.fn(() => ({ promise: Promise.resolve({ numPages: 3, getPage }) }));
  return { getDocument, getPage, render };
});

vi.mock('pdfjs-dist', () => ({ getDocument, GlobalWorkerOptions: { workerSrc: '' } }));

function els<T extends Element>(nodeList: NodeListOf<T>): T[] {
  return Array.from(nodeList);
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
    const fixture = await openPdfView();

    expect(getDocument).toHaveBeenCalledWith({ url: '/api/documents/d1/source' });
    // getPage called with 1, 2, 3 in that order; render called three times.
    expect(getPage.mock.calls).toEqual([[1], [2], [3]]);
    expect(render).toHaveBeenCalledTimes(3);

    const pages = els(fixture.nativeElement.querySelectorAll('.pdf__page'));
    expect(pages).toHaveLength(3);
    expect(pages.map((page) => page.getAttribute('data-page'))).toEqual(['1', '2', '3']);
    pages.forEach((page) => {
      expect(page.querySelector('canvas.pdf__canvas')).not.toBeNull();
    });
    const canvases = els(
      fixture.nativeElement.querySelectorAll('canvas.pdf__canvas') as NodeListOf<HTMLCanvasElement>,
    );
    expect(canvases).toHaveLength(3);
    // Each render drew into that page's own canvas at the viewport size (600x800 at scale
    // 1): the pages are drawn into the DOM, not just fetched. The pdfjs mock is untyped,
    // so the per-call argument shape is recovered with a cast.
    const renderCalls = render.mock.calls as unknown as { canvas: HTMLCanvasElement }[][];
    canvases.forEach((canvas, i) => {
      expect(renderCalls[i][0].canvas).toBe(canvas);
      expect(canvas.width).toBe(600);
      expect(canvas.height).toBe(800);
    });

    TestBed.inject(HttpTestingController).verify();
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
});