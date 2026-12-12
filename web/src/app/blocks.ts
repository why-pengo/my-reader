import { marked } from 'marked';

export interface RenderedBlock {
  index: number;
  html: string;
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

/** Split a document into top-level blocks; `data-p` indexes them for reading position. */
export function renderDocument(markdown: string, documentId: string): RenderedDocument {
  const tokens = marked.lexer(markdown).filter((token) => token.type !== 'space');
  const blocks: RenderedBlock[] = tokens.map((token, index) => ({
    index,
    html: marked
      .parser([token])
      .replace(IMAGE_SOURCE_RE, `src="/api/documents/${documentId}/images/`),
  }));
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
