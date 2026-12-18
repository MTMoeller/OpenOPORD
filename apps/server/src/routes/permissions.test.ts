/**
 * Every role against every route. A caller with no role on a plan gets 404 (plans are not disclosed); a caller with a
 * role that does not allow the action gets 403; nobody signed in gets 401. Each allowed change writes one activity
 * entry.
 */
import { activity, grants, users } from '@openopord/db';
import { readDocuments } from '@openopord/domain';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadDoc } from '../planStore';
import { api, createTestServer, type TestServer } from '../testing';

const WHO = [
  'anonymous',
  'admin',
  'commander',
  'planner',
  's2',
  'contributor',
  'observer',
  'partner',
  'outsider',
  'stranger',
] as const;
type Who = (typeof WHO)[number];
const PLAN_ROLES: Who[] = ['commander', 'planner', 's2', 'contributor', 'observer', 'partner'];
const READERS: Who[] = ['commander', 'planner', 's2', 'contributor', 'observer'];
const SIGNED_IN: Who[] = WHO.filter((w) => w !== 'anonymous');

interface Case {
  name: string;
  method: 'get' | 'post' | 'patch' | 'delete';
  url: () => string;
  body?: () => unknown;
  allowed: Who[];
  /** Status for signed-in callers who are not allowed. Default: 404 without a plan role, else 403. */
  denied?: (who: Who) => number;
  /** Writes one activity entry when allowed. */
  mutates?: boolean;
}

let t: TestServer;
const cookies: Partial<Record<Who, string>> = {};
let snapshotId = '';
let opordId = '';
let exportId = '';
/** A unit, a grant and an invite that the admin cases change and delete. */
let spareUnitId = '';
let spareGrantId = '';
let spareInviteId = '';

beforeAll(async () => {
  t = await createTestServer();
  for (const who of SIGNED_IN) cookies[who] = await t.cookieFor(who);
  const admin = api(t.app, cookies.admin);
  spareUnitId = (await admin.post('/api/admin/units', { name: 'Spare unit', parentId: t.demo.unitIds.brigade })).json()
    .id;
  spareGrantId = (
    await admin.post(`/api/admin/members/${t.ids.outsider}/grants`, { role: 'observer', unitId: t.demo.unitIds.bn2 })
  ).json().id;
  spareInviteId = (await admin.post('/api/admin/invites', { role: 'observer', unitId: t.demo.unitIds.bn2 })).json().id;
  const snaps = (await api(t.app, cookies.planner).get(`/api/plans/${t.demo.planId}/snapshots`)).json();
  snapshotId = snaps[0].id;
  const doc = await loadDoc(t.store, t.demo.planId);
  opordId = readDocuments(doc).find((d) => d.kind === 'opord')?.id as string;
  const issued = (
    await api(t.app, cookies.commander).post(`/api/plans/${t.demo.planId}/issue`, { documentId: opordId })
  ).json();
  exportId = issued.exports[0].id;
});
afterAll(async () => {
  await t.close();
});

const plan = () => `/api/plans/${t.demo.planId}`;
const planDenied = (who: Who) => (PLAN_ROLES.includes(who) ? 403 : 404);
const adminOnly = (who: Who) => (who === 'stranger' ? 404 : 403);

