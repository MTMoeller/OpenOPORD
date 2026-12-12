import { packLists } from '@openopord/doctrine';
import {
  CARD_TYPE_DEFS,
  type FieldDef,
  fieldValueLabel,
  findMarking,
  formatMgrs,
  isCardType,
  type PackLists,
  portionMark,
} from '@openopord/domain';
import { Alert, Badge, EmptyState, Spinner } from '@openopord/ui';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../api/client';
import { packQuery, useMe } from '../api/queries';
import type { PlanView, ReleasableView } from '../api/types';
import { useScreenContent } from '../components/marking';
import { dtg } from '../lib/format';

/** Partners read only the Cards released to their group, from a server-filtered view; they never join live editing. */
export function PartnerView({ plan }: { plan: PlanView }) {
  const me = useMe();
  const view = useQuery({
    queryKey: ['plan', plan.id, 'releasable'],
    queryFn: () => api.get<ReleasableView>(`/api/plans/${plan.id}/releasable`),
    refetchInterval: 30_000,
  });
  const pack = useQuery(packQuery(plan.packId, plan.packVersion));
  const lists = packLists(pack.data);
  useScreenContent(
    view.data ? { markingIds: [view.data.overallMarking], releasabilityLabels: [view.data.groupLabel] } : null,
  );
  const titles = new Map((view.data?.cards ?? []).map((c) => [c.id, c.title]));
  const groups = new Map<string, ReleasableView['cards']>();
  for (const c of view.data?.cards ?? []) {
    const list = groups.get(c.type) ?? [];
    list.push(c);
    groups.set(c.type, list);
  }
  return (
    <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-3 py-5 sm:px-5">
      <h1 className="text-xl font-semibold">{plan.title}</h1>
      <p className="mt-1 text-sm text-muted">
        Execution <span className="font-mono">{dtg(plan.executionAt, plan.timeZone)}</span>. You see items released to{' '}
        {view.data?.groupLabel ?? 'your organization'}; the plan’s staff decide what is released.
      </p>
      {view.isPending ? <Spinner label="Loading released items" /> : null}
      {view.isError ? <Alert tone="danger">{errorMessage(view.error)}</Alert> : null}
      {view.data && view.data.cards.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="Nothing has been released to you yet" />
        </div>
      ) : null}
      <div className="mt-4 flex flex-col gap-5">
        {[...groups.entries()].map(([type, cards]) => (
          <section key={type} aria-labelledby={`type-${type}`}>
            <h2 id={`type-${type}`} className="text-sm font-semibold tracking-wide text-muted uppercase">
              {isCardType(type) ? CARD_TYPE_DEFS[type].plural : type}
            </h2>
            <ul className="mt-2 flex flex-col gap-2">
              {cards.map((c) => {
                const marking = findMarking(me.markings, c.marking);
                const def = isCardType(c.type) ? CARD_TYPE_DEFS[c.type] : null;
                return (
                  <li key={c.id} className="rounded-lg border border-line bg-surface p-3">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold">{marking ? portionMark(marking) : ''}</span>
                      <span className="font-medium">{c.title}</span>
                      {c.ownerSection ? <Badge>{c.ownerSection}</Badge> : null}
                    </p>
                    <dl className="mt-1 grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-0.5 text-sm">
                      {Object.entries(c.fields).map(([key, value]) => {
                        const field = def?.fields.find((f) => f.key === key);
                        return (
                          <div key={key} className="contents">
                            <dt className="text-muted">{field?.label ?? key}</dt>
                            <dd className="whitespace-pre-wrap">
                              {showValue(field, value, titles, plan.timeZone, lists)}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}

function showValue(
  field: FieldDef | undefined,
  value: unknown,
  titles: Map<string, string>,
  timeZone: string,
  lists: PackLists,
): string {
  const list = Array.isArray(value) ? value.map(String) : [String(value)];
  if (!field) return list.join(', ');
  switch (field.kind) {
    case 'cardRef':
    case 'cardRefs':
      return list
        .map((id) => titles.get(id) ?? '')
        .filter(Boolean)
        .join(', ');
    case 'datetime':
      return dtg(String(value), timeZone);
    case 'gridList':
      return list.map(formatMgrs).join('\n');
    default:
      return fieldValueLabel(field, value, lists);
  }
}
