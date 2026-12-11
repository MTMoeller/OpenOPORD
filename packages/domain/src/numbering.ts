/**
 * Automatic paragraph numbering for orders. The doctrine pack supplies one format per level (for example "1.", "a.",
 * "(1)", "(a)"); this module only applies it.
 */

export type NumberStyle = 'decimal' | 'lower-alpha' | 'upper-alpha' | 'lower-roman' | 'upper-roman';

export interface LevelFormat {
  style: NumberStyle;
  /** `{n}` is replaced by the counter, for example "{n}." or "({n})". */
  pattern: string;
  underline?: boolean;
}

export interface ParagraphNumber {
  label: string;
  underline: boolean;
}

export function formatCounter(n: number, style: NumberStyle): string {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`Counter must be a positive integer, got ${n}`);
  switch (style) {
    case 'decimal':
      return String(n);
    case 'lower-alpha':
      return alpha(n).toLowerCase();
    case 'upper-alpha':
      return alpha(n);
    case 'lower-roman':
      return roman(n).toLowerCase();
    case 'upper-roman':
      return roman(n);
  }
}

/** 1 → A, 26 → Z, 27 → AA (bijective base 26). */
function alpha(n: number): string {
  let out = '';
  let value = n;
  while (value > 0) {
    const rem = (value - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    value = Math.floor((value - 1) / 26);
  }
  return out;
}

function roman(n: number): string {
  const table: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let out = '';
  let value = n;
  for (const [v, s] of table) {
    while (value >= v) {
      out += s;
      value -= v;
    }
  }
  return out;
}

/**
 * Numbers a sequence of headings given their levels (1 = top). Each heading increments its level's counter and resets
 * every deeper level. Levels deeper than the formats provided reuse the last format.
 */
export function numberParagraphs(levels: readonly number[], formats: readonly LevelFormat[]): ParagraphNumber[] {
  if (formats.length === 0) throw new Error('At least one level format is required.');
  const counters: number[] = [];
  return levels.map((rawLevel) => {
    const level = Math.max(1, Math.floor(rawLevel));
    counters[level - 1] = (counters[level - 1] ?? 0) + 1;
    counters.length = level;
    const format = formats[Math.min(level, formats.length) - 1] as LevelFormat;
    const n = counters[level - 1] as number;
    return {
      label: format.pattern.replace('{n}', formatCounter(n, format.style)),
      underline: format.underline ?? false,
    };
  });
}

/** A common default when a pack gives no format: 1. a. (1) (a). */
export const DEFAULT_LEVEL_FORMATS: LevelFormat[] = [
  { style: 'decimal', pattern: '{n}.' },
  { style: 'lower-alpha', pattern: '{n}.' },
  { style: 'decimal', pattern: '({n})' },
  { style: 'lower-alpha', pattern: '({n})' },
];
