import { renderDocument } from './blocks';

describe('renderDocument', () => {
  it('gives each block its text with HTML entities decoded, ready to speak', () => {
    const { blocks } = renderDocument('He said "don\'t" & left.\n', 'doc-1');
    expect(blocks[0].text).toBe('He said "don\'t" & left.');
  });

  it('keeps words that a line break separates apart in the block text', () => {
    const { blocks } = renderDocument('first line  \nsecond line\n', 'doc-1');
    expect(blocks[0].text).toBe('first line second line');
  });
});
