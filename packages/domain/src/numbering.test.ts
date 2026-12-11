import { describe, expect, it } from 'vitest';
import { DEFAULT_LEVEL_FORMATS, formatCounter, type LevelFormat, numberParagraphs } from './numbering';

const army: LevelFormat[] = [
  { style: 'decimal', pattern: '{n}.' },
  { style: 'lower-alpha', pattern: '{n}.' },
  { style: 'decimal', pattern: '({n})' },
  { style: 'lower-alpha', pattern: '({n})' },
  { style: 'decimal', pattern: '{n}', underline: true },
  { style: 'lower-alpha', pattern: '{n}', underline: true },
];

describe('formatCounter', () => {
  it('formats each style', () => {
    expect(formatCounter(3, 'decimal')).toBe('3');
    expect(formatCounter(3, 'lower-alpha')).toBe('c');
    expect(formatCounter(26, 'upper-alpha')).toBe('Z');
    expect(formatCounter(27, 'lower-alpha')).toBe('aa');
    expect(formatCounter(28, 'lower-alpha')).toBe('ab');
    expect(formatCounter(4, 'lower-roman')).toBe('iv');
    expect(formatCounter(1994, 'upper-roman')).toBe('MCMXCIV');
  });

  it('rejects zero and fractions', () => {
    expect(() => formatCounter(0, 'decimal')).toThrow(RangeError);
    expect(() => formatCounter(1.5, 'decimal')).toThrow(RangeError);
  });
});

describe('numberParagraphs', () => {
  it('numbers a five-paragraph order outline', () => {
    const levels = [1, 2, 2, 3, 3, 4, 1, 1, 2];
    expect(numberParagraphs(levels, army).map((n) => n.label)).toEqual([
      '1.',
      'a.',
      'b.',
      '(1)',
      '(2)',
      '(a)',
      '2.',
      '3.',
      'a.',
    ]);
  });

  it('resets deeper counters when a shallower paragraph starts', () => {
    const levels = [1, 2, 3, 1, 3];
    expect(numberParagraphs(levels, army).map((n) => n.label)).toEqual(['1.', 'a.', '(1)', '2.', '(1)']);
  });

  it('marks underlined levels and reuses the last format beyond the deepest level', () => {
    const result = numberParagraphs([1, 2, 3, 4, 5, 6, 7], army);
    expect(result[4]).toEqual({ label: '1', underline: true });
    expect(result[6]).toEqual({ label: 'a', underline: true });
  });

  it('works with the default formats', () => {
    expect(numberParagraphs([1, 2, 3, 4], DEFAULT_LEVEL_FORMATS).map((n) => n.label)).toEqual([
      '1.',
      'a.',
      '(1)',
      '(a)',
    ]);
  });
});