const CASES: Case[] = [
  // Signed-in basics
  { name: 'list plans', method: 'get', url: () => '/api/plans', allowed: SIGNED_IN },
  { name: 'list packs', method: 'get', url: () => '/api/packs', allowed: SIGNED_IN },
  { name: 'read a pack', method: 'get', url: () => '/api/packs/us-army-mdmp/2026.1', allowed: SIGNED_IN },
  { name: 'list units', method: 'get', url: () => '/api/units', allowed: SIGNED_IN },

  // Organization administration
  {
    name: 'read org settings',
    method: 'get',
    url: () => '/api/admin/org',
    allowed: ['admin', 'stranger'],
    denied: () => 403,
  },
  {
    name: 'update org',
    method: 'patch',
    url: () => '/api/admin/org',
    body: () => ({ name: 'Demo Command' }),
    allowed: ['admin', 'stranger'],
    denied: () => 403,
    mutates: true,
  },
  {
    name: 'list members',
    method: 'get',
    url: () => '/api/admin/members',
    allowed: ['admin', 'stranger'],
    denied: () => 403,
  },
  {
    name: 'list invites',
    method: 'get',
    url: () => '/api/admin/invites',
    allowed: ['admin', 'stranger'],
    denied: () => 403,
  },
  {
    name: 'org activity',
    method: 'get',
    url: () => '/api/admin/activity',
    allowed: ['admin', 'stranger'],
    denied: () => 403,
  },
  {
    name: 'plan titles for grants',
    method: 'get',
    url: () => '/api/admin/plans',
    allowed: ['admin', 'stranger'],
    denied: () => 403,
  },
  {
    name: 'create a unit',
    method: 'post',
    url: () => '/api/admin/units',
    body: () => ({ name: 'New unit', parentId: t.demo.unitIds.brigade }),
    allowed: ['admin'],
    denied: (who) => (who === 'stranger' ? 400 : 403),
    mutates: true,
  },
  {
    name: 'rename a unit',
    method: 'patch',
    url: () => `/api/admin/units/${spareUnitId}`,
    body: () => ({ name: 'Renamed unit' }),
    allowed: ['admin'],
    denied: adminOnly,
    mutates: true,
  },
  {
    name: 'delete a unit',
    method: 'delete',
    url: () => `/api/admin/units/${spareUnitId}`,
    allowed: ['admin'],
    denied: adminOnly,
    mutates: true,
  },
  {
    name: 'update a member',
    method: 'patch',
    url: () => `/api/admin/members/${t.ids.s4}`,
    body: () => ({ rankOrTitle: 'MAJ' }),
    allowed: ['admin'],
    denied: adminOnly,
    mutates: true,
  },
  {
    name: 'remove a role',
    method: 'delete',
    url: () => `/api/admin/grants/${spareGrantId}`,
    allowed: ['admin'],
    denied: adminOnly,
    mutates: true,
  },
  {
    name: 'revoke an invite',
    method: 'delete',
    url: () => `/api/admin/invites/${spareInviteId}`,
    allowed: ['admin'],
    denied: adminOnly,
    mutates: true,
  },
  {
    name: 'grant a role',
    method: 'post',
    url: () => `/api/admin/members/${t.ids.outsider}/grants`,
    body: () => ({ role: 'observer', unitId: t.demo.unitIds.bn1 }),
    allowed: ['admin'],
    denied: adminOnly,
    mutates: true,
  },
  {
    name: 'create a reset link',
    method: 'post',
    url: () => `/api/admin/members/${t.ids.s4}/reset-link`,
    allowed: ['admin'],
    denied: adminOnly,
    mutates: true,
  },
  {
    name: 'create an invite',
    method: 'post',
    url: () => '/api/admin/invites',
    body: () => ({ role: 'observer', unitId: t.demo.unitIds.brigade }),
    allowed: ['admin'],
    denied: (who) => (who === 'stranger' ? 400 : 403),
    mutates: true,
  },

  // Plans
  {
    name: 'create a plan on the brigade',
    method: 'post',
    url: () => '/api/plans',
    body: () => ({
      unitId: t.demo.unitIds.brigade,
      title: 'Branch plan',
      type: 'contingency',
      packId: 'us-army-mdmp',
      packVersion: '2026.1',
    }),
    allowed: ['commander', 'planner'],
    denied: (who) => (who === 'stranger' ? 404 : 403),
    mutates: true,
  },
  { name: 'read a plan', method: 'get', url: plan, allowed: PLAN_ROLES, denied: planDenied },
  {
    name: 'update plan times',
    method: 'patch',
    url: plan,
    body: () => ({ areaOfOperations: 'Updated area' }),
    allowed: ['commander', 'planner'],
    denied: planDenied,
    mutates: true,
  },
  {
    name: 'collaboration token',
    method: 'post',
    url: () => `${plan()}/collab-token`,
    allowed: READERS,
    denied: planDenied,
  },
  { name: 'plan members', method: 'get', url: () => `${plan()}/members`, allowed: READERS, denied: planDenied },
  { name: 'plan activity', method: 'get', url: () => `${plan()}/activity`, allowed: READERS, denied: planDenied },
  {
    name: 'releasable view',
    method: 'get',
    url: () => `${plan()}/releasable?group=COALITION`,
    allowed: PLAN_ROLES,
    denied: planDenied,
  },
  { name: 'list versions', method: 'get', url: () => `${plan()}/snapshots`, allowed: READERS, denied: planDenied },
  {
    name: 'read a version',
    method: 'get',
    url: () => `${plan()}/snapshots/${snapshotId}`,
    allowed: READERS,
    denied: planDenied,
  },
  {
    name: 'compare versions',
    method: 'get',
    url: () => `${plan()}/compare?from=${snapshotId}`,
    allowed: READERS,
    denied: planDenied,
  },
  {
    name: 'preview a document',
    method: 'get',
    url: () => `${plan()}/documents/${opordId}/preview`,
    allowed: READERS,
    denied: planDenied,
  },
  {
    name: 'download an export',
    method: 'get',
    url: () => `/api/exports/${exportId}`,
    allowed: READERS,
    denied: planDenied,
  },
  {
    name: 'save a version',
    method: 'post',
    url: () => `${plan()}/snapshots`,
    body: () => ({ label: 'Check' }),
    allowed: ['commander', 'planner'],
    denied: planDenied,
    mutates: true,
  },
  {
    name: 'restore a version',
    method: 'post',
    url: () => `${plan()}/snapshots/${snapshotId}/restore`,
    allowed: ['commander', 'planner'],
    denied: planDenied,
    mutates: true,
  },
  {
    name: 'issue an order',
    method: 'post',
    url: () => `${plan()}/issue`,
    body: () => ({ documentId: opordId }),
    allowed: ['commander'],
    denied: planDenied,
    mutates: true,
  },
];

