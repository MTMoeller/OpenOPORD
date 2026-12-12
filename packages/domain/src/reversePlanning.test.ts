import { describe, expect, it } from 'vitest';
import {
  formatDuration,
  formatStaffShare,
  parseStaffShare,
  ReversePlanningError,
  reversePlan,
} from './reversePlanning';

const at = (hhmm: string) => new Date(`2026-12-11T${hhmm}:00Z`);
const hhmm = (d: Date) => d.toISOString().slice(11, 16);

describe('reversePlan (1/3–2/3 rule)', () => {
  it('mission received 0800 and execution 1600 give staff planning complete at 1040', () => {
    const plan = reversePlan({ missionReceived: at('08:00'), execution: at('16:00') });
    expect(hhmm(plan.staffPlanningComplete)).toBe('10:40');
    expect(plan.staffMs).toBe(160 * 60_000);
    expect(plan.subordinateMs).toBe(320 * 60_000);
  });

  it('gives 1040 with the packs’ stored one-third (0.3333333333), despite floating-point error', () => {
    const plan = reversePlan({ missionReceived: at('08:00'), execution: at('16:00'), staffFraction: 0.3333333333 });
    expect(hhmm(plan.staffPlanningComplete)).toBe('10:40');
    const long = reversePlan({
      missionReceived: new Date('2026-12-10T21:00:00Z'),
      execution: new Date('2026-12-12T19:00:00Z'),
      staffFraction: 0.3333333333,
    });
    expect(long.staffMs).toBe((46 * 60 * 60_000) / 3);
  });

  it('uses a configurable fraction', () => {
    const plan = reversePlan({ missionReceived: at('08:00'), execution: at('16:00'), staffFraction: 0.25 });
    expect(hhmm(plan.staffPlanningComplete)).toBe('10:00');
  });

  it('rounds staff time down to the minute so subordinates never lose time', () => {
    // 10 minutes available → one third is 3 min 20 s → 3 min.
    const plan = reversePlan({ missionReceived: at('08:00'), execution: at('08:10') });
    expect(plan.staffMs).toBe(3 * 60_000);
  });

  it('crosses midnight and days', () => {
    const plan = reversePlan({
      missionReceived: new Date('2026-12-11T20:00:00Z'),
      execution: new Date('2026-12-14T20:00:00Z'),
    });
    expect(plan.staffPlanningComplete.toISOString()).toBe('2026-12-12T20:00:00.000Z');
  });

  it('rejects execution before mission received and bad fractions', () => {
    expect(() => reversePlan({ missionReceived: at('16:00'), execution: at('08:00') })).toThrow(ReversePlanningError);
    expect(() => reversePlan({ missionReceived: at('08:00'), execution: at('08:00') })).toThrow(ReversePlanningError);
    expect(() => reversePlan({ missionReceived: at('08:00'), execution: at('16:00'), staffFraction: 1 })).toThrow(
      ReversePlanningError,
    );
    expect(() => reversePlan({ missionReceived: new Date('nope'), execution: at('16:00') })).toThrow(
      ReversePlanningError,
    );
  });
});

describe('step windows', () => {
  it('splits staff time by share, back to back, ending at staff planning complete', () => {
    const plan = reversePlan({
      missionReceived: at('08:00'),
      execution: at('16:00'),
      steps: [
        { id: 'receipt', share: 0.1 },
        { id: 'analysis', share: 0.4 },
        { id: 'coa', share: 0.5 },
      ],
    });
    expect(plan.steps.map((s) => [s.id, hhmm(s.start), hhmm(s.end)])).toEqual([
      ['receipt', '08:00', '08:16'],
      ['analysis', '08:16', '09:20'],
      ['coa', '09:20', '10:40'],
    ]);
  });

  it('splits evenly when the pack gives no shares', () => {
    const plan = reversePlan({
      missionReceived: at('08:00'),
      execution: at('14:00'),
      steps: [{ id: 'a' }, { id: 'b' }],
    });
    expect(plan.steps.map((s) => hhmm(s.end))).toEqual(['09:00', '10:00']);
  });

  it('gives steps without a share an even part of what the others leave', () => {
    const plan = reversePlan({
      missionReceived: at('08:00'),
      execution: at('17:00'), // 3 h of staff time
      steps: [{ id: 'a', share: 0.5 }, { id: 'b' }, { id: 'c' }],
    });
    expect(plan.steps.map((s) => hhmm(s.end))).toEqual(['09:30', '10:15', '11:00']);
  });
});

describe('formatDuration', () => {
  it('formats hours and minutes', () => {
    expect(formatDuration(160 * 60_000)).toBe('2 h 40 min');
    expect(formatDuration(120 * 60_000)).toBe('2 h');
    expect(formatDuration(5 * 60_000)).toBe('5 min');
  });
});

describe('staff share input', () => {
  it('reads fractions, percentages and decimals', () => {
    expect(parseStaffShare('1/3')).toBeCloseTo(1 / 3, 12);
    expect(parseStaffShare(' 1 / 4 ')).toBe(0.25);
    expect(parseStaffShare('25%')).toBe(0.25);
    expect(parseStaffShare('25')).toBe(0.25);
    expect(parseStaffShare('0.4')).toBe(0.4);
  });

  it('rejects values outside 0–1 and junk', () => {
    for (const bad of ['', '0', '1', '100%', '3/2', 'abc', '-0.2', '1/0']) expect(parseStaffShare(bad)).toBeNull();
  });

  it('shows doctrinal shares as fractions', () => {
    expect(formatStaffShare(0.3333333333)).toBe('1/3');
    expect(formatStaffShare(0.25)).toBe('1/4');
    expect(formatStaffShare(0.3)).toBe('30%');
  });
});
