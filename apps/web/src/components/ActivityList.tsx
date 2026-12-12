import { EmptyState } from '@openopord/ui';
import type { ActivityView } from '../api/types';
import { when } from '../lib/format';

/** The append-only activity log, newest first. */
export function ActivityList({ items }: { items: readonly ActivityView[] }) {
  if (items.length === 0) return <EmptyState title="No activity yet" />;
  return (
    <ol className="divide-y divide-line rounded-lg border border-line bg-surface">
      {items.map((a) => (
        <li key={a.id} className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:items-baseline sm:gap-3">
          <time dateTime={a.createdAt} className="shrink-0 text-xs text-muted sm:w-40">
            {when(a.createdAt)}
          </time>
          <span className="text-sm">
            {a.actorKind === 'system' ? <span className="text-muted">System: </span> : null}
            {a.summary}
          </span>
        </li>
      ))}
    </ol>
  );
}
