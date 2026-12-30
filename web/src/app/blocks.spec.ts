import { renderDocument } from './blocks';

describe('renderDocument', () => {
  it('gives each block its passages with HTML entities decoded, ready to speak', () => {
    const { blocks } = renderDocument('He said "don\'t" & left.\n', 'doc-1');
    expect(blocks[0].passages).toEqual(['He said "don\'t" & left.']);
  });

  it('keeps words that a line break separates apart in the block text', () => {
    const { blocks } = renderDocument('first line  \nsecond line\n', 'doc-1');
    expect(blocks[0].passages).toEqual(['first line second line']);
  });

  it('gives a bulleted list one passage per item, in order, without the bullets', () => {
    const { blocks } = renderDocument('- alpha\n- beta\n- gamma\n', 'doc-1');
    expect(blocks[0].passages).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('keeps items without end punctuation as separate passages', () => {
    const { blocks } = renderDocument('- no full stop\n- neither here\n', 'doc-1');
    expect(blocks[0].passages).toEqual(['no full stop', 'neither here']);
  });

  it('gives a numbered list one passage per item, without the numbers', () => {
    const { blocks } = renderDocument('1. first item\n2. second item\n', 'doc-1');
    expect(blocks[0].passages).toEqual(['first item', 'second item']);
  });

  it('gives a nested list its items as separate passages, in reading order, none twice', () => {
    const { blocks } = renderDocument(
      '- outer one\n  - inner one\n  - inner two\n- outer two\n',
      'doc-1',
    );
    expect(blocks[0].passages).toEqual(['outer one', 'inner one', 'inner two', 'outer two']);
  });

  it('decodes HTML entities in a list item and gives no passage for an empty item', () => {
    const { blocks } = renderDocument(
      '- salt &amp; pepper\n- ![figure](images/fig.png)\n- last\n',
      'doc-1',
    );
    expect(blocks[0].passages).toEqual(['salt & pepper', 'last']);
  });

  it('leaves code and tables out of a list item, speaking only its text', () => {
    const markdown =
      '- text before code\n  ```py\n  print("hi")\n  ```\n- text before table\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n- last\n';
    const { blocks } = renderDocument(markdown, 'doc-1');
    expect(blocks[0].passages).toEqual(['text before code', 'text before table', 'last']);
  });

  it('gives a heading and a paragraph one passage each, and nothing for an image, code or table', () => {
    const markdown =
      '# Title\n\npara one.\n\n![figure](images/fig.png)\n\n```\ncode line\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n';
    const { blocks } = renderDocument(markdown, 'doc-1');
    expect(blocks.map((block) => block.passages)).toEqual([
      ['Title'],
      ['para one.'],
      [],
      [],
      [],
    ]);
  });
});
