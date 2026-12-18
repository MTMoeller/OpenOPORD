import { AcceptInviteBody } from '@openopord/domain';
import { Alert, Button, Spinner, TextField } from '@openopord/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api, errorMessage, fieldErrors } from '../api/client';
import { configQuery, meQuery } from '../api/queries';
import type { InviteInfo } from '../api/types';
import { PublicPage } from './PublicPage';

export function InvitePage() {
  const { token } = useParams({ strict: false }) as { token: string };
  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api.get<InviteInfo>(`/api/invites/${encodeURIComponent(token)}`),
    retry: false,
  });
  const me = useQuery(meQuery);
  const config = useQuery(configQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', rankOrTitle: '', email: '', password: '', confirm: '' });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const finish = async () => {
    await queryClient.invalidateQueries();
    await queryClient.fetchQuery(meQuery);
    await navigate({ to: '/' });
  };

  const acceptSignedIn = async () => {
    setBusy(true);
    try {
      await api.post(`/api/invites/${encodeURIComponent(token)}/accept`, {});
      await finish();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.password !== form.confirm) {
      setFields({ confirm: 'The passwords do not match.' });
      return;
    }
    const body = {
      name: form.name,
      rankOrTitle: form.rankOrTitle || undefined,
      email: invite.data?.email ? undefined : form.email,
      password: form.password,
    };
    const parsed = AcceptInviteBody.safeParse(body);
    if (!parsed.success) {
      setFields(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setBusy(true);
    setFields({});
    try {
      await api.post(`/api/invites/${encodeURIComponent(token)}/accept`, parsed.data);
      await finish();
    } catch (err) {
      setError(errorMessage(err));
      setFields(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };

  if (invite.isPending) {
    return (
      <PublicPage title="Join your organization">
        <Spinner label="Checking your invite" />
      </PublicPage>
    );
  }
  if (invite.isError) {
    return (
      <PublicPage title="Invite not valid">
        <Alert tone="danger">{errorMessage(invite.error)}</Alert>
      </PublicPage>
    );
  }
  const info = invite.data;
  const scope = [info.unitName, info.planTitle, info.staffSection].filter(Boolean).join(' · ');

  return (
    <PublicPage title={`Join ${info.orgName}`}>
      <p className="text-sm">
        You are invited as <strong>{info.roleLabel}</strong>
        {scope ? <> for {scope}</> : null}.
      </p>
      {error ? (
        <Alert tone="danger" className="mt-4">
          {error}
        </Alert>
      ) : null}
      {me.data ? (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-sm">
            You are signed in as <strong>{me.data.user.name}</strong>. Accepting adds this role to your account.
          </p>
          <Button variant="primary" busy={busy} onClick={acceptSignedIn}>
            Accept invite
          </Button>
        </div>
      ) : (
        <>
          <form className="mt-4 flex flex-col gap-4" onSubmit={submit} noValidate>
            <TextField
              label="Full name"
              autoComplete="name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              error={fields.name}
              required
            />
            <TextField
              label="Rank or title (optional)"
              value={form.rankOrTitle}
              onChange={(e) => setForm({ ...form, rankOrTitle: e.target.value })}
              error={fields.rankOrTitle}
            />
            {info.email ? (
              <TextField label="Email" value={info.email} readOnly hint="Your admin set this address." />
            ) : (
              <TextField
                label="Email"
                type="email"
                autoComplete="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                error={fields.email}
                required
              />
            )}
            <TextField
              label="Password"
              type="password"
              autoComplete="new-password"
              hint="At least 12 characters."
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              error={fields.password}
              required
            />
            <TextField
              label="Confirm password"
              type="password"
              autoComplete="new-password"
              value={form.confirm}
              onChange={(e) => setForm({ ...form, confirm: e.target.value })}
              error={fields.confirm}
              required
            />
            <Button type="submit" variant="primary" busy={busy}>
              Create account and join
            </Button>
          </form>
          {config.data?.oidc ? (
            <div className="mt-6 border-t border-line pt-4">
              <a
                className="flex min-h-9 w-full items-center justify-center rounded-md border border-line-strong bg-surface px-3 text-sm font-medium hover:bg-subtle"
                href={`/api/auth/oidc/start?invite=${encodeURIComponent(token)}`}
              >
                {config.data.oidc.label}
              </a>
            </div>
          ) : null}
        </>
      )}
    </PublicPage>
  );
}
