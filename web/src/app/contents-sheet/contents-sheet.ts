import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  output,
} from '@angular/core';

import type { ContentsEntry } from '../documents';

/**
 * The contents sheet (docs/design.md): a bottom sheet listing the chapters that start at a
 * heading. Shared by the text view and the PDF view (#48), so it only takes entries and the
 * current one and says which was chosen.
 */
@Component({
  selector: 'app-contents-sheet',
  standalone: true,
  imports: [],
  templateUrl: './contents-sheet.html',
})
export class ContentsSheet {
  private readonly host = inject(ElementRef<HTMLElement>);

  /** The entries; only those with a heading are listed. */
  readonly entries = input.required<ContentsEntry[]>();
  /** Position of the current entry among the listed ones, or -1 for none. */
  readonly current = input.required<number>();

  readonly choose = output<ContentsEntry>();
  readonly done = output<void>();

  readonly listed = computed(() => this.entries().filter((entry) => entry.heading !== null));

  constructor() {
    const injector = inject(Injector);
    afterNextRender(
      () => {
        const host = this.host.nativeElement as HTMLElement;
        const target =
          host.querySelector('.contents-sheet__entry--current') ??
          host.querySelector('.contents-sheet__entry') ??
          host.querySelector('.contents-sheet__done');
        (target as HTMLElement | null)?.focus();
      },
      { injector },
    );
  }
}
