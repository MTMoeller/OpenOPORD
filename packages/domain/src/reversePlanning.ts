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
  const staffMs = Math.floor((availableMs * fraction) / MINUTE) * MINUTE;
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
