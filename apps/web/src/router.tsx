import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';
import { meQuery } from './api/queries';
import { AppLayout } from './components/AppLayout';
import { MarkingFrame } from './components/marking';
import { AccountPage } from './pages/AccountPage';
import { AdminPage } from './pages/admin/AdminPage';
import { ErrorPage } from './pages/ErrorPage';
import { HomePage } from './pages/HomePage';
import { InvitePage } from './pages/InvitePage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ResetPage } from './pages/ResetPage';
import { ActivityPage } from './plan/ActivityPage';
import { CardsPage } from './plan/CardsPage';
import { DocumentPage } from './plan/DocumentPage';
import { DocumentsPage } from './plan/DocumentsPage';
import { HistoryPage } from './plan/HistoryPage';
import { OverviewPage } from './plan/OverviewPage';
import { PlanLayout } from './plan/PlanLayout';

/** A search-param validator whose keys are all optional strings, so links need not pass them. */
function optionalSearch<K extends string>(...keys: K[]) {
  return (search: Record<string, unknown>): Partial<Record<K, string>> => {
    const out: Partial<Record<K, string>> = {};
    for (const key of keys) {
      const value = search[key];
      if (typeof value === 'string' && value) out[key] = value;
    }
    return out;
  };
}

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <MarkingFrame>
      <Outlet />
    </MarkingFrame>
  ),
  // An error here replaces the root component, so the error screen brings its own banner.
  errorComponent: () => (
    <MarkingFrame>
      <ErrorPage />
    </MarkingFrame>
  ),
  notFoundComponent: NotFoundPage,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: optionalSearch('error', 'returnTo'),
  component: LoginPage,
});

const inviteRoute = createRoute({ getParentRoute: () => rootRoute, path: '/invite/$token', component: InvitePage });
const resetRoute = createRoute({ getParentRoute: () => rootRoute, path: '/reset/$token', component: ResetPage });

/** Everything below needs a signed-in person. */
const signedInRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'signed-in',
  beforeLoad: async ({ context, location }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: '/login', search: { returnTo: location.href } });
  },
  component: AppLayout,
});

const homeRoute = createRoute({ getParentRoute: () => signedInRoute, path: '/', component: HomePage });
const accountRoute = createRoute({ getParentRoute: () => signedInRoute, path: '/account', component: AccountPage });
const adminRoute = createRoute({
  getParentRoute: () => signedInRoute,
  path: '/admin',
  validateSearch: optionalSearch('tab'),
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me?.isOrgAdmin) throw redirect({ to: '/' });
  },
  component: AdminPage,
});

const planRoute = createRoute({ getParentRoute: () => signedInRoute, path: '/plans/$planId', component: PlanLayout });
const planOverviewRoute = createRoute({ getParentRoute: () => planRoute, path: '/', component: OverviewPage });
const planCardsRoute = createRoute({
  getParentRoute: () => planRoute,
  path: 'cards',
  validateSearch: optionalSearch('type', 'card', 'q'),
  component: CardsPage,
});
const planDocumentsRoute = createRoute({
  getParentRoute: () => planRoute,
  path: 'documents',
  component: DocumentsPage,
});
const planDocumentRoute = createRoute({
  getParentRoute: () => planRoute,
  path: 'documents/$docId',
  component: DocumentPage,
});
const planHistoryRoute = createRoute({ getParentRoute: () => planRoute, path: 'history', component: HistoryPage });
const planActivityRoute = createRoute({ getParentRoute: () => planRoute, path: 'activity', component: ActivityPage });

const routeTree = rootRoute.addChildren([
  loginRoute,
  inviteRoute,
  resetRoute,
  signedInRoute.addChildren([
    homeRoute,
    accountRoute,
    adminRoute,
    planRoute.addChildren([
      planOverviewRoute,
      planCardsRoute,
      planDocumentsRoute,
      planDocumentRoute,
      planHistoryRoute,
      planActivityRoute,
    ]),
  ]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    context: { queryClient },
    // Unknown addresses show the root's not-found page. The default ("fuzzy") would render it inside the deepest
    // matching layout, which for any address is the signed-in shell, before anyone is known to be signed in.
    notFoundMode: 'root',
    // Errors below the root keep the root's banner and show the error screen in place of the screen that failed.
    defaultErrorComponent: ErrorPage,
    defaultPreload: 'intent',
    scrollRestoration: true,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