const activityCount = async () => {
  const [row] = await t.db.select({ n: sql<number>`count(*)::int` }).from(activity);
  return row?.n ?? 0;
};

describe.each(CASES)('$name', (c) => {
  it.each(WHO)('as %s', async (who) => {
    const client = api(t.app, who === 'anonymous' ? undefined : cookies[who]);
    const allowed = c.allowed.includes(who);
    const before = c.mutates ? await activityCount() : 0;
    const res =
      c.method === 'get' || c.method === 'delete'
        ? await client[c.method](c.url())
        : await client[c.method](c.url(), c.body?.() ?? {});
    const expected = who === 'anonymous' ? 401 : allowed ? 200 : (c.denied ?? planDenied)(who);
    expect(res.statusCode, res.body.slice(0, 300)).toBe(expected);
    if (c.mutates) expect(await activityCount()).toBe(before + (allowed ? 1 : 0));
  });
});

describe('scoping', () => {
  it('lists only the plans a person has a role on', async () => {
    const titles = async (who: Who) =>
      ((await api(t.app, cookies[who]).get('/api/plans')).json() as { title: string; myRole: string }[]).map(
        (p) => `${p.title}:${p.myRole}`,
      );
    expect(await titles('observer')).toContain('OPERATION GRANITE SHIELD:observer');
    expect(await titles('partner')).toEqual(['OPERATION GRANITE SHIELD:partner']);
    expect(await titles('admin')).toEqual([]);
    expect(await titles('outsider')).toEqual([]);
    expect(await titles('stranger')).toEqual([]);
  });

  it("counts only the roles granted in the person's own organization", async () => {
    // No route creates a grant that names another organization; if one existed, it would give nothing here.
    const [other] = await t.db
      .select({ orgId: users.orgId })
      .from(users)
      .where(eq(users.id, t.ids.stranger as string));
    const [person] = await t.db
      .insert(users)
      .values({ orgId: t.demo.orgId, email: 'cross.org@example.org', name: 'Cross Org', rankOrTitle: null })
      .returning({ id: users.id });
    const personId = person?.id as string;
    t.ids.crossOrg = personId;
    await t.db.insert(grants).values([
      { orgId: other?.orgId as string, userId: personId, role: 'org_admin' },
      { orgId: other?.orgId as string, userId: personId, role: 'commander', planId: t.demo.planId },
    ]);
    const client = api(t.app, await t.cookieFor('crossOrg'));
    expect((await client.get('/api/admin/org')).statusCode).toBe(403);
    expect((await client.get(plan())).statusCode).toBe(404);
    expect((await client.get('/api/plans')).json()).toEqual([]);
    const me = (await client.get('/api/auth/me')).json();
    expect(me.isOrgAdmin).toBe(false);
    expect(me.grants).toEqual([]);
  });

  it('shows org admins only organization-level activity, not plan activity', async () => {
    const entries = (await api(t.app, cookies.admin).get('/api/admin/activity')).json() as { planId: string | null }[];
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.planId === null)).toBe(true);
  });
});
