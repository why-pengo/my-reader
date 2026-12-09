import { marked } from 'marked';

export function blockCount(markdown: string): number {
  const tokens = marked.lexer(markdown);
  return tokens.filter((t) => t.type !== 'space').length;
}
