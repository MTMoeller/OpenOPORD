import { cards as cardRows } from '@openopord/db';
import { readCards, readDocuments, readProcess, updateCard, verifyCollabToken } from '@openopord/domain';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { loadDoc } from '../planStore';
import { api, createTestServer, TEST_SECRET, type TestServer } from '../testing';

let t: TestServer;
let planner: ReturnType<typeof api>;
beforeAll(async () => {
  t = await createTestServer();
  planner = api(t.app, await t.cookieFor('planner'));
});
afterAll(async () => {
  await t.close();
});

describe('creating plans', () => {
  it('creates a plan from a doctrine pack with its process steps and main order', async () => {
    const res = await planner.post('/api/plans', {
      unitId: t.demo.unitIds.bn1,
      title: 'Exercise Iron Gate',
      type: 'exercise',
      packId: 'us-army-tlp',
      packVersion: '2026.1',
      missionReceivedAt: '2026-12-11T08:00:00Z',
      executionAt: '2026-12-11T16:00:00Z',
      timeZone: 'Europe/Berlin',
    });
    expect(res.statusCode).toBe(200);
    const plan = res.json();
    expect(plan).toMatchObject({
      title: 'Exercise Iron Gate',
      status: 'draft',
      myRole: 'planner',
      myStaffSection: 'S3',
      timeZone: 'Europe/Berlin',
      missionReceivedAt: '2026-12-11T08:00:00.000Z',
    });
    expect(plan.staffFraction).toBeGreaterThan(0);

    const doc = await loadDoc(t.store, plan.id);
    const pack = t.app && (await planner.get('/api/packs/us-army-tlp/2026.1')).json();
    expect(Object.keys(readProcess(doc))).toEqual(pack.process.steps.map((s: { id: string }) => s.id));
    expect(readDocuments(doc)).toEqual([expect.objectContaining({ kind: 'opord', templateId: 'opord' })]);

    const activity = (await planner.get(`/api/plans/${plan.id}/activity`)).json();
    expect(activity[0]).toMatchObject({ action: 'plan.created', actorName: 'Casey Morgan' });
  });

  it('validates the request', async () => {
    const res = await planner.post('/api/plans', {
      unitId: t.demo.unitIds.brigade,
      title: '',
      type: 'raid',
      packId: 'us-army-mdmp',
      packVersion: '2026.1',
      timeZone: 'Mars/Olympus',
    });
    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json().error.fields).sort()).toEqual(['timeZone', 'title', 'type']);
    const noPack = await planner.post('/api/plans', {
      unitId: t.demo.unitIds.brigade,
      title: 'X',
      type: 'operation',
      packId: 'nope',
      packVersion: '1',
    });
    expect(noPack.statusCode).toBe(400);
  });

  it('links a child plan to its parent', async () => {
    const res = await planner.post('/api/plans', {
      unitId: t.demo.unitIds.bn2,
      title: '2-23 NI OPORD',
      type: 'operation',
      packId: 'us-army-tlp',
      packVersion: '2026.1',
      parentPlanId: t.demo.planId,
    });
    expect(res.json().parentPlanId).toBe(t.demo.planId);
  });

  it('inherits roles down the unit tree', async () => {
    // The observer holds a role on the division; plans of its brigades and battalions are visible.
    const observer = api(t.app, await t.cookieFor('observer'));
    const titles = (await observer.get('/api/plans')).json().map((p: { title: string }) => p.title);
    expect(titles).toEqual(expect.arrayContaining(['OPERATION GRANITE SHIELD', 'Exercise Iron Gate', '2-23 NI OPORD']));
    // A section lead on the brigade cannot create plans there.
    const s2 = api(t.app, await t.cookieFor('s2'));
    const denied = await s2.post('/api/plans', {
      unitId: t.demo.unitIds.brigade,
      title: 'Not allowed',
      type: 'operation',
      packId: 'us-army-mdmp',
      packVersion: '2026.1',
    });
    expect(denied.statusCode).toBe(403);
  });
});

describe('updating plans', () => {
  it('updates key times and status and logs what changed', async () => {
    const res = await planner.patch(`/api/plans/${t.demo.planId}`, {
      executionAt: '2026-12-14T06:00:00Z',
      status: 'executing',
      staffFraction: 0.4,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      executionAt: '2026-12-14T06:00:00.000Z',
      status: 'executing',
      staffFraction: 0.4,
    });
    const [entry] = (await planner.get(`/api/plans/${t.demo.planId}/activity`)).json();
    expect(entry.summary).toBe("Changed the plan's status, staff planning share, execution time");
  });

  it('clears a time with null', async () => {
    const res = await planner.patch(`/api/plans/${t.demo.planId}`, { endAt: null });
    expect(res.json().endAt).toBeNull();
  });
});

describe('collaboration tokens', () => {
  it('issues a token bound to the user and plan, read-only for observers', async () => {
    const res = (await planner.post(`/api/plans/${t.demo.planId}/collab-token`)).json();
    expect(res).toMatchObject({ documentName: `plan:${t.demo.planId}`, readOnly: false });
    expect(await verifyCollabToken(res.token, TEST_SECRET)).toMatchObject({ uid: t.ids.planner, pid: t.demo.planId });

    const observer = api(t.app, await t.cookieFor('observer'));
    expect((await observer.post(`/api/plans/${t.demo.planId}/collab-token`)).json().readOnly).toBe(true);
    const contributor = api(t.app, await t.cookieFor('contributor'));
    expect((await contributor.post(`/api/plans/${t.demo.planId}/collab-token`)).json().readOnly).toBe(false);
  });
});

