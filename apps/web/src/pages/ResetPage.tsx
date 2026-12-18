import { SetPasswordBody } from '@openopord/domain';
import { Alert, Button, Spinner, TextField } from '@openopord/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api, errorMessage, fieldErrors } from '../api/client';
import { meQuery } from '../api/queries';
import { PublicPage } from './PublicPage';

export function ResetPage() {
  const { token } = useParams({ strict: false }) as { token: string };
  const reset = useQuery({
    queryKey: ['reset', token],
    queryFn: () => api.get<{ name: string; email: string | null }>(`/api/reset/${encodeURIComponent(token)}`),
    retry: false,
  });
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setFields({ confirm: 'The passwords do not match.' });
      return;
    }
    const parsed = SetPasswordBody.safeParse({ password });
    if (!parsed.success) {
      setFields({ password: parsed.error.issues[0]?.message ?? 'Check the password.' });
      return;
    }
    setBusy(true);
    try {
      await api.post(`/api/reset/${encodeURIComponent(token)}`, parsed.data);
      await queryClient.invalidateQueries();
      await queryClient.fetchQuery(meQuery);
      await navigate({ to: '/' });
    } catch (err) {
      setError(errorMessage(err));
      setFields(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };

  if (reset.isPending) {
    return (
      <PublicPage title="Set a new password">
        <Spinner label="Checking your link" />
      </PublicPage>
    );
  }
  if (reset.isError) {
    return (
      <PublicPage title="Link not valid">
        <Alert tone="danger">{errorMessage(reset.error)}</Alert>
      </PublicPage>
    );
  }
  return (
    <PublicPage title="Set a new password">
      <p className="text-sm">
        For <strong>{reset.data.name}</strong>
        {reset.data.email ? <> ({reset.data.email})</> : null}. Setting a password signs you out everywhere else.
      </p>
      {error ? (
        <Alert tone="danger" className="mt-4">
          {error}
        </Alert>
      ) : null}
      <form className="mt-4 flex flex-col gap-4" onSubmit={submit} noValidate>
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fields.password}
          required
        />
        <TextField
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={fields.confirm}
          required
        />
        <Button type="submit" variant="primary" busy={busy}>
          Set password and sign in
        </Button>
      </form>
    </PublicPage>
  );
}
