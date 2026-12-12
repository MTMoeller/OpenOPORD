import { defineConfig, devices } from '@playwright/test';
import { E2E, EXTERNAL_URL, WEB_URL } from './e2e/support/env';

const server = {
  DATABASE_URL: E2E.databaseUrl,
  COLLAB_SECRET: E2E.collabSecret,
  PUBLIC_URL: WEB_URL,
  COLLAB_INTERNAL_URL: `http://127.0.0.1:${E2E.collabPort}`,
  HOST: '127.0.0.1',
};

/**
 * End-to-end tests against the real stack: a fresh database seeded with the demo, the API server, the collaboration
 * server and the web app. The specs share one seeded database, so they run one at a time. With E2E_BASE_URL set, the
 * specs run against that stack and start nothing (see e2e/support/env.ts).
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: WEB_URL, trace: 'off' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: EXTERNAL_URL
    ? undefined
    : [
        {
          // Reset the database, then start the API server, which migrates and seeds it.
          command: 'pnpm --filter @openopord/e2e reset-db && pnpm --filter @openopord/server exec tsx src/main.ts',
          url: `http://127.0.0.1:${E2E.apiPort}/api/health`,
          env: {
            ...server,
            PORT: String(E2E.apiPort),
            MIGRATE_ON_START: 'true',
            SEED_DEMO: 'true',
            SEED_PASSWORD: E2E.password,
            LOGIN_RATE_LIMIT: '1000',
            LOG_LEVEL: 'warn',
          },
          timeout: 120_000,
          reuseExistingServer: false,
        },
        {
          command: 'pnpm --filter @openopord/collab exec tsx src/main.ts',
          url: `http://127.0.0.1:${E2E.collabPort}/health`,
          env: { ...server, PORT: String(E2E.collabPort) },
          timeout: 60_000,
          reuseExistingServer: false,
        },
        {
          // --bypass-lock: the end-to-end stack may run next to a developer's own dev server (it uses other ports).
          command: 'pnpm --filter @openopord/web exec vite --host 127.0.0.1 --bypass-lock',
          url: WEB_URL,
          env: {
            WEB_PORT: String(E2E.webPort),
            API_URL: `http://127.0.0.1:${E2E.apiPort}`,
            COLLAB_URL: `ws://127.0.0.1:${E2E.collabPort}`,
          },
          timeout: 60_000,
          reuseExistingServer: false,
        },
      ],
});
