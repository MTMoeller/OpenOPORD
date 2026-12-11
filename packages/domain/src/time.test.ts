import { describe, expect, it } from 'vitest';
import { formatClock, formatDtg, isValidTimeZone } from './time';

describe('formatDtg', () => {
  const t = new Date('2026-12-11T10:40:00Z');

  it('formats UTC as Z time', () => {
    expect(formatDtg(t)).toBe('111040Z DEC 26');
  });

  it('uses the zone letter for whole-hour offsets', () => {
    expect(formatDtg(t, 'Europe/Berlin')).toBe('111140A DEC 26'); // UTC+1 in December
    expect(formatDtg(t, 'America/New_York')).toBe('110540R DEC 26'); // UTC-5 in December
  });

  it('shows the offset for zones without a letter', () => {
    expect(formatDtg(t, 'Asia/Kolkata')).toBe('111610(+0530) DEC 26');
  });

  it('rolls the day over in the plan time zone', () => {
    expect(formatDtg(new Date('2026-12-11T23:30:00Z'), 'Europe/Berlin')).toBe('120030A DEC 26');
  });
});

describe('formatClock', () => {
  it('formats a 24-hour clock', () => {
    expect(formatClock(new Date('2026-12-11T08:05:00Z'))).toBe('0805');
  });
});

describe('isValidTimeZone', () => {
  it('accepts IANA zones and rejects junk', () => {
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});
