import { Link } from '@tanstack/react-router';

export function NotFoundPage() {
  return (
    <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-3 py-10">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="mt-2 text-sm text-muted">The page you asked for does not exist or you do not have access to it.</p>
      <p className="mt-4">
        <Link to="/" className="font-medium text-accent underline">
          Go to your plans
        </Link>
      </p>
    </main>
  );
}
