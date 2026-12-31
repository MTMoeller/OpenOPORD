/**
 * The collaboration server with real WebSocket clients: authentication, read-only observers, refused partners, the
 * write policy and marking ceiling on live updates, persistence with the Card projection and activity, and the internal
 * endpoints.
 */
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import {
  activity,
  cards as cardRows,
  grants,
  organizations,
  planStates,
  plans,
  savePlanDoc,
  units,
  users,
} from '@openopord/db';
import { createTestDb, type TestDb } from '@openopord/db/testing';
import {
  createCard,
  createDocumentMeta,
  DEFAULT_MARKING_SETTINGS,
  fragmentName,
  readCard,
  readCards,
  signCollabToken,
  updateCard,
} from '@openopord/domain';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { createCollabServer } from './server';

const SECRET = 'collab-test-secret-collab-test-secret-01';

let testDb: TestDb;
let server: ReturnType<typeof createCollabServer>;
let url: string;
let http: string;
const ids: Record<string, string> = {};
let orgId = '';
let planId = '';
let leadCard = '';
let assignedCard = '';
let otherCard = '';
let assignedDoc = '';
let otherDoc = '';

beforeAll(async () => {
  testDb = await createTestDb();
  const db = testDb.db;
  const [org] = await db
    .insert(organizations)
    .values({ name: 'Test', settings: { markings: DEFAULT_MARKING_SETTINGS, aiPolicy: 'off' } })
    .returning();
  orgId = org?.id as string;
  const [unit] = await db.insert(units).values({ orgId, name: 'Brigade' }).returning();
  const unitId = unit?.id as string;
  for (const key of ['planner', 'lead', 'contributor', 'observer', 'partner', 'outsider']) {
    const [u] = await db
      .insert(users)
      .values({ orgId, email: `${key}@example.org`, name: key })
      .returning();
    ids[key] = u?.id as string;
  }
  const [plan] = await db
    .insert(plans)
    .values({
      orgId,
      unitId,
      title: 'Plan',
      type: 'operation',
      packId: 'generic-operation',
      packVersion: '2026.1',
      staffFraction: 0.33,
    })
    .returning();
  planId = plan?.id as string;
  await db.insert(grants).values([
    { orgId, userId: ids.planner as string, role: 'planner', unitId },
    { orgId, userId: ids.lead as string, role: 'section_lead', unitId, staffSection: 'S2' },
    { orgId, userId: ids.contributor as string, role: 'contributor', unitId, staffSection: 'S3' },
    { orgId, userId: ids.observer as string, role: 'observer', unitId },
    { orgId, userId: ids.partner as string, role: 'partner', planId, releasabilityGroup: 'COALITION' },
  ]);

  const doc = new Y.Doc();
  const actor = { userId: ids.planner as string };
  leadCard = createCard(doc, { type: 'Fact', title: 'S2 fact', ownerSection: 'S2' }, actor);
  assignedCard = createCard(
    doc,
    {
      type: 'Task',
      title: 'Assigned task',
      ownerSection: 'S3',
      assignee: ids.contributor,
      fields: { status: 'not-started' },
    },
    actor,
  );
  otherCard = createCard(doc, { type: 'Task', title: 'Other task', ownerSection: 'S3' }, actor);
  assignedDoc = createDocumentMeta(
    doc,
    { kind: 'annex', title: 'Annex B', ownerSection: 'S2', assignees: [ids.contributor as string] },
    actor,
  );
  otherDoc = createDocumentMeta(doc, { kind: 'opord', title: 'OPORD', ownerSection: 'S3' }, actor);
  for (const d of [assignedDoc, otherDoc]) {
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText('Start')]);
    doc.getXmlFragment(fragmentName(d)).insert(0, [p]);
  }
  await savePlanDoc(db, planId, doc);

  server = createCollabServer({
    db,
    secret: SECRET,
    port: 0,
    host: '127.0.0.1',
    debounce: 50,
    maxDebounce: 200,
    revalidateEvery: 0,
    settingsTtl: 0,
    log: () => {},
  });
  await server.listen();
  url = `ws://127.0.0.1:${server.address.port}`;
  http = `http://127.0.0.1:${server.address.port}`;
});

afterAll(async () => {
  await server.destroy();
  await testDb.close();
});

interface Client {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  closed: Promise<string>;
  destroy: () => void;
}

