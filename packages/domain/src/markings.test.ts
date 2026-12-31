import { describe, expect, it } from 'vitest';
import {
  allowedMarkings,
  bannerText,
  commonReleasability,
  DEFAULT_MARKING_SETTINGS,
  formatReleasability,
  highestMarking,
  isAllowedMarking,
  isReleasableTo,
  type MarkingSettings,
  parseReleasability,
  portionMark,
  portionMarkFor,
  releasabilityLabels,
  screenMarking,
  systemMarking,
  validateMarkingSettings,
} from './markings';

const settings: MarkingSettings = {
  systemMarkingId: 'U',
  ceilingId: 'CUI',
  markings: [
    { id: 'S', label: 'SECRET', abbrev: 'S', rank: 3, bannerColor: '#C8102E', textColor: '#FFFFFF' },
    { id: 'U', label: 'UNCLASSIFIED', abbrev: 'U', rank: 0, bannerColor: '#007A33', textColor: '#FFFFFF' },
    { id: 'CUI', label: 'CUI', abbrev: 'CUI', rank: 1, bannerColor: '#502B85', textColor: '#FFFFFF' },
  ],
  releasability: [{ id: 'COALITION', label: 'REL TO COALITION' }],
};

describe('highestMarking', () => {
  it('is the lowest marking when nothing is marked', () => {
    expect(highestMarking(settings, []).id).toBe('U');
    expect(highestMarking(settings, [null, undefined, '']).id).toBe('U');
  });

  it('picks the highest rank regardless of order', () => {
    expect(highestMarking(settings, ['U', 'CUI', 'U']).id).toBe('CUI');
    expect(highestMarking(settings, ['CUI', 'U']).id).toBe('CUI');
  });

  it('treats an unknown marking as the highest configured marking (fail safe)', () => {
    expect(highestMarking(settings, ['U', 'NOT-A-MARKING']).id).toBe('S');
  });
});

describe('system marking and ceiling', () => {
  it('allows markings at or below the ceiling', () => {
    expect(systemMarking(settings).id).toBe('U');
    expect(isAllowedMarking(settings, 'U')).toBe(true);
    expect(isAllowedMarking(settings, 'CUI')).toBe(true);
    expect(isAllowedMarking(settings, 'S')).toBe(false);
    expect(isAllowedMarking(settings, 'nope')).toBe(false);
    expect(allowedMarkings(settings).map((m) => m.id)).toEqual(['U', 'CUI']);
  });

  it('defaults the ceiling to the highest configured marking', () => {
    const open = { ...settings, ceilingId: null };
    expect(allowedMarkings(open).map((m) => m.id)).toEqual(['U', 'CUI', 'S']);
  });

  it('defaults to an UNCLASSIFIED-only system', () => {
    expect(systemMarking(DEFAULT_MARKING_SETTINGS).label).toBe('UNCLASSIFIED');
    expect(allowedMarkings(DEFAULT_MARKING_SETTINGS).map((m) => m.id)).toEqual(['U']);
    expect(isAllowedMarking(DEFAULT_MARKING_SETTINGS, 'CUI')).toBe(false);
    expect(validateMarkingSettings(DEFAULT_MARKING_SETTINGS)).toEqual([]);
  });

  it('shows the higher of the system marking and the content on screens', () => {
    expect(screenMarking(settings, []).id).toBe('U');
    expect(screenMarking(settings, ['CUI']).id).toBe('CUI');
    expect(screenMarking({ ...settings, systemMarkingId: 'CUI' }, ['U']).id).toBe('CUI');
  });

  it('rejects a ceiling below the system marking or outside the list', () => {
    expect(validateMarkingSettings({ ...settings, systemMarkingId: 'S' })).toContain(
      'The system marking cannot be higher than the highest allowed marking.',
    );
    expect(validateMarkingSettings({ ...settings, ceilingId: 'X' })).toContain(
      'The highest allowed marking must be one of the markings.',
    );
  });
});

describe('text', () => {
  it('formats portion marks and banners', () => {
    const cui = settings.markings[2];
    if (!cui) throw new Error('fixture');
    expect(portionMark(cui)).toBe('(CUI)');
    expect(bannerText(cui)).toBe('CUI');
    expect(bannerText(cui, ['REL TO COALITION'])).toBe('CUI//REL TO COALITION');
  });
});

describe('releasability', () => {
  it('shows partners only items released to their group', () => {
    expect(isReleasableTo(['COALITION'], 'COALITION')).toBe(true);
    expect(isReleasableTo([], 'COALITION')).toBe(false);
    expect(isReleasableTo(null, 'COALITION')).toBe(false);
    expect(isReleasableTo(['OTHER'], 'COALITION')).toBe(false);
  });

  it('stores a paragraph’s groups as one attribute and reads them back', () => {
    expect(formatReleasability(['COALITION', 'NATO'])).toBe('COALITION,NATO');
    expect(formatReleasability([])).toBeNull();
    expect(parseReleasability('COALITION, NATO,,COALITION')).toEqual(['COALITION', 'NATO']);
    expect(parseReleasability(['COALITION', 3, ''])).toEqual(['COALITION']);
    expect(parseReleasability(null)).toEqual([]);
    expect(parseReleasability(undefined)).toEqual([]);
  });

  it('releases a product only to the groups every portion is released to', () => {
    expect(commonReleasability([['COALITION', 'NATO'], ['NATO', 'COALITION'], ['COALITION']])).toEqual(['COALITION']);
    expect(commonReleasability([['COALITION'], []])).toEqual([]);
    // Nothing to release is released to nobody.
    expect(commonReleasability([])).toEqual([]);
  });

  it('labels groups from the settings and keeps unknown ids visible', () => {
    const two: MarkingSettings = {
      ...settings,
      releasability: [...settings.releasability, { id: 'NATO', label: 'REL TO NATO' }],
    };
    expect(releasabilityLabels(two, ['NATO', 'COALITION'])).toEqual(['REL TO COALITION', 'REL TO NATO']);
    expect(releasabilityLabels(two, ['GONE'])).toEqual(['GONE']);
  });

  it('adds releasability to portion marks', () => {
    expect(portionMarkFor(settings, 'CUI')).toBe('(CUI)');
    expect(portionMarkFor(settings, 'CUI', ['COALITION'])).toBe('(CUI//REL TO COALITION)');
    expect(portionMarkFor(settings, null, ['COALITION'])).toBe('(REL TO COALITION)');
    expect(portionMarkFor(settings, null)).toBe('');
    expect(portionMarkFor(settings, 'GONE')).toBe('(GONE)');
  });
});

describe('validateMarkingSettings', () => {
  it('reports duplicate ids and ranks, bad colors and a missing system marking', () => {
    const errors = validateMarkingSettings({
      systemMarkingId: 'X',
      markings: [
        { id: 'U', label: 'UNCLASSIFIED', abbrev: 'U', rank: 0, bannerColor: '#007A33', textColor: '#FFFFFF' },
        { id: 'U', label: 'AGAIN', abbrev: 'U', rank: 0, bannerColor: 'green', textColor: '#FFFFFF' },
      ],
      releasability: [],
    });
    expect(errors).toEqual(
      expect.arrayContaining([
        'Marking id "U" is used twice.',
        'Two markings share rank 0.',
        'Marking "U" needs colors in #RRGGBB form.',
        'The system marking must be one of the markings.',
      ]),
    );
  });
});
