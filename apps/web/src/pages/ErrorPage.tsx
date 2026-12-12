import { Button } from '@openopord/ui';

/**
 * Shown when a screen fails to render. The error itself goes to the console only: its text may not be meant for the
 * person. Reloading starts from fresh data; re-rendering would meet the same cached data again. The marking banner
 * stays (see the root route in router.tsx).
 */
export function ErrorPage() {
  return (
    <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-3 py-10">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-muted">This screen could not be shown. Reload the page to try again.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={() => window.location.reload()}>Reload the page</Button>
        <a href="/" className="text-sm font-medium text-accent underline">
          Go to your plans
        </a>
      </div>
    </main>
  );
}
