import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { signCollabToken, verifyCollabToken } from './collabToken';
import { buildOrderModel, type PmNode, sectionLabels } from './orderModel';
import {
  addLink,
  createCard,
  createDocumentMeta,
  deleteCard,
  fragmentName,
  newId,
  type PlanContent,
  readCard,
  readCards,
  readDocuments,
  readLinks,
  readPlanContent,
  setStep,
  updateCard,
  writePlanContent,
} from './planDoc';
import { findCardUsages } from './usage';

const actor = { userId: 'u1', now: new Date('2026-12-11T08:00:00Z') };

describe('Cards in the plan document', () => {
  it('creates, reads, updates and deletes Cards', () => {
    const doc = new Y.Doc();
    const id = createCard(doc, { type: 'Task', title: 'Seize OBJ RED', fields: { what: 'Seize', why: '' } }, actor);
    expect(readCard(doc, id)).toMatchObject({
      id,
      type: 'Task',
      title: 'Seize OBJ RED',
      fields: { what: 'Seize' },
      createdBy: 'u1',
      createdAt: '2026-12-11T08:00:00.000Z',
    });

    const later = { userId: 'u2', now: new Date('2026-12-11T09:00:00Z') };
    expect(updateCard(doc, id, { fields: { what: 'Seize and hold', why: 'To protect the crossing' } }, later)).toBe(
      true,
    );
    expect(updateCard(doc, id, { fields: { what: 'Seize and hold' } }, later)).toBe(false); // no change, no stamp
    const card = readCard(doc, id);
    expect(card?.fields).toEqual({ what: 'Seize and hold', why: 'To protect the crossing' });
    expect(card?.updatedBy).toBe('u2');

    updateCard(doc, id, { fields: { why: '' } }, later);
    expect(readCard(doc, id)?.fields).toEqual({ what: 'Seize and hold' });

    const other = createCard(doc, { type: 'Unit', title: '1-1 BN' }, actor);
    addLink(doc, { type: 'assigned-to', from: id, to: other });
    deleteCard(doc, other);
    expect(readCards(doc)).toHaveLength(1);
    expect(readLinks(doc)).toHaveLength(0);
  });

  it('keeps concurrent edits to different fields of one Card', () => {
    const a = new Y.Doc();
    const id = createCard(a, { type: 'Task', title: 'T', fields: {} }, actor);
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    updateCard(a, id, { fields: { what: 'from A' } }, actor);
    updateCard(b, id, { fields: { why: 'from B' } }, actor);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(readCard(a, id)?.fields).toEqual({ what: 'from A', why: 'from B' });
    expect(readCard(b, id)?.fields).toEqual(readCard(a, id)?.fields);
  });

  it('generates RFC 4122 v4 ids', () => {
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('plan content round trip', () => {
  // A trivial converter standing in for the editor schema: one text node per paragraph.
  const toJson = (f: Y.XmlFragment) => ({
    type: 'doc',
    content: f.toArray().map((el) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: (el as Y.XmlElement).toArray().map(String).join('') }],
    })),
  });
  const fromJson = (json: unknown, f: Y.XmlFragment) => {
    f.delete(0, f.length);
    for (const p of (json as PmNode).content ?? []) {
      const el = new Y.XmlElement('paragraph');
      f.push([el]);
      el.push([new Y.XmlText(p.content?.[0]?.text ?? '')]);
    }
  };

  it('restores Cards, documents and steps from a snapshot', () => {
    const doc = new Y.Doc();
    const task = createCard(doc, { type: 'Task', title: 'Original', fields: { what: 'A' } }, actor);
    const docId = createDocumentMeta(doc, { kind: 'opord', title: 'OPORD' }, actor);
    fromJson(
      { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'v1' }] }] },
      doc.getXmlFragment(fragmentName(docId)),
    );
    setStep(doc, 'mission-analysis', { status: 'done', owner: 'u1' });
    const snapshot: PlanContent = JSON.parse(JSON.stringify(readPlanContent(doc, toJson)));

    updateCard(doc, task, { title: 'Changed', fields: { what: 'B', why: 'C' } }, actor);
    createCard(doc, { type: 'Note', title: 'Added later' }, actor);
    fromJson(
      { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'v2' }] }] },
      doc.getXmlFragment(fragmentName(docId)),
    );
    setStep(doc, 'mission-analysis', { status: 'in-progress' });

    writePlanContent(doc, snapshot, fromJson);
    const restored = readPlanContent(doc, toJson);
    expect(restored.cards).toEqual(snapshot.cards);
    expect(restored.documents).toEqual(snapshot.documents);
    expect(restored.process).toEqual(snapshot.process);
    expect(readDocuments(doc)).toHaveLength(1);
  });
});

