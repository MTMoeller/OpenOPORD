import { ChangePasswordBody, ROLE_LABELS, type Role } from '@openopord/domain';
import { Alert, Button, TextField } from '@openopord/ui';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, errorMessage, fieldErrors } from '../api/client';
import { unitsQuery, useMe } from '../api/queries';
import { Page } from '../components/AppLayout';

export function AccountPage() {
  const me = useMe();
  const units = useQuery(unitsQuery);
  const unitName = (id: string | null) => units.data?.find((u) => u.id === id)?.name ?? '';
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.newPassword !== form.confirm) {
      setFields({ confirm: 'The passwords do not match.' });
      return;
    }
    const parsed = ChangePasswordBody.safeParse({
      currentPassword: form.currentPassword,
      newPassword: form.newPassword,
    });
    if (!parsed.success) {
      setFields(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setBusy(true);
    setFields({});
    try {
      await api.post('/api/auth/password', parsed.data);
      setResult({ tone: 'success', text: 'Password changed. Your other sessions were signed out.' });
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
    } catch (err) {
      setResult({ tone: 'danger', text: errorMessage(err) });
      setFields(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Your account">
      <section aria-labelledby="profile" className="rounded-lg border border-line bg-surface p-4">
        <h2 id="profile" className="font-semibold">
          Profile
        </h2>
        <dl className="mt-2 grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
          <dt className="text-muted">Name</dt>
          <dd>{me.user.name}</dd>
          <dt className="text-muted">Rank or title</dt>
          <dd>{me.user.rankOrTitle ?? '—'}</dd>
          <dt className="text-muted">Email</dt>
          <dd className="break-all">{me.user.email ?? '—'}</dd>
          <dt className="text-muted">Organization</dt>
          <dd>{me.org.name}</dd>
        </dl>
        <h3 className="mt-4 text-sm font-semibold">Roles</h3>
        <ul className="mt-1 list-disc pl-5 text-sm">
          {me.grants.map((g) => (
            <li key={g.id}>
              {ROLE_LABELS[g.role as Role] ?? g.role}
              {g.unitId ? ` · ${unitName(g.unitId)}` : ''}
              {g.staffSection ? ` · ${g.staffSection}` : ''}
              {g.planId ? ' · one plan' : ''}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">Your admin manages your name, rank and roles.</p>
      </section>

      {me.user.hasPassword ? (
        <section aria-labelledby="password" className="mt-4 rounded-lg border border-line bg-surface p-4">
          <h2 id="password" className="font-semibold">
            Change password
          </h2>
          {result ? (
            <Alert tone={result.tone} className="mt-3">
              {result.text}
            </Alert>
          ) : null}
          <form className="mt-3 flex max-w-sm flex-col gap-4" onSubmit={submit} noValidate>
            <TextField
              label="Current password"
              type="password"
              autoComplete="current-password"
              value={form.currentPassword}
              onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
              error={fields.currentPassword}
            />
            <TextField
              label="New password"
              type="password"
              autoComplete="new-password"
              hint="At least 12 characters."
              value={form.newPassword}
              onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
              error={fields.newPassword}
            />
            <TextField
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              value={form.confirm}
              onChange={(e) => setForm({ ...form, confirm: e.target.value })}
              error={fields.confirm}
            />
            <Button type="submit" variant="primary" busy={busy} className="self-start">
              Change password
            </Button>
          </form>
        </section>
      ) : (
        <p className="mt-4 text-sm text-muted">You sign in through your organization’s identity provider.</p>
      )}
    </Page>
  );
}
