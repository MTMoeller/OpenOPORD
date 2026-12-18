import * as mgrsNs from 'mgrs';

// Node loads the mgrs package's CommonJS build (one default object); bundlers load its ESM build (named exports).
// Reflect.get reads the default without a static `.default` access, which bundlers flag as always undefined.
const mgrs = (Reflect.get(mgrsNs, 'default') ?? mgrsNs) as typeof mgrsNs;

/** "18S UJ 23371 06519" → "18SUJ2337106519" */
export function normalizeMgrs(input: string): string {
  return input.replace(/\s+/g, '').toUpperCase();
}

const MGRS_SHAPE = /^(\d{1,2})([C-HJ-NP-X])([A-HJ-NP-Z]{2})(\d{0,10})$/;

/** Human-readable spacing: "18S UJ 23371 06519". */
export function formatMgrs(input: string): string {
  const value = normalizeMgrs(input);
  const m = MGRS_SHAPE.exec(value);
  if (!m) return value;
  const digits = m[4] ?? '';
  const half = digits.length / 2;
  const parts = [`${m[1]}${m[2]}`, m[3] ?? ''];
  if (digits.length > 0) parts.push(digits.slice(0, half), digits.slice(half));
  return parts.join(' ');
}

export type GridCheck = { ok: true; value: string; lon: number; lat: number } | { ok: false; error: string };

/** Validates an MGRS grid reference and returns its center point (WGS84). */
export function checkMgrs(input: string): GridCheck {
  const value = normalizeMgrs(input);
  const m = MGRS_SHAPE.exec(value);
  if (!m) return { ok: false, error: 'Enter an MGRS grid such as 18S UJ 23371 06519.' };
  const zone = Number(m[1]);
  if (zone < 1 || zone > 60) return { ok: false, error: 'The grid zone must be between 1 and 60.' };
  if ((m[4] ?? '').length % 2 !== 0) {
    return { ok: false, error: 'An MGRS grid needs the same number of easting and northing digits.' };
  }
  try {
    const [lon, lat] = mgrs.toPoint(value);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return { ok: false, error: 'That grid is not valid.' };
    return { ok: true, value, lon, lat };
  } catch {
    return { ok: false, error: 'That grid is not valid.' };
  }
}

/** Longitude and latitude (WGS84) to MGRS at the given precision (5 = 1 m). */
export function toMgrs(lon: number, lat: number, precision = 5): string {
  return mgrs.forward([lon, lat], precision);
}