describe('order model and usages', () => {
  const doc = new Y.Doc();
  const unit = createCard(doc, { type: 'Unit', title: '1-1 BN' }, actor);
  const task = createCard(
    doc,
    { type: 'Task', title: 'Seize OBJ RED', marking: 'CUI', fields: { who: unit, kind: 'specified' } },
    actor,
  );
  const cards = readCards(doc);
  const content: PmNode = {
    type: 'doc',
    content: [
      { type: 'orderHeading', attrs: { level: 1, marking: 'U' }, content: [{ type: 'text', text: 'Situation' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Quiet sector.' }] },
      { type: 'orderHeading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Execution' }] },
      { type: 'orderHeading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Tasks to subordinate units' }] },
      { type: 'cardList', attrs: { cardType: 'Task', filterField: 'kind', filterValue: 'specified' } },
      { type: 'cardEmbed', attrs: { cardId: task } },
    ],
  };

  it('numbers headings, resolves embeds and lists, and collects markings', () => {
    const model = buildOrderModel(content, { cards });
    const headings = model.blocks.filter((b) => b.kind === 'heading');
    expect(headings.map((h) => (h.kind === 'heading' ? h.number : ''))).toEqual(['1.', '2.', 'a.']);
    const list = model.blocks.find((b) => b.kind === 'cardList');
    expect(list?.kind === 'cardList' && list.cards.map((c) => c.card.title)).toEqual(['Seize OBJ RED']);
    const embed = model.blocks.find((b) => b.kind === 'card');
    expect(embed?.kind === 'card' && embed.lines?.details).toEqual(
      expect.arrayContaining([
        { label: 'Who', value: '1-1 BN' },
        { label: 'Kind', value: 'Specified' },
      ]),
    );
    expect(model.markingIds).toEqual(expect.arrayContaining(['U', 'CUI']));
  });

  it('labels sections and finds every use of a Card', () => {
    expect(sectionLabels(content)[5]).toBe('2.a. Tasks to subordinate units');
    const usages = findCardUsages(cards.find((c) => c.id === task) as (typeof cards)[number], {
      cards,
      links: [],
      documents: [{ id: 'd1', title: 'OPORD', content }],
    });
    expect(usages).toEqual([
      { kind: 'list', documentId: 'd1', documentTitle: 'OPORD', section: '2.a. Tasks to subordinate units' },
      { kind: 'embed', documentId: 'd1', documentTitle: 'OPORD', section: '2.a. Tasks to subordinate units' },
    ]);
    const unitUsages = findCardUsages(cards.find((c) => c.id === unit) as (typeof cards)[number], {
      cards,
      links: [],
      documents: [],
    });
    expect(unitUsages).toEqual([{ kind: 'field', cardId: task, cardTitle: 'Seize OBJ RED', field: 'Who' }]);
  });
});

describe('collaboration tokens', () => {
  const secret = 'x'.repeat(40);

  it('verifies a valid token and rejects tampered or expired ones', async () => {
    const token = await signCollabToken({ uid: 'u1', pid: 'p1' }, secret, 300, 1_000_000);
    expect(await verifyCollabToken(token, secret, 1_000_000)).toMatchObject({ uid: 'u1', pid: 'p1' });
    expect(await verifyCollabToken(token, 'y'.repeat(40), 1_000_000)).toBeNull();
    expect(await verifyCollabToken(`${token}x`, secret, 1_000_000)).toBeNull();
    expect(await verifyCollabToken(token, secret, 1_000_000 + 301_000)).toBeNull();
    const [body, sig] = token.split('.');
    const forged = `${btoa(JSON.stringify({ uid: 'admin', pid: 'p1', exp: 9e9 })).replace(/=+$/, '')}.${sig}`;
    expect(body).toBeTruthy();
    expect(await verifyCollabToken(forged, secret, 1_000_000)).toBeNull();
  });

  it('refuses short secrets', async () => {
    await expect(signCollabToken({ uid: 'u', pid: 'p' }, 'short')).rejects.toThrow();
  });
});
