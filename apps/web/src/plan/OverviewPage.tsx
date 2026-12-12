import {
  canEditStep,
  canPlan,
  formatDuration,
  formatStaffShare,
  fromZonedInput,
  isValidTimeZone,
  PLAN_STATUSES,
  PLAN_TYPES,
  type PlanRole,
  parseStaffShare,
  type ReversePlan,
  ReversePlanningError,
  reversePlan,
  STEP_STATUSES,
  type StepStatus,
  setStep,
  toZonedInput,
  UpdatePlanBody,
} from '@openopord/domain';
import { Alert, Badge, Button, Dialog, DialogActions, SelectField, TextAreaField, TextField } from '@openopord/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useMemo, useState } from 'react';
import { api, errorMessage, fieldErrors } from '../api/client';
import type { PlanView } from '../api/types';
import { dtg, PLAN_STATUS_LABELS, PLAN_TYPE_LABELS } from '../lib/format';
import { memberName, usePlan, useProcess } from './session';

const STEP_LABELS: Record<StepStatus, string> = {
  'not-started': 'Not started',
  'in-progress': 'In progress',
  done: 'Done',
};

export function OverviewPage() {
  const { plan, pack } = usePlan();
  const [editing, setEditing] = useState(false);
  const canEdit = canPlan(plan.myRole as PlanRole, 'plan.updateMeta');
  const schedule = useMemo((): { plan: ReversePlan | null; error: string | null } => {
    if (!plan.missionReceivedAt || !plan.executionAt) {
      return { plan: null, error: 'Set the mission received and execution times to plan backwards from execution.' };
    }
    try {
      return {
        plan: reversePlan({
          missionReceived: new Date(plan.missionReceivedAt),
          execution: new Date(plan.executionAt),
          staffFraction: plan.staffFraction,
          steps: pack.process.steps.map((s) => ({ id: s.id, share: s.share })),
        }),
        error: null,
      };
    } catch (error) {
      return { plan: null, error: error instanceof ReversePlanningError ? error.message : String(error) };
    }
  }, [plan, pack]);

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <TimelineSection schedule={schedule.plan} error={schedule.error} />
        <ProcessTracker schedule={schedule.plan} />
      </div>
      <div className="flex flex-col gap-5">
        <section aria-labelledby="key-times" className="rounded-lg border border-line bg-surface p-4">
          <div className="flex items-center gap-2">
            <h2 id="key-times" className="font-semibold">
              Plan details
            </h2>
            {canEdit ? (
              <Button size="sm" className="ml-auto" onClick={() => setEditing(true)}>
                Edit
              </Button>
            ) : null}
          </div>
          <dl className="mt-3 grid grid-cols-[9rem_1fr] gap-y-1.5 text-sm">
            <dt className="text-muted">Type</dt>
            <dd>{PLAN_TYPE_LABELS[plan.type] ?? plan.type}</dd>
            <dt className="text-muted">Status</dt>
            <dd>{PLAN_STATUS_LABELS[plan.status] ?? plan.status}</dd>
            <dt className="text-muted">Mission received</dt>
            <dd className="font-mono">{dtg(plan.missionReceivedAt, plan.timeZone)}</dd>
            <dt className="text-muted">Execution</dt>
            <dd className="font-mono">{dtg(plan.executionAt, plan.timeZone)}</dd>
            <dt className="text-muted">End</dt>
            <dd className="font-mono">{dtg(plan.endAt, plan.timeZone)}</dd>
            <dt className="text-muted">Time zone</dt>
            <dd>{plan.timeZone}</dd>
            <dt className="text-muted">Staff share of time</dt>
            <dd>{formatStaffShare(plan.staffFraction)}</dd>
            <dt className="text-muted">Doctrine pack</dt>
            <dd>
              {pack.manifest.name} {pack.manifest.version}
            </dd>
          </dl>
          {plan.areaOfOperations ? (
            <>
              <h3 className="mt-3 text-sm font-semibold">Area of operations</h3>
              <p className="mt-1 text-sm whitespace-pre-wrap">{plan.areaOfOperations}</p>
            </>
          ) : null}
        </section>
        <MembersSection />
      </div>
      {editing ? <EditPlanDialog plan={plan} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}

function TimelineSection({ schedule, error }: { schedule: ReversePlan | null; error: string | null }) {
  const { plan, pack } = usePlan();
  return (
    <section aria-labelledby="reverse" className="rounded-lg border border-line bg-surface p-4">
      <h2 id="reverse" className="font-semibold">
        Reverse planning
      </h2>
      {error || !schedule ? (
        <p className="mt-2 text-sm text-muted">{error}</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">
            The staff keeps {Math.round(plan.staffFraction * 100)}% of the {formatDuration(schedule.availableMs)}{' '}
            available ({pack.manifest.planningTime.source ?? 'pack planning time'}) and leaves the rest to subordinates.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <KeyTime
              label="Staff planning complete"
              value={dtg(schedule.staffPlanningComplete.toISOString(), plan.timeZone)}
              strong
            />
            <KeyTime label="Staff time" value={formatDuration(schedule.staffMs)} />
            <KeyTime label="Subordinates’ time" value={formatDuration(schedule.subordinateMs)} />
          </div>
          <div className="mt-4" aria-hidden="true">
            <div className="flex h-6 overflow-hidden rounded border border-line">
              <div className="bg-accent" style={{ width: `${(schedule.staffMs / schedule.availableMs) * 100}%` }} />
              <div className="flex-1 bg-[#cfe0f3]" />
            </div>
            <div className="mt-1 flex justify-between text-xs text-muted">
              <span>Mission received</span>
              <span>Execution</span>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function KeyTime({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-md border p-2 ${strong ? 'border-accent bg-accent-soft' : 'border-line'}`}>
      <p className="text-xs text-muted">{label}</p>
      <p className="font-mono text-sm font-semibold">{value}</p>
    </div>
  );
}

function ProcessTracker({ schedule }: { schedule: ReversePlan | null }) {
  const { plan, pack, doc, ctx, members } = usePlan();
  const process = useProcess();
  const [open, setOpen] = useState<string | null>(null);
  const isPlanner = ctx.role === 'planner' || ctx.role === 'commander';
  const now = Date.now();
  const writers = members.filter((m) => ['commander', 'planner', 'section_lead', 'contributor'].includes(m.role));

  return (
    <section aria-labelledby="process" className="rounded-lg border border-line bg-surface p-4">
      <h2 id="process" className="font-semibold">
        {pack.process.name}
      </h2>
      <ol className="mt-3 flex flex-col gap-2">
        {pack.process.steps.map((step, index) => {
          const state = process[step.id] ?? { owner: null, status: 'not-started' as StepStatus, due: null };
          const window = schedule?.steps.find((w) => w.id === step.id);
          const due = state.due ?? window?.end.toISOString() ?? null;
          const overdue = state.status !== 'done' && due !== null && new Date(due).getTime() < now;
          const editable = canEditStep(state, ctx);
          const expanded = open === step.id;
          return (
            <li key={step.id} className="rounded-md border border-line p-3" data-step={step.id}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {index + 1}. {step.title}
                </span>
                <Badge tone={state.status === 'done' ? 'success' : state.status === 'in-progress' ? 'info' : 'neutral'}>
                  {STEP_LABELS[state.status]}
                </Badge>
                {overdue ? <Badge tone="danger">Overdue</Badge> : null}
                {step.todo ? <Badge tone="warning">Needs SME review</Badge> : null}
              </div>
              <p className="mt-1 text-sm text-muted">{step.summary}</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                <div className="text-sm">
                  <span className="block text-xs text-muted">Due</span>
                  <span className="font-mono">{dtg(due, plan.timeZone)}</span>
                  {window && !state.due ? (
                    <span className="block text-xs text-muted">from reverse planning</span>
                  ) : null}
                </div>
                {isPlanner ? (
                  <SelectField
                    label="Owner"
                    value={state.owner ?? ''}
                    onChange={(e) => setStep(doc, step.id, { owner: e.target.value || null })}
                    options={writers.map((m) => ({ value: m.id, label: memberName(members, m.id) }))}
                    placeholder="Unassigned"
                  />
                ) : (
                  <div className="text-sm">
                    <span className="block text-xs text-muted">Owner</span>
                    {memberName(members, state.owner)}
                  </div>
                )}
                {editable ? (
                  <SelectField
                    label="Status"
                    value={state.status}
                    onChange={(e) => setStep(doc, step.id, { status: e.target.value as StepStatus })}
                    options={STEP_STATUSES.map((s) => ({ value: s, label: STEP_LABELS[s] }))}
                  />
                ) : null}
              </div>
              {step.inputs.length + step.outputs.length + step.checklist.length > 0 ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="mt-2"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : step.id)}
                >
                  {expanded ? 'Hide details' : 'Show inputs, outputs and checklist'}
                </Button>
              ) : null}
              {expanded ? (
                <div className="mt-2 grid gap-3 text-sm sm:grid-cols-3">
                  <StepList title="Inputs" items={step.inputs} />
                  <StepList title="Outputs" items={step.outputs} />
                  <StepList title="Checklist" items={step.checklist} />
                  {step.source ? <p className="text-xs text-muted sm:col-span-3">Source: {step.source}</p> : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function StepList({ title, items }: { title: string; items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="text-xs font-semibold text-muted uppercase">{title}</h3>
      <ul className="mt-1 list-disc pl-5">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

function MembersSection() {
  const { members } = usePlan();
  return (
    <section aria-labelledby="members" className="rounded-lg border border-line bg-surface p-4">
      <h2 id="members" className="font-semibold">
        Staff on this plan
      </h2>
      <ul className="mt-2 flex flex-col gap-1 text-sm">
        {members.map((m) => (
          <li key={`${m.id}-${m.role}`} className="flex flex-wrap justify-between gap-2">
            <span>{memberName(members, m.id)}</span>
            <span className="text-muted">
              {m.role.replace('_', ' ')}
              {m.staffSection ? ` · ${m.staffSection}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function EditPlanDialog({ plan, onClose }: { plan: PlanView; onClose: () => void }) {
  const queryClient = useQueryClient();
  const tz = plan.timeZone;
  const input = (iso: string | null) => (iso ? toZonedInput(new Date(iso), tz) : '');
  const [form, setForm] = useState({
    title: plan.title,
    type: plan.type as string,
    status: plan.status as string,
    missionReceivedAt: input(plan.missionReceivedAt),
    executionAt: input(plan.executionAt),
    endAt: input(plan.endAt),
    timeZone: plan.timeZone,
    staffFraction: formatStaffShare(plan.staffFraction),
    areaOfOperations: plan.areaOfOperations ?? '',
  });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [key]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const share = parseStaffShare(form.staffFraction);
    if (share === null) {
      setFields({ staffFraction: 'Enter a fraction such as 1/3 or a percentage such as 25%.' });
      return;
    }
    const zone = isValidTimeZone(form.timeZone) ? form.timeZone : tz;
    const toIso = (v: string) => (v ? (fromZonedInput(v, zone)?.toISOString() ?? 'invalid') : null);
    const parsed = UpdatePlanBody.safeParse({
      title: form.title,
      type: form.type,
      status: form.status,
      missionReceivedAt: toIso(form.missionReceivedAt),
      executionAt: toIso(form.executionAt),
      endAt: toIso(form.endAt),
      timeZone: form.timeZone,
      staffFraction: share,
      areaOfOperations: form.areaOfOperations,
    });
    if (!parsed.success) {
      setFields(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setBusy(true);
    try {
      await api.patch(`/api/plans/${plan.id}`, parsed.data);
      await queryClient.invalidateQueries({ queryKey: ['plan', plan.id] });
      await queryClient.invalidateQueries({ queryKey: ['plans'] });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setFields(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Edit plan details">
      {error ? (
        <Alert tone="danger" className="mb-3">
          {error}
        </Alert>
      ) : null}
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <TextField label="Title" value={form.title} onChange={set('title')} error={fields.title} />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label="Type"
            value={form.type}
            onChange={set('type')}
            options={PLAN_TYPES.map((t) => ({ value: t, label: PLAN_TYPE_LABELS[t] ?? t }))}
          />
          <SelectField
            label="Status"
            value={form.status}
            onChange={set('status')}
            options={PLAN_STATUSES.map((s) => ({ value: s, label: PLAN_STATUS_LABELS[s] ?? s }))}
            error={fields.status}
          />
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
            label="End"
            type="datetime-local"
            value={form.endAt}
            onChange={set('endAt')}
            error={fields.endAt}
          />
          <TextField label="Time zone" value={form.timeZone} onChange={set('timeZone')} error={fields.timeZone} />
          <TextField
            label="Staff share of time"
            value={form.staffFraction}
            onChange={set('staffFraction')}
            error={fields.staffFraction}
            hint="A fraction such as 1/3 (the 1/3–2/3 rule) or a percentage such as 25%."
          />
        </div>
        <TextAreaField
          label="Area of operations"
          value={form.areaOfOperations}
          onChange={set('areaOfOperations')}
          error={fields.areaOfOperations}
        />
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Save
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
