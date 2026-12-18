import { Button } from '@openopord/ui';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { api } from '../api/client';
import { useMe } from '../api/queries';

/** The signed-in shell: header with navigation and the account menu. */
export function AppLayout() {
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const signOut = async () => {
    setBusy(true);
    try {
      await api.post('/api/auth/logout');
    } finally {
      // Leave the signed-in shell before dropping the cached data: the shell cannot render without the person.
      await navigate({ to: '/login' });
      queryClient.clear();
    }
  };

  const navClass =
    'rounded px-2 py-1.5 text-sm font-medium text-muted hover:bg-subtle hover:text-ink data-[status=active]:text-ink data-[status=active]:underline underline-offset-4';

  return (
    <>
      <header className="border-b border-line bg-surface" data-print-hide>
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
          <Link to="/" className="mr-2 font-bold tracking-tight text-ink">
            OpenOPORD
          </Link>
          <nav aria-label="Main" className="flex items-center gap-1">
            <Link to="/" className={navClass} activeOptions={{ exact: true }}>
              Plans
            </Link>
            {me.isOrgAdmin ? (
              <Link to="/admin" className={navClass}>
                Admin
              </Link>
            ) : null}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Link to="/account" className={navClass}>
              <span className="sr-only">Account: </span>
              {me.user.rankOrTitle ? `${me.user.rankOrTitle} ` : ''}
              {me.user.name}
            </Link>
            <Button size="sm" variant="ghost" onClick={signOut} busy={busy}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <Outlet />
    </>
  );
}

/** Standard page body with a heading and optional actions. */
export function Page({
  title,
  actions,
  children,
  wide,
}: {
  title: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <main id="main" className={`mx-auto w-full ${wide ? 'max-w-7xl' : 'max-w-5xl'} flex-1 px-3 py-5 sm:px-5`}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">{title}</h1>
        {actions ? <div className="ml-auto flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </main>
  );
}
