import {
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { ContentsEntry, Document, DocumentsService, Progress } from '../documents';
import { SettingsStore } from '../settings';
import { ContentsSheet } from '../contents-sheet/contents-sheet';
import { SettingsSheet } from '../settings-sheet/settings-sheet';

// Pages kept drawn around the current one on each side; distant canvases are released.
const NEARBY = 1;

/** The PDF view: draws the source PDF's pages with PDF.js and saves the visible page. */
@Component({
  selector: 'app-pdf',
  standalone: true,
  imports: [RouterLink, ContentsSheet, SettingsSheet],
  templateUrl: './pdf.html',
})
export class PdfView implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);
  private readonly settings = inject(SettingsStore);
  private readonly documents = inject(DocumentsService);

  readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  readonly aaButton = viewChild<ElementRef<HTMLButtonElement>>('aaButton');
  readonly contentsButton = viewChild<ElementRef<HTMLButtonElement>>('contentsButton');
  readonly barsHidden = signal(false);
  readonly sheetOpen = signal(false);
  readonly contentsOpen = signal(false);
  readonly contents = signal<ContentsEntry[]>([]);
  readonly title = computed(() => this.doc()?.title ?? '');
  readonly conversionFailed = computed(() => this.doc()?.status === 'failed');
  readonly percent = computed(() => {
    const total = this.pages().length;
    if (total <= 1) {
      return 100;
    }
    return Math.round((100 * (this.currentPage() - 1)) / (total - 1));
  });
  /** Entries that name a page, in the order the endpoint returned them (#48). */
  readonly listedEntries = computed(() => this.contents().filter((entry) => entry.page !== null));
  /** Position of the last listed entry at or before the current page; -1 before the first. */
  readonly currentEntry = computed(() => {
    const page = this.currentPage();
    let current = -1;
    this.listedEntries().forEach((entry, position) => {
      if (entry.page !== null && entry.page <= page) {
        current = position;
      }
    });
    return current;
  });

  readonly doc = signal<Document | null>(null);
  readonly pages = signal<number[]>([]);
  readonly currentPage = signal(1);
  readonly pageSize = signal<{ width: number; height: number } | null>(null);
  readonly pageAspect = computed(() => {
    const size = this.pageSize();
    return size === null ? null : `${size.width} / ${size.height}`;
  });

  private pdf: PDFDocumentProxy | null = null;
  private loadingTask: PDFDocumentLoadingTask | null = null;
  private destroyed = false;
  private restored = false;
  private paragraphIndex = 0;
  private readStatus: Document['read_status'] = 'unread';
  // A page's entry is replaced whenever it is released, so a render that outlives its
  // entry knows to stop; its task is cancelled so PDF.js frees the canvas for the next.
  private readonly rendered = new Map<number, { task: RenderTask | null }>();
  private saveInFlight = false;
  private pendingPage: number | null = null;
  private windowWidth = window.innerWidth;
  private resizeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // A column-width change resizes .pdf__page through --column-width, but a canvas is
    // sized once when it renders, so the old bitmap would stretch; release and redraw
    // the visible window at the new size instead.
    effect(() => {
      this.settings.columnWidth();
      // Only the width is a dependency: the redraw reads the page and the bars too.
      untracked(() => this.redrawVisiblePages());
    });
  }

  ngOnInit(): void {
    window.addEventListener('scroll', this.onScroll);
    window.addEventListener('resize', this.onResize);
    this.http.get<Document>(`/api/documents/${this.id}`).subscribe({
      next: (doc) => {
        if (this.destroyed) {
          return;
        }
        if (doc.kind !== 'pdf' || doc.status === 'queued' || doc.status === 'converting') {
          this.router.navigate(['/']);
          return;
        }
        this.doc.set(doc);
        this.http.get<Progress>(`/api/documents/${this.id}/progress`).subscribe((progress) => {
          if (this.destroyed) {
            return;
          }
          this.paragraphIndex = progress.paragraph_index;
          this.readStatus = progress.read_status;
          this.currentPage.set(Math.max(1, progress.pdf_page));
          this.documents.contents(this.id).subscribe({
            next: (entries) => {
              if (!this.destroyed) {
                this.contents.set(entries);
              }
            },
            error: () => undefined,
          });
          this.load();
        });
      },
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    window.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('resize', this.onResize);
    clearTimeout(this.resizeTimer);
    this.flushSave();
    void this.loadingTask?.destroy();
    this.loadingTask = null;
    this.pdf = null;
  }

  // The page width is a share of the window's, so a wider window or a rotated iPad
  // stretches the canvases too: redraw once the resize settles. A height-only resize,
  // such as Safari's toolbar hiding, leaves the width alone and is skipped.
  onResize = (): void => {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      if (window.innerWidth === this.windowWidth) {
        return;
      }
      this.windowWidth = window.innerWidth;
      // Before the first restore the opening render already uses the current width.
      if (this.restored) {
        this.redrawVisiblePages();
      }
    }, 150);
  };

  onScroll = (): void => {
    if (!this.restored) {
      return;
    }
    const pages = Array.from(
      this.host.nativeElement.querySelectorAll('.pdf__page'),
    ) as HTMLElement[];
    if (pages.length === 0) {
      return;
    }
    const scrollHeight = document.documentElement.scrollHeight;
    const atEnd =
      scrollHeight > window.innerHeight &&
      window.scrollY + window.innerHeight >= scrollHeight - 2;
    const cutoff = this.barsHidden() ? 0 : 64;
    const first = pages.find((page) => page.getBoundingClientRect().bottom > cutoff);
    const current = this.currentPage();
    const last = pages[pages.length - 1];
    const page = atEnd
      ? Number(last.getAttribute('data-page'))
      : first
        ? Number(first.getAttribute('data-page'))
        : current;
    if (page !== current) {
      this.currentPage.set(page);
      this.updateWindow(page);
      this.queueSave(page);
    }
  };

  private load(): void {
    GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', document.baseURI).href;
    const task = getDocument({ url: `/api/documents/${this.id}/source` });
    this.loadingTask = task;
    task.promise
      .then(async (pdf) => {
        if (this.destroyed) {
          return;
        }
        this.pdf = pdf;
        // Measure page 1 before restoring: the placeholder aspect ratio and the scroll
        // restore both need real page metrics, and scrolls stay ignored until then.
        const first = await pdf.getPage(1);
        if (this.destroyed) {
          return;
        }
        const viewport = first.getViewport({ scale: 1 });
        this.pageSize.set({ width: viewport.width, height: viewport.height });
        this.pages.set(Array.from({ length: pdf.numPages }, (_, i) => i + 1));
        const saved = Math.min(this.currentPage(), pdf.numPages);
        this.currentPage.set(saved);
        afterNextRender(() => {
          if (this.destroyed) {
            return;
          }
          this.scrollTo(saved);
          this.updateWindow(saved);
          this.restored = true;
        }, { injector: this.injector });
      })
      .catch(() => {
        if (!this.destroyed) {
          this.router.navigate(['/']);
        }
      });
  }

  private updateWindow(page: number): void {
    if (this.destroyed) {
      return;
    }
    const pdf = this.pdf;
    if (pdf === null) {
      return;
    }
    // The pages around the current one, plus every page on screen: a narrow column can
    // fit more pages in the window than the current one and its neighbours.
    const centres = [page, ...this.pagesOnScreen()];
    const wanted = new Set<number>();
    for (const centre of centres) {
      for (const n of [centre - NEARBY, centre, centre + NEARBY]) {
        if (n >= 1 && n <= pdf.numPages) {
          wanted.add(n);
        }
      }
    }
    for (const n of Array.from(this.rendered.keys())) {
      if (!wanted.has(n)) {
        this.releasePage(n);
      }
    }
    for (const n of wanted) {
      if (!this.rendered.has(n)) {
        void this.renderPage(n);
      }
    }
  }

  private redrawVisiblePages(): void {
    const pdf = this.pdf;
    if (this.destroyed || pdf === null) {
      return;
    }
    // New page heights move a different page under the top bar without a scroll event.
    this.onScroll();
    for (const n of Array.from(this.rendered.keys())) {
      this.releasePage(n);
    }
    this.updateWindow(this.currentPage());
  }

  private pagesOnScreen(): number[] {
    const pages = Array.from(
      this.host.nativeElement.querySelectorAll('.pdf__page'),
    ) as HTMLElement[];
    // A page wholly behind the top bar is not on screen, as in onScroll.
    const cutoff = this.barsHidden() ? 0 : 64;
    return pages
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.height > 0 && rect.bottom > cutoff && rect.top < window.innerHeight;
      })
      .map((element) => Number(element.getAttribute('data-page')));
  }

  private async renderPage(pageNumber: number): Promise<void> {
    if (this.destroyed || this.pdf === null || this.rendered.has(pageNumber)) {
      return;
    }
    const pdf = this.pdf;
    const entry: { task: RenderTask | null } = { task: null };
    this.rendered.set(pageNumber, entry);
    try {
      const page = await pdf.getPage(pageNumber);
      if (this.destroyed || this.rendered.get(pageNumber) !== entry) {
        return;
      }
      const base = page.getViewport({ scale: 1 });
      const canvas = this.canvasFor(pageNumber);
      if (canvas === null) {
        // No placeholder yet: forget the page so the next window update draws it.
        this.rendered.delete(pageNumber);
        return;
      }
      const element = canvas.closest('.pdf__page') as HTMLElement | null;
      const displayWidth = element?.clientWidth || base.width;
      const scale = (displayWidth * (window.devicePixelRatio || 1)) / base.width;
      const viewport = page.getViewport({ scale });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      entry.task = page.render({ canvas, viewport });
      await entry.task.promise;
    } catch {
      if (this.rendered.get(pageNumber) === entry) {
        this.rendered.delete(pageNumber);
      }
    }
  }

  private releasePage(pageNumber: number): void {
    this.rendered.get(pageNumber)?.task?.cancel();
    const canvas = this.canvasFor(pageNumber);
    if (canvas !== null) {
      canvas.width = 0;
      canvas.height = 0;
    }
    this.rendered.delete(pageNumber);
  }

  private canvasFor(pageNumber: number): HTMLCanvasElement | null {
    const element = this.host.nativeElement.querySelector(`[data-page="${pageNumber}"]`);
    return element?.querySelector('canvas.pdf__canvas') ?? null;
  }

  private scrollTo(page: number): void {
    const target = this.host.nativeElement.querySelector(`[data-page="${page}"]`);
    target?.scrollIntoView({ block: 'start' });
  }

  private queueSave(page: number): void {
    if (this.destroyed) {
      return;
    }
    this.pendingPage = page;
    if (!this.saveInFlight) this.flushSave();
  }

  private flushSave(): void {
    if (this.pendingPage === null || this.saveInFlight) return;
    const page = this.pendingPage;
    this.pendingPage = null;
    this.saveInFlight = true;
    this.http
      .put(`/api/documents/${this.id}/progress`, {
        paragraph_index: this.paragraphIndex,
        pdf_page: page,
        read_status: this.readStatus,
        view: 'pdf',
      })
      .subscribe({ error: () => undefined })
      .add(() => {
        this.saveInFlight = false;
        this.flushSave();
      });
  }

  toggleBars(): void {
    // The sheet keeps the bars shown (docs/design.md, Reader): a tap above the
    // open sheet must not hide them.
    if (this.sheetOpen() || this.contentsOpen()) {
      return;
    }
    this.barsHidden.update((hidden) => !hidden);
  }

  onSpace(event: Event): void {
    event.preventDefault();
    this.toggleBars();
  }

  openSheet(): void {
    this.contentsOpen.set(false);
    this.sheetOpen.set(true);
  }

  closeSheet(): void {
    this.sheetOpen.set(false);
    afterNextRender(() => this.aaButton()?.nativeElement.focus(), { injector: this.injector });
  }

  openContents(): void {
    this.sheetOpen.set(false);
    this.contentsOpen.set(true);
  }

  closeContents(): void {
    this.contentsOpen.set(false);
    afterNextRender(() => this.contentsButton()?.nativeElement.focus(), { injector: this.injector });
  }

  /** Jump to the chosen entry's page and save progress there. */
  chooseEntry(entry: ContentsEntry): void {
    const page = this.listedEntries().find((item) => item === entry)?.page ?? null;
    this.closeContents();
    if (page === null) {
      return;
    }
    this.currentPage.set(page);
    // Scroll first: updateWindow measures the pages on screen, and the destination
    // viewport is the one that must be drawn.
    this.scrollTo(page);
    this.updateWindow(page);
    this.queueSave(page);
  }
}
