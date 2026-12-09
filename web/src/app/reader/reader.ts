import {
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  OnInit,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Document, Progress } from '../documents';
import { RenderedBlock, renderDocument } from '../blocks';

const SCROLL_SAVE_INTERVAL_MS = 3000;

/** The reading view: one block per `data-p` index, scroll position saved as progress. */
@Component({
  selector: 'app-reader',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './reader.html',
})
export class Reader implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);

  readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  readonly document = signal<Document | null>(null);
  readonly blocks = signal<RenderedBlock[]>([]);
  readonly chapterStarts = signal<number[]>([]);
  readonly currentIndex = signal(0);
  readonly barsHidden = signal(false);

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

  ngOnInit(): void {
    window.addEventListener('scroll', this.onScroll);
    this.http.get<Document>(`/api/documents/${this.id}`).subscribe({
      next: (doc) => {
        if (doc.status !== 'ready') {
          this.router.navigate(['/']);
          return;
        }
        this.document.set(doc);
        this.http.get<Progress>(`/api/documents/${this.id}/progress`).subscribe((progress) => {
          if (progress.read_status === 'unread') {
            this.sendSave(progress.paragraph_index, 'reading');
          }
          this.http
            .get<string>(`/api/documents/${this.id}/markdown`, {
              responseType: 'text' as 'json',
            })
            .subscribe((markdown) => {
              const rendered = renderDocument(markdown, this.id);
              this.blocks.set(rendered.blocks);
              this.chapterStarts.set(rendered.chapterStarts);
              const lastIndex = Math.max(0, rendered.blocks.length - 1);
              const savedIndex = Math.min(progress.paragraph_index, lastIndex);
              this.currentIndex.set(savedIndex);
              if (savedIndex > 0) {
                this.scrollTo(savedIndex);
              }
            });
        });
      },
    });
  }

  ngOnDestroy(): void {
    window.removeEventListener('scroll', this.onScroll);
    if (this.trailing !== null) {
      clearTimeout(this.trailing);
    }
  }

  onScroll = (): void => {
    const blocks = Array.from(
      this.host.nativeElement.querySelectorAll('.reader__block'),
    ) as HTMLElement[];
    const first = blocks.find((block) => block.getBoundingClientRect().bottom > 64);
    if (!first) {
      return;
    }
    const index = Number(first.getAttribute('data-p'));
    if (index === this.currentIndex()) {
      return;
    }
    this.currentIndex.set(index);
    this.saveWithThrottle(index);
  };

  private scrollTo(index: number): void {
    afterNextRender(() => {
      const target = this.host.nativeElement.querySelector(
        `[data-p="${index}"]`,
      ) as HTMLElement | null;
      target?.scrollIntoView({ block: 'start' });
    }, { injector: this.injector });
  }

  private saveWithThrottle(index: number): void {
    const now = Date.now();
    const remaining = SCROLL_SAVE_INTERVAL_MS - (now - this.lastSave);
    if (remaining <= 0) {
      this.lastSave = now;
      this.sendSave(index);
      return;
    }
    if (this.trailing !== null) {
      clearTimeout(this.trailing);
    }
    this.trailing = setTimeout(() => {
      this.trailing = null;
      this.lastSave = Date.now();
      this.sendSave(index);
    }, remaining);
  }

  private sendSave(index: number, readStatus?: 'reading'): void {
    const total = this.blocks().length;
    const status = readStatus ?? (index === total - 1 ? 'finished' : 'reading');
    this.http
      .put(`/api/documents/${this.id}/progress`, {
        paragraph_index: index,
        pdf_page: 1,
        read_status: status,
        view: 'reflow',
      })
      .subscribe();
  }

  toggleBars(): void {
    this.barsHidden.update((hidden) => !hidden);
  }
}