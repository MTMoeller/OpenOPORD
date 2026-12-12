import { formatDtg } from '@openopord/domain';

/** "111040Z DEC 26" in the plan's time zone, or a dash. */
export function dtg(iso: string | null | undefined, timeZone = 'UTC'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : formatDtg(d, timeZone);
}

const stamp = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** A timestamp in the viewer's own time zone, for logs and history. */
export function when(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : stamp.format(d);
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const PLAN_TYPE_LABELS: Record<string, string> = {
  operation: 'Operation',
  exercise: 'Exercise',
  contingency: 'Contingency',
  support: 'Support',
};

export const PLAN_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  issued: 'Issued',
  executing: 'Executing',
  complete: 'Complete',
};