/** Connects as a user and resolves when synced, or rejects when authentication fails. */
async function connect(key: string, options: { token?: string; name?: string; url?: string } = {}): Promise<Client> {
  const token = options.token ?? (await signCollabToken({ uid: ids[key] as string, pid: planId }, SECRET));
  const doc = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({
    url: options.url ?? url,
    WebSocketPolyfill: WebSocket,
    maxAttempts: 1,
  });
  let onClosed: (reason: string) => void = () => {};
  const closed = new Promise<string>((resolve) => {
    onClosed = resolve;
  });
  return new Promise<Client>((resolve, reject) => {
    const provider = new HocuspocusProvider({
      websocketProvider: socket,
      name: options.name ?? `plan:${planId}`,
      document: doc,
      token,
      onSynced: () =>
        resolve({
          doc,
          provider,
          closed,
          destroy: () => {
            provider.destroy();
            socket.destroy();
          },
        }),
      onAuthenticationFailed: ({ reason }) => {
        provider.destroy();
        socket.destroy();
        reject(new Error(reason));
      },
      onClose: ({ event }) => onClosed(event.reason),
    });
    // A provider given its own socket must be attached explicitly.
    provider.attach();
  });
}

const until = async (check: () => boolean | Promise<boolean>, ms = 2000) => {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
};

const storedDoc = async () => {
  const [row] = await testDb.db.select().from(planStates).where(eq(planStates.planId, planId));
  const doc = new Y.Doc();
  if (row) Y.applyUpdate(doc, row.state);
  return doc;
};

describe('authentication', () => {
  it('lets planners in with write access and shares edits between clients within a second', async () => {
    const a = await connect('planner');
    const b = await connect('observer');
    const started = Date.now();
    updateCard(a.doc, otherCard, { title: 'Other task (edited)' }, { userId: ids.planner as string });
    expect(await until(() => readCard(b.doc, otherCard)?.title === 'Other task (edited)', 1000)).toBe(true);
    expect(Date.now() - started).toBeLessThan(1000);
    a.destroy();
    b.destroy();
  });

  it('connects observers read-only: their edits never reach anyone else', async () => {
    const observer = await connect('observer');
    const planner = await connect('planner');
    updateCard(observer.doc, leadCard, { title: 'Changed by observer' }, { userId: ids.observer as string });
    await new Promise((r) => setTimeout(r, 300));
    expect(readCard(planner.doc, leadCard)?.title).toBe('S2 fact');
    observer.destroy();
    planner.destroy();
  });

  it('refuses partners, outsiders, bad tokens and tokens for another plan', async () => {
    await expect(connect('partner')).rejects.toThrow(/do not have access/);
    await expect(connect('outsider')).rejects.toThrow(/do not have access/);
    await expect(connect('planner', { token: 'not-a-token' })).rejects.toThrow(/expired/);
    const otherPlan = await signCollabToken(
      { uid: ids.planner as string, pid: '00000000-0000-4000-8000-000000000000' },
      SECRET,
    );
    await expect(connect('planner', { token: otherPlan })).rejects.toThrow(/expired/);
    const wrongSecret = await signCollabToken({ uid: ids.planner as string, pid: planId }, `${SECRET}-other`);
    await expect(connect('planner', { token: wrongSecret })).rejects.toThrow(/expired/);
  });
});

describe('write policy', () => {
  it('lets a contributor edit an assigned document and the status of an assigned Task', async () => {
    const c = await connect('contributor');
    const p = await connect('planner');
    c.doc.transact(() => {
      const para = new Y.XmlElement('paragraph');
      para.insert(0, [new Y.XmlText('Contributor text')]);
      c.doc.getXmlFragment(fragmentName(assignedDoc)).push([para]);
    });
    updateCard(c.doc, assignedCard, { fields: { status: 'in-progress' } }, { userId: ids.contributor as string });
    expect(await until(() => readCard(p.doc, assignedCard)?.fields.status === 'in-progress')).toBe(true);
    expect(
      await until(() => p.doc.getXmlFragment(fragmentName(assignedDoc)).toString().includes('Contributor text')),
    ).toBe(true);
    c.destroy();
    p.destroy();
  });

  it('closes the session of a contributor who edits a Card that is not theirs, and drops the change', async () => {
    const c = await connect('contributor');
    const p = await connect('planner');
    updateCard(c.doc, otherCard, { title: 'Hijacked' }, { userId: ids.contributor as string });
    expect(await c.closed).toMatch(/^forbidden: This Card is not assigned to you or your section\./);
    await new Promise((r) => setTimeout(r, 200));
    expect(readCard(p.doc, otherCard)?.title).not.toBe('Hijacked');
    expect(readCard(await storedDoc(), otherCard)?.title).not.toBe('Hijacked');
    c.destroy();
    p.destroy();
  });

  it('rejects a forbidden change sent while offline when the client reconnects (sync step 2)', async () => {
    // Build an offline edit on top of the current state, then connect with it.
    const token = await signCollabToken({ uid: ids.contributor as string, pid: planId }, SECRET);
    const offline = new Y.Doc();
    Y.applyUpdate(offline, Y.encodeStateAsUpdate(await storedDoc()));
    updateCard(offline, leadCard, { title: 'Offline hijack' }, { userId: ids.contributor as string });
    const socket = new HocuspocusProviderWebsocket({ url, WebSocketPolyfill: WebSocket, maxAttempts: 1 });
    const reason = await new Promise<string>((resolve) => {
      const provider = new HocuspocusProvider({
        websocketProvider: socket,
        name: `plan:${planId}`,
        document: offline,
        token,
        onClose: ({ event }) => {
          provider.destroy();
          resolve(event.reason);
        },
      });
      provider.attach();
    });
    socket.destroy();
    expect(reason).toMatch(/^forbidden:/);
    expect(readCard(await storedDoc(), leadCard)?.title).toBe('S2 fact');
  });

  it("lets a section lead edit their section's Cards but not another section's documents", async () => {
    const lead = await connect('lead');
    const p = await connect('planner');
    updateCard(lead.doc, leadCard, { title: 'S2 fact (revised)' }, { userId: ids.lead as string });
    expect(await until(() => readCard(p.doc, leadCard)?.title === 'S2 fact (revised)')).toBe(true);
    lead.doc.transact(() => {
      lead.doc.getXmlFragment(fragmentName(otherDoc)).push([new Y.XmlElement('paragraph')]);
    });
    expect(await lead.closed).toMatch(/^forbidden: This document is not assigned to you or your section\./);
    lead.destroy();
    p.destroy();
  });
});

