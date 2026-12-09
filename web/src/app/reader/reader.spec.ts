import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { Reader } from './reader';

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
    paragraph_index: 0,
    pdf_page: 1,
    read_status: 'reading',
    view: 'reflow',
    updated_at: '2026-12-08T00:00:00Z',
    ...partial,
  };
}

// Five top-level blocks: h1, p, p, p, p.
const MARKDOWN = '# One\n\ntext a\n\ntext b\n\ntext c\n\ntext d\n';
// Six top-level blocks: h1(0), p(1), h2(2), p(3), p(4), h1(5). The top heading level is
// h1, so chapterStarts are [0, 5] and M is 2.
const CHAPTERED_MARKDOWN = '# One\n\ntext a\n\n## sub\n\ntext b\n\ntext c\n\n# Two\n';
const SINGLE_BLOCK_MARKDOWN = 'Just one block.\n';

const PUT_PROGRESS = { method: 'PUT' as const, url: '/api/documents/d1/progress' };

function noContent(controller: HttpTestingController): void {
  controller
    .expectOne(PUT_PROGRESS)
    .flush(null, { status: 204, statusText: 'No Content' });
}

describe('Reader', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [Reader],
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
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  interface OpenOptions {
    doc?: Partial<Doc>;
    progress?: Partial<Progress>;
    markdown?: string;
  }

  async function openDoc(options: OpenOptions = {}): Promise<ComponentFixture<Reader>> {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Reader);
    fixture.detectChanges();
    controller.expectOne({ method: 'GET', url: '/api/documents/d1' }).flush(doc(options.doc));
    fixture.detectChanges();
    controller
      .expectOne({ method: 'GET', url: '/api/documents/d1/progress' })
      .flush(progress(options.progress));
    controller
      .expectOne({ method: 'GET', url: '/api/documents/d1/markdown' })
      .flush(options.markdown ?? MARKDOWN);
    fixture.detectChanges();
    return fixture;
  }

  // Replaces getBoundingClientRect on every rendered block so the visible index is the one
  // encoded in `bottoms`, keyed by data-p. Blocks without an entry sit far below the fold.
  function stubRects(fixture: ComponentFixture<Reader>, bottoms: Record<number, number>): void {
    const blocks = fixture.nativeElement.querySelectorAll('.reader__block');
    expect(blocks.length).toBeGreaterThan(0);
    blocks.forEach((block: Element) => {
      const element = block as HTMLElement;
      const index = Number(element.getAttribute('data-p'));
      const bottom = bottoms[index] ?? 99999;
      element.getBoundingClientRect = () =>
        ({
          bottom,
          top: bottom - 100,
          left: 0,
          right: 0,
          width: 0,
          height: 100,
          x: 0,
          y: bottom - 100,
          toJSON: () => ({}),
        }) as DOMRect;
    });
  }

  it('opening a ready document renders its markdown with a data-p index on every top-level block', async () => {
    const fixture = await openDoc({ markdown: MARKDOWN });

    expect(fixture.nativeElement.querySelector('article.reader')).not.toBeNull();
    const blocks = fixture.nativeElement.querySelectorAll('.reader__block');
    expect(blocks).toHaveLength(5);
    expect(els(blocks).map((block) => block.getAttribute('data-p'))).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
    ]);
    expect(fixture.nativeElement.querySelector('main.reader__page .reader__column .reader__block')).not.toBeNull();

    TestBed.inject(HttpTestingController).verify();
  });

  it('scrolling saves the top visible paragraph index with PUT progress at most once every 3 seconds', async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openDoc({ markdown: MARKDOWN });

    // Block 0 ends above the 64px fold, so the first eligible index is 1; the first
    // eligible scroll saves immediately.
    stubRects(fixture, { 0: 32, 1: 500 });
    window.dispatchEvent(new Event('scroll'));
    const first = controller.expectOne(PUT_PROGRESS);
    expect(first.request.body).toEqual({
      paragraph_index: 1,
      pdf_page: 1,
      read_status: 'reading',
      view: 'reflow',
    });
    first.flush(null, { status: 204, statusText: 'No Content' });

    // Now block 2 is the top visible one, but the 3 second window is still open: no
    // immediate request.
    stubRects(fixture, { 0: 32, 1: 32, 2: 800 });
    window.dispatchEvent(new Event('scroll'));
    controller.expectNone(PUT_PROGRESS);

    // The trailing save of the latest index lands when the window closes.
    vi.advanceTimersByTime(3000);
    const trailing = controller.expectOne(PUT_PROGRESS);
    expect(trailing.request.body).toEqual({
      paragraph_index: 2,
      pdf_page: 1,
      read_status: 'reading',
      view: 'reflow',
    });
    trailing.flush(null, { status: 204, statusText: 'No Content' });

    controller.verify();
  });

  it('reopening a document scrolls to its saved paragraph', async () => {
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });

    const fixture = await openDoc({
      progress: { paragraph_index: 2, read_status: 'reading' },
      markdown: MARKDOWN,
    });

    expect(scrolled).toHaveLength(1);
    expect((scrolled[0] as HTMLElement).getAttribute('data-p')).toBe('2');

    TestBed.inject(HttpTestingController).verify();
  });

  it('reaching the last paragraph sets read_status finished', async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openDoc({ markdown: MARKDOWN });

    // The last block (index 4 of 5) is the first one past the fold.
    stubRects(fixture, { 0: 32, 1: 32, 2: 32, 3: 32, 4: 500 });
    window.dispatchEvent(new Event('scroll'));
    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toEqual({
      paragraph_index: 4,
      pdf_page: 1,
      read_status: 'finished',
      view: 'reflow',
    });
    put.flush(null, { status: 204, statusText: 'No Content' });

    controller.verify();
  });

  it('opening an unread document sets reading', async () => {
    const controller = TestBed.inject(HttpTestingController);
    await openDoc({ progress: { read_status: 'unread', paragraph_index: 0 } });

    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toEqual({
      paragraph_index: 0,
      pdf_page: 1,
      read_status: 'reading',
      view: 'reflow',
    });
    put.flush(null, { status: 204, statusText: 'No Content' });

    controller.verify();
  });

  it('a document that is not ready redirects to the library', async () => {
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const controller = TestBed.inject(HttpTestingController);

    const fixture = TestBed.createComponent(Reader);
    fixture.detectChanges();
    controller
      .expectOne({ method: 'GET', url: '/api/documents/d1' })
      .flush(doc({ status: 'converting' }));
    fixture.detectChanges();

    expect(navigate).toHaveBeenCalledWith(['/']);
    controller.expectNone({ method: 'GET', url: '/api/documents/d1/progress' });
    controller.expectNone({ method: 'GET', url: '/api/documents/d1/markdown' });
    controller.verify();
  });

  it('the top bar has a back link to the library, the document title, a PDF link for PDF documents only and an Aa button', async () => {
    const pdfFixture = await openDoc({ doc: { kind: 'pdf', title: 'Deep Work' } });
    const top = pdfFixture.nativeElement.querySelector('header.reader__top');
    expect(top).not.toBeNull();
    const back = top.querySelector('a.reader__back') as HTMLAnchorElement;
    expect(back.getAttribute('href')).toBe('/');
    expect(top.querySelector('span.reader__title')?.textContent?.trim()).toBe('Deep Work');
    expect(top.querySelector('a.reader__pdf')).not.toBeNull();
    expect(top.querySelector('button.reader__aa')?.textContent?.trim()).toBe('Aa');

    const markdownFixture = await openDoc({ doc: { kind: 'markdown', title: 'Notes' } });
    const markdownTop = markdownFixture.nativeElement.querySelector('header.reader__top');
    expect(markdownTop.querySelector('span.reader__title')?.textContent?.trim()).toBe('Notes');
    expect(markdownTop.querySelector('a.reader__pdf')).toBeNull();
    expect(markdownTop.querySelector('button.reader__aa')).not.toBeNull();

    TestBed.inject(HttpTestingController).verify();
  });

  it('the bottom bar shows Chapter N of M, a progress track and the percentage read', async () => {
    // Six blocks, current index 3: the h1 chapters start at 0 and 5, so N is 1 of M 2.
    // Percentage = round(100 * 3 / (6 - 1)) = 60.
    const fixture = await openDoc({
      progress: { paragraph_index: 3, read_status: 'reading' },
      markdown: CHAPTERED_MARKDOWN,
    });

    const bottom = fixture.nativeElement.querySelector('footer.reader__bottom');
    expect(bottom).not.toBeNull();
    expect(bottom.querySelector('span.reader__chapter')?.textContent?.trim()).toBe('Chapter 1 of 2');
    expect(bottom.querySelector('div.reader__track')).not.toBeNull();
    const fill = bottom.querySelector('div.reader__fill') as HTMLElement;
    expect(fill.style.width).toBe('60%');
    expect(bottom.querySelector('span.reader__percent')?.textContent?.trim()).toBe('60%');

    TestBed.inject(HttpTestingController).verify();
  });

  it('the percentage read is round of 100 times paragraph index over last index and a one block document shows 100 percent', async () => {
    // Six blocks, index 2: round(100 * 2 / 5) = 40.
    const many = await openDoc({
      progress: { paragraph_index: 2, read_status: 'reading' },
      markdown: CHAPTERED_MARKDOWN,
    });
    expect(many.nativeElement.querySelector('span.reader__percent')?.textContent?.trim()).toBe(
      '40%',
    );
    expect(((many.nativeElement.querySelector('div.reader__fill') as HTMLElement).style.width)).toBe(
      '40%',
    );

    const single = await openDoc({ markdown: SINGLE_BLOCK_MARKDOWN });
    expect(single.nativeElement.querySelector('span.reader__percent')?.textContent?.trim()).toBe(
      '100%',
    );
    expect(((single.nativeElement.querySelector('div.reader__fill') as HTMLElement).style.width)).toBe(
      '100%',
    );

    TestBed.inject(HttpTestingController).verify();
  });

  it('tapping the page hides both bars and tapping again shows them', async () => {
    const fixture = await openDoc({ markdown: MARKDOWN });
    const page = fixture.nativeElement.querySelector('main.reader__page') as HTMLElement;
    expect(fixture.nativeElement.querySelector('header.reader__top')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('footer.reader__bottom')).not.toBeNull();

    page.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('header.reader__top')).toBeNull();
    expect(fixture.nativeElement.querySelector('footer.reader__bottom')).toBeNull();

    page.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('header.reader__top')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('footer.reader__bottom')).not.toBeNull();

    TestBed.inject(HttpTestingController).verify();
  });

  it('renders images from the images endpoint', async () => {
    const fixture = await openDoc({ markdown: 'Intro text.\n\n![figure](images/fig.png)\n' });

    const img = fixture.nativeElement.querySelector('.reader__block img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.getAttribute('src')).toBe('/api/documents/d1/images/fig.png');

    TestBed.inject(HttpTestingController).verify();
  });
});