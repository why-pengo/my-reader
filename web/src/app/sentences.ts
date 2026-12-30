/**
 * Split running text into sentences; trailing closing quotes and brackets
 * stay with their sentence. A sentence ends after a run of `.`, `!` or `?`
 * followed by any closing marks `"`, `'`, `”`, `’`, `)`, `]`, `}`, then a space or
 * the end, so a decimal such as 3.5 stays whole. A number that opens the text,
 * as in "2. How Habits Work", stays with the words after it.
 */

/** Split `text` into trimmed, non-empty sentences, keeping their order. */
export function sentences(text: string): string[] {
  const boundary = /[.!?]+["'”’)\]}]*(?=\s|$)/g;
  const pieces: string[] = [];
  let start = 0;
  let match: RegExpExecArray | null;
  while ((match = boundary.exec(text)) !== null) {
    const end = match.index + match[0].length;
    if (/^\s*\d{1,3}\.$/.test(text.slice(0, end))) {
      continue;
    }
    pieces.push(text.slice(start, end));
    start = end;
  }
  pieces.push(text.slice(start));
  return pieces.map((piece) => piece.trim()).filter((piece) => piece !== '');
}

/** Two or more words in a row, all in capitals. */
const CAPITALS = /(?<![\p{L}\p{N}])\p{Lu}[\p{Lu}'’]*(?:[ -]+\p{Lu}[\p{Lu}'’]*)+(?![\p{L}\p{N}])/gu;

/**
 * `text` as the voice should get it: a phrase in capitals goes in lowercase, because
 * the voice spells out words such as "IT". One capital word, or one after a single
 * letter ("A CEO"), is left alone: it is probably an abbreviation.
 */
export function spokenText(text: string): string {
  return text.replace(CAPITALS, (phrase) => {
    const words = phrase.split(/[ -]+/).filter((word) => word.length > 1);
    return words.length < 2 ? phrase : phrase.toLowerCase().replace(/(?<!\p{L})i(?!\p{L})/gu, 'I');
  });
}
