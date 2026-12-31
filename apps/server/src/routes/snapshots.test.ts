import { getOrgSettings, organizations, snapshots } from '@openopord/db';
import { readCards, readDocuments, updateCard } from '@openopord/domain';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { loadDoc } from '../planStore';
import { api, createTestServer, FAKE_PDF, type TestServer } from '../testing';

let t: TestServer;
let planner: ReturnType<typeof api>;
let commander: ReturnType<typeof api>;
const planUrl = () => `/api/plans/${t.demo.planId}`;

beforeAll(async () => {
  t = await createTestServer();
  planner = api(t.app, await t.cookieFor('planner'));
  commander = api(t.app, await t.cookieFor('commander'));
});
afterAll(async () => {
  await t.close();
});

/** Changes a Card's title in the live plan, as an editor would. */
async function retitle(from: string, to: string) {
  const doc = await loadDoc(t.store, t.demo.planId);
  const card = readCards(doc).find((c) => c.title === from);
  if (!card) throw new Error(`no card ${from}`);
  const sv = Y.encodeStateVector(doc);
  updateCard(doc, card.id, { title: to }, { userId: t.ids.planner as string });
  await t.store.applyUpdate(t.demo.planId, Y.encodeStateAsUpdate(doc, sv), {
    userId: t.ids.planner as string,
    name: 'p',
  });
  return card.id;
}

describe('version history', () => {
  it('saves, compares and restores versions', async () => {
    const saved = await planner.post(`${planUrl()}/snapshots`, { label: 'Before changes' });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      kind: 'manual',
      label: 'Before changes',
      number: 2,
      createdByName: 'Casey Morgan',
    });

    const cardId = await retitle('Seize OBJ BLUE', 'Seize and hold OBJ BLUE');
    const diff = (await planner.get(`${planUrl()}/compare?from=${saved.json().id}`)).json();
    expect(diff.cards).toEqual([
      expect.objectContaining({
        id: cardId,
        change: 'changed',
        fields: [{ key: 'title', label: 'Title', before: 'Seize OBJ BLUE', after: 'Seize and hold OBJ BLUE' }],
      }),
    ]);

    const restored = await planner.post(`${planUrl()}/snapshots/${saved.json().id}/restore`);
    expect(restored.statusCode).toBe(200);
    const doc = await loadDoc(t.store, t.demo.planId);
    expect(readCards(doc).find((c) => c.id === cardId)?.title).toBe('Seize OBJ BLUE');

    const list = (await planner.get(`${planUrl()}/snapshots`)).json();
    expect(list[0]).toMatchObject({ kind: 'pre-restore', label: 'Before restoring version 2', number: 3 });
    // The pre-restore version holds the edit, so the restore can be undone.
    const pre = (await planner.get(`${planUrl()}/snapshots/${list[0].id}`)).json();
    expect(pre.content.cards.find((c: { id: string }) => c.id === cardId).title).toBe('Seize and hold OBJ BLUE');
    const [entry] = (await planner.get(`${planUrl()}/activity`)).json();
    expect(entry).toMatchObject({ action: 'snapshot.restored', summary: 'Restored version 2 (Before changes)' });
  });

  it('compares two saved versions', async () => {
    const a = (await planner.post(`${planUrl()}/snapshots`, { label: 'A' })).json();
    await retitle('Establish the brigade support area', 'Establish the BSA');
    const b = (await planner.post(`${planUrl()}/snapshots`, { label: 'B' })).json();
    const diff = (await planner.get(`${planUrl()}/compare?from=${a.id}&to=${b.id}`)).json();
    expect(diff.cards.map((c: { title: string }) => c.title)).toEqual(['Establish the BSA']);
    expect((await planner.get(`${planUrl()}/compare`)).statusCode).toBe(400);
  });

  it('keeps versions immutable', async () => {
    const [row] = await t.db.select().from(snapshots).limit(1);
    await expect(
      t.db
        .update(snapshots)
        .set({ label: 'tampered' })
        .where(eq(snapshots.id, row?.id as string)),
    ).rejects.toThrow();
    await expect(t.db.execute(sql`delete from snapshots where id = ${row?.id}`)).rejects.toThrow();
  });

  it('returns 404 for versions of other plans', async () => {
    expect((await planner.get(`${planUrl()}/snapshots/00000000-0000-4000-8000-000000000000`)).statusCode).toBe(404);
    expect((await planner.get(`${planUrl()}/snapshots/not-a-uuid`)).statusCode).toBe(404);
  });
});

