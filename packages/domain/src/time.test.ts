import { describe, expect, it } from 'vitest';
import { formatClock, formatDtg, fromZonedInput, isValidTimeZone, toZonedInput } from './time';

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

describe('datetime inputs in the plan time zone', () => {
  it('round-trips UTC and zoned values', () => {
    const at = new Date('2026-12-11T08:00:00Z');
    expect(toZonedInput(at, 'UTC')).toBe('2026-12-11T08:00');
    expect(toZonedInput(at, 'Europe/Berlin')).toBe('2026-12-11T09:00');
    expect(fromZonedInput('2026-12-11T09:00', 'Europe/Berlin')?.toISOString()).toBe('2026-12-11T08:00:00.000Z');
    expect(fromZonedInput('2026-07-01T09:00', 'America/New_York')?.toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(fromZonedInput('2026-12-11T08:00')?.toISOString()).toBe('2026-12-11T08:00:00.000Z');
  });

  it('rejects malformed and impossible values', () => {
    expect(fromZonedInput('')).toBeNull();
    expect(fromZonedInput('2026-02-30T08:00')).toBeNull();
    expect(fromZonedInput('2026-12-11 08:00')).toBeNull();
    expect(fromZonedInput('2026-12-11T24:00')).toBeNull();
  });

  it('moves a time in a daylight-saving gap forward', () => {
    // 2026-03-08 02:30 does not exist in New York; clocks jump from 02:00 to 03:00.
    const d = fromZonedInput('2026-03-08T02:30', 'America/New_York');
    expect(d && toZonedInput(d, 'America/New_York')).toBe('2026-03-08T03:30');
  });
});
