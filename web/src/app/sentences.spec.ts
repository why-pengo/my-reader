import { sentences } from './sentences';

describe('sentences', () => {
  it('sentences splits "He left. She stayed! Why?" into three sentences', () => {
    expect(sentences('He left. She stayed! Why?')).toEqual(['He left.', 'She stayed!', 'Why?']);
  });

  it('sentences keeps a closing quote or bracket with the sentence it ends', () => {
    // The closing quotation mark stays with the sentence it ends.
    expect(sentences('He said "Stop." Then left.')).toEqual(['He said "Stop."', 'Then left.']);
    // The closing bracket stays with the sentence it ends.
    expect(sentences('It ended (finally.) Then.')).toEqual(['It ended (finally.)', 'Then.']);
  });

  it('sentences does not split inside a decimal number', () => {
    expect(sentences('It starts at 3.5 pm. Version 2.10 shipped.')).toEqual([
      'It starts at 3.5 pm.',
      'Version 2.10 shipped.',
    ]);
  });
});
