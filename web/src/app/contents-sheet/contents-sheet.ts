import {
  afterNextRender,
  Component,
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

  /** The entries to list. Each view picks its own: the text view those with a heading. */
  readonly entries = input.required<ContentsEntry[]>();
  /** Position of the current entry in `entries`, or -1 for none. */
  readonly current = input.required<number>();

  readonly choose = output<ContentsEntry>();
  readonly done = output<void>();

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
