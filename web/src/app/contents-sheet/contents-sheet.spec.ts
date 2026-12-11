import { TestBed } from '@angular/core/testing';

import { ContentsEntry } from '../documents';
import { ContentsSheet } from './contents-sheet';

function entry(partial: Partial<ContentsEntry> = {}): ContentsEntry {
  return { title: 'One', level: 1, page: null, heading: null, ...partial };
}

describe('ContentsSheet', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [ContentsSheet] });
  });

  function createSheet(entries: ContentsEntry[], current: number) {
    const fixture = TestBed.createComponent(ContentsSheet);
    fixture.componentRef.setInput('entries', entries);
    fixture.componentRef.setInput('current', current);
    fixture.detectChanges();
    return fixture;
  }

  it('the sheet lists the entries it is given, in order, level 2 indented', () => {
    // The sheet lists what the view passes: the PDF view (#48) lists bookmarks with no heading.
    const fixture = createSheet(
      [entry({ title: 'One', heading: 0 }), entry({ title: 'sub', level: 2, heading: null, page: 3 })],
      -1,
    );
    const el = fixture.nativeElement as HTMLElement;

    const sheet = el.querySelector('section.contents-sheet');
    expect(sheet).not.toBeNull();
    expect(sheet!.getAttribute('role')).toBe('dialog');
    expect(sheet!.getAttribute('aria-label')).toBe('Contents');
    expect(
      sheet!.querySelector('h2.contents-sheet__heading')?.textContent?.trim(),
    ).toBe('Contents');

    // Every entry given is listed, in input order.
    const buttons = Array.from(el.querySelectorAll('button.contents-sheet__entry'));
    expect(buttons).toHaveLength(2);
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['One', 'sub']);

    // The level 2 entry carries the indent class; the level 1 entry does not.
    expect(buttons[1].classList.contains('contents-sheet__entry--level-2')).toBe(true);
    expect(buttons[0].classList.contains('contents-sheet__entry--level-2')).toBe(false);

    expect(el.querySelector('button.contents-sheet__done')?.textContent?.trim()).toBe('Done');
  });

  it('the entry containing the current block is marked current with aria-current="true"', () => {
    const fixture = createSheet(
      [
        entry({ title: 'One', heading: 0 }),
        entry({ title: 'sub', level: 2, heading: 1 }),
        entry({ title: 'Two', heading: 2 }),
      ],
      1,
    );
    const buttons = Array.from(
      fixture.nativeElement.querySelectorAll('button.contents-sheet__entry'),
    ) as HTMLButtonElement[];
    expect(buttons).toHaveLength(3);

    expect(buttons[1].getAttribute('aria-current')).toBe('true');
    expect(buttons[1].classList.contains('contents-sheet__entry--current')).toBe(true);

    for (const other of [buttons[0], buttons[2]]) {
      expect(other.hasAttribute('aria-current')).toBe(false);
      expect(other.classList.contains('contents-sheet__entry--current')).toBe(false);
    }
  });
});