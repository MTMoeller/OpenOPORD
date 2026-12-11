import { PackRegistry } from '@openopord/doctrine/loader';
import { buildOrderModel, createCard, fragmentName, type PmNode, readDocuments } from '@openopord/domain';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createDocumentFromFormat,
  fragmentToJson,
  jsonToFragment,
  orderSchema,
  readPlanContentJson,
  templateToDoc,
  writePlanContentJson,
} from './index';

const actor = { userId: 'u1', now: new Date('2026-12-11T08:00:00Z') };
const mdmp = PackRegistry.fromDisk().latest('us-army-mdmp');
if (!mdmp) throw new Error('MDMP pack missing');
const opord = mdmp.orders.formats.find((f) => f.id === 'opord');
if (!opord) throw new Error('OPORD format missing');

describe('editor schema', () => {
  it('has the order nodes and marks', () => {
    expect(Object.keys(orderSchema.nodes)).toEqual(
      expect.arrayContaining(['doc', 'paragraph', 'text', 'orderHeading', 'cardEmbed', 'cardList', 'bulletList']),
    );
    expect(orderSchema.nodes.heading).toBeUndefined();
    expect(Object.keys(orderSchema.marks)).toEqual(expect.arrayContaining(['bold', 'italic', 'comment']));
  });

  it('round-trips JSON through a Yjs fragment', () => {
    const json: PmNode = {
      type: 'doc',
      content: [
        {
          type: 'orderHeading',
          attrs: { level: 1, marking: 'CUI', sectionKey: 'situation', prompt: null },
          content: [{ type: 'text', text: 'Situation' }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Enemy ' },
            { type: 'text', text: 'company', marks: [{ type: 'bold' }] },
          ],
        },
        { type: 'cardEmbed', attrs: { cardId: 'c1' } },
        { type: 'cardList', attrs: { cardType: 'Task', filterField: 'kind', filterValue: 'specified' } },
      ],
    };
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment('doc:x');
    jsonToFragment(json, fragment);
    const back = fragmentToJson(fragment) as PmNode;
    expect(back.content?.[0]).toMatchObject({ type: 'orderHeading', attrs: { level: 1, marking: 'CUI' } });
    expect(back.content?.[1]?.content?.[1]).toEqual({ type: 'text', text: 'company', marks: [{ type: 'bold' }] });
    expect(back.content?.[2]).toEqual({ type: 'cardEmbed', attrs: { cardId: 'c1' } });
  });

  it('reconciles an existing fragment in place', () => {
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment('doc:x');
    jsonToFragment(
      { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
      fragment,
    );
    const first = fragment.get(0);
    jsonToFragment(
      {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'one' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'two' }] },
        ],
      },
      fragment,
    );
    expect(fragment.length).toBe(2);
    expect(fragment.get(0)).toBe(first);
  });
});

describe('templates', () => {
  it('builds a numbered OPORD skeleton from the MDMP pack', () => {
    const json = templateToDoc(opord);
    const model = buildOrderModel(json, { cards: [], formats: mdmp.orders.numbering });
    const headings = model.blocks.flatMap((b) => (b.kind === 'heading' ? [`${b.number} ${b.runs[0]?.text}`] : []));
    expect(headings.slice(0, 3)).toEqual(['1. Situation', 'a. Area of interest', 'b. Area of operations']);
    expect(headings).toContain('2. Mission');
    expect(headings).toContain('3. Execution');
    expect(headings).toContain('h. Tasks to subordinate units');
    expect(headings).toContain('i. Coordinating instructions');
    expect(headings).toContain("(2) Commander's critical information requirements");
    expect(headings.at(-1)).toBe('c. Signal');
  });

  it('creates a document in the plan and keeps its Card lists live', () => {
    const doc = new Y.Doc();
    const id = createDocumentFromFormat(doc, opord, actor);
    createCard(doc, { type: 'Task', title: 'Seize OBJ RED', fields: { kind: 'specified' } }, actor);
    createCard(doc, { type: 'Task', title: 'Implied: clear route', fields: { kind: 'implied' } }, actor);
    expect(readDocuments(doc)).toMatchObject([{ id, kind: 'opord', templateId: 'opord', title: 'Operation order' }]);
    const content = readPlanContentJson(doc);
    const model = buildOrderModel(content.documents[0]?.content as PmNode, { cards: content.cards });
    const tasks = model.blocks.find((b) => b.kind === 'cardList' && b.cardType === 'Task');
    expect(tasks?.kind === 'cardList' && tasks.cards.map((c) => c.card.title)).toEqual(['Seize OBJ RED']);
    expect(doc.getXmlFragment(fragmentName(id)).length).toBeGreaterThan(40);
  });

  it('restores a snapshot of a real plan document', () => {
    const doc = new Y.Doc();
    createDocumentFromFormat(doc, opord, actor);
    const snapshot = JSON.parse(JSON.stringify(readPlanContentJson(doc)));
    const fragment = doc.getXmlFragment(fragmentName(snapshot.documents[0].id));
    fragment.delete(0, 5);
    writePlanContentJson(doc, snapshot);
    expect(readPlanContentJson(doc)).toEqual(snapshot);
  });
});
