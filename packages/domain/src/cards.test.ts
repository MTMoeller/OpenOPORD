import { describe, expect, it } from 'vitest';
import { CARD_TYPE_DEFS, CARD_TYPES, cardSummary, PHASE1_CARD_TYPES, validateField, validateFields } from './cards';
import { checkMgrs, formatMgrs, normalizeMgrs, toMgrs } from './grid';

describe('Card type definitions', () => {
  it('defines every type with unique field keys', () => {
    for (const type of CARD_TYPES) {
      const keys = CARD_TYPE_DEFS[type].fields.map((f) => f.key);
      expect(new Set(keys).size, type).toBe(keys.length);
      expect(CARD_TYPE_DEFS[type].type).toBe(type);
    }
  });

  it('includes the phase 1 core types', () => {
    for (const t of [
      'Task',
      'Unit',
      'TimeEvent',
      'Phase',
      'Location',
      'Fact',
      'Assumption',
      'Constraint',
      'Question',
      'CCIR',
      'DecisionPoint',
      'Guidance',
      'Note',
    ] as const) {
      expect(PHASE1_CARD_TYPES).toContain(t);
    }
  });
});

describe('field validation', () => {
  it('accepts empty values', () => {
    expect(validateField('Task', 'what', '')).toBeNull();
    expect(validateField('Task', 'when', null)).toBeNull();
  });

  it('rejects unknown fields', () => {
    expect(validateField('Task', 'secretPayload', 'x')).toMatch(/Unknown field/);
  });

  it('checks select options, dates, numbers and references', () => {
    expect(validateField('Task', 'kind', 'essential')).toBeNull();
    expect(validateField('Task', 'kind', 'urgent')).toMatch(/must be one of/);
    expect(validateField('Task', 'when', '2026-12-11T08:00:00Z')).toBeNull();
    expect(validateField('Task', 'when', 'tomorrow-ish')).toMatch(/date and time/);
    expect(validateField('Resource', 'quantity', 12)).toBeNull();
    expect(validateField('Resource', 'quantity', '12')).toMatch(/number/);
    expect(validateField('CCIR', 'decisions', ['a', 'b'])).toBeNull();
    expect(validateField('CCIR', 'decisions', 'a')).toMatch(/list/);
  });

  it('validates MGRS grids on Location Cards', () => {
    expect(validateField('Location', 'grid', '33U XP 05004 44996')).toBeNull();
    expect(validateField('Location', 'grid', '33UXP050044499')).toMatch(/same number/);
    expect(validateField('Location', 'grid', 'banana')).toMatch(/MGRS/);
    expect(validateField('Location', 'points', ['33UXP0500444996', '33UXP0600444996'])).toBeNull();
    expect(validateField('Location', 'points', ['33UXP0500444996', 'nope'])).toMatch(/nope/);
  });

  it('collects all errors', () => {
    expect(validateFields('Task', { kind: 'urgent', bogus: 1, what: 'Seize OBJ RED' })).toHaveLength(2);
  });
});

describe('grids', () => {
  it('normalizes and formats', () => {
    expect(normalizeMgrs('18s uj 23371 06519')).toBe('18SUJ2337106519');
    expect(formatMgrs('18SUJ2337106519')).toBe('18S UJ 23371 06519');
    expect(formatMgrs('18SUJ')).toBe('18S UJ');
  });

  it('converts to and from a point', () => {
    const check = checkMgrs('33UXP0500444996');
    expect(check.ok).toBe(true);
    if (check.ok) {
      expect(check.lon).toBeCloseTo(16.4145, 3);
      expect(check.lat).toBeCloseTo(48.2495, 3);
      expect(toMgrs(check.lon, check.lat)).toBe('33UXP0500444996');
    }
  });
});

describe('cardSummary', () => {
  it('uses the summary field and option labels', () => {
    expect(cardSummary({ type: 'Task', fields: { what: 'Seize OBJ RED' } })).toBe('Seize OBJ RED');
    expect(cardSummary({ type: 'CCIR', fields: { category: 'PIR' } })).toBe('PIR');
    expect(cardSummary({ type: 'Question', fields: { status: 'open' } })).toBe('Open');
    expect(cardSummary({ type: 'Note', fields: { body: 'x' } })).toBe('');
    expect(cardSummary({ type: 'NotAType', fields: {} })).toBe('');
  });
});