describe('marking ceiling', () => {
  const withHigher = {
    ...DEFAULT_MARKING_SETTINGS,
    markings: [
      ...DEFAULT_MARKING_SETTINGS.markings,
      { id: 'R', label: 'RESTRICTED', abbrev: 'R', rank: 1, bannerColor: '#333333', textColor: '#FFFFFF' },
    ],
  };
  const setMarkings = (markings: typeof DEFAULT_MARKING_SETTINGS) =>
    testDb.db
      .update(organizations)
      .set({ settings: { markings, aiPolicy: 'off' } })
      .where(eq(organizations.id, orgId));
  const setCeiling = (ceilingId: string | null) => setMarkings({ ...withHigher, ceilingId });

  it("closes the session of a planner who marks content above the organization's highest allowed marking", async () => {
    await setCeiling('U');
    try {
      const p = await connect('planner');
      const lead = await connect('lead');
      updateCard(p.doc, leadCard, { marking: 'U' }, { userId: ids.planner as string });
      expect(await until(() => readCard(lead.doc, leadCard)?.marking === 'U')).toBe(true);
      updateCard(p.doc, leadCard, { marking: 'R' }, { userId: ids.planner as string });
      expect(await p.closed).toMatch(/^forbidden: Content can carry markings up to UNCLASSIFIED; "R" is not allowed\./);
      await new Promise((r) => setTimeout(r, 200));
      expect(readCard(lead.doc, leadCard)?.marking).toBe('U');
      expect(readCard(await storedDoc(), leadCard)?.marking).toBe('U');
      p.destroy();
      lead.destroy();
    } finally {
      await setMarkings(DEFAULT_MARKING_SETTINGS);
    }
  });

  it('lets a marking an administrator has just allowed through at once, despite the settings cache', async () => {
    const cached = createCollabServer({
      db: testDb.db,
      secret: SECRET,
      port: 0,
      host: '127.0.0.1',
      revalidateEvery: 0,
      settingsTtl: 60_000,
      log: () => {},
    });
    await cached.listen();
    const cachedUrl = `ws://127.0.0.1:${cached.address.port}`;
    await setCeiling('U');
    try {
      const p = await connect('planner', { url: cachedUrl });
      const lead = await connect('lead', { url: cachedUrl });
      // An allowed edit reads the settings (ceiling UNCLASSIFIED) into the cache.
      updateCard(p.doc, leadCard, { marking: 'U' }, { userId: ids.planner as string });
      expect(await until(() => readCard(lead.doc, leadCard)?.marking === 'U')).toBe(true);
      await setCeiling(null);
      updateCard(p.doc, leadCard, { marking: 'R' }, { userId: ids.planner as string });
      expect(await until(() => readCard(lead.doc, leadCard)?.marking === 'R')).toBe(true);
      updateCard(p.doc, leadCard, { marking: 'U' }, { userId: ids.planner as string });
      expect(await until(() => readCard(lead.doc, leadCard)?.marking === 'U')).toBe(true);
      p.destroy();
      lead.destroy();
    } finally {
      await setMarkings(DEFAULT_MARKING_SETTINGS);
      await cached.destroy();
    }
  });

  it('allows the same marking again once the ceiling is raised', async () => {
    await setCeiling(null);
    try {
      const p = await connect('planner');
      const lead = await connect('lead');
      updateCard(p.doc, leadCard, { marking: 'R' }, { userId: ids.planner as string });
      expect(await until(() => readCard(lead.doc, leadCard)?.marking === 'R')).toBe(true);
      updateCard(p.doc, leadCard, { marking: 'U' }, { userId: ids.planner as string });
      expect(await until(() => readCard(lead.doc, leadCard)?.marking === 'U')).toBe(true);
      p.destroy();
      lead.destroy();
    } finally {
      await setMarkings(DEFAULT_MARKING_SETTINGS);
    }
  });
});

