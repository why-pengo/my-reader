/**
 * Split running text into sentences; trailing closing quotes and brackets
 * stay with their sentence. A sentence ends after a run of `.`, `!` or `?`
 * followed by any closing marks `"`, `'`, `”`, `’`, `)`, `]`, `}`, then a space or
 * the end, so a decimal such as 3.5 stays whole.
 */

/** Split `text` into trimmed, non-empty sentences, keeping their order. */
export function sentences(text: string): string[] {
  const boundary = /[.!?]+["'”’)\]}]*(?=\s|$)/g;
  const pieces: string[] = [];
  let start = 0;
  let match: RegExpExecArray | null;
  while ((match = boundary.exec(text)) !== null) {
    const end = match.index + match[0].length;
    pieces.push(text.slice(start, end));
    start = end;
  }
  pieces.push(text.slice(start));
  return pieces.map((piece) => piece.trim()).filter((piece) => piece !== '');
}
