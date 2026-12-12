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
  password: 'openopord-demo',
};

export const WEB_URL = `http://127.0.0.1:${E2E.webPort}`;
