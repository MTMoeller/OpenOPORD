/**
 * Settings shared by the Playwright config and the specs. The end-to-end stack runs on its own ports and its own
 * database, so it can run next to `pnpm dev` without touching development data.
 */
export const E2E = {
  apiPort: Number(process.env.E2E_API_PORT ?? 3110),
  collabPort: Number(process.env.E2E_COLLAB_PORT ?? 3111),
  webPort: Number(process.env.E2E_WEB_PORT ?? 5190),
  databaseUrl: process.env.E2E_DATABASE_URL ?? 'postgres://openopord:openopord@localhost:5432/openopord_e2e',
  collabSecret: 'e2e-only-collab-secret-not-for-production-use',
  password: process.env.E2E_PASSWORD ?? 'openopord-demo',
};

/**
 * Set E2E_BASE_URL to test a stack that is already running, such as `docker compose up` on http://localhost:8080,
 * instead of starting one. That stack must be freshly seeded with the demo and allow many sign-ins
 * (LOGIN_RATE_LIMIT=1000), because the specs change the demo plan and sign in often.
 */
export const EXTERNAL_URL = process.env.E2E_BASE_URL;

export const WEB_URL = EXTERNAL_URL ?? `http://127.0.0.1:${E2E.webPort}`;
