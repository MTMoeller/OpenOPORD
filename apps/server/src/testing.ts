/**
 * Test harness: the API on an in-memory Postgres (PGlite) with the demo organization loaded, a plan store that works
 * on the database directly, and a fake PDF renderer unless a test asks for the real one.
 */
import { type Db, grants, organizations, users } from '@openopord/db';
import { createTestDb } from '@openopord/db/testing';
import { PackRegistry } from '@openopord/doctrine/loader';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from './app';
import { createSession, SESSION_COOKIE } from './auth/session';
import type { Config } from './config';
import type { PdfInput, PdfRenderer } from './exports/pdf';
import { DbPlanStore } from './planStore';
import { DEMO_ACCOUNTS, type SeedResult, seedDemo } from './seed/demo';

export const TEST_PASSWORD = 'correct horse battery staple';
export const TEST_SECRET = 'test-secret-test-secret-test-secret-0123';

let packs: PackRegistry | null = null;
export const testPacks = () => {
  packs ??= PackRegistry.fromDisk();
  return packs;
};

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    host: '127.0.0.1',
    port: 0,
    databaseUrl: 'pglite://memory',
    publicUrl: 'http://openopord.test',
    collabInternalUrl: 'http://collab.invalid',
    collabSecret: TEST_SECRET,
    sessionTtlHours: 12,
    cookieSecure: false,
    packsDir: undefined,
    oidc: null,
    trustProxy: false,
    migrateOnStart: false,
    seedDemo: false,
    orgName: 'Test organization',
    loginRateLimit: 1000,
    ...overrides,
  };
}

export interface TestServer {
  app: FastifyInstance;
  db: Db;
  store: DbPlanStore;
  demo: SeedResult;
  /** User ids by demo account key, plus "outsider" (no roles) and "stranger" (another organization). */
  ids: Record<string, string>;
  pdfCalls: PdfInput[];
  /** A session cookie for a user, without going through the sign-in route. */
  cookieFor: (key: string) => Promise<string>;
  close: () => Promise<void>;
}

export const FAKE_PDF = new TextEncoder().encode('%PDF-1.7\n% fake PDF for tests\n%%EOF\n');

export async function createTestServer(
  options: { config?: Partial<Config>; pdf?: PdfRenderer; seed?: boolean } = {},
): Promise<TestServer> {
  const testDb = await createTestDb();
  const db = testDb.db;
  const pdfCalls: PdfInput[] = [];
  const pdf: PdfRenderer =
    options.pdf ??
    (async (input) => {
      pdfCalls.push(input);
      return FAKE_PDF;
    });
  const store = new DbPlanStore(db);
  const demo = (await seedDemo(db, testPacks(), { password: TEST_PASSWORD })) as SeedResult;

  // Someone in the organization with no roles, and someone in another organization.
  const [outsider] = await db
    .insert(users)
    .values({ orgId: demo.orgId, email: 'outsider@example.org', name: 'Outsider', rankOrTitle: null })
    .returning();
  const [other] = await db.insert(organizations).values({ name: 'Other command', settings: {} }).returning();
  const [stranger] = await db
    .insert(users)
    .values({ orgId: other?.id as string, email: 'stranger@example.net', name: 'Stranger', rankOrTitle: null })
    .returning();
  await db.insert(grants).values({ orgId: other?.id as string, userId: stranger?.id as string, role: 'org_admin' });

  const ids: Record<string, string> = {
    ...demo.userIds,
    outsider: outsider?.id as string,
    stranger: stranger?.id as string,
  };
  const app = await buildApp({ db, config: testConfig(options.config), packs: testPacks(), planStore: store, pdf });
  await app.ready();

  return {
    app,
    db,
    store,
    demo,
    ids,
    pdfCalls,
    cookieFor: async (key) => {
      const id = ids[key];
      if (!id) throw new Error(`No test user "${key}"`);
      const { token } = await createSession(db, id, 1);
      return `${SESSION_COOKIE}=${token}`;
    },
    close: async () => {
      await app.close();
      await testDb.close();
    },
  };
}

export const DEMO_KEYS = DEMO_ACCOUNTS.map((a) => a.key);

/** Small request helper around inject. */
export function api(app: FastifyInstance, cookie?: string) {
  const headers = (extra: Record<string, string> = {}) => ({ ...(cookie ? { cookie } : {}), ...extra });
  return {
    get: (url: string) => app.inject({ method: 'GET', url, headers: headers() }),
    post: (url: string, body: unknown = {}) =>
      app.inject({ method: 'POST', url, payload: body as object, headers: headers() }),
    patch: (url: string, body: unknown = {}) =>
      app.inject({ method: 'PATCH', url, payload: body as object, headers: headers() }),
    put: (url: string, body: unknown = {}) =>
      app.inject({ method: 'PUT', url, payload: body as object, headers: headers() }),
    delete: (url: string) => app.inject({ method: 'DELETE', url, payload: {}, headers: headers() }),
  };
}

/** The session cookie set by a response, as a Cookie header value. */
export function sessionCookie(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === SESSION_COOKIE);
  if (!c?.value) throw new Error(`No session cookie in response (${res.statusCode}): ${res.body}`);
  return `${SESSION_COOKIE}=${c.value}`;
}
