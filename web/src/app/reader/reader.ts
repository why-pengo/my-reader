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
import { ContentsEntry, Document, DocumentsService, Progress } from '../documents';
import { RenderedBlock, renderDocument } from '../blocks';
import { ContentsSheet } from '../contents-sheet/contents-sheet';
import { SettingsSheet } from '../settings-sheet/settings-sheet';
import { SpeechService, SpeechStatus, Spoken } from '../speech';
import { sentences, spokenText } from '../sentences';

const SCROLL_SAVE_INTERVAL_MS = 3000;

type SaveStatus = 'reading' | 'finished';

/** The reading view: one block per `data-p` index, scroll position saved as progress. */
@Component({
  selector: 'app-reader',
  standalone: true,
  imports: [RouterLink, ContentsSheet, SettingsSheet],
  templateUrl: './reader.html',
})
export class Reader implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);
  private readonly documents = inject(DocumentsService);
  private readonly speech = inject(SpeechService);

  readonly aaButton = viewChild<ElementRef<HTMLButtonElement>>('aaButton');
  readonly contentsButton = viewChild<ElementRef<HTMLButtonElement>>('contentsButton');

  readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  readonly document = signal<Document | null>(null);
  readonly blocks = signal<RenderedBlock[]>([]);
  readonly chapterStarts = signal<number[]>([]);
  readonly currentIndex = signal(0);
  readonly barsHidden = signal(false);
  readonly sheetOpen = signal(false);
  readonly contentsOpen = signal(false);
  readonly headingBlocks = signal<number[]>([]);
  readonly contents = signal<ContentsEntry[]>([]);
  readonly speechStatus = signal<SpeechStatus | null>(null);

  readonly speechAvailable = computed(() => this.speechStatus()?.available === true);

  readonly spokenBlock = computed(() => this.speech.spoken()?.block ?? null);

  /** Follow the spoken block: scroll to it and save progress as reading moves on (#61). */
  readonly followSpoken = effect(() => {
    const spoken = this.speech.spoken();
    if (spoken === null) {
      return;
    }
    if (spoken.block !== this.currentIndex()) {
      untracked(() => {
        this.currentIndex.set(spoken.block);
        this.scrollTo(spoken.block);
        const block = spoken.block;
        this.commitSave(
          block,
          block === this.blocks().length - 1 ? 'finished' : 'reading',
        );
      });
    }
  });

  /** Entries with a heading, each with the block its heading renders as (#47). */
  readonly listed = computed(() => {
    const blocks = this.headingBlocks();
    return this.contents().flatMap((entry) => {
      const block = entry.heading === null ? undefined : blocks[entry.heading];
      return block === undefined ? [] : [{ entry, block }];
    });
  });

  readonly listedEntries = computed(() => this.listed().map(({ entry }) => entry));

  /** Position of the last listed entry at or before the current block; -1 before the first. */
  readonly currentEntry = computed(() => {
    const index = this.currentIndex();
    let current = -1;
    this.listed().forEach(({ block }, position) => {
      if (block <= index) current = position;
    });
    return current;
  });

  readonly title = computed(() => this.document()?.title ?? '');
  readonly kind = computed(() => this.document()?.kind ?? '');

  readonly percent = computed(() => {
    const total = this.blocks().length;
    if (total <= 1) {
      return 100;
    }
    return Math.round((100 * this.currentIndex()) / (total - 1));
  });

  readonly chapter = computed(() => {
    const listed = this.listed();
    if (listed.length > 0) {
      return { number: Math.max(1, this.currentEntry() + 1), total: listed.length };
    }
    const starts = this.chapterStarts();
    if (starts.length === 0) {
      return { number: 1, total: 1 };
    }
    const index = this.currentIndex();
    const atOrBefore = starts.filter((start) => start <= index).length;
    return { number: Math.max(1, atOrBefore), total: Math.max(1, starts.length) };
  });

  private lastSave = -Infinity;
  private trailing: ReturnType<typeof setTimeout> | null = null;
  private pdfPage = 1;
  private lastSavedStatus: SaveStatus | null = null;
  private pendingIndex: number | null = null;
  private pendingStatus: SaveStatus | null = null;

  ngOnInit(): void {
    window.addEventListener('scroll', this.onScroll);
    this.speech
      .status()
      .subscribe({
        next: (status) => this.speechStatus.set(status),
        error: () => this.speechStatus.set(null),
      });
    this.http.get<Document>(`/api/documents/${this.id}`).subscribe({
      next: (doc) => {
        if (doc.status !== 'ready') {
          this.router.navigate(['/']);
          return;
        }
        this.document.set(doc);
        this.http.get<Progress>(`/api/documents/${this.id}/progress`).subscribe((progress) => {
          this.pdfPage = progress.pdf_page;
          this.lastSavedStatus = progress.read_status === 'unread' ? 'reading' : progress.read_status;
          if (progress.read_status === 'unread') {
            this.putProgress(progress.paragraph_index, 'reading');
          }
          this.http
            .get<string>(`/api/documents/${this.id}/markdown`, {
              responseType: 'text' as 'json',
            })
            .subscribe((markdown) => {
              const rendered = renderDocument(markdown, this.id);
              this.blocks.set(rendered.blocks);
              this.chapterStarts.set(rendered.chapterStarts);
              this.headingBlocks.set(rendered.headingBlocks);
              this.documents.contents(this.id).subscribe({
                next: (entries) => this.contents.set(entries),
                // No contents: the bottom bar keeps counting headings.
                error: () => this.contents.set([]),
              });
              const lastIndex = Math.max(0, rendered.blocks.length - 1);
              const savedIndex = Math.min(progress.paragraph_index, lastIndex);
              this.currentIndex.set(savedIndex);
              if (savedIndex > 0) {
                this.scrollTo(savedIndex);
              }
              if (
                rendered.blocks.length > 0 &&
                savedIndex === lastIndex &&
                progress.read_status !== 'finished'
              ) {
                this.commitSave(savedIndex, 'finished');
              } else if (rendered.blocks.length > 1 && progress.read_status !== 'finished') {
                this.finishIfLastBlockShown(lastIndex);
              }
            });
        });
      },
    });
  }

  ngOnDestroy(): void {
    this.speech.stop();
    window.removeEventListener('scroll', this.onScroll);
    if (this.trailing !== null) {
      clearTimeout(this.trailing);
      this.trailing = null;
    }
    if (this.pendingIndex !== null && this.pendingStatus !== null) {
      this.commitSave(this.pendingIndex, this.pendingStatus);
    }
  }

  onScroll = (): void => {
    const blocks = Array.from(
      this.host.nativeElement.querySelectorAll('.reader__block'),
    ) as HTMLElement[];
    if (blocks.length === 0) {
      return;
    }
    const lastIndex = blocks.length - 1;
    const atEnd = this.isAtEnd();
    const cutoff = this.barsHidden() ? 0 : 64;
    const first = blocks.find((block) => block.getBoundingClientRect().bottom > cutoff);
    const currentIndex = this.currentIndex();
    const index = atEnd ? lastIndex : first ? Number(first.getAttribute('data-p')) : currentIndex;
    const status: SaveStatus = atEnd || index === lastIndex ? 'finished' : 'reading';
    this.currentIndex.set(index);
    if (index !== currentIndex || status !== this.lastSavedStatus) {
      this.saveWithThrottle(index, status);
    }
  };

  private isAtEnd(): boolean {
    const scrollHeight = document.documentElement.scrollHeight;
    if (scrollHeight <= window.innerHeight) {
      return false;
    }
    return window.scrollY + window.innerHeight >= scrollHeight - 2;
  }

  /** A document that ends on screen never scrolls, so check once after the first render. */
  private finishIfLastBlockShown(lastIndex: number): void {
    afterNextRender(() => {
      const last = this.host.nativeElement.querySelector(
        `[data-p="${lastIndex}"]`,
      ) as HTMLElement | null;
      const bottom = last?.getBoundingClientRect().bottom ?? 0;
      if (bottom > 0 && bottom <= window.innerHeight) {
        this.currentIndex.set(lastIndex);
        this.commitSave(lastIndex, 'finished');
      }
    }, { injector: this.injector });
  }

  private scrollTo(index: number): void {
    afterNextRender(() => {
      const target = this.host.nativeElement.querySelector(
        `[data-p="${index}"]`,
      ) as HTMLElement | null;
      target?.scrollIntoView({ block: 'start' });
    }, { injector: this.injector });
  }

  private saveWithThrottle(index: number, status: SaveStatus): void {
    this.pendingIndex = index;
    this.pendingStatus = status;
    const now = Date.now();
    const remaining = SCROLL_SAVE_INTERVAL_MS - (now - this.lastSave);
    if (remaining <= 0) {
      this.commitSave(index, status);
      return;
    }
    if (this.trailing !== null) {
      clearTimeout(this.trailing);
    }
    this.trailing = setTimeout(() => {
      this.trailing = null;
      if (this.pendingIndex !== null && this.pendingStatus !== null) {
        this.commitSave(this.pendingIndex, this.pendingStatus);
      }
    }, remaining);
  }

  private commitSave(index: number, status: SaveStatus): void {
    this.lastSave = Date.now();
    this.pendingIndex = null;
    this.pendingStatus = null;
    this.lastSavedStatus = status;
    this.putProgress(index, status);
  }

  private putProgress(index: number, status: SaveStatus): void {
    this.http
      .put(`/api/documents/${this.id}/progress`, {
        paragraph_index: index,
        pdf_page: this.pdfPage,
        read_status: status,
        view: 'reflow',
      })
      .subscribe();
  }

  /** Space toggles the bars like a tap; without preventDefault it would also scroll a page. */
  onSpace(event: Event): void {
    event.preventDefault();
    this.toggleBars();
  }

  toggleBars(): void {
    // The sheet keeps the bars shown (docs/design.md, Reader): a tap above the
    // open sheet must not hide them.
    if (this.sheetOpen() || this.contentsOpen()) {
      return;
    }
    this.barsHidden.update((hidden) => !hidden);
  }

  /** Play, pause or resume the read-aloud queue (#61). */
  toggleSpeech(): void {
    if (this.speech.playing()) {
      this.speech.pause();
    } else if (this.speech.spoken() !== null) {
      this.speech.resume();
    } else {
      this.speech.play(this.speakQueue(this.currentIndex()));
    }
  }

  /** The speakable sentences of the blocks from `from` on, in reading order. */
  private speakQueue(from: number): Spoken[] {
    return this.blocks()
      .slice(Math.max(0, from))
      .flatMap((block) =>
        block.passages.flatMap((passage) =>
          sentences(passage).map((text) => ({ block: block.index, text: spokenText(text) })),
        ),
      );
  }

  openSheet(): void {
    this.contentsOpen.set(false);
    this.sheetOpen.set(true);
  }

  openContents(): void {
    this.sheetOpen.set(false);
    this.contentsOpen.set(true);
  }

  closeContents(): void {
    this.contentsOpen.set(false);
    afterNextRender(() => this.contentsButton()?.nativeElement.focus(), {
      injector: this.injector,
    });
  }

  /** Jump to the chosen entry's heading block and save progress there. */
  chooseEntry(entry: ContentsEntry): void {
    const block = this.listed().find((item) => item.entry === entry)?.block;
    this.closeContents();
    if (block === undefined) {
      return;
    }
    this.currentIndex.set(block);
    this.scrollTo(block);
    const lastIndex = this.blocks().length - 1;
    this.commitSave(block, block === lastIndex ? 'finished' : 'reading');
  }

  closeSheet(): void {
    this.sheetOpen.set(false);
    afterNextRender(() => this.aaButton()?.nativeElement.focus(), {
      injector: this.injector,
    });
  }
}