describe('issuing orders', () => {
  it('numbers orders per unit and year, stores PDF and DOCX, and marks the plan issued', async () => {
    const doc = await loadDoc(t.store, t.demo.planId);
    const opord = readDocuments(doc).find((d) => d.kind === 'opord');
    const yy = String(new Date().getUTCFullYear() % 100).padStart(2, '0');

    const first = await commander.post(`${planUrl()}/issue`, { documentId: opord?.id });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      kind: 'issue',
      orderType: 'OPORD',
      orderNumber: `OPORD ${yy}-01`,
      overallMarking: 'U',
      exports: [
        expect.objectContaining({ format: 'pdf', filename: `OPORD-${yy}-01-Operation-order.pdf` }),
        expect.objectContaining({ format: 'docx' }),
      ],
    });
    const second = (await commander.post(`${planUrl()}/issue`, { documentId: opord?.id })).json();
    expect(second.orderNumber).toBe(`OPORD ${yy}-02`);

    const plan = (await planner.get(planUrl())).json();
    expect(plan.status).toBe('issued');

    // The PDF gets the rolled-up marking (UNCLASSIFIED) on every page.
    const pdfInput = t.pdfCalls.at(-1);
    expect(pdfInput?.headerHtml).toContain('>UNCLASSIFIED<');
    expect(pdfInput?.footerHtml).toContain('>UNCLASSIFIED<');
    expect(pdfInput?.footerHtml).toContain('class="pageNumber"');
    expect(pdfInput?.html).toContain('Annex B');

    const pdf = await planner.get(`/api/exports/${first.json().exports[0].id}`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('attachment; filename="OPORD-');
    expect(new Uint8Array(pdf.rawPayload)).toEqual(FAKE_PDF);

    const [entry] = (await planner.get(`${planUrl()}/activity`)).json();
    expect(entry.summary).toBe(`Issued OPORD ${yy}-02 (Operation order), marked UNCLASSIFIED`);
  });

  it('refuses unknown documents and other roles', async () => {
    expect((await commander.post(`${planUrl()}/issue`, { documentId: 'nope' })).statusCode).toBe(404);
    expect((await planner.post(`${planUrl()}/issue`, { documentId: 'nope' })).statusCode).toBe(403);
  });
});

describe('restoring under a lower marking ceiling', () => {
  it('refuses to restore a version that carries markings above the highest allowed marking', async () => {
    const doc = await loadDoc(t.store, t.demo.planId);
    const card = readCards(doc).find((c) => c.title === 'Seize OBJ BLUE');
    if (!card) throw new Error('no card');
    const mark = async (marking: string | null) => {
      const live = await loadDoc(t.store, t.demo.planId);
      const sv = Y.encodeStateVector(live);
      updateCard(live, card.id, { marking }, { userId: t.ids.planner as string });
      await t.store.applyUpdate(t.demo.planId, Y.encodeStateAsUpdate(live, sv), {
        userId: t.ids.planner as string,
        name: 'p',
      });
    };
    const original = card.marking ?? null;
    const settings = await getOrgSettings(t.db, t.demo.orgId);
    const restricted = {
      id: 'R',
      label: 'RESTRICTED',
      abbrev: 'R',
      rank: 1,
      bannerColor: '#333333',
      textColor: '#FFFFFF',
    };
    const withR = {
      ...settings,
      markings: { ...settings.markings, markings: [...settings.markings.markings, restricted] },
    };
    await t.db.update(organizations).set({ settings: withR }).where(eq(organizations.id, t.demo.orgId));
    try {
      await mark('R');
      const saved = await planner.post(`${planUrl()}/snapshots`, { label: 'Marked RESTRICTED' });
      await mark(original);
      await t.db
        .update(organizations)
        .set({ settings: { ...withR, markings: { ...withR.markings, ceilingId: 'U' } } })
        .where(eq(organizations.id, t.demo.orgId));
      const versions = async () => (await planner.get(`${planUrl()}/snapshots`)).json().length as number;
      const before = await versions();
      const refused = await planner.post(`${planUrl()}/snapshots/${saved.json().id}/restore`);
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toMatch(/carries markings above UNCLASSIFIED.*\(R\)/);
      // Nothing changed: no pre-restore version, and the Card keeps its marking.
      expect(await versions()).toBe(before);
      expect(readCards(await loadDoc(t.store, t.demo.planId)).find((c) => c.id === card.id)?.marking ?? null).toBe(
        original,
      );
    } finally {
      await t.db.update(organizations).set({ settings }).where(eq(organizations.id, t.demo.orgId));
    }
  });
});

describe('comparing versions under the banner', () => {
  it('reports the highest marking of both compared versions, so the screen banner covers what it shows', async () => {
    // A marking above anything in the live plan, used only by an older version.
    const settings = await getOrgSettings(t.db, t.demo.orgId);
    const restricted = { ...settings.markings.markings[0], id: 'R', label: 'RESTRICTED', abbrev: 'R', rank: 9 };
    const withR = {
      ...settings,
      markings: { ...settings.markings, markings: [...settings.markings.markings, restricted] },
    };
    await t.db.update(organizations).set({ settings: withR }).where(eq(organizations.id, t.demo.orgId));
    try {
      const doc = await loadDoc(t.store, t.demo.planId);
      const card = readCards(doc).find((c) => c.title === 'Seize and hold OBJ BLUE' || c.title === 'Seize OBJ BLUE');
      if (!card) throw new Error('no card');
      const mark = async (marking: string | null) => {
        const live = await loadDoc(t.store, t.demo.planId);
        const sv = Y.encodeStateVector(live);
        updateCard(live, card.id, { marking }, { userId: t.ids.planner as string });
        await t.store.applyUpdate(t.demo.planId, Y.encodeStateAsUpdate(live, sv), {
          userId: t.ids.planner as string,
          name: 'p',
        });
      };
      await mark('R');
      const old = (await planner.post(`${planUrl()}/snapshots`, { label: 'Restricted' })).json();
      await mark(card.marking ?? null);
      const diff = (await planner.get(`${planUrl()}/compare?from=${old.id}`)).json();
      expect(diff.overallMarking).toBe('R');
      const same = (await planner.get(`${planUrl()}/compare?from=${old.id}&to=${old.id}`)).json();
      expect(same.overallMarking).toBe('R');
    } finally {
      await t.db.update(organizations).set({ settings }).where(eq(organizations.id, t.demo.orgId));
    }
  });
});
