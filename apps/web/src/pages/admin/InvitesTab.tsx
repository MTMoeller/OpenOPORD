import { ROLE_LABELS, type Role } from '@openopord/domain';
import { Alert, Button, Dialog, DialogActions, EmptyState, Spinner, TextField } from '@openopord/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, errorMessage, fieldErrors } from '../../api/client';
import { adminPlansQuery, invitesQuery, unitsQuery } from '../../api/queries';
import { when } from '../../lib/format';
import { GrantFields, grantBody, LinkBox, useGrantForm } from './MembersTab';

export function InvitesTab() {
  const invites = useQuery(invitesQuery);
  const units = useQuery(unitsQuery);
  const plans = useQuery(adminPlansQuery);
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (invites.isPending) return <Spinner label="Loading invites" />;
  if (invites.isError) return <Alert tone="danger">{errorMessage(invites.error)}</Alert>;

  const revoke = async (id: string) => {
    setError(null);
    try {
      await api.delete(`/api/admin/invites/${id}`);
      await queryClient.invalidateQueries({ queryKey: invitesQuery.queryKey });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div>
      <p className="text-sm text-muted">
        Invite links let people create an account (or sign in with your organization’s identity provider) and receive a
        role. Links work once and expire after 7 days. No email is sent: share the link yourself.
      </p>
      {error ? (
        <Alert tone="danger" className="mt-3">
          {error}
        </Alert>
      ) : null}
      <Button variant="primary" className="mt-3" onClick={() => setCreating(true)}>
        Create invite
      </Button>
      {invites.data.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="No open invites" />
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Open invites</caption>
            <thead className="bg-subtle">
              <tr>
                <th scope="col" className="px-3 py-2">
                  For
                </th>
                <th scope="col" className="px-3 py-2">
                  Role
                </th>
                <th scope="col" className="px-3 py-2">
                  Expires
                </th>
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {invites.data.map((i) => (
                <tr key={i.id} className="border-t border-line">
                  <td className="px-3 py-2 break-all">{i.email ?? 'Anyone with the link'}</td>
                  <td className="px-3 py-2">
                    {ROLE_LABELS[i.role as Role] ?? i.role}
                    {i.unitId ? ` · ${units.data?.find((u) => u.id === i.unitId)?.name ?? ''}` : ''}
                    {i.planId ? ` · ${plans.data?.find((p) => p.id === i.planId)?.title ?? ''}` : ''}
                    {i.staffSection ? ` · ${i.staffSection}` : ''}
                  </td>
                  <td className="px-3 py-2">{when(i.expiresAt)}</td>
                  <td className="px-3 py-2 text-right">
                    <Button size="sm" variant="ghost" onClick={() => revoke(i.id)}>
                      Revoke<span className="sr-only"> invite for {i.email ?? 'anyone'}</span>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating ? <InviteDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { form, setForm } = useGrantForm();
  const [email, setEmail] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ url: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await api.post<{ url: string }>('/api/admin/invites', {
        ...grantBody(form),
        email: email || null,
      });
      setCreated(result);
      await queryClient.invalidateQueries({ queryKey: invitesQuery.queryKey });
    } catch (err) {
      setError(errorMessage(err));
      setFields(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title="Create invite">
      {created ? (
        <>
          <p className="mb-3 text-sm">Share this link with the person you are inviting.</p>
          <LinkBox url={created.url} />
          <DialogActions>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </DialogActions>
        </>
      ) : (
        <>
          {error ? (
            <Alert tone="danger" className="mb-3">
              {error}
            </Alert>
          ) : null}
          <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
            <TextField
              label="Email (optional)"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              hint="If set, only this address can accept the invite."
              error={fields.email}
            />
            <GrantFields form={form} setForm={setForm} fields={fields} />
            <DialogActions>
              <Button onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" busy={busy}>
                Create link
              </Button>
            </DialogActions>
          </form>
        </>
      )}
    </Dialog>
  );
}