describe('persistence', () => {
  it('stores the state, refreshes the Card projection and logs who changed what', async () => {
    const p = await connect('planner');
    const id = createCard(
      p.doc,
      { type: 'Fact', title: 'Projected fact', releasability: ['COALITION'] },
      { userId: ids.planner as string },
    );
    expect(await until(async () => readCard(await storedDoc(), id) !== null)).toBe(true);
    const [row] = await testDb.db.select().from(cardRows).where(eq(cardRows.id, id));
    expect(row).toMatchObject({ title: 'Projected fact', releasability: ['COALITION'] });
    expect(
      await until(async () =>
        (await testDb.db.select().from(activity).where(eq(activity.planId, planId))).some(
          (a) => a.summary.startsWith('planner edited') && a.summary.includes('Projected fact'),
        ),
      ),
    ).toBe(true);
    p.destroy();
  });
});

describe('internal endpoints', () => {
  const call = (path: string, init: RequestInit = {}, secret = SECRET) =>
    fetch(`${http}${path}`, { ...init, headers: { authorization: `Bearer ${secret}`, ...(init.headers ?? {}) } });

  it('requires the shared secret', async () => {
    expect((await call(`/internal/plans/${planId}/state`, {}, 'wrong')).status).toBe(401);
    expect((await fetch(`${http}/internal/plans/${planId}/state`)).status).toBe(401);
    expect((await fetch(`${http}/health`)).status).toBe(200);
  });

  it('serves the live state and applies server-side changes that connected clients receive', async () => {
    const p = await connect('planner');
    updateCard(p.doc, otherCard, { title: 'Live title' }, { userId: ids.planner as string });
    await until(async () => {
      const res = await call(`/internal/plans/${planId}/state`);
      const d = new Y.Doc();
      Y.applyUpdate(d, new Uint8Array(await res.arrayBuffer()));
      return readCard(d, otherCard)?.title === 'Live title';
    });

    const server = new Y.Doc();
    Y.applyUpdate(server, new Uint8Array(await (await call(`/internal/plans/${planId}/state`)).arrayBuffer()));
    const sv = Y.encodeStateVector(server);
    updateCard(server, otherCard, { title: 'Set by the API server' }, { userId: ids.planner as string });
    const res = await call(`/internal/plans/${planId}/update`, {
      method: 'POST',
      body: Buffer.from(Y.encodeStateAsUpdate(server, sv)),
      headers: {
        'content-type': 'application/octet-stream',
        'x-actor-id': ids.planner as string,
        'x-actor-name': 'planner',
      },
    });
    expect(res.status).toBe(200);
    expect(await until(() => readCard(p.doc, otherCard)?.title === 'Set by the API server')).toBe(true);

    const content = {
      schemaVersion: 1,
      cards: readCards(p.doc).filter((c) => c.id !== leadCard),
      links: [],
      documents: [],
      process: {},
      threads: [],
    };
    const put = await call(`/internal/plans/${planId}/content`, {
      method: 'PUT',
      body: JSON.stringify(content),
      headers: { 'content-type': 'application/json' },
    });
    expect(put.status).toBe(200);
    expect(await until(() => readCard(p.doc, leadCard) === null)).toBe(true);
    p.destroy();
  });

  it('returns 404 for unknown plans', async () => {
    expect((await call('/internal/plans/00000000-0000-4000-8000-000000000000/state')).status).toBe(404);
    expect((await call('/internal/plans/nope/state')).status).toBe(404);
  });
});

describe('revalidation', () => {
  it('closes sessions of people whose role was removed', async () => {
    const o = await connect('observer');
    await testDb.db.delete(grants).where(eq(grants.userId, ids.observer as string));
    await server.revalidate();
    expect(await o.closed).toMatch(/^access-changed:/);
    o.destroy();
  });
});
