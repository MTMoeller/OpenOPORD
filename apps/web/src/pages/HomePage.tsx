import {
  CreatePlanBody,
  fromZonedInput,
  isPartnerPlanView,
  isValidTimeZone,
  PLAN_TYPES,
  ROLE_LABELS,
  type Role,
} from '@openopord/domain';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogActions,
  EmptyState,
  SelectField,
  Spinner,
  TextAreaField,
  TextField,
} from '@openopord/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useMemo, useState } from 'react';
import { api, errorMessage, fieldErrors } from '../api/client';
import { packsQuery, plansQuery, unitsQuery, useMe } from '../api/queries';
import type { AnyPlanView, PlanView } from '../api/types';
import { Page } from '../components/AppLayout';
import { dtg, PLAN_STATUS_LABELS, PLAN_TYPE_LABELS } from '../lib/format';
import { creatableUnits, indent, unitTree } from '../lib/units';

export function HomePage() {
  const me = useMe();
  const plans = useQuery(plansQuery);
  const units = useQuery(unitsQuery);
  const [creating, setCreating] = useState(false);
  const canCreate = useMemo(() => creatableUnits(units.data ?? [], me.grants).size > 0, [units.data, me.grants]);

  const byUnit = useMemo(() => {
    const groups = new Map<string, AnyPlanView[]>();
    for (const p of plans.data ?? []) {
      const list = groups.get(p.unitId) ?? [];
      list.push(p);
      groups.set(p.unitId, list);
    }
    return unitTree(units.data ?? [])
      .filter(({ unit }) => groups.has(unit.id))
      .map(({ unit }) => ({ unit, plans: groups.get(unit.id) ?? [] }));
  }, [plans.data, units.data]);

  return (
    <Page
      title="Plans"
      wide
      actions={
        canCreate ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            New plan
          </Button>
        ) : null
      }
    >
      {plans.isPending || units.isPending ? <Spinner label="Loading plans" /> : null}
      {plans.isError ? <Alert tone="danger">{errorMessage(plans.error)}</Alert> : null}
      {plans.data && plans.data.length === 0 ? (
        <EmptyState title="No plans yet">
          {canCreate
            ? 'Create a plan for one of your units to start planning.'
            : 'Plans you are given access to appear here. Ask your planner or admin for access.'}
        </EmptyState>
      ) : null}
      <div className="flex flex-col gap-6">
        {byUnit.map(({ unit, plans: list }) => (
          <section key={unit.id} aria-labelledby={`unit-${unit.id}`}>
            <h2 id={`unit-${unit.id}`} className="mb-2 text-sm font-semibold tracking-wide text-muted uppercase">
              {unit.name}
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {list.map((p) => (
                <li key={p.id}>
                  <Link
                    to="/plans/$planId"
                    params={{ planId: p.id }}
                    className="block h-full rounded-lg border border-line bg-surface p-4 hover:border-accent focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <span className="block font-semibold text-ink">{p.title}</span>
                    <span className="mt-2 flex flex-wrap gap-1.5">
                      <Badge>{PLAN_TYPE_LABELS[p.type] ?? p.type}</Badge>
                      <Badge tone={p.status === 'draft' ? 'neutral' : 'info'}>
                        {PLAN_STATUS_LABELS[p.status] ?? p.status}
                      </Badge>
                      <Badge tone="neutral">{ROLE_LABELS[p.myRole as Role] ?? p.myRole}</Badge>
                    </span>
                    {isPartnerPlanView(p) ? null : (
                      <span className="mt-2 block text-sm text-muted">
                        Execution: <span className="font-mono">{dtg(p.executionAt, p.timeZone)}</span>
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {creating ? <NewPlanDialog onClose={() => setCreating(false)} /> : null}
    </Page>
  );
}

function NewPlanDialog({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const units = useQuery(unitsQuery);
  const packs = useQuery(packsQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const allowed = useMemo(() => creatableUnits(units.data ?? [], me.grants), [units.data, me.grants]);
  const unitOptions = unitTree(units.data ?? [])
    .filter(({ unit }) => allowed.has(unit.id))
    .map(({ unit, depth }) => ({ value: unit.id, label: `${indent(depth)}${unit.name}` }));
  const [form, setForm] = useState({
    title: '',
    type: 'operation',
    unitId: unitOptions[0]?.value ?? '',
    pack: 'us-army-mdmp',
    missionReceivedAt: '',
    executionAt: '',
    endAt: '',
    timeZone: 'UTC',
    areaOfOperations: '',
  });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const packOptions = (packs.data ?? []).map((p) => ({
    value: `${p.id}@${p.version}`,
    label: `${p.name} (${p.version})${p.review.status === 'unreviewed' ? ' – unreviewed' : ''}`,
  }));
  const selectedPack =
    packOptions.find((o) => o.value.startsWith(`${form.pack}@`))?.value ?? packOptions[0]?.value ?? '';
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [key]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const tz = isValidTimeZone(form.timeZone) ? form.timeZone : 'UTC';
    const toIso = (v: string) => (v ? (fromZonedInput(v, tz)?.toISOString() ?? 'invalid') : null);
    const [packId, packVersion] = selectedPack.split('@');
    const parsed = CreatePlanBody.safeParse({
      title: form.title,
      type: form.type,
      unitId: form.unitId,
      packId,
      packVersion,
      missionReceivedAt: toIso(form.missionReceivedAt),
      executionAt: toIso(form.executionAt),
      endAt: toIso(form.endAt),
      timeZone: form.timeZone,
      areaOfOperations: form.areaOfOperations,
    });
    if (!parsed.success) {
      setFields(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setBusy(true);
    setFields({});
    try {
      const plan = await api.post<PlanView>('/api/plans', parsed.data);
      await queryClient.invalidateQueries({ queryKey: plansQuery.queryKey });
      onClose();
      await navigate({ to: '/plans/$planId', params: { planId: plan.id } });
    } catch (err) {
      setError(errorMessage(err));
      setFields(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New plan"
      description="The plan starts with the doctrine pack’s process steps and order template."
    >
      {error ? (
        <Alert tone="danger" className="mb-3">
          {error}
        </Alert>
      ) : null}
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <TextField label="Title" value={form.title} onChange={set('title')} error={fields.title} required />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label="Type"
            value={form.type}
            onChange={set('type')}
            options={PLAN_TYPES.map((t) => ({ value: t, label: PLAN_TYPE_LABELS[t] ?? t }))}
          />
          <SelectField
            label="Unit"
            value={form.unitId}
            onChange={set('unitId')}
            options={unitOptions}
            error={fields.unitId}
          />
        </div>
        <SelectField
          label="Doctrine pack"
          value={selectedPack}
          onChange={(e) => setForm({ ...form, pack: e.target.value.split('@')[0] ?? '' })}
          options={packOptions}
          error={fields.packId}
          hint="Unreviewed packs have not been checked by a subject-matter expert yet."
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Mission received"
            type="datetime-local"
            value={form.missionReceivedAt}
            onChange={set('missionReceivedAt')}
            error={fields.missionReceivedAt}
          />
          <TextField
            label="Execution"
            type="datetime-local"
            value={form.executionAt}
            onChange={set('executionAt')}
            error={fields.executionAt}
          />
          <TextField
            label="End (optional)"
            type="datetime-local"
            value={form.endAt}
            onChange={set('endAt')}
            error={fields.endAt}
          />
          <TextField
            label="Time zone"
            value={form.timeZone}
            onChange={set('timeZone')}
            error={fields.timeZone}
            hint="An IANA name such as UTC or Europe/Berlin. Times above are in this zone."
          />
        </div>
        <TextAreaField
          label="Area of operations (optional)"
          value={form.areaOfOperations}
          onChange={set('areaOfOperations')}
          error={fields.areaOfOperations}
        />
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Create plan
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
