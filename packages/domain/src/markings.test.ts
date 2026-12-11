import { describe, expect, it } from 'vitest';
import {
  allowedMarkings,
  bannerText,
  DEFAULT_MARKING_SETTINGS,
  highestMarking,
  isAllowedMarking,
  isReleasableTo,
  type MarkingSettings,
  portionMark,
  systemMarking,
  validateMarkingSettings,
} from './markings';

const settings: MarkingSettings = {
  systemMarkingId: 'CUI',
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

describe('system marking ceiling', () => {
  it('allows markings at or below the system marking', () => {
    expect(systemMarking(settings).id).toBe('CUI');
    expect(isAllowedMarking(settings, 'U')).toBe(true);
    expect(isAllowedMarking(settings, 'CUI')).toBe(true);
    expect(isAllowedMarking(settings, 'S')).toBe(false);
    expect(isAllowedMarking(settings, 'nope')).toBe(false);
    expect(allowedMarkings(settings).map((m) => m.id)).toEqual(['U', 'CUI']);
  });

  it('defaults to an UNCLASSIFIED system', () => {
    expect(systemMarking(DEFAULT_MARKING_SETTINGS).label).toBe('UNCLASSIFIED');
    expect(validateMarkingSettings(DEFAULT_MARKING_SETTINGS)).toEqual([]);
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
