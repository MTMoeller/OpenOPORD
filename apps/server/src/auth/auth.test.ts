import { sessions } from '@openopord/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestServer, sessionCookie, TEST_PASSWORD, type TestServer } from '../testing';
import { hashPassword, sha256Hex, verifyPassword } from './crypto';
import { resolveSession } from './session';

let t: TestServer;
beforeAll(async () => {
  t = await createTestServer();
});
afterAll(async () => {
  await t.close();
});

const login = (email: string, password: string) => api(t.app).post('/api/auth/login', { email, password });

describe('password hashing', () => {
  it('uses argon2id with a per-password salt', async () => {
    const a = await hashPassword('a long enough password');
    const b = await hashPassword('a long enough password');
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword(a, 'a long enough password')).toBe(true);
    expect(await verifyPassword(a, 'wrong password!')).toBe(false);
    expect(await verifyPassword(null, 'anything at all')).toBe(false);
  });
});

describe('sign-in and sessions', () => {
  it('signs in with a password and sets an httpOnly, SameSite=Lax session cookie', async () => {
    const res = await login('planner@example.org', TEST_PASSWORD);
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === 'oo_session');
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('Lax');
    expect(cookie?.path).toBe('/');

    const me = await api(t.app, sessionCookie(res)).get('/api/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      user: { email: 'planner@example.org', name: 'Casey Morgan', rankOrTitle: 'MAJ' },
      isOrgAdmin: false,
      grants: [expect.objectContaining({ role: 'planner', staffSection: 'S3' })],
    });
  });

  it('stores only a hash of the session token', async () => {
    const res = await login('observer@example.org', TEST_PASSWORD);
    const token = res.cookies.find((c) => c.name === 'oo_session')?.value as string;
    const stored = await t.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, sha256Hex(token)));
    expect(stored).toHaveLength(1);
    const raw = await t.db.select().from(sessions).where(eq(sessions.id, token));
    expect(raw).toHaveLength(0);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await login('planner@example.org', 'not the password');
    const unknown = await login('nobody@example.org', 'not the password');
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
  });

  it('refuses disabled accounts and ends their sessions', async () => {
    const cookie = await t.cookieFor('contributor');
    const admin = api(t.app, await t.cookieFor('admin'));
    expect((await admin.patch(`/api/admin/members/${t.ids.contributor}`, { disabled: true })).statusCode).toBe(200);
    expect((await api(t.app, cookie).get('/api/auth/me')).statusCode).toBe(401);
    expect((await login('contributor@example.org', TEST_PASSWORD)).statusCode).toBe(401);
    await admin.patch(`/api/admin/members/${t.ids.contributor}`, { disabled: false });
    expect((await login('contributor@example.org', TEST_PASSWORD)).statusCode).toBe(200);
  });

  it('signs out', async () => {
    const cookie = sessionCookie(await login('s2@example.org', TEST_PASSWORD));
    const out = await api(t.app, cookie).post('/api/auth/logout');
    expect(out.statusCode).toBe(200);
    expect((await api(t.app, cookie).get('/api/auth/me')).statusCode).toBe(401);
  });

  it('rejects expired sessions', async () => {
    const cookie = await t.cookieFor('s4');
    const token = cookie.split('=')[1] as string;
    expect(await resolveSession(t.db, token)).not.toBeNull();
    expect(await resolveSession(t.db, token, new Date(Date.now() + 2 * 3600_000))).toBeNull();
  });

  it('requires a signed-in user for /api/auth/me', async () => {
    expect((await api(t.app).get('/api/auth/me')).statusCode).toBe(401);
  });

  it('changes the password and signs out other sessions', async () => {
    const first = sessionCookie(await login('commander@example.org', TEST_PASSWORD));
    const second = sessionCookie(await login('commander@example.org', TEST_PASSWORD));
    const bad = await api(t.app, first).post('/api/auth/password', {
      currentPassword: 'wrong',
      newPassword: 'another long password',
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.fields.currentPassword).toBeDefined();
    const short = await api(t.app, first).post('/api/auth/password', {
      currentPassword: TEST_PASSWORD,
      newPassword: 'short',
    });
    expect(short.statusCode).toBe(400);

    const ok = await api(t.app, first).post('/api/auth/password', {
      currentPassword: TEST_PASSWORD,
      newPassword: 'another long password',
    });
    expect(ok.statusCode).toBe(200);
    expect((await api(t.app, first).get('/api/auth/me')).statusCode).toBe(200);
    expect((await api(t.app, second).get('/api/auth/me')).statusCode).toBe(401);
    expect((await login('commander@example.org', TEST_PASSWORD)).statusCode).toBe(401);
    expect((await login('commander@example.org', 'another long password')).statusCode).toBe(200);
  });
});

describe('request protections', () => {
  it('requires JSON for state-changing requests', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: 'email=planner%40example.org&password=x',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(res.statusCode).toBe(415);
  });

  it('rejects requests the browser labels cross-site', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      payload: {},
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('limits sign-in attempts', async () => {
    const limited = await createTestServer({ config: { loginRateLimit: 3 } });
    try {
      const attempt = () => api(limited.app).post('/api/auth/login', { email: 'x@example.org', password: 'nope' });
      for (let i = 0; i < 3; i++) expect((await attempt()).statusCode).toBe(401);
      const res = await attempt();
      expect(res.statusCode).toBe(429);
      expect(res.json().error.message).toMatch(/Too many attempts/);
    } finally {
      await limited.close();
    }
  });

  it('counts sign-in attempts per client behind a proxy, whatever the client puts in X-Forwarded-For', async () => {
    // As in Docker Compose: the web container connects from the private network and is the proxy the server trusts.
    const limited = await createTestServer({ config: { loginRateLimit: 3, trustProxy: 'loopback,uniquelocal' } });
    try {
      const attempt = (forwardedFor: string, remoteAddress = '172.18.0.5') =>
        limited.app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'x@example.org', password: 'nope' },
          headers: { 'x-forwarded-for': forwardedFor },
          remoteAddress,
        });
      // Entries the client wrote come before the address the proxy saw; they do not make a new client.
      for (let i = 0; i < 3; i++) expect((await attempt(`198.51.100.${i}, 203.0.113.7`)).statusCode).toBe(401);
      expect((await attempt('198.51.100.99, 203.0.113.7')).statusCode).toBe(429);
      expect((await attempt('203.0.113.7')).statusCode).toBe(429);
      // Someone else behind the same proxy still gets in.
      expect((await attempt('203.0.113.8')).statusCode).toBe(401);
      // A client that reaches the server directly cannot name another address at all.
      for (let i = 0; i < 3; i++) expect((await attempt(`198.51.100.${i}`, '203.0.113.50')).statusCode).toBe(401);
      expect((await attempt('198.51.100.200', '203.0.113.50')).statusCode).toBe(429);
    } finally {
      await limited.close();
    }
  });

  it('shows the system marking before sign-in', async () => {
    const res = await api(t.app).get('/api/config');
    expect(res.json()).toMatchObject({ systemMarking: { id: 'U', label: 'UNCLASSIFIED' }, oidc: null });
  });
});
