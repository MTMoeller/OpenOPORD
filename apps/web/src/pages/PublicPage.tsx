import type { ReactNode } from 'react';

/** Layout for pages people see before signing in. */
export function PublicPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main id="main" className="flex flex-1 items-start justify-center px-3 py-10 sm:items-center">
      <div className="w-full max-w-sm rounded-lg border border-line bg-surface p-5 shadow-sm sm:p-6">
        <p className="text-sm font-semibold tracking-wide text-accent">OpenOPORD</p>
        <h1 className="mt-1 text-xl font-semibold">{title}</h1>
        <div className="mt-4">{children}</div>
      </div>
    </main>
  );
}
