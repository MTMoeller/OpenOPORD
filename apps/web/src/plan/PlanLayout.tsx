import { canPlan, fragmentName, isPartnerPlanView, type PlanRole, ROLE_LABELS, type Role } from '@openopord/domain';
import { Alert, Badge, Button, Spinner } from '@openopord/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useParams } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import * as Y from 'yjs';
import { ApiError, errorMessage } from '../api/client';
import { packQuery, planMembersQuery, planQuery, unitsQuery, useMe } from '../api/queries';
import type { DoctrinePack, PlanView } from '../api/types';
import { useScreenContent } from '../components/marking';
import { PLAN_STATUS_LABELS } from '../lib/format';
import { PartnerView } from './PartnerView';
import {
  type ConnectionStatus,
  connectPlan,
  type LiveSession,
  PlanContext,
  type PlanContextValue,
  presenceColor,
  type SessionEnd,
  useCards,
  useDocuments,
  usePlan,
  usePresence,
  useYVersion,
} from './session';

export function PlanLayout() {
  const { planId } = useParams({ strict: false }) as { planId: string };
  const plan = useQuery(planQuery(planId));

  if (plan.isPending) {
    return (
      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-3 py-5">
        <Spinner label="Loading plan" />
      </main>
    );
  }
  if (plan.isError) {
    const status = plan.error instanceof ApiError ? plan.error.status : 0;
    return (
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-3 py-10">
        <h1 className="text-xl font-semibold">{status === 404 || status === 403 ? 'Plan not available' : 'Error'}</h1>
        <p className="mt-2 text-sm text-muted">
          {status === 404 || status === 403
            ? 'This plan does not exist or you do not have access to it.'
            : errorMessage(plan.error)}
        </p>
        <Link to="/" className="mt-4 inline-block font-medium text-accent underline">
          Go to your plans
        </Link>
      </main>
    );
  }
  if (isPartnerPlanView(plan.data)) return <PartnerView plan={plan.data} />;
  return <PlanWorkspace plan={plan.data} />;
}

function PlanWorkspace({ plan }: { plan: PlanView }) {
  const me = useMe();
  const queryClient = useQueryClient();
  const pack = useQuery(packQuery(plan.packId, plan.packVersion));
  const members = useQuery(planMembersQuery(plan.id));
  const [epoch, setEpoch] = useState(0);
  const [session, setSession] = useState<LiveSession | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [synced, setSynced] = useState(false);
  const [ended, setEnded] = useState<SessionEnd | null>(null);
  const [halted, setHalted] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: epoch restarts the session on purpose.
  useEffect(() => {
    setSynced(false);
    setHalted(false);
    const live = connectPlan(
      plan.id,
      { id: me.user.id, name: me.user.name },
      {
        onStatus: setStatus,
        onSynced: () => setSynced(true),
        onEnd: (end) => {
          setEnded(end);
          void queryClient.invalidateQueries({ queryKey: ['plan', plan.id] });
          // A refused edit or changed access: start over from the server's state. A refused sign-in waits for the
          // person, so a broken session does not retry in a loop.
          if (end.kind === 'auth') setHalted(true);
          else setEpoch((e) => e + 1);
        },
      },
    );
    setSession(live);
    return () => live.destroy();
  }, [plan.id, epoch, me.user.id, me.user.name, queryClient]);

  const value: PlanContextValue | null = useMemo(() => {
    if (!session || !pack.data) return null;
    const role = plan.myRole as PlanRole;
    return {
      plan,
      pack: pack.data,
      members: members.data ?? [],
      settings: me.markings,
      doc: session.doc,
      provider: session.provider,
      status,
      ctx: { role, userId: me.user.id, staffSection: plan.myStaffSection },
      readOnly: !canPlan(role, 'plan.edit') && !canPlan(role, 'plan.editRestricted'),
      actor: { userId: me.user.id },
      user: { id: me.user.id, name: me.user.name, color: presenceColor(me.user.id) },
    };
  }, [session, pack.data, members.data, plan, me, status]);

  if (pack.isError) {
    return (
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-3 py-10">
        <Alert tone="danger" title="The plan’s doctrine pack could not be loaded">
          {errorMessage(pack.error)}
        </Alert>
      </main>
    );
  }
  if (!value) {
    return (
      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-3 py-5">
        <Spinner label="Opening plan" />
      </main>
    );
  }

  return (
    <PlanContext.Provider value={value}>
      <PlanMarking />
      <main id="main" className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-3 pt-4 pb-6 sm:px-5">
        <PlanHeader pack={pack.data as DoctrinePack} synced={synced} />
        {ended ? (
          <Alert
            tone={ended.kind === 'forbidden' ? 'warning' : 'danger'}
            className="mt-3"
            title={
              ended.kind === 'forbidden'
                ? 'Your last change was not saved'
                : ended.kind === 'access-changed'
                  ? 'Your access to this plan changed'
                  : 'Live editing is not available'
            }
            action={
              halted ? (
                <Button size="sm" onClick={() => setEpoch((e) => e + 1)}>
                  Try again
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setEnded(null)}>
                  Dismiss
                </Button>
              )
            }
          >
            {ended.reason}
            {ended.kind === 'forbidden' ? ' The plan was reloaded from the server.' : null}
          </Alert>
        ) : null}
        {synced ? (
          <div className="mt-4 flex-1">
            <Outlet />
          </div>
        ) : (
          <div className="mt-6">{halted ? null : <Spinner label="Loading the plan’s content" />}</div>
        )}
      </main>
    </PlanContext.Provider>
  );
}

