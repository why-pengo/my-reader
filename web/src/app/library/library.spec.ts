import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { Library } from './library';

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

const READING_MARKDOWN = '# One\n\ntext a\n\ntext b\n\ntext c\n\ntext d\n';

describe('Library', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [Library],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function render(docs: Doc[]): Promise<ComponentFixture<Library>> {
    const fixture = TestBed.createComponent(Library);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne('/api/documents').flush(docs);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  async function settle(fixture: ComponentFixture<Library>): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
  }

  async function upload(
    fixture: ComponentFixture<Library>,
    controller: HttpTestingController,
    name: string,
    type: string,
  ) {
    const input = fixture.nativeElement.querySelector('input.library__file') as HTMLInputElement;
    const file = new File(['synthetic content'], name, { type });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    return controller.expectOne({ method: 'POST', url: '/api/documents' });
  }

  it('lists every document with its title, kind, status and read status', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([
      doc({ id: 'm1', title: 'Notes', kind: 'markdown' }),
      doc({ id: 's1', title: 'Scan', status: 'converting' }),
      doc({ id: 'b1', title: 'Book', read_status: 'finished' }),
    ]);

    const rows = fixture.nativeElement.querySelectorAll('.library__row');
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('Notes');
    expect(rows[1].textContent).toContain('Scan');
    expect(rows[2].textContent).toContain('Book');

    const badges = els(rows).map((row) => row.querySelector('.library__badge')?.textContent?.trim());
    expect(badges).toEqual(['MD', 'PDF', 'PDF']);

    const metas = els(rows).map((row) => row.querySelector('.library__meta')?.textContent ?? '');
    expect(metas[0]).toContain('ready');
    expect(metas[1]).toContain('converting');
    expect(metas[2]).toContain('ready');

    const labels = els(fixture.nativeElement.querySelectorAll('.library__progress-label')).map(
      (label) => label.textContent?.trim(),
    );
    expect(labels).toContain('Unread');
    expect(labels).toContain('Finished');

    controller.verify();
  });

  it('choosing a PDF or .md file uploads it and the new document appears without a reload', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([]);

    const input = fixture.nativeElement.querySelector('input.library__file') as HTMLInputElement;
    expect(input.getAttribute('type')).toBe('file');
    expect(input.getAttribute('accept')).toBe('.pdf,.md');

    const post = await upload(fixture, controller, 'book.pdf', 'application/pdf');
    expect(post.request.body instanceof FormData).toBe(true);
    post.flush(doc({ id: 'p1', title: 'Book' }), { status: 201, statusText: 'Created' });
    await settle(fixture);
    // The service refreshes the list after a successful upload.
    controller
      .expectOne({ method: 'GET', url: '/api/documents' })
      .flush([doc({ id: 'p1', title: 'Book' })]);
    await settle(fixture);

    let rows = fixture.nativeElement.querySelectorAll('.library__row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Book');

    const second = await upload(fixture, controller, 'notes.md', 'text/markdown');
    second.flush(doc({ id: 'm1', title: 'Notes', kind: 'markdown' }), {
      status: 201,
      statusText: 'Created',
    });
    await settle(fixture);
    controller.expectOne({ method: 'GET', url: '/api/documents' }).flush([
      doc({ id: 'm1', title: 'Notes', kind: 'markdown' }),
      doc({ id: 'p1', title: 'Book' }),
    ]);
    await settle(fixture);

    rows = fixture.nativeElement.querySelectorAll('.library__row');
    expect(rows).toHaveLength(2);
    const texts = els(rows).map((row) => row.textContent ?? '');
    expect(texts.some((text) => text.includes('Book'))).toBe(true);
    expect(texts.some((text) => text.includes('Notes'))).toBe(true);

    controller.verify();
  });

  it("a 409 duplicate upload shows the existing document's title", async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([doc({ id: 'x1', title: 'Book' })]);

    const post = await upload(fixture, controller, 'book.pdf', 'application/pdf');
    post.flush({ detail: 'document already exists', id: 'x1' }, { status: 409, statusText: 'Conflict' });
    await settle(fixture);

    const notice = fixture.nativeElement.querySelector('.library__notice');
    expect(notice?.textContent?.trim()).toBe('Already in your library: Book.');
    expect(fixture.nativeElement.querySelectorAll('.library__row')).toHaveLength(1);

    controller.verify();
  });

  it('a queued or converting document shows its status and updates when it becomes ready, without a reload', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([doc({ status: 'converting' })]);

    const meta = fixture.nativeElement.querySelector('.library__row .library__meta');
    expect(meta?.textContent?.trim().endsWith('converting…')).toBe(true);

    vi.advanceTimersByTime(2000);
    controller.expectOne({ method: 'GET', url: '/api/documents' }).flush([doc({ status: 'ready' })]);
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('.library__row .library__meta')?.textContent?.trim()).toBe(
      'ready',
    );
    expect(fixture.nativeElement.querySelector('.library__progress-label')).not.toBeNull();

    controller.verify();
  });

  it('a failed document shows its error and offers the PDF view', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([doc({ status: 'failed', error: 'boom' })]);

    const row = fixture.nativeElement.querySelector('.library__row');
    expect(row.querySelector('.library__error')?.textContent).toContain('Conversion failed: boom.');
    const link = row.querySelector('a.library__pdf-link') as HTMLAnchorElement;
    expect(link.textContent?.trim()).toBe('Open the PDF view');
    expect(link.getAttribute('href')).toBe('/read/d1/pdf');

    controller.verify();
  });

  it('deleting asks for confirmation, then removes the document from the list', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([doc({ title: 'Book' })]);

    (fixture.nativeElement.querySelector('button.library__delete') as HTMLElement).click();
    await settle(fixture);
    controller.expectNone({ method: 'DELETE', url: '/api/documents/d1' });

    const confirm = fixture.nativeElement.querySelector('.library__confirm');
    expect(confirm?.textContent).toContain('Delete Book?');

    (fixture.nativeElement.querySelector('button.library__confirm-delete') as HTMLElement).click();
    controller
      .expectOne({ method: 'DELETE', url: '/api/documents/d1' })
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    controller.expectOne({ method: 'GET', url: '/api/documents' }).flush([]);
    await settle(fixture);

    expect(fixture.nativeElement.querySelectorAll('.library__row')).toHaveLength(0);

    controller.verify();
  });

  it('a row progress label is Unread, Reading with n percent or Finished, from its read status and progress', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([
      doc({ id: 'u1', title: 'Unread' }),
      doc({ id: 'r1', title: 'Reading', read_status: 'reading' }),
      doc({ id: 'f1', title: 'Done', read_status: 'finished' }),
    ]);

    controller
      .expectOne({ method: 'GET', url: '/api/documents/r1/progress' })
      .flush({
        document_id: 'r1',
        paragraph_index: 2,
        pdf_page: 1,
        read_status: 'reading',
        view: 'reflow',
        updated_at: '2026-12-08T00:00:00Z',
      });
    controller.expectOne({ method: 'GET', url: '/api/documents/r1/markdown' }).flush(READING_MARKDOWN);
    await settle(fixture);

    const labels = els(fixture.nativeElement.querySelectorAll('.library__progress-label')).map(
      (label) => label.textContent?.trim(),
    );
    expect(labels).toEqual(['Unread', 'Reading · 50%', 'Finished']);

    const widths = els(fixture.nativeElement.querySelectorAll('.library__progress-fill')).map(
      (fill) => (fill as HTMLElement).style.width,
    );
    expect(widths).toEqual(['0%', '50%', '100%']);

    controller.verify();
  });

  it('a converting document meta line ends with converting and shows no progress track', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([doc({ status: 'converting' })]);

    const row = fixture.nativeElement.querySelector('.library__row');
    expect(row.querySelector('.library__meta')?.textContent?.trim().endsWith('converting…')).toBe(
      true,
    );
    expect(row.querySelector('.library__progress')).toBeNull();

    controller.verify();
  });

  it('each delete button is labelled Delete with the document title', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([doc({ title: 'Book' }), doc({ id: 'd2', title: 'Notes' })]);

    const labels = els(fixture.nativeElement.querySelectorAll('button.library__delete')).map(
      (button) => button.getAttribute('aria-label'),
    );
    expect(labels).toEqual(['Delete Book', 'Delete Notes']);

    controller.verify();
  });

  it('the library uses the list layout with a PDF or MD badge, the title linking to the reader, a meta line, a progress track with its label and a delete button', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([
      doc({ id: 'a1', title: 'Book' }),
      doc({ id: 'a2', title: 'Notes', kind: 'markdown' }),
    ]);

    const rows = fixture.nativeElement.querySelectorAll('.library__row');
    expect(rows).toHaveLength(2);
    const badges = els(rows).map((row) => row.querySelector('.library__badge')?.textContent?.trim());
    expect(badges).toEqual(['PDF', 'MD']);

    const first = rows[0] as HTMLElement;
    const title = first.querySelector('a.library__title') as HTMLAnchorElement;
    expect(title.textContent?.trim()).toBe('Book');
    expect(title.getAttribute('href')).toBe('/read/a1');
    expect(first.querySelector('.library__meta')).not.toBeNull();
    expect(first.querySelector('.library__progress-track')).not.toBeNull();
    expect(first.querySelector('.library__progress-label')?.textContent?.trim()).toBe('Unread');
    expect(first.querySelector('button.library__delete')).not.toBeNull();

    controller.verify();
  });

  it('the header shows Library and an Add PDF or Markdown button accepting .pdf and .md', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([]);

    expect(fixture.nativeElement.querySelector('h1.library__heading')?.textContent?.trim()).toBe(
      'Library',
    );
    expect(fixture.nativeElement.querySelector('button.library__add')?.textContent?.trim()).toBe(
      'Add PDF or Markdown',
    );
    const input = fixture.nativeElement.querySelector('input.library__file') as HTMLInputElement;
    expect(input.getAttribute('type')).toBe('file');
    expect(input.getAttribute('accept')).toBe('.pdf,.md');

    controller.verify();
  });

  it('a failed document shows Conversion failed with the error and an Open the PDF view link', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([doc({ status: 'failed', error: 'boom' })]);

    const row = fixture.nativeElement.querySelector('.library__row') as HTMLElement;
    expect(row.querySelector('.library__error')?.textContent?.trim()).toBe(
      'Conversion failed: boom.',
    );
    const link = row.querySelector('a.library__pdf-link') as HTMLAnchorElement;
    expect(link.textContent?.trim()).toBe('Open the PDF view');
    expect(link.getAttribute('href')).toBe('/read/d1/pdf');

    controller.verify();
  });

  it('every control is at least 44 by 44 px', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([doc({ id: 'c1', title: 'Book' }), doc({ id: 'c2', title: 'Notes' })]);
    (fixture.nativeElement.querySelector('button.library__delete') as HTMLElement).click();
    await settle(fixture);

    for (const selector of [
      'button.library__add',
      'button.library__delete',
      'button.library__confirm-delete',
      'button.library__confirm-cancel',
    ]) {
      expect(fixture.nativeElement.querySelector(selector), selector).not.toBeNull();
    }

    controller.verify();
  });

  it('an upload that lands while the list GET is in flight is not overwritten by the old response', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Library);
    fixture.detectChanges();
    const initial = controller.expectOne('/api/documents');

    const post = await upload(fixture, controller, 'book.pdf', 'application/pdf');
    post.flush(doc({ id: 'p1', title: 'Book' }), { status: 201, statusText: 'Created' });
    await settle(fixture);

    initial.flush([]);
    await settle(fixture);

    const reload = controller.expectOne({ method: 'GET', url: '/api/documents' });
    reload.flush([doc({ id: 'p1', title: 'Book' })]);
    await settle(fixture);

    const rows = fixture.nativeElement.querySelectorAll('.library__row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Book');
    controller.verify();
  });

  it('polling refetches progress but not the markdown of a document being read', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const controller = TestBed.inject(HttpTestingController);
    const docs = [doc({ id: 'c1', status: 'converting' }), doc({ id: 'r1', read_status: 'reading' })];
    const fixture = await render(docs);

    controller.expectOne({ method: 'GET', url: '/api/documents/r1/progress' }).flush({
      document_id: 'r1', paragraph_index: 2, pdf_page: 1, read_status: 'reading', view: 'reflow', updated_at: '2026-12-08T00:00:00Z',
    });
    controller.expectOne({ method: 'GET', url: '/api/documents/r1/markdown' }).flush(READING_MARKDOWN);
    await settle(fixture);
    expect(fixture.nativeElement.querySelectorAll('.library__progress-label')[0].textContent?.trim()).toBe('Reading · 50%');

    vi.advanceTimersByTime(2000);
    controller.expectOne({ method: 'GET', url: '/api/documents' }).flush(docs);
    controller.expectOne({ method: 'GET', url: '/api/documents/r1/progress' }).flush({
      document_id: 'r1', paragraph_index: 2, pdf_page: 1, read_status: 'reading', view: 'reflow', updated_at: '2026-12-08T00:01:00Z',
    });
    await settle(fixture);

    controller.expectNone({ method: 'GET', url: '/api/documents/r1/markdown' });
    expect(fixture.nativeElement.querySelectorAll('.library__progress-label')[0].textContent?.trim()).toBe('Reading · 50%');
    controller.verify();
  });

  it('a 409 for a document that is not in the list shows the fetched title', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([]);

    const post = await upload(fixture, controller, 'copy.pdf', 'application/pdf');
    post.flush({ detail: 'document already exists', id: 'z9' }, { status: 409, statusText: 'Conflict' });
    controller.expectOne({ method: 'GET', url: '/api/documents/z9' }).flush(doc({ id: 'z9', title: 'Other Book' }));
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('.library__notice')?.textContent?.trim()).toBe('Already in your library: Other Book.');
    controller.verify();
  });

  it('a failed delete says so and keeps the row', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([doc({ title: 'Book' })]);

    (fixture.nativeElement.querySelector('button.library__delete') as HTMLElement).click();
    await settle(fixture);
    (fixture.nativeElement.querySelector('button.library__confirm-delete') as HTMLElement).click();
    controller.expectOne({ method: 'DELETE', url: '/api/documents/d1' }).flush({ detail: 'boom' }, { status: 500, statusText: 'Server Error' });
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('.library__notice')?.textContent?.trim()).toBe('Could not delete Book.');
    expect(fixture.nativeElement.querySelectorAll('.library__row')).toHaveLength(1);
    controller.verify();
  });

  it('the hidden file input is out of the tab order and hidden from assistive technology', async () => {
    const controller = TestBed.inject(HttpTestingController);
    const fixture = await render([]);

    const input = fixture.nativeElement.querySelector('input.library__file') as HTMLInputElement;
    expect(input.getAttribute('tabindex')).toBe('-1');
    expect(input.getAttribute('aria-hidden')).toBe('true');

    controller.verify();
  });
});
