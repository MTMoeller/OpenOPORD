/**
 * Date-time groups (DTG): DDHHMM, a time-zone letter, then MON YY, for example "111040Z DEC 26".
 * Times are stored in UTC; plans display in their own IANA time zone.
 */

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// Military time-zone letters by whole-hour UTC offset. J (local time) is not used here.
const ZONE_LETTERS: Record<number, string> = {
  0: 'Z',
  1: 'A',
  2: 'B',
  3: 'C',
  4: 'D',
  5: 'E',
  6: 'F',
  7: 'G',
  8: 'H',
  9: 'I',
  10: 'K',
  11: 'L',
  12: 'M',
  [-1]: 'N',
  [-2]: 'O',
  [-3]: 'P',
  [-4]: 'Q',
  [-5]: 'R',
  [-6]: 'S',
  [-7]: 'T',
  [-8]: 'U',
  [-9]: 'V',
  [-10]: 'W',
  [-11]: 'X',
  [-12]: 'Y',
};

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  offsetMinutes: number;
}

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  const offsetMinutes = Math.round((asUtc - Math.floor(date.getTime() / 60_000) * 60_000) / 60_000);
  return { year, month, day, hour, minute, offsetMinutes };
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** "111040Z DEC 26". Non-whole-hour offsets show the offset instead of a letter: "111040(+0530) DEC 26". */
export function formatDtg(date: Date, timeZone = 'UTC'): string {
  const p = zonedParts(date, timeZone);
  let zone: string;
  if (p.offsetMinutes % 60 === 0 && ZONE_LETTERS[p.offsetMinutes / 60] !== undefined) {
    zone = ZONE_LETTERS[p.offsetMinutes / 60] as string;
  } else {
    const sign = p.offsetMinutes >= 0 ? '+' : '-';
    const abs = Math.abs(p.offsetMinutes);
    zone = `(${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)})`;
  }
  return `${pad(p.day)}${pad(p.hour)}${pad(p.minute)}${zone} ${MONTHS[p.month - 1]} ${pad(p.year % 100)}`;
}

/** "1040" in the plan's time zone. */
export function formatClock(date: Date, timeZone = 'UTC'): string {
  const p = zonedParts(date, timeZone);
  return `${pad(p.hour)}${pad(p.minute)}`;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The value of a `datetime-local` input ("2026-12-11T08:00") showing `date` in the plan's time zone. */
export function toZonedInput(date: Date, timeZone = 'UTC'): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * Reads a `datetime-local` value as a wall-clock time in the plan's time zone and returns the instant, or null when
 * the value is not a valid time. In a daylight-saving gap the time moves forward by the gap, as clocks do.
 */
export function fromZonedInput(value: string, timeZone = 'UTC'): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [number, number, number, number, number];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  if (new Date(wall).getUTCDate() !== day) return null;
  const offsetAt = (t: number) => zonedParts(new Date(t), timeZone).offsetMinutes * 60_000;
  const first = wall - offsetAt(wall);
  const second = wall - offsetAt(first);
  const candidates = [...new Set([first, second])].sort((x, y) => x - y);
  const wanted = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
  // An exact match (the earlier one when the time occurs twice); otherwise the time is in a gap: move forward.
  const exact = candidates.find((t) => toZonedInput(new Date(t), timeZone) === wanted);
  return new Date(exact ?? (candidates[candidates.length - 1] as number));
}
