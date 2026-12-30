import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { Reader } from './reader';
import { ContentsEntry } from '../documents';
import { BLOCK_GAP_MS, SENTENCE_GAP_MS } from '../speech';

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
    // The end-of-document test redefines these globals; reset them so they do not leak.
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 0, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true });
  });

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
  });

  interface OpenOptions {
    doc?: Partial<Doc>;
    progress?: Partial<Progress>;
    markdown?: string;
    contents?: ContentsEntry[];
    speech?: { available: boolean; voice: string | null };
  }

  async function openDoc(options: OpenOptions = {}): Promise<ComponentFixture<Reader>> {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Reader);
    fixture.detectChanges();
    // The reader asks for the speech status first, before the document itself.
    controller
      .expectOne({ method: 'GET', url: '/api/speech/status' })
      .flush(options.speech ?? { available: false, voice: null });
    controller.expectOne({ method: 'GET', url: '/api/documents/d1' }).flush(doc(options.doc));
    fixture.detectChanges();
    controller
      .expectOne({ method: 'GET', url: '/api/documents/d1/progress' })
      .flush(progress(options.progress));
    controller
      .expectOne({ method: 'GET', url: '/api/documents/d1/markdown' })
      .flush(options.markdown ?? MARKDOWN);
    controller
      .expectOne({ method: 'GET', url: '/api/documents/d1/contents' })
      .flush(options.contents ?? []);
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
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });

    await openDoc({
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

  it('saves the pdf page from the stored progress unchanged', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openDoc({ progress: { pdf_page: 7, read_status: 'reading' } });

    // Block 0 ends above the 64px fold, so the top visible index is 1.
    stubRects(fixture, { 0: 32, 1: 500 });
    window.dispatchEvent(new Event('scroll'));
    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toEqual({
      paragraph_index: 1,
      pdf_page: 7,
      read_status: 'reading',
      view: 'reflow',
    });
    put.flush(null, { status: 204, statusText: 'No Content' });

    controller.verify();
  });

  it('flushes the pending progress save when the reader is destroyed', async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openDoc({ markdown: MARKDOWN });

    // The first eligible scroll saves immediately.
    stubRects(fixture, { 0: 32, 1: 500 });
    window.dispatchEvent(new Event('scroll'));
    const first = controller.expectOne(PUT_PROGRESS);
    expect(first.request.body).toMatchObject({ paragraph_index: 1 });
    first.flush(null, { status: 204, statusText: 'No Content' });

    // The next scroll lands inside the 3 second window, so it is queued.
    stubRects(fixture, { 0: 32, 1: 32, 2: 800 });
    window.dispatchEvent(new Event('scroll'));
    controller.expectNone(PUT_PROGRESS);

    // Destroying the reader flushes the queued save instead of dropping it.
    fixture.destroy();
    const flushed = controller.expectOne(PUT_PROGRESS);
    expect(flushed.request.body).toMatchObject({ paragraph_index: 2 });
    flushed.flush(null, { status: 204, statusText: 'No Content' });

    controller.verify();
  });

  it('reaching the end of the document selects the last paragraph and sets finished', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openDoc({ markdown: MARKDOWN });

    // No block is the top visible one: every rect sits far below the fold.
    stubRects(fixture, {});
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 1200, configurable: true });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      value: 2000,
      configurable: true,
    });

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

  it('uses a zero cutoff when the bars are hidden', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openDoc({
      progress: { paragraph_index: 1, read_status: 'reading' },
    });

    // Hiding the bars drops the top cutoff from 64px to 0.
    const page = fixture.nativeElement.querySelector('main.reader__page') as HTMLElement;
    page.click();
    fixture.detectChanges();

    // Block 0 ends at 32px: past the 0 cutoff, short of the 64px one.
    stubRects(fixture, { 0: 32, 1: 500 });
    window.dispatchEvent(new Event('scroll'));
    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toMatchObject({ paragraph_index: 0, read_status: 'reading' });
    put.flush(null, { status: 204, statusText: 'No Content' });

    controller.verify();
  });

  it('a multi-block document that ends on screen is saved as finished on open', async () => {
    const controller = TestBed.inject(HttpTestingController);
    // Every block sits inside the viewport, so the page cannot scroll.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      bottom: 400,
      top: 300,
      left: 0,
      right: 0,
      width: 0,
      height: 100,
      x: 0,
      y: 300,
      toJSON: () => ({}),
    } as DOMRect);

    const fixture = await openDoc({
      markdown: MARKDOWN,
      progress: { paragraph_index: 0, read_status: 'reading' },
    });

    const last = fixture.nativeElement.querySelectorAll('.reader__block').length - 1;
    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toEqual({
      paragraph_index: last,
      pdf_page: 1,
      read_status: 'finished',
      view: 'reflow',
    });
    put.flush(null, { status: 204, statusText: 'No Content' });

    controller.verify();
  });

  it('a multi-block document that runs past the screen is not finished on open', async () => {
    const controller = TestBed.inject(HttpTestingController);
    await openDoc({
      markdown: MARKDOWN,
      progress: { paragraph_index: 0, read_status: 'reading' },
    });

    controller.expectNone(PUT_PROGRESS);
    controller.verify();
  });

  it('evaluates completion after render so a one block document becomes finished', async () => {
    const controller = TestBed.inject(HttpTestingController);
    await openDoc({
      markdown: SINGLE_BLOCK_MARKDOWN,
      progress: { paragraph_index: 0, read_status: 'reading' },
    });

    // The single block is the last one, so rendering it completes the document.
    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toEqual({
      paragraph_index: 0,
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
    // The speech status is the first request; flush it before the document itself.
    controller
      .expectOne({ method: 'GET', url: '/api/speech/status' })
      .flush({ available: false, voice: null });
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

  it("the reader's top bar has a Contents button that opens the contents sheet", async () => {
    const fixture = await openDoc({});
    const top = fixture.nativeElement.querySelector('header.reader__top');
    expect(top).not.toBeNull();
    const contentsBtn = top.querySelector('button.reader__contents') as HTMLButtonElement;
    expect(contentsBtn).not.toBeNull();
    expect(contentsBtn.textContent?.trim()).toBe('Contents');

    // The Contents button sits before the Aa button in the top bar.
    const buttons = els(top.querySelectorAll('button'));
    const contentsIndex = buttons.findIndex((b) => b.classList.contains('reader__contents'));
    const aaIndex = buttons.findIndex((b) => b.classList.contains('reader__aa'));
    expect(contentsIndex).toBeGreaterThanOrEqual(0);
    expect(contentsIndex).toBeLessThan(aaIndex);

    contentsBtn.click();
    fixture.detectChanges();

    const sheet = fixture.nativeElement.querySelector('section.contents-sheet');
    expect(sheet).not.toBeNull();
    expect(sheet.querySelector('h2.contents-sheet__heading')?.textContent?.trim()).toBe('Contents');

    TestBed.inject(HttpTestingController).verify();
  });

  it('the Aa button opens a bottom sheet with the settings, and Done closes it', async () => {
    const fixture = await openDoc({});
    const aaBtn = fixture.nativeElement.querySelector('button.reader__aa') as HTMLButtonElement;
    aaBtn.click();
    fixture.detectChanges();

    const sheet = fixture.nativeElement.querySelector('section.settings-sheet');
    expect(sheet).not.toBeNull();
    const sliders = fixture.nativeElement.querySelectorAll('input[type="range"]');
    expect(sliders).toHaveLength(5);

    const doneBtn = fixture.nativeElement.querySelector('button.settings-sheet__done') as HTMLButtonElement;
    doneBtn.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('section.settings-sheet')).toBeNull();

    TestBed.inject(HttpTestingController).verify();
  });

  it('opening the sheet moves focus to the first slider and Done returns it to the Aa button', async () => {
    const fixture = await openDoc({});
    const aaBtn = fixture.nativeElement.querySelector('button.reader__aa') as HTMLButtonElement;
    aaBtn.focus();
    aaBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('input[data-setting="textSize"]'),
    );

    const doneBtn = fixture.nativeElement.querySelector('button.settings-sheet__done') as HTMLButtonElement;
    doneBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(document.activeElement).toBe(aaBtn);

    TestBed.inject(HttpTestingController).verify();
  });

  it('moving a slider in the sheet changes the reader text at once without closing the sheet', async () => {
    const fixture = await openDoc({});
    const aaBtn = fixture.nativeElement.querySelector('button.reader__aa') as HTMLButtonElement;
    aaBtn.click();
    fixture.detectChanges();

    const sheet = fixture.nativeElement.querySelector('section.settings-sheet');
    expect(sheet).not.toBeNull();

    const slider = fixture.nativeElement.querySelector('input[data-setting="textSize"]') as HTMLInputElement;
    slider.value = '30';
    slider.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(document.documentElement.style.getPropertyValue('--text-size')).toBe('30px');
    expect(fixture.nativeElement.querySelector('section.settings-sheet')).not.toBeNull();

    TestBed.inject(HttpTestingController).verify();
  });

  it('choosing an entry closes the sheet, scrolls to its heading block and saves progress at that block', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });

    const controller = TestBed.inject(HttpTestingController);
    // Six blocks: h1(0), p(1), h2(2), p(3), p(4), h1(5). The 'sub' entry's heading block
    // is block 2, which is not the last block, so the save is 'reading'.
    const fixture = await openDoc({
      markdown: CHAPTERED_MARKDOWN,
      contents: [
        { title: 'One', level: 1, page: 1, heading: 0 },
        { title: 'sub', level: 2, page: 1, heading: 1 },
        { title: 'Two', level: 1, page: 2, heading: 2 },
      ],
    });

    const contentsBtn = fixture.nativeElement.querySelector('button.reader__contents') as HTMLButtonElement;
    contentsBtn.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('section.contents-sheet')).not.toBeNull();

    const sheet = fixture.nativeElement.querySelector('section.contents-sheet');
    const subBtn = els(sheet.querySelectorAll('button.contents-sheet__entry')).find(
      (b) => b.textContent?.trim() === 'sub',
    ) as HTMLButtonElement;
    expect(subBtn).toBeDefined();
    subBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();

    // The sheet is gone, block 2 scrolled into view and progress landed exactly there.
    expect(fixture.nativeElement.querySelector('section.contents-sheet')).toBeNull();
    expect(scrolled).toHaveLength(1);
    expect((scrolled[0] as HTMLElement).getAttribute('data-p')).toBe('2');

    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toEqual({
      paragraph_index: 2,
      pdf_page: 1,
      read_status: 'reading',
      view: 'reflow',
    });
    put.flush(null, { status: 204, statusText: 'No Content' });

    controller.verify();
  });

  it('the sheet lists only entries with a heading, in order, level 2 indented', async () => {
    const fixture = await openDoc({
      markdown: CHAPTERED_MARKDOWN,
      contents: [
        { title: 'Cover', level: 1, page: 1, heading: null },
        { title: 'One', level: 1, page: 2, heading: 0 },
        { title: 'sub', level: 2, page: 2, heading: 1 },
      ],
    });
    (fixture.nativeElement.querySelector('button.reader__contents') as HTMLButtonElement).click();
    fixture.detectChanges();

    const buttons = els(
      fixture.nativeElement.querySelectorAll('button.contents-sheet__entry'),
    ) as HTMLButtonElement[];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['One', 'sub']);
    expect(buttons[1].classList.contains('contents-sheet__entry--level-2')).toBe(true);

    TestBed.inject(HttpTestingController).verify();
  });

  it.each([
    ['Preface\n=======', 'a Setext heading'],
    ['#tag\n====', 'a Setext heading whose text starts with a hash'],
  ])('%j is not counted, as the contents endpoint does not count %s', async (setext) => {
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    const controller = TestBed.inject(HttpTestingController);
    // Blocks: the Setext heading (0), text (1), # Chapter (2), body (3). The endpoint's heading 0
    // is `# Chapter`, the first ATX heading.
    const fixture = await openDoc({
      markdown: `${setext}\n\ntext\n\n# Chapter\n\nbody\n`,
      contents: [{ title: 'Chapter', level: 1, page: 1, heading: 0 }],
    });
    (fixture.nativeElement.querySelector('button.reader__contents') as HTMLButtonElement).click();
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('button.contents-sheet__entry') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect((scrolled[0] as HTMLElement).getAttribute('data-p')).toBe('2');
    controller.expectOne(PUT_PROGRESS).flush(null, { status: 204, statusText: 'No Content' });
    controller.verify();
  });

  it('choosing an entry gives focus back to the Contents button', async () => {
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openDoc({
      markdown: CHAPTERED_MARKDOWN,
      contents: [{ title: 'Two', level: 1, page: 2, heading: 2 }],
    });
    const contentsBtn = fixture.nativeElement.querySelector(
      'button.reader__contents',
    ) as HTMLButtonElement;
    contentsBtn.click();
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('button.contents-sheet__entry') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(document.activeElement).toBe(contentsBtn);
    controller.expectOne(PUT_PROGRESS).flush(null, { status: 204, statusText: 'No Content' });
    controller.verify();
  });

  it('Done closes the sheet without moving', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });

    const controller = TestBed.inject(HttpTestingController);
    const fixture = await openDoc({});

    const contentsBtn = fixture.nativeElement.querySelector('button.reader__contents') as HTMLButtonElement;
    contentsBtn.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('section.contents-sheet')).not.toBeNull();

    const doneBtn = fixture.nativeElement.querySelector(
      'button.contents-sheet__done',
    ) as HTMLButtonElement;
    doneBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('section.contents-sheet')).toBeNull();
    expect(scrolled).toHaveLength(0);
    controller.expectNone(PUT_PROGRESS);

    controller.verify();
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

  it('the bottom bar shows Chapter N of M counted over the listed entries', async () => {
    // Six blocks, current index 3: all three entries have a heading block (0, 2 and 5),
    // so the current listed entry is 'sub' at block 2 — the second of three: Chapter 2 of 3.
    const fixture = await openDoc({
      markdown: CHAPTERED_MARKDOWN,
      progress: { paragraph_index: 3, read_status: 'reading' },
      contents: [
        { title: 'One', level: 1, page: 1, heading: 0 },
        { title: 'sub', level: 2, page: 1, heading: 1 },
        { title: 'Two', level: 1, page: 2, heading: 2 },
      ],
    });

    const bottom = fixture.nativeElement.querySelector('footer.reader__bottom');
    expect(bottom).not.toBeNull();
    expect(bottom.querySelector('span.reader__chapter')?.textContent?.trim()).toBe('Chapter 2 of 3');

    TestBed.inject(HttpTestingController).verify();
  });

  it('with no listed entries the bottom bar keeps the heading-based count', async () => {
    // No contents entries: the h1 chapters start at 0 and 5, so index 3 stays chapter 1 of 2.
    const fixture = await openDoc({
      markdown: CHAPTERED_MARKDOWN,
      progress: { paragraph_index: 3, read_status: 'reading' },
      contents: [],
    });

    const bottom = fixture.nativeElement.querySelector('footer.reader__bottom');
    expect(bottom).not.toBeNull();
    expect(bottom.querySelector('span.reader__chapter')?.textContent?.trim()).toBe('Chapter 1 of 2');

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

    // The one block document is complete after render, so it PUTs finished.
    const controller = TestBed.inject(HttpTestingController);
    const put = controller.expectOne(PUT_PROGRESS);
    expect(put.request.body).toMatchObject({ paragraph_index: 0, read_status: 'finished' });
    put.flush(null, { status: 204, statusText: 'No Content' });

    controller.verify();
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

  it('pressing Space on the page toggles the bars and cancels the browser page scroll', async () => {
    const fixture = await openDoc({ markdown: MARKDOWN });
    const page = fixture.nativeElement.querySelector('main.reader__page') as HTMLElement;

    const space = new KeyboardEvent('keydown', { key: ' ', cancelable: true });
    page.dispatchEvent(space);
    fixture.detectChanges();

    expect(space.defaultPrevented).toBe(true);
    expect(fixture.nativeElement.querySelector('header.reader__top')).toBeNull();

    TestBed.inject(HttpTestingController).verify();
  });

  it('renders images from the images endpoint', async () => {
    const fixture = await openDoc({ markdown: 'Intro text.\n\n![figure](images/fig.png)\n' });

    const img = fixture.nativeElement.querySelector('.reader__block img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.getAttribute('src')).toBe('/api/documents/d1/images/fig.png');

    TestBed.inject(HttpTestingController).verify();
  });

  it(
    "a PDF document's reader shows a PDF view link, and a markdown document has none",
    async () => {
      const pdfFixture = await openDoc({ doc: { kind: 'pdf' } });
      const link = pdfFixture.nativeElement.querySelector('a.reader__pdf') as HTMLAnchorElement;
      expect(link).not.toBeNull();
      expect(link.getAttribute('href')).toBe('/read/d1/pdf');

      const markdownFixture = await openDoc({ doc: { kind: 'markdown' } });
      expect(markdownFixture.nativeElement.querySelector('a.reader__pdf')).toBeNull();

      TestBed.inject(HttpTestingController).verify();
    },
  );

  describe('read-aloud', () => {
    const SPEECH_POST = { method: 'POST' as const, url: '/api/speech' };
    const AVAILABLE = { available: true, voice: 'af_sky' };

    // The browser Audio is replaced for every test: FakeAudio records its src, spies on
    // play/pause and captures the 'ended' listener the service registers, so a test ends a
    // sentence by calling the captured handler.
    class FakeAudio {
      static instances: FakeAudio[] = [];

      src: string;
      play = vi.fn(() => Promise.resolve());
      pause = vi.fn();
      ended: ((this: FakeAudio, event: Event) => void) | null = null;

      constructor(src: string) {
        this.src = src;
        FakeAudio.instances.push(this);
      }

      addEventListener(type: string, handler: (this: FakeAudio, event: Event) => void): void {
        if (type === 'ended') {
          this.ended = handler;
        }
      }
    }

    const savedCreate = URL.createObjectURL;
    const savedRevoke = URL.revokeObjectURL;
    let objectUrls: string[] = [];

    beforeEach(() => {
      FakeAudio.instances = [];
      objectUrls = [];
      // jsdom lacks both object-URL methods: assign them for the test, restore after.
      URL.createObjectURL = vi.fn(() => {
        const url = `blob:mock/${objectUrls.length + 1}`;
        objectUrls.push(url);
        return url;
      }) as unknown as typeof URL.createObjectURL;
      URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL;
      vi.stubGlobal('Audio', FakeAudio);
    });

    afterEach(() => {
      URL.createObjectURL = savedCreate;
      URL.revokeObjectURL = savedRevoke;
      vi.unstubAllGlobals();
    });

    function playButton(fixture: ComponentFixture<Reader>): HTMLButtonElement {
      const button = fixture.nativeElement.querySelector(
        'button.reader__speak',
      ) as HTMLButtonElement | null;
      expect(button).not.toBeNull();
      return button as HTMLButtonElement;
    }

    function end(audio: FakeAudio): void {
      audio.ended?.call(audio, new Event('ended'));
    }

    it('the reader shows no read-aloud control when speech status is unavailable', async () => {
      const fixture = await openDoc();

      expect(fixture.nativeElement.querySelector('button.reader__speak')).toBeNull();

      TestBed.inject(HttpTestingController).verify();
    });

    it('the reader shows a play control when speech status is available', async () => {
      const fixture = await openDoc({ speech: AVAILABLE });

      expect(playButton(fixture).textContent?.trim()).toBe('Play');

      TestBed.inject(HttpTestingController).verify();
    });

    it('pressing play reads from the current block, requesting its sentences in order and playing each when the one before it ends', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const controller = TestBed.inject(HttpTestingController);
      const fixture = await openDoc({
        speech: AVAILABLE,
        markdown: 'first block.\n\nsecond block.\n',
        progress: { paragraph_index: 0, read_status: 'reading' },
      });

      playButton(fixture).click();
      fixture.detectChanges();

      const first = controller.expectOne(SPEECH_POST);
      expect(first.request.body).toEqual({ text: 'first block.' });
      first.flush(new Blob(['first']));

      const firstAudio = FakeAudio.instances[0];
      expect(firstAudio.src).toBe(objectUrls[0]);
      expect(firstAudio.play).toHaveBeenCalledTimes(1);

      // The next block's sentence is requested; nothing plays until the first one ends.
      const second = controller.expectOne(SPEECH_POST);
      expect(second.request.body).toEqual({ text: 'second block.' });
      second.flush(new Blob(['second']));
      expect(FakeAudio.instances).toHaveLength(1);

      end(firstAudio);
      fixture.detectChanges();
      // The next sentence is in another block: it starts after the block gap.
      vi.advanceTimersByTime(BLOCK_GAP_MS);
      fixture.detectChanges();

      const secondAudio = FakeAudio.instances[1];
      expect(secondAudio.src).toBe(objectUrls[1]);
      expect(secondAudio.play).toHaveBeenCalledTimes(1);

      // Reading moved on to the next block, which is the document's last: progress follows it.
      const put = controller.expectOne(PUT_PROGRESS);
      expect(put.request.body).toEqual({
        paragraph_index: 1,
        pdf_page: 1,
        read_status: 'finished',
        view: 'reflow',
      });
      put.flush(null, { status: 204, statusText: 'No Content' });

      end(secondAudio);
      fixture.detectChanges();

      expect(playButton(fixture).textContent?.trim()).toBe('Play');
      controller.verify();
    });

    it("while a sentence plays, the next sentence's audio is already requested", async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const controller = TestBed.inject(HttpTestingController);
      const fixture = await openDoc({
        speech: AVAILABLE,
        markdown: 'First one. Second one.\n\nNext block.\n',
        progress: { paragraph_index: 0, read_status: 'reading' },
      });

      playButton(fixture).click();
      fixture.detectChanges();

      const first = controller.expectOne(SPEECH_POST);
      expect(first.request.body).toEqual({ text: 'First one.' });
      first.flush(new Blob(['first']));

      const firstAudio = FakeAudio.instances[0];
      expect(firstAudio.play).toHaveBeenCalledTimes(1);

      // While 'First one.' plays, the next sentence is already in flight and not yet playing.
      const pending = controller.match(SPEECH_POST);
      expect(pending).toHaveLength(1);
      expect(pending[0].request.body).toEqual({ text: 'Second one.' });
      expect(FakeAudio.instances).toHaveLength(1);

      pending[0].flush(new Blob(['second']));
      end(firstAudio);
      fixture.detectChanges();
      // 'Second one.' is in the same block as 'First one.': the shorter gap.
      vi.advanceTimersByTime(SENTENCE_GAP_MS);
      fixture.detectChanges();

      const secondAudio = FakeAudio.instances[1];
      expect(secondAudio.play).toHaveBeenCalledTimes(1);

      const next = controller.expectOne(SPEECH_POST);
      expect(next.request.body).toEqual({ text: 'Next block.' });
      next.flush(new Blob(['third']));

      end(secondAudio);
      fixture.detectChanges();
      // 'Next block.' is in another block: the longer gap.
      vi.advanceTimersByTime(BLOCK_GAP_MS);
      fixture.detectChanges();

      const thirdAudio = FakeAudio.instances[2];
      expect(thirdAudio.play).toHaveBeenCalledTimes(1);

      // The next block is the last one: reading has reached the end of the document.
      const put = controller.expectOne(PUT_PROGRESS);
      expect(put.request.body).toEqual({
        paragraph_index: 1,
        pdf_page: 1,
        read_status: 'finished',
        view: 'reflow',
      });
      put.flush(null, { status: 204, statusText: 'No Content' });

      end(thirdAudio);
      fixture.detectChanges();

      controller.verify();
    });

    it('the block being read carries a speaking modifier class and is scrolled into view, and reading progress moves with it', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const scrolled: Element[] = [];
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
        scrolled.push(this);
      });
      const controller = TestBed.inject(HttpTestingController);
      const fixture = await openDoc({
        speech: AVAILABLE,
        markdown: 'first block.\n\nsecond block.\n\nthird block.\n',
        progress: { paragraph_index: 0, read_status: 'reading' },
      });

      playButton(fixture).click();
      fixture.detectChanges();
      const first = controller.expectOne(SPEECH_POST);
      first.flush(new Blob(['first']));
      const firstAudio = FakeAudio.instances[0];
      const second = controller.expectOne(SPEECH_POST);
      second.flush(new Blob(['second']));

      // Starting on the block already being read saves nothing.
      controller.expectNone(PUT_PROGRESS);

      end(firstAudio);
      fixture.detectChanges();
      // Reading moves on once the gap to the next block has passed.
      vi.advanceTimersByTime(BLOCK_GAP_MS);
      await fixture.whenStable();
      fixture.detectChanges();

      const blocks = els(fixture.nativeElement.querySelectorAll('.reader__block')) as HTMLElement[];
      expect(blocks[0].classList.contains('reader__block--speaking')).toBe(false);
      expect(blocks[1].classList.contains('reader__block--speaking')).toBe(true);
      expect(scrolled.map((element) => element.getAttribute('data-p'))).toEqual(['1']);

      const put = controller.expectOne(PUT_PROGRESS);
      expect(put.request.body).toEqual({
        paragraph_index: 1,
        pdf_page: 1,
        read_status: 'reading',
        view: 'reflow',
      });
      put.flush(null, { status: 204, statusText: 'No Content' });

      // The next block's audio was prefetched when block 1 started playing.
      const third = controller.expectOne(SPEECH_POST);
      expect(third.request.body).toEqual({ text: 'third block.' });
      third.flush(new Blob(['third']));

      end(FakeAudio.instances[1]);
      fixture.detectChanges();
      vi.advanceTimersByTime(BLOCK_GAP_MS);
      fixture.detectChanges();

      // Block 2 is the last one: reading has reached the end of the document.
      const lastPut = controller.expectOne(PUT_PROGRESS);
      expect(lastPut.request.body).toEqual({
        paragraph_index: 2,
        pdf_page: 1,
        read_status: 'finished',
        view: 'reflow',
      });
      lastPut.flush(null, { status: 204, statusText: 'No Content' });

      end(FakeAudio.instances[2]);
      fixture.detectChanges();
      controller.verify();
    });

    it('at the end of a block, reading continues with the next paragraph or heading block, skipping images, code and tables', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const controller = TestBed.inject(HttpTestingController);
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
      // Blocks: h1(0), para(1), image(2), code(3), table(4), para(5).
      const markdown =
        '# Title\n\npara one.\n\n![figure](images/fig.png)\n\n```\ncode line\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nlast para.\n';
      const fixture = await openDoc({
        speech: AVAILABLE,
        markdown,
        progress: { paragraph_index: 1, read_status: 'reading' },
      });
      expect(fixture.nativeElement.querySelectorAll('.reader__block')).toHaveLength(6);

      playButton(fixture).click();
      fixture.detectChanges();
      const first = controller.expectOne(SPEECH_POST);
      expect(first.request.body).toEqual({ text: 'para one.' });
      first.flush(new Blob(['first']));

      // The image, the code block and the table are skipped: the next request is the next
      // paragraph after them.
      const next = controller.expectOne(SPEECH_POST);
      expect(next.request.body).toEqual({ text: 'last para.' });
      next.flush(new Blob(['second']));

      end(FakeAudio.instances[0]);
      fixture.detectChanges();
      // The next paragraph is in another block: the longer gap.
      vi.advanceTimersByTime(BLOCK_GAP_MS);
      await fixture.whenStable();
      fixture.detectChanges();

      const blocks = els(fixture.nativeElement.querySelectorAll('.reader__block')) as HTMLElement[];
      expect(blocks[5].classList.contains('reader__block--speaking')).toBe(true);
      for (const skipped of [2, 3, 4]) {
        expect(blocks[skipped].classList.contains('reader__block--speaking')).toBe(false);
      }
      expect(controller.match(SPEECH_POST)).toHaveLength(0);

      const put = controller.expectOne(PUT_PROGRESS);
      expect(put.request.body).toEqual({
        paragraph_index: 5,
        pdf_page: 1,
        read_status: 'finished',
        view: 'reflow',
      });
      put.flush(null, { status: 204, statusText: 'No Content' });

      end(FakeAudio.instances[1]);
      fixture.detectChanges();
      controller.verify();
    });

    it('sends capitals in lowercase and a chapter number with its title, and leaves the page as it was', async () => {
      const controller = TestBed.inject(HttpTestingController);
      const fixture = await openDoc({
        speech: AVAILABLE,
        markdown: '## 2. How Habits Work\n\nWHY IS IT so easy?\n',
        progress: { paragraph_index: 0, read_status: 'reading' },
      });

      playButton(fixture).click();
      fixture.detectChanges();

      const heading = controller.expectOne(SPEECH_POST);
      expect(heading.request.body).toEqual({ text: '2. How Habits Work' });
      heading.flush(new Blob(['heading']));
      const opening = controller.expectOne(SPEECH_POST);
      expect(opening.request.body).toEqual({ text: 'why is it so easy?' });
      opening.flush(new Blob(['opening']));
      expect(fixture.nativeElement.textContent).toContain('WHY IS IT so easy?');
      controller.verify();
    });

    it('reads a list between two paragraphs, item by item, with the whole list block speaking', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const controller = TestBed.inject(HttpTestingController);
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
      // Blocks: para(0), list(1), para(2).
      const fixture = await openDoc({
        speech: AVAILABLE,
        markdown: 'para before.\n\n- item one\n- item two\n\npara after.\n',
        progress: { paragraph_index: 0, read_status: 'reading' },
      });

      playButton(fixture).click();
      fixture.detectChanges();
      const first = controller.expectOne(SPEECH_POST);
      expect(first.request.body).toEqual({ text: 'para before.' });
      first.flush(new Blob(['first']));
      // The list's first item is prefetched while the paragraph plays.
      const firstItem = controller.expectOne(SPEECH_POST);
      expect(firstItem.request.body).toEqual({ text: 'item one' });
      firstItem.flush(new Blob(['item one']));

      end(FakeAudio.instances[0]);
      fixture.detectChanges();
      // The list is in another block: reading moves on after the longer gap.
      vi.advanceTimersByTime(BLOCK_GAP_MS);
      await fixture.whenStable();
      fixture.detectChanges();

      const blocks = els(fixture.nativeElement.querySelectorAll('.reader__block')) as HTMLElement[];
      expect(blocks[1].classList.contains('reader__block--speaking')).toBe(true);
      const entered = controller.expectOne(PUT_PROGRESS);
      expect(entered.request.body).toEqual({
        paragraph_index: 1,
        pdf_page: 1,
        read_status: 'reading',
        view: 'reflow',
      });
      entered.flush(null, { status: 204, statusText: 'No Content' });

      // The list's second item is prefetched while its first item plays.
      const secondItem = controller.expectOne(SPEECH_POST);
      expect(secondItem.request.body).toEqual({ text: 'item two' });
      secondItem.flush(new Blob(['item two']));

      end(FakeAudio.instances[1]);
      fixture.detectChanges();
      vi.advanceTimersByTime(SENTENCE_GAP_MS);
      await fixture.whenStable();
      fixture.detectChanges();

      // Still the same block: the list keeps the speaking class and saves nothing again.
      expect(blocks[1].classList.contains('reader__block--speaking')).toBe(true);
      controller.expectNone(PUT_PROGRESS);
      // The paragraph after the list is prefetched while the last item plays.
      const after = controller.expectOne(SPEECH_POST);
      expect(after.request.body).toEqual({ text: 'para after.' });
      after.flush(new Blob(['para after']));

      end(FakeAudio.instances[2]);
      fixture.detectChanges();
      vi.advanceTimersByTime(BLOCK_GAP_MS);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(blocks[2].classList.contains('reader__block--speaking')).toBe(true);
      const finished = controller.expectOne(PUT_PROGRESS);
      expect(finished.request.body).toEqual({
        paragraph_index: 2,
        pdf_page: 1,
        read_status: 'finished',
        view: 'reflow',
      });
      finished.flush(null, { status: 204, statusText: 'No Content' });

      end(FakeAudio.instances[3]);
      fixture.detectChanges();
      controller.verify();
    });

    it('pressing pause stops the audio, pressing play resumes from the same sentence, and leaving the reader stops it', async () => {
      const controller = TestBed.inject(HttpTestingController);
      const fixture = await openDoc({
        speech: AVAILABLE,
        markdown: 'first block.\n\nsecond block.\n',
        progress: { paragraph_index: 0, read_status: 'reading' },
      });

      playButton(fixture).click();
      fixture.detectChanges();
      const first = controller.expectOne(SPEECH_POST);
      first.flush(new Blob(['first']));
      const audio = FakeAudio.instances[0];
      // The prefetched next sentence arrives before the pause, so nothing is left pending.
      controller.expectOne(SPEECH_POST).flush(new Blob(['second']));
      expect(audio.play).toHaveBeenCalledTimes(1);

      // Pause: the audio stops, the control offers Play, and nothing is requested.
      playButton(fixture).click();
      fixture.detectChanges();
      expect(audio.pause).toHaveBeenCalledTimes(1);
      expect(playButton(fixture).textContent?.trim()).toBe('Play');
      controller.expectNone(SPEECH_POST);

      // Play again resumes the same sentence, without requesting it again.
      playButton(fixture).click();
      fixture.detectChanges();
      expect(audio.play).toHaveBeenCalledTimes(2);
      expect(playButton(fixture).textContent?.trim()).toBe('Pause');
      controller.expectNone(SPEECH_POST);

      // Leaving the reader stops playback and releases the audio.
      fixture.destroy();
      expect(audio.pause).toHaveBeenCalledTimes(2);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith(audio.src);
      controller.verify();
    });
  });
});