describe('plan members', () => {
  it('lists everyone with a role on the plan, strongest role first, without emails', async () => {
    const members = (await planner.get(`/api/plans/${t.demo.planId}/members`)).json();
    expect(members.map((m: { name: string; role: string }) => `${m.role}:${m.name}`)).toEqual([
      'commander:Avery Stone',
      'planner:Casey Morgan',
      'section_lead:Riley Chen',
      'section_lead:Sam Okafor',
      'contributor:Jamie Patel',
      'observer:Taylor Brooks',
      'partner:Robin Laurent',
    ]);
    expect(members.every((m: { email: string | null }) => m.email === null)).toBe(true);
  });
});

describe('partner view', () => {
  it('shows only releasable Cards, without references to other Cards or user ids', async () => {
    const partner = api(t.app, await t.cookieFor('partner'));
    const res = await partner.get(`/api/plans/${t.demo.planId}/releasable`);
    expect(res.statusCode).toBe(200);
    const view = res.json();
    expect(view.group).toBe('COALITION');
    const doc = await loadDoc(t.store, t.demo.planId);
    const all = readCards(doc);
    const releasable = all.filter((c) => c.releasability.includes('COALITION'));
    expect(view.cards.map((c: { id: string }) => c.id).sort()).toEqual(releasable.map((c) => c.id).sort());
    expect(view.cards.length).toBeLessThan(all.length);
    const titles = view.cards.map((c: { title: string }) => c.title);
    expect(titles).not.toContain('DP 1: Commit the reserve north');
    expect(titles).not.toContain('CP 7 (Saltwash bridge)');
    const visible = new Set(view.cards.map((c: { id: string }) => c.id));
    for (const c of view.cards) {
      expect(c).not.toHaveProperty('assignee');
      expect(c).not.toHaveProperty('createdBy');
      for (const v of Object.values(c.fields)) {
        const ids = Array.isArray(v) ? v : [v];
        for (const id of ids) if (all.some((x) => x.id === id)) expect(visible.has(id)).toBe(true);
      }
    }
  });

  it('reflects live changes to releasability', async () => {
    const doc = await loadDoc(t.store, t.demo.planId);
    const dp = readCards(doc).find((c) => c.title === 'DP 1: Commit the reserve north');
    const before = Y.encodeStateVector(doc);
    updateCard(doc, dp?.id as string, { releasability: ['COALITION'] }, { userId: t.ids.planner as string });
    await t.store.applyUpdate(t.demo.planId, Y.encodeStateAsUpdate(doc, before), {
      userId: t.ids.planner as string,
      name: 'p',
    });
    const partner = api(t.app, await t.cookieFor('partner'));
    const view = (await partner.get(`/api/plans/${t.demo.planId}/releasable`)).json();
    expect(view.cards.map((c: { title: string }) => c.title)).toContain('DP 1: Commit the reserve north');
    expect(view.overallMarking).toBe('CUI');
    // The projection used for search follows the stored state.
    const [row] = await t.db
      .select()
      .from(cardRows)
      .where(eq(cardRows.id, dp?.id as string));
    expect(row?.releasability).toEqual(['COALITION']);
  });

  it('lets planners preview the view for a group, which must exist', async () => {
    expect((await planner.get(`/api/plans/${t.demo.planId}/releasable?group=COALITION`)).statusCode).toBe(200);
    expect((await planner.get(`/api/plans/${t.demo.planId}/releasable?group=NOPE`)).statusCode).toBe(400);
  });

  it('never gives partners live editing or full plan content', async () => {
    const partner = api(t.app, await t.cookieFor('partner'));
    expect((await partner.post(`/api/plans/${t.demo.planId}/collab-token`)).statusCode).toBe(403);
    expect((await partner.get(`/api/plans/${t.demo.planId}/snapshots`)).statusCode).toBe(403);
  });

  it('describes the plan to partners only as far as they need to find it', async () => {
    const partner = api(t.app, await t.cookieFor('partner'));
    const expected = {
      id: t.demo.planId,
      unitId: t.demo.unitIds.brigade,
      title: 'OPERATION GRANITE SHIELD',
      type: expect.any(String),
      status: expect.any(String),
      packId: 'us-army-mdmp',
      packVersion: '2026.1',
      timeZone: expect.any(String),
      myRole: 'partner',
    };
    const one = await partner.get(`/api/plans/${t.demo.planId}`);
    expect(one.statusCode).toBe(200);
    // Times, the area of operations, the planning share and related plans are plan content, not released items.
    expect(one.json()).toStrictEqual(expected);
    expect((await partner.get('/api/plans')).json()).toStrictEqual([expected]);
    // Everyone else with a role on the plan still gets all of it.
    expect((await planner.get(`/api/plans/${t.demo.planId}`)).json()).toHaveProperty('areaOfOperations');
  });

  it('shows partners only the units that hold their plans', async () => {
    const partner = api(t.app, await t.cookieFor('partner'));
    const units = (await partner.get('/api/units')).json() as { id: string; parentId: string | null }[];
    expect(units).toEqual([expect.objectContaining({ id: t.demo.unitIds.brigade, parentId: null })]);
    expect(((await planner.get('/api/units')).json() as unknown[]).length).toBe(Object.keys(t.demo.unitIds).length);
  });
});
