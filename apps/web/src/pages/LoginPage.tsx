import { LoginBody } from '@openopord/domain';
import { Alert, Button, TextField } from '@openopord/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../api/client';
import { configQuery, meQuery } from '../api/queries';
import { OIDC_ERRORS, safeReturnTo } from '../lib/navigation';
import { PublicPage } from './PublicPage';

export function LoginPage() {
  const search = useSearch({ strict: false }) as { error?: string; returnTo?: string };
  const config = useQuery(configQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(search.error ? (OIDC_ERRORS[search.error] ?? null) : null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const returnTo = safeReturnTo(search.returnTo);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = LoginBody.safeParse({ email, password });
    if (!parsed.success) {
      setFields(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      setError(null);
      return;
    }
    setBusy(true);
    setFields({});
    try {
      await api.post('/api/auth/login', parsed.data);
      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
      await queryClient.fetchQuery(meQuery);
      await navigate({ to: returnTo });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicPage title="Sign in">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <form className="mt-4 flex flex-col gap-4" onSubmit={submit} noValidate>
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fields.email}
          required
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fields.password}
          required
        />
        <Button type="submit" variant="primary" busy={busy}>
          Sign in
        </Button>
      </form>
      {config.data?.oidc ? (
        <div className="mt-6 border-t border-line pt-4">
          <a
            className="flex min-h-9 w-full items-center justify-center rounded-md border border-line-strong bg-surface px-3 text-sm font-medium hover:bg-subtle"
            href={`/api/auth/oidc/start?returnTo=${encodeURIComponent(returnTo)}`}
          >
            {config.data.oidc.label}
          </a>
        </div>
      ) : null}
      <p className="mt-6 text-sm text-muted">
        Forgot your password? Ask your organization admin for a reset link. New here? Use the invite link your admin
        sent you.
      </p>
    </PublicPage>
  );
}
