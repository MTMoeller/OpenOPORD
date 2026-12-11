import { activity, invites } from '@openopord/db';
import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestServer, sessionCookie, TEST_PASSWORD, type TestServer } from '../testing';

let t: TestServer;
let admin: ReturnType<typeof api>;
beforeAll(async () => {
  t = await createTestServer();
  admin = api(t.app, await t.cookieFor('admin'));
});
afterAll(async () => {
  await t.close();
});

const tokenOf = (url: string) => url.split('/').at(-1) as string;
const lastActivity = async () => (await t.db.select().from(activity).orderBy(desc(activity.id)).limit(1))[0];

describe('invites', () => {
  it('creates an invite link that makes an account with the role and signs the person in', async () => {
    const created = await admin.post('/api/admin/invites', {
      role: 'section_lead',
      unitId: t.demo.unitIds.brigade,
      staffSection: 'S6',
    });
    expect(created.statusCode).toBe(200);
    const { url } = created.json();
    expect(url).toMatch(/^http:\/\/openopord\.test\/invite\/[A-Za-z0-9_-]{43}$/);
    expect((await lastActivity())?.action).toBe('invite.created');

    const info = await api(t.app).get(`/api/invites/${tokenOf(url)}`);
    expect(info.json()).toMatchObject({
      roleLabel: 'Section lead',
      unitName: expect.stringContaining('2nd Brigade'),
      staffSection: 'S6',
    });

    const accepted = await api(t.app).post(`/api/invites/${tokenOf(url)}/accept`, {
      name: 'Drew Kim',
      rankOrTitle: 'CPT',
      email: 'S6@Example.org',
      password: 'a long enough password',
    });
    expect(accepted.statusCode).toBe(200);
    const me = await api(t.app, sessionCookie(accepted)).get('/api/auth/me');
    expect(me.json()).toMatchObject({
      user: { email: 's6@example.org', name: 'Drew Kim' },
      grants: [expect.objectContaining({ role: 'section_lead', unitId: t.demo.unitIds.brigade, staffSection: 'S6' })],
    });
    expect((await lastActivity())?.action).toBe('invite.accepted');

    // The link works once.
    const again = await api(t.app).post(`/api/invites/${tokenOf(url)}/accept`, {
      name: 'Someone Else',
      email: 'else@example.org',
      password: 'a long enough password',
    });
    expect(again.statusCode).toBe(404);
  });

  it('stores only a hash of the invite token', async () => {
    const { url } = (
      await admin.post('/api/admin/invites', { role: 'observer', unitId: t.demo.unitIds.division })
    ).json();
    const rows = await t.db
      .select()
      .from(invites)
      .where(eq(invites.tokenHash, tokenOf(url)));
    expect(rows).toHaveLength(0);
  });

  it('adds the role to a signed-in person, and checks the invite email', async () => {
    const forPlanner = (
      await admin.post('/api/admin/invites', {
        role: 'observer',
        unitId: t.demo.unitIds.division,
        email: 'planner@example.org',
      })
    ).json();
    const s2 = api(t.app, await t.cookieFor('s2'));
    expect((await s2.post(`/api/invites/${tokenOf(forPlanner.url)}/accept`)).statusCode).toBe(403);
    const planner = api(t.app, await t.cookieFor('planner'));
    expect((await planner.post(`/api/invites/${tokenOf(forPlanner.url)}/accept`)).statusCode).toBe(200);
    const me = (await planner.get('/api/auth/me')).json();
    expect(me.grants.map((g: { role: string }) => g.role).sort()).toEqual(['observer', 'planner']);
  });

  it('refuses an existing email for a new account', async () => {
    const { url } = (
      await admin.post('/api/admin/invites', { role: 'observer', unitId: t.demo.unitIds.division })
    ).json();
    const res = await api(t.app).post(`/api/invites/${tokenOf(url)}/accept`, {
      name: 'Copy',
      email: 'commander@example.org',
      password: 'a long enough password',
    });
    expect(res.statusCode).toBe(409);
  });

  it('validates the invite grant', async () => {
    expect((await admin.post('/api/admin/invites', { role: 'planner' })).statusCode).toBe(400);
    expect((await admin.post('/api/admin/invites', { role: 'planner', planId: t.demo.planId })).statusCode).toBe(400);
    expect(
      (await admin.post('/api/admin/invites', { role: 'partner', planId: t.demo.planId })).json().error.message,
    ).toMatch(/releasability group/);
    expect(
      (
        await admin.post('/api/admin/invites', {
          role: 'partner',
          planId: t.demo.planId,
          releasabilityGroup: 'NOT-A-GROUP',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('expires and can be revoked', async () => {
    const created = (
      await admin.post('/api/admin/invites', { role: 'observer', unitId: t.demo.unitIds.division })
    ).json();
    expect((await admin.delete(`/api/admin/invites/${created.id}`)).statusCode).toBe(200);
    expect((await api(t.app).get(`/api/invites/${tokenOf(created.url)}`)).statusCode).toBe(404);

    const old = (await admin.post('/api/admin/invites', { role: 'observer', unitId: t.demo.unitIds.division })).json();
    await t.db
      .update(invites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invites.id, old.id));
    expect((await api(t.app).get(`/api/invites/${tokenOf(old.url)}`)).statusCode).toBe(404);
  });

  it('only lets org admins create invites', async () => {
    const commander = api(t.app, await t.cookieFor('commander'));
    expect(
      (await commander.post('/api/admin/invites', { role: 'observer', unitId: t.demo.unitIds.brigade })).statusCode,
    ).toBe(403);
    expect((await api(t.app).post('/api/admin/invites', { role: 'observer' })).statusCode).toBe(401);
  });
});

describe('admin password reset links', () => {
  it('lets the person set a new password once, and ends their other sessions', async () => {
    const oldSession = await t.cookieFor('observer');
    const created = await admin.post(`/api/admin/members/${t.ids.observer}/reset-link`);
    expect(created.statusCode).toBe(200);
    const { url } = created.json();
    expect(url).toMatch(/^http:\/\/openopord\.test\/reset\//);
    expect((await lastActivity())?.action).toBe('member.reset_link');

    expect((await api(t.app).get(`/api/reset/${tokenOf(url)}`)).json()).toEqual({
      name: 'Taylor Brooks',
      email: 'observer@example.org',
    });
    expect((await api(t.app).post(`/api/reset/${tokenOf(url)}`, { password: 'short' })).statusCode).toBe(400);
    const set = await api(t.app).post(`/api/reset/${tokenOf(url)}`, { password: 'a brand new password' });
    expect(set.statusCode).toBe(200);
    expect((await api(t.app, sessionCookie(set)).get('/api/auth/me')).statusCode).toBe(200);
    expect((await api(t.app, oldSession).get('/api/auth/me')).statusCode).toBe(401);

    const login = (password: string) => api(t.app).post('/api/auth/login', { email: 'observer@example.org', password });
    expect((await login(TEST_PASSWORD)).statusCode).toBe(401);
    expect((await login('a brand new password')).statusCode).toBe(200);
    expect((await api(t.app).post(`/api/reset/${tokenOf(url)}`, { password: 'yet another password' })).statusCode).toBe(
      404,
    );
  });

  it('is admin-only and stays inside the organization', async () => {
    const planner = api(t.app, await t.cookieFor('planner'));
    expect((await planner.post(`/api/admin/members/${t.ids.observer}/reset-link`)).statusCode).toBe(403);
    expect((await admin.post(`/api/admin/members/${t.ids.stranger}/reset-link`)).statusCode).toBe(404);
  });
});
