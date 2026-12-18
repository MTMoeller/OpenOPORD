/**
 * Organization administration rules that the permission matrix does not cover: the unit tree stays a tree, units
 * in use are kept, and the organization always has an admin.
 */
import { grants } from '@openopord/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestServer, type TestServer } from '../testing';

let t: TestServer;
let admin: ReturnType<typeof api>;

beforeAll(async () => {
  t = await createTestServer();
  admin = api(t.app, await t.cookieFor('admin'));
});
afterAll(async () => {
  await t.close();
});

const errorOf = (res: { json: () => { error: { message: string } } }) => res.json().error.message;

describe('the unit tree', () => {
  it('moves a unit, but never under itself or one of its subunits', async () => {
    const { brigade, bn1, bsb, division } = t.demo.unitIds as Record<string, string>;
    const underSubunit = await admin.patch(`/api/admin/units/${brigade}`, { parentId: bn1 });
    expect(underSubunit.statusCode).toBe(400);
    expect(errorOf(underSubunit)).toBe('A unit cannot be placed under itself or its subunits.');
    expect((await admin.patch(`/api/admin/units/${brigade}`, { parentId: brigade })).statusCode).toBe(400);

    const moved = await admin.patch(`/api/admin/units/${bsb}`, { parentId: division });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().parentId).toBe(division);
    expect((await admin.patch(`/api/admin/units/${bsb}`, { parentId: brigade })).statusCode).toBe(200);
  });

  it('refuses a parent from another organization', async () => {
    const stranger = api(t.app, await t.cookieFor('stranger'));
    const theirs = (await stranger.post('/api/admin/units', { name: 'Their unit', parentId: null })).json()
      .id as string;
    const res = await admin.patch(`/api/admin/units/${t.demo.unitIds.bsb}`, { parentId: theirs });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toBe('Unknown parent unit.');
  });

  it('refuses an empty change', async () => {
    const res = await admin.patch(`/api/admin/units/${t.demo.unitIds.bsb}`, {});
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toBe('Nothing to change.');
  });

  it('keeps units that have subunits or plans', async () => {
    const withSubunits = await admin.delete(`/api/admin/units/${t.demo.unitIds.brigade}`);
    expect(withSubunits.statusCode).toBe(409);
    expect(errorOf(withSubunits)).toBe('Move or delete its subunits first.');

    // A plan on a unit with no subunits.
    const leaf = (await admin.post('/api/admin/units', { name: 'Leaf unit', parentId: t.demo.unitIds.bn1 })).json()
      .id as string;
    const commander = api(t.app, await t.cookieFor('commander'));
    const plan = await commander.post('/api/plans', {
      unitId: leaf,
      title: 'Leaf plan',
      type: 'contingency',
      packId: 'us-army-mdmp',
      packVersion: '2026.1',
    });
    expect(plan.statusCode).toBe(200);
    const withPlans = await admin.delete(`/api/admin/units/${leaf}`);
    expect(withPlans.statusCode).toBe(409);
    expect(errorOf(withPlans)).toBe('This unit has plans, so it cannot be deleted.');

    const empty = (await admin.post('/api/admin/units', { name: 'Empty unit', parentId: t.demo.unitIds.bn1 })).json()
      .id as string;
    expect((await admin.delete(`/api/admin/units/${empty}`)).statusCode).toBe(200);
  });
});

describe('admins', () => {
  const adminGrantOf = async (userId: string) => {
    const [row] = await t.db
      .select({ id: grants.id })
      .from(grants)
      .where(and(eq(grants.userId, userId), eq(grants.role, 'org_admin')));
    return row?.id as string;
  };

  it('keeps at least one admin', async () => {
    const adminId = t.ids.admin as string;
    const last = await admin.delete(`/api/admin/grants/${await adminGrantOf(adminId)}`);
    expect(last.statusCode).toBe(409);
    expect(errorOf(last)).toBe('The organization needs at least one admin.');

    const self = await admin.patch(`/api/admin/members/${adminId}`, { disabled: true });
    expect(self.statusCode).toBe(400);
    expect(errorOf(self)).toBe('You cannot disable your own account.');
  });

  it('lets one of two admins step down, then keeps the other', async () => {
    const plannerId = t.ids.planner as string;
    expect((await admin.post(`/api/admin/members/${plannerId}/grants`, { role: 'org_admin' })).statusCode).toBe(200);
    const planner = api(t.app, await t.cookieFor('planner'));
    expect((await planner.get('/api/admin/org')).statusCode).toBe(200);

    expect((await planner.delete(`/api/admin/grants/${await adminGrantOf(plannerId)}`)).statusCode).toBe(200);
    expect((await planner.get('/api/admin/org')).statusCode).toBe(403);
    expect((await admin.delete(`/api/admin/grants/${await adminGrantOf(t.ids.admin as string)}`)).statusCode).toBe(409);
  });

  it('does not count a disabled admin', async () => {
    const plannerId = t.ids.planner as string;
    expect((await admin.post(`/api/admin/members/${plannerId}/grants`, { role: 'org_admin' })).statusCode).toBe(200);
    expect((await admin.patch(`/api/admin/members/${plannerId}`, { disabled: true })).statusCode).toBe(200);
    const res = await admin.delete(`/api/admin/grants/${await adminGrantOf(t.ids.admin as string)}`);
    expect(res.statusCode).toBe(409);
    expect((await admin.patch(`/api/admin/members/${plannerId}`, { disabled: false })).statusCode).toBe(200);
    expect((await admin.delete(`/api/admin/grants/${await adminGrantOf(plannerId)}`)).statusCode).toBe(200);
  });
});
