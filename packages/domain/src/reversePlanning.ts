/**
 * Reverse planning with the 1/3–2/3 rule (SPEC glossary): a headquarters uses at most a fraction (by default one third)
 * of the time between receipt of mission and execution, leaving the rest to subordinates. Step deadlines inside the
 * staff's time come from the doctrine pack's share of planning time per step.
 */

const MINUTE = 60_000;

export interface StepShare {
  id: string;
  /** Relative share of the staff's planning time. Missing or zero shares split the remaining time evenly. */
  share?: number | null;
}

export interface ReversePlanInput {
  missionReceived: Date;
  execution: Date;
  /** Fraction of available time the staff keeps for itself, between 0 and 1. Default 1/3. */
  staffFraction?: number;
  steps?: readonly StepShare[];
}

export interface StepWindow {
  id: string;
  start: Date;
  end: Date;
}

export interface ReversePlan {
  availableMs: number;
  staffMs: number;
  subordinateMs: number;
  /** When the staff's own planning must be complete (orders issued to subordinates). */
  staffPlanningComplete: Date;
  steps: StepWindow[];
}

export class ReversePlanningError extends Error {}

/**
 * Staff time is rounded down to the whole minute, so rounding never eats into subordinates' time.
 * Example: mission received 0800, execution 1600 → 8 h available → staff planning complete at 1040.
 */
export function reversePlan(input: ReversePlanInput): ReversePlan {
  const start = input.missionReceived.getTime();
  const end = input.execution.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    throw new ReversePlanningError('Mission received and execution times must be valid dates.');
  }
  if (end <= start) throw new ReversePlanningError('Execution must be after mission received.');
  const fraction = input.staffFraction ?? 1 / 3;
  if (!(fraction > 0 && fraction < 1)) {
    throw new ReversePlanningError('The staff planning fraction must be between 0 and 1.');
  }

  const availableMs = end - start;
  // A tiny tolerance absorbs floating-point error, so a stored 0.3333333333 of 8 h still gives 2 h 40 min.
  const staffMs = Math.floor((availableMs * fraction) / MINUTE + 1e-6) * MINUTE;
  const staffPlanningComplete = new Date(start + staffMs);

  return {
    availableMs,
    staffMs,
    subordinateMs: availableMs - staffMs,
    staffPlanningComplete,
    steps: distributeSteps(start, staffMs, input.steps ?? []),
  };
}

function distributeSteps(start: number, staffMs: number, steps: readonly StepShare[]): StepWindow[] {
  if (steps.length === 0) return [];
  const given = steps.map((s) => (s.share != null && s.share > 0 ? s.share : 0));
  const givenTotal = given.reduce((a, b) => a + b, 0);
  const missing = given.filter((g) => g === 0).length;
  // Weight for a step without a share: an even split when no step has one; what the given shares leave when they
  // sum to less than 1; otherwise the average given share.
  let fill = 0;
  if (missing > 0) {
    if (givenTotal === 0) fill = 1;
    else if (givenTotal < 1) fill = (1 - givenTotal) / missing;
    else fill = givenTotal / (steps.length - missing);
  }
  const weights = given.map((g) => (g === 0 ? fill : g));
  const total = weights.reduce((a, b) => a + b, 0);

  const windows: StepWindow[] = [];
  let cumulative = 0;
  let previousEnd = start;
  steps.forEach((step, index) => {
    cumulative += weights[index] ?? 0;
    const isLast = index === steps.length - 1;
    const endMs = isLast ? start + staffMs : start + Math.floor((staffMs * (cumulative / total)) / MINUTE) * MINUTE;
    windows.push({ id: step.id, start: new Date(previousEnd), end: new Date(endMs) });
    previousEnd = endMs;
  });
  return windows;
}

export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / MINUTE);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

const COMMON_SHARES: [number, string][] = [
  [1 / 3, '1/3'],
  [1 / 4, '1/4'],
  [1 / 2, '1/2'],
  [1 / 5, '1/5'],
];

/** Shows the staff's share of planning time: "1/3" for the doctrinal values, otherwise a percentage. */
export function formatStaffShare(fraction: number): string {
  for (const [value, label] of COMMON_SHARES) if (Math.abs(fraction - value) < 1e-6) return label;
  return `${Math.round(fraction * 1000) / 10}%`;
}

/**
 * Reads a staff share typed as a fraction ("1/3"), a percentage ("25%" or "25") or a decimal ("0.25"). Returns a
 * value strictly between 0 and 1, or null.
 */
export function parseStaffShare(input: string): number | null {
  const text = input.trim().replace(/\s+/g, '');
  let value: number;
  const ratio = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(text);
  if (ratio) value = Number(ratio[1]) / Number(ratio[2]);
  else if (/^\d+(?:\.\d+)?%$/.test(text)) value = Number(text.slice(0, -1)) / 100;
  else if (/^\d+(?:\.\d+)?$/.test(text)) {
    const n = Number(text);
    value = n > 1 ? n / 100 : n;
  } else return null;
  return Number.isFinite(value) && value > 0 && value < 1 ? value : null;
}
