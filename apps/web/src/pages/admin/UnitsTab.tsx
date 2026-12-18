import { Alert, Button, Dialog, DialogActions, SelectField, Spinner, TextField } from '@openopord/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, errorMessage, fieldErrors } from '../../api/client';
import { unitsQuery } from '../../api/queries';
import type { UnitView } from '../../api/types';
import { indent, subtree, unitTree } from '../../lib/units';

export function UnitsTab() {
  const units = useQuery(unitsQuery);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ unit: UnitView | null; parentId: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (units.isPending) return <Spinner label="Loading units" />;
  if (units.isError) return <Alert tone="danger">{errorMessage(units.error)}</Alert>;

  const remove = async (unit: UnitView) => {
    if (!window.confirm(`Delete ${unit.name}? This cannot be undone.`)) return;
    setError(null);
    try {
      await api.delete(`/api/admin/units/${unit.id}`);
      await queryClient.invalidateQueries({ queryKey: unitsQuery.queryKey });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div>
      <p className="text-sm text-muted">
        Roles granted on a unit apply to every unit below it. Every plan belongs to one unit.
      </p>
      {error ? (
        <Alert tone="danger" className="mt-3">
          {error}
        </Alert>
      ) : null}
      <div className="mt-3">
        <Button variant="primary" onClick={() => setEditing({ unit: null, parentId: null })}>
          Add top-level unit
        </Button>
      </div>
      <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-surface" aria-label="Unit tree">
        {unitTree(units.data).map(({ unit, depth }) => (
          <li key={unit.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
            <span style={{ paddingLeft: `${depth * 1.25}rem` }} className="min-w-0 flex-1">
              <span className="font-medium">{unit.name}</span>
              {unit.shortName ? <span className="ml-2 text-sm text-muted">{unit.shortName}</span> : null}
              {unit.echelon ? <span className="ml-2 text-xs text-muted">({unit.echelon})</span> : null}
            </span>
            <Button size="sm" variant="ghost" onClick={() => setEditing({ unit: null, parentId: unit.id })}>
              Add subordinate<span className="sr-only"> to {unit.name}</span>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing({ unit, parentId: unit.parentId })}>
              Edit<span className="sr-only"> {unit.name}</span>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => remove(unit)}>
              Delete<span className="sr-only"> {unit.name}</span>
            </Button>
          </li>
        ))}
      </ul>
      {editing ? (
        <UnitDialog
          units={units.data}
          unit={editing.unit}
          parentId={editing.parentId}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function UnitDialog({
  units,
  unit,
  parentId,
  onClose,
}: {
  units: UnitView[];
  unit: UnitView | null;
  parentId: string | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: unit?.name ?? '',
    shortName: unit?.shortName ?? '',
    echelon: unit?.echelon ?? '',
    parentId: parentId ?? '',
  });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const excluded = unit ? subtree(units, unit.id) : new Set<string>();
  const parentOptions = unitTree(units)
    .filter(({ unit: u }) => !excluded.has(u.id))
    .map(({ unit: u, depth }) => ({ value: u.id, label: `${indent(depth)}${u.name}` }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const body = { ...form, parentId: form.parentId || null };
    try {
      if (unit) await api.patch(`/api/admin/units/${unit.id}`, body);
      else await api.post('/api/admin/units', body);
      await queryClient.invalidateQueries({ queryKey: unitsQuery.queryKey });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setFields(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={unit ? `Edit ${unit.name}` : 'Add unit'}>
      {error ? (
        <Alert tone="danger" className="mb-3">
          {error}
        </Alert>
      ) : null}
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <TextField
          label="Name"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          error={fields.name}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Short name (optional)"
            value={form.shortName}
            onChange={(e) => setForm({ ...form, shortName: e.target.value })}
            error={fields.shortName}
          />
          <TextField
            label="Echelon (optional)"
            value={form.echelon}
            onChange={(e) => setForm({ ...form, echelon: e.target.value })}
            hint="For example division, brigade, battalion."
            error={fields.echelon}
          />
        </div>
        <SelectField
          label="Parent unit"
          value={form.parentId}
          onChange={(e) => setForm({ ...form, parentId: e.target.value })}
          options={parentOptions}
          placeholder="None (top level)"
          error={fields.parentId}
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
