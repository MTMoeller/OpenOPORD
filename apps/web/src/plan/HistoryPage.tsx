import { canPlan, findMarking, type PlanRole } from '@openopord/domain';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogActions,
  EmptyState,
  SelectField,
  Spinner,
  TextField,
} from '@openopord/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../api/client';
import { snapshotsQuery } from '../api/queries';
import type { PlanComparisonView, SnapshotView } from '../api/types';
import { useScreenContent } from '../components/marking';
import { bytes, when } from '../lib/format';
import { usePlan } from './session';

const KIND_LABELS: Record<SnapshotView['kind'], string> = {
  issue: 'Issued order',
  manual: 'Saved version',
  'pre-restore': 'Before restore',
};

export function HistoryPage() {
  const { plan, settings } = usePlan();
  const snapshots = useQuery(snapshotsQuery(plan.id));
  const queryClient = useQueryClient();
  const role = plan.myRole as PlanRole;
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState<SnapshotView | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('live');
  const [result, setResult] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  if (snapshots.isPending) return <Spinner label="Loading versions" />;
  if (snapshots.isError) return <Alert tone="danger">{errorMessage(snapshots.error)}</Alert>;
  const list = snapshots.data;
  const options = list.map((s) => ({
    value: s.id,
    label: `Version ${s.number}${s.orderNumber ? ` – ${s.orderNumber}` : s.label ? ` – ${s.label}` : ''}`,
  }));

  return (
    <div className="flex flex-col gap-5">
      {result ? <Alert tone={result.tone}>{result.text}</Alert> : null}
      <section aria-labelledby="versions">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 id="versions" className="text-lg font-semibold">
            Versions
          </h2>
          {canPlan(role, 'plan.snapshot') ? (
            <Button className="ml-auto" onClick={() => setSaving(true)}>
              Save a version
            </Button>
          ) : null}
        </div>
        {list.length === 0 ? (
          <EmptyState title="No saved versions yet">
            Issuing an order or saving a version records the whole plan.
          </EmptyState>
        ) : (
          <ol className="divide-y divide-line rounded-lg border border-line bg-surface">
            {list.map((s) => {
              const marking = findMarking(settings, s.overallMarking);
              return (
                <li key={s.id} className="flex flex-col gap-1 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">Version {s.number}</span>
                    <Badge tone={s.kind === 'issue' ? 'info' : 'neutral'}>{KIND_LABELS[s.kind]}</Badge>
                    {s.orderNumber ? <Badge tone="info">{s.orderNumber}</Badge> : null}
                    <span
                      className="rounded px-1.5 py-px text-xs font-bold"
                      style={{ background: marking?.bannerColor ?? '#333', color: marking?.textColor ?? '#fff' }}
                    >
                      {marking?.label ?? s.overallMarking}
                    </span>
                    {s.label ? <span className="text-sm">{s.label}</span> : null}
                    <span className="ml-auto text-xs text-muted">
                      {s.createdByName ?? 'System'}, {when(s.createdAt)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {s.exports.map((f) => (
                      <a
                        key={f.id}
                        href={`/api/exports/${f.id}`}
                        download
                        className="text-sm font-medium text-accent underline"
                      >
                        {f.format.toUpperCase()}
                        <span className="sr-only"> {f.filename}</span> ({bytes(f.size)})
                      </a>
                    ))}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setFrom(s.id);
                        setTo('live');
                        document.getElementById('compare')?.scrollIntoView({ behavior: 'smooth' });
                      }}
                    >
                      Compare with now<span className="sr-only"> (version {s.number})</span>
                    </Button>
                    {canPlan(role, 'plan.restore') ? (
                      <Button size="sm" variant="ghost" onClick={() => setRestoring(s)}>
                        Restore<span className="sr-only"> version {s.number}</span>
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section aria-labelledby="compare" className="rounded-lg border border-line bg-surface p-4">
        <h2 id="compare" className="text-lg font-semibold">
          Compare
        </h2>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <SelectField
            label="From"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            options={options}
            placeholder="Choose a version"
          />
          <SelectField
            label="To"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            options={[{ value: 'live', label: 'The plan now' }, ...options]}
          />
        </div>
        {from ? (
          <Comparison planId={plan.id} from={from} to={to} />
        ) : (
          <p className="mt-3 text-sm text-muted">Choose a version to compare.</p>
        )}
      </section>

      {saving ? (
        <SaveVersionDialog
          onClose={() => setSaving(false)}
          onSaved={async () => {
            await queryClient.invalidateQueries({ queryKey: snapshotsQuery(plan.id).queryKey });
            setResult({ tone: 'success', text: 'Version saved.' });
          }}
        />
      ) : null}
      {restoring ? (
        <Dialog
          open
          onOpenChange={(o) => !o && setRestoring(null)}
          title={`Restore version ${restoring.number}?`}
          description="The plan’s Cards, documents and process go back to this version for everyone. The current state is saved first as a version, so this can be undone."
        >
          <DialogActions>
            <Button onClick={() => setRestoring(null)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={async () => {
                const target = restoring;
                setRestoring(null);
                try {
                  await api.post(`/api/plans/${plan.id}/snapshots/${target.id}/restore`);
                  await queryClient.invalidateQueries({ queryKey: snapshotsQuery(plan.id).queryKey });
                  setResult({
                    tone: 'success',
                    text: `Restored version ${target.number}. The previous state was saved as a version.`,
                  });
                } catch (err) {
                  setResult({ tone: 'danger', text: errorMessage(err) });
                }
              }}
            >
              Restore
            </Button>
          </DialogActions>
        </Dialog>
      ) : null}
    </div>
  );
}

function SaveVersionDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const { plan } = usePlan();
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post(`/api/plans/${plan.id}/snapshots`, { label: label || null });
      await onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Save a version">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <form onSubmit={submit} className="flex flex-col gap-3">
        <TextField
          label="Label (optional)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="For example: Mission analysis brief"
        />
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Save version
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function Comparison({ planId, from, to }: { planId: string; from: string; to: string }) {
  const result = useQuery({
    queryKey: ['plan', planId, 'compare', from, to],
    queryFn: () => api.get<PlanComparisonView>(`/api/plans/${planId}/compare?from=${from}&to=${to}`),
  });
  // The comparison shows text from older versions, which may be marked higher than the live plan.
  useScreenContent(result.data ? { markingIds: [result.data.overallMarking] } : null);
  if (result.isPending) return <Spinner label="Comparing" />;
  if (result.isError) return <Alert tone="danger">{errorMessage(result.error)}</Alert>;
  const { cards, documents, process } = result.data;
  if (cards.length + documents.length + process.length === 0) {
    return <p className="mt-3 text-sm text-muted">No differences.</p>;
  }
  const tone = (c: string) => (c === 'added' ? 'success' : c === 'removed' ? 'danger' : 'info');
  return (
    <div className="mt-4 flex flex-col gap-4">
      {documents.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold">Documents</h3>
          <ul className="mt-1 flex flex-col gap-2">
            {documents.map((d) => (
              <li key={d.id} className="rounded border border-line p-2">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {d.title} <Badge tone={tone(d.change)}>{d.change}</Badge>
                </p>
                {d.sections.map((s) => (
                  <Change key={s.label} label={s.label} before={s.before} after={s.after} />
                ))}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {cards.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold">Cards</h3>
          <ul className="mt-1 flex flex-col gap-2">
            {cards.map((c) => (
              <li key={c.id} className="rounded border border-line p-2">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {c.type}: {c.title} <Badge tone={tone(c.change)}>{c.change}</Badge>
                </p>
                {c.fields.map((f) => (
                  <Change key={f.key} label={f.label} before={f.before} after={f.after} />
                ))}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {process.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold">Process</h3>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {process.map((p) => (
              <li key={p.stepId}>
                {p.stepId}: {p.before || '—'} → {p.after || '—'}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function Change({ label, before, after }: { label: string; before: string; after: string }) {
  return (
    <div className="mt-1 grid gap-1 text-sm sm:grid-cols-[10rem_1fr_1fr]">
      <span className="text-muted">{label}</span>
      <del className="rounded bg-danger-soft px-1 whitespace-pre-wrap text-danger-ink">{before || '—'}</del>
      <ins className="rounded bg-success-soft px-1 whitespace-pre-wrap text-success-ink no-underline">
        {after || '—'}
      </ins>
    </div>
  );
}
