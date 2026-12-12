import { DEFAULT_MARKING_SETTINGS, ROLE_LABELS, ROLES, type Role } from '@openopord/domain';
import { Alert, Badge, Button, Dialog, DialogActions, SelectField, Spinner, TextField } from '@openopord/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, errorMessage, fieldErrors } from '../../api/client';
import { adminPlansQuery, membersQuery, orgQuery, unitsQuery, useMe } from '../../api/queries';
import type { GrantView, MemberView } from '../../api/types';
import { when } from '../../lib/format';
import { indent, unitTree } from '../../lib/units';

export function MembersTab() {
  const me = useMe();
  const members = useQuery(membersQuery);
  const units = useQuery(unitsQuery);
  const plans = useQuery(adminPlansQuery);
  const queryClient = useQueryClient();
  const [granting, setGranting] = useState<MemberView | null>(null);
  const [resetLink, setResetLink] = useState<{ name: string; url: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  if (members.isPending) return <Spinner label="Loading members" />;
  if (members.isError) return <Alert tone="danger">{errorMessage(members.error)}</Alert>;

  const refresh = () => queryClient.invalidateQueries({ queryKey: membersQuery.queryKey });
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const grantLabel = (g: GrantView) => {
    const scope = g.unitId
      ? (units.data?.find((u) => u.id === g.unitId)?.name ?? 'unit')
      : (plans.data?.find((p) => p.id === g.planId)?.title ?? 'plan');
    return [ROLE_LABELS[g.role as Role] ?? g.role, scope, g.staffSection, g.releasabilityGroup]
      .filter(Boolean)
      .join(' · ');
  };
  const shown = members.data.filter((m) =>
    `${m.name} ${m.email ?? ''} ${m.rankOrTitle ?? ''}`.toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <div>
      {error ? (
        <Alert tone="danger" className="mb-3">
          {error}
        </Alert>
      ) : null}
      <TextField
        label="Filter members"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        className="max-w-sm"
        type="search"
      />
      <ul className="mt-4 flex flex-col gap-3">
        {shown.map((m) => (
          <li key={m.id} className="rounded-lg border border-line bg-surface p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {m.rankOrTitle ? `${m.rankOrTitle} ` : ''}
                {m.name}
              </span>
              {m.disabled ? <Badge tone="danger">Disabled</Badge> : null}
              {!m.hasPassword ? <Badge tone="info">Organization sign-in</Badge> : null}
              <span className="text-sm break-all text-muted">{m.email}</span>
              <span className="ml-auto text-xs text-muted">Last sign-in: {when(m.lastLoginAt)}</span>
            </div>
            <ul className="mt-2 flex flex-wrap gap-2" aria-label={`Roles of ${m.name}`}>
              {m.grants.map((g) => (
                <li
                  key={g.id}
                  className="flex items-center gap-1 rounded border border-line bg-subtle px-2 py-0.5 text-sm"
                >
                  {grantLabel(g)}
                  <button
                    type="button"
                    className="ml-1 rounded px-1 text-muted hover:text-danger focus-visible:outline-2 focus-visible:outline-focus"
                    onClick={() => act(() => api.delete(`/api/admin/grants/${g.id}`))}
                  >
                    <span aria-hidden="true">×</span>
                    <span className="sr-only">
                      Remove role {grantLabel(g)} from {m.name}
                    </span>
                  </button>
                </li>
              ))}
              {m.grants.length === 0 ? <li className="text-sm text-muted">No roles</li> : null}
            </ul>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setGranting(m)}>
                Add role<span className="sr-only"> for {m.name}</span>
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  act(async () => {
                    const link = await api.post<{ url: string; expiresAt: string }>(
                      `/api/admin/members/${m.id}/reset-link`,
                    );
                    setResetLink({ name: m.name, ...link });
                  })
                }
              >
                Password reset link<span className="sr-only"> for {m.name}</span>
              </Button>
              {m.id !== me.user.id ? (
                <Button
                  size="sm"
                  variant={m.disabled ? 'secondary' : 'danger'}
                  onClick={() => act(() => api.patch(`/api/admin/members/${m.id}`, { disabled: !m.disabled }))}
                >
                  {m.disabled ? 'Enable' : 'Disable'}
                  <span className="sr-only"> {m.name}</span>
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {granting ? <GrantDialog member={granting} onClose={() => setGranting(null)} onSaved={refresh} /> : null}
      {resetLink ? (
        <Dialog
          open
          onOpenChange={(open) => !open && setResetLink(null)}
          title={`Reset link for ${resetLink.name}`}
          description="Give this link to the person through a trusted channel. It works once and expires in 24 hours."
        >
          <LinkBox url={resetLink.url} />
          <DialogActions>
            <Button variant="primary" onClick={() => setResetLink(null)}>
              Done
            </Button>
          </DialogActions>
        </Dialog>
      ) : null}
    </div>
  );
}

export function LinkBox({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <TextField label="Link" value={url} readOnly onFocus={(e) => e.currentTarget.select()} />
      <Button
        size="sm"
        className="self-start"
        onClick={async () => {
          await navigator.clipboard?.writeText(url).catch(() => {});
          setCopied(true);
        }}
      >
        {copied ? 'Copied' : 'Copy link'}
      </Button>
    </div>
  );
}

/** Role, scope (unit or one plan), staff section and releasability group, as the grant and invite forms share. */
export function useGrantForm(initial?: Partial<GrantFormState>) {
  const [form, setForm] = useState<GrantFormState>({
    role: 'planner',
    scope: 'unit',
    unitId: '',
    planId: '',
    staffSection: '',
    releasabilityGroup: '',
    ...initial,
  });
  return { form, setForm };
}

export interface GrantFormState {
  role: string;
  scope: 'unit' | 'plan';
  unitId: string;
  planId: string;
  staffSection: string;
  releasabilityGroup: string;
}

export function grantBody(form: GrantFormState) {
  return {
    role: form.role,
    unitId: form.role === 'org_admin' || form.scope !== 'unit' ? null : form.unitId || null,
    planId: form.role === 'org_admin' || form.scope !== 'plan' ? null : form.planId || null,
    staffSection: form.staffSection || null,
    releasabilityGroup: form.role === 'partner' ? form.releasabilityGroup || null : null,
  };
}

export function GrantFields({
  form,
  setForm,
  fields,
}: {
  form: GrantFormState;
  setForm: (f: GrantFormState) => void;
  fields: Record<string, string>;
}) {
  const units = useQuery(unitsQuery);
  const plans = useQuery(adminPlansQuery);
  const org = useQuery(orgQuery);
  const groups = (org.data?.settings.markings ?? DEFAULT_MARKING_SETTINGS).releasability;
  const isAdmin = form.role === 'org_admin';
  return (
    <>
      <SelectField
        label="Role"
        value={form.role}
        onChange={(e) =>
          setForm({ ...form, role: e.target.value, scope: e.target.value === 'partner' ? 'plan' : form.scope })
        }
        options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
        error={fields.role}
      />
      {!isAdmin ? (
        <SelectField
          label="Applies to"
          value={form.scope}
          onChange={(e) => setForm({ ...form, scope: e.target.value as 'unit' | 'plan' })}
          options={[
            { value: 'unit', label: 'A unit and the units below it' },
            { value: 'plan', label: 'One plan' },
          ]}
        />
      ) : null}
      {!isAdmin && form.scope === 'unit' ? (
        <SelectField
          label="Unit"
          value={form.unitId}
          onChange={(e) => setForm({ ...form, unitId: e.target.value })}
          options={unitTree(units.data ?? []).map(({ unit, depth }) => ({
            value: unit.id,
            label: `${indent(depth)}${unit.name}`,
          }))}
          placeholder="Choose a unit"
          error={fields.unitId}
        />
      ) : null}
      {!isAdmin && form.scope === 'plan' ? (
        <SelectField
          label="Plan"
          value={form.planId}
          onChange={(e) => setForm({ ...form, planId: e.target.value })}
          options={(plans.data ?? []).map((p) => ({ value: p.id, label: p.title }))}
          placeholder="Choose a plan"
          error={fields.planId}
        />
      ) : null}
      {form.role === 'section_lead' || form.role === 'contributor' ? (
        <TextField
          label="Staff section"
          value={form.staffSection}
          onChange={(e) => setForm({ ...form, staffSection: e.target.value })}
          hint="As the doctrine pack names it, for example S2 or G4."
          error={fields.staffSection}
        />
      ) : null}
      {form.role === 'partner' ? (
        <SelectField
          label="Releasability group"
          value={form.releasabilityGroup}
          onChange={(e) => setForm({ ...form, releasabilityGroup: e.target.value })}
          options={groups.map((g) => ({ value: g.id, label: g.label }))}
          placeholder="Choose a group"
          error={fields.releasabilityGroup}
        />
      ) : null}
    </>
  );
}

function GrantDialog({ member, onClose, onSaved }: { member: MemberView; onClose: () => void; onSaved: () => void }) {
  const { form, setForm } = useGrantForm();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post(`/api/admin/members/${member.id}/grants`, grantBody(form));
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setFields(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={`Add a role for ${member.name}`}>
      {error ? (
        <Alert tone="danger" className="mb-3">
          {error}
        </Alert>
      ) : null}
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <GrantFields form={form} setForm={setForm} fields={fields} />
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Add role
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