/** Raises the screen banner to the highest marking in the plan (Cards and order paragraphs). */
function PlanMarking() {
  const cards = useCards();
  const headingMarkings = useHeadingMarkings();
  const ids = useMemo(() => [...cards.map((c) => c.marking), ...headingMarkings], [cards, headingMarkings]);
  useScreenContent({ markingIds: ids });
  return null;
}

function useHeadingMarkings(): (string | null)[] {
  const { doc } = usePlan();
  const documents = useDocuments();
  const roots = useMemo(() => documents.map((d) => fragmentName(d.id)), [documents]);
  const v = useYVersion(doc, roots);
  // biome-ignore lint/correctness/useExhaustiveDependencies: v signals changes inside doc.
  return useMemo(() => {
    const out: (string | null)[] = [];
    for (const root of roots) {
      for (const node of doc.getXmlFragment(root).toArray()) {
        if (node instanceof Y.XmlElement && node.nodeName === 'orderHeading') {
          out.push((node.getAttribute('marking') as string | undefined) ?? null);
        }
      }
    }
    return out;
  }, [doc, v, roots]);
}

function PlanHeader({ pack, synced }: { pack: DoctrinePack; synced: boolean }) {
  const { plan, status, readOnly } = usePlan();
  const units = useQuery(unitsQuery);
  const presence = usePresence();
  const unit = units.data?.find((u) => u.id === plan.unitId);
  const others = presence.filter((p, i, all) => all.findIndex((x) => x.userId === p.userId) === i);
  const tab =
    'rounded-t px-2 py-2 text-sm font-medium whitespace-nowrap text-muted border-b-2 border-transparent hover:text-ink data-[status=active]:border-accent data-[status=active]:text-ink sm:px-3';
  const statusText =
    status === 'connected' && synced
      ? 'Live'
      : status === 'connecting'
        ? 'Connecting…'
        : 'Offline – changes sync when reconnected';

  return (
    <div>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="text-sm text-muted">{unit?.name ?? ''}</p>
          <h1 className="text-xl font-semibold break-words">{plan.title}</h1>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge tone="info">{PLAN_STATUS_LABELS[plan.status] ?? plan.status}</Badge>
            <Badge>{ROLE_LABELS[plan.myRole as Role] ?? plan.myRole}</Badge>
            {plan.myStaffSection ? <Badge>{plan.myStaffSection}</Badge> : null}
            {readOnly ? <Badge tone="warning">Read-only</Badge> : null}
            <Badge>{pack.manifest.name}</Badge>
          </div>
        </div>
        <div className="ml-auto flex flex-col items-end gap-1">
          <p className="flex items-center gap-1.5 text-sm" role="status">
            <span
              aria-hidden="true"
              className={`inline-block size-2.5 rounded-full ${status === 'connected' && synced ? 'bg-[#0b6e4f]' : status === 'connecting' ? 'bg-[#8a6d00]' : 'bg-danger'}`}
            />
            {statusText}
          </p>
          {others.length > 0 ? (
            <ul className="flex flex-wrap justify-end gap-1" aria-label="People in this plan now">
              {others.map((p) => (
                <li
                  key={p.clientId}
                  className="rounded-full px-2 py-0.5 text-xs font-medium text-white"
                  style={{ background: p.color }}
                >
                  {p.name}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      {pack.manifest.review.status === 'unreviewed' ? (
        <Alert tone="warning" className="mt-3" title="Unreviewed doctrine">
          The {pack.manifest.name} pack has not been reviewed by a subject-matter expert. Check steps, formats and
          planning factors against{' '}
          {pack.manifest.references.map((r) => r.title).join('; ') || 'the source publications'}.
        </Alert>
      ) : null}
      <nav aria-label="Plan" className="mt-4 flex flex-wrap gap-x-1 border-b border-line">
        <Link to="/plans/$planId" params={{ planId: plan.id }} className={tab} activeOptions={{ exact: true }}>
          Overview
        </Link>
        <Link to="/plans/$planId/cards" params={{ planId: plan.id }} className={tab}>
          Cards
        </Link>
        <Link to="/plans/$planId/documents" params={{ planId: plan.id }} className={tab}>
          Orders
        </Link>
        <Link to="/plans/$planId/history" params={{ planId: plan.id }} className={tab}>
          History
        </Link>
        <Link to="/plans/$planId/activity" params={{ planId: plan.id }} className={tab}>
          Activity
        </Link>
      </nav>
    </div>
  );
}
