import { marked, type Token, type Tokens } from 'marked';

export interface RenderedBlock {
  index: number;
  html: string;
  /** What read-aloud speaks for this block: one entry per heading, paragraph or list item. */
  passages: string[];
}

export interface RenderedDocument {
  blocks: RenderedBlock[];
  chapterStarts: number[];
  /**
   * Block index of every ATX (`#`) heading, in order: the contents endpoint's `heading` indexes
   * this. Setext headings (underlined with `=` or `-`) are left out, as the endpoint leaves them out.
   */
  headingBlocks: number[];
}

const IMAGE_SOURCE_RE = /src="(\.\/)?images\//g;

/** Turn `&amp;`, `&#39;` and the like back into characters, for speech (#61). */
function decodeEntities(text: string): string {
  return new DOMParser().parseFromString(text, 'text/html').documentElement.textContent ?? '';
}

/** The words of some block HTML, with tags, markup and entities resolved, ready to speak. */
function spokenText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/** A list item's own words, without the nested list, code or table that follow them (#74). */
function itemPassages(item: Tokens.ListItem): string[] {
  const spoken = item.tokens.filter(
    (token) => token.type !== 'list' && token.type !== 'code' && token.type !== 'table',
  );
  const own = spokenText(marked.parser(spoken));
  return own === '' ? [] : [own];
}

/** A list's passages: each item in turn, with its nested items straight after it (#74). */
function listPassages(token: Tokens.List): string[] {
  return token.items.flatMap((item) => [
    ...itemPassages(item),
    ...item.tokens.flatMap((child) =>
      child.type === 'list' ? listPassages(child as Tokens.List) : [],
    ),
  ]);
}

/** One passage per heading or paragraph; for a list, one per item; for anything else, none. */
function blockPassages(token: Token, text: string): string[] {
  if (token.type === 'heading' || token.type === 'paragraph') {
    return text === '' ? [] : [text];
  }
  return token.type === 'list' ? listPassages(token as Tokens.List) : [];
}

/** Split a document into top-level blocks; `data-p` indexes them for reading position. */
export function renderDocument(markdown: string, documentId: string): RenderedDocument {
  const tokens = marked.lexer(markdown).filter((token) => token.type !== 'space');
  const blocks: RenderedBlock[] = tokens.map((token, index) => {
    const html = marked
      .parser([token])
      .replace(IMAGE_SOURCE_RE, `src="/api/documents/${documentId}/images/`);
    const text = spokenText(html);
    return {
      index,
      html,
      passages: blockPassages(token, text),
    };
  });
  const depths = tokens
    .filter((token) => token.type === 'heading')
    .map((token) => (token as Extract<typeof token, { type: 'heading' }>).depth);
  const minDepth = depths.length > 0 ? Math.min(...depths) : null;
  const chapterStarts =
    minDepth === null
      ? []
      : tokens.flatMap((token, index) =>
          token.type === 'heading' &&
          (token as Extract<typeof token, { type: 'heading' }>).depth === minDepth
            ? [index]
            : [],
        );
  const headingBlocks = tokens.flatMap((token, index) =>
    token.type === 'heading' && /^ {0,3}#{1,6}(?:\s|$)/.test(token.raw) ? [index] : [],
  );
  return { blocks, chapterStarts, headingBlocks };
}

export function blockCount(markdown: string): number {
  const tokens = marked.lexer(markdown);
  return tokens.filter((t) => t.type !== 'space').length;
}
