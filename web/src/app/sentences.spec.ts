import { sentences, spokenText } from './sentences';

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

  it('sentences keeps a number that opens the text with the words after it', () => {
    expect(sentences('2. How Habits Work. Then more.')).toEqual(['2. How Habits Work.', 'Then more.']);
    expect(sentences('2.')).toEqual(['2.']);
    // A number anywhere else, or a year, still ends its sentence.
    expect(sentences('He was 12. She was 9.')).toEqual(['He was 12.', 'She was 9.']);
    expect(sentences('1990. It began.')).toEqual(['1990.', 'It began.']);
  });
});

describe('spokenText', () => {
  it('spokenText puts a phrase in capitals in lowercase', () => {
    expect(spokenText('WHY IS IT so easy?')).toBe('why is it so easy?');
    expect(spokenText('THE TWO-STEP PROCESS')).toBe('the two-step process');
    expect(spokenText("WHAT YOU DON’T SEE: IT'S NOT OVER")).toBe("what you don’t see: it's not over");
  });

  it('spokenText keeps the word I as a capital', () => {
    expect(spokenText('HOW AND WHY I WROTE THIS')).toBe('how and why I wrote this');
  });

  it.each(['The CBE program', 'the NFL, NBA, and MLB', 'A CEO spoke', 'I wrote IT policy', 'IN 1990'])(
    'spokenText leaves "%s" unchanged',
    (text) => {
      expect(spokenText(text)).toBe(text);
    },
  );
});
