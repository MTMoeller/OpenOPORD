import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DEFAULT_MARKING_SETTINGS, type MarkingSettings } from './markings';
import {
  addThreadMessage,
  createCard,
  createDocumentMeta,
  createThread,
  deleteCard,
  fragmentName,
  readCard,
  readDocument,
  readProcess,
  setStep,
  setThreadResolved,
  threadsMap,
  updateCard,
  updateDocumentMeta,
} from './planDoc';
import {
  canComment,
  canCreateCards,
  canCreateDocuments,
  canEditDocumentBody,
  canEditDocumentSettings,
  canEditStep,
  cardEditRight,
  checkMarkings,
  checkUpdate,
  describeUpdate,
  type WriteContext,
} from './updatePolicy';

const admin = { userId: 'u-planner', now: new Date('2026-12-11T08:00:00Z') };

function seedServer(): Y.Doc {
  const doc = new Y.Doc();
  createCard(
    doc,
    { id: 'task-mine', type: 'Task', title: 'Seize OBJ RED', assignee: 'u-contrib', fields: { status: 'not-started' } },
    admin,
  );
  createCard(doc, { id: 'task-other', type: 'Task', title: 'Screen the flank', fields: {} }, admin);
  createCard(doc, { id: 'fact-s2', type: 'Fact', title: 'Enemy at OBJ', ownerSection: 'S2', fields: {} }, admin);
  createCard(doc, { id: 'fact-s4', type: 'Fact', title: 'MSR open', ownerSection: 'S4', fields: {} }, admin);
  createDocumentMeta(
    doc,
    { id: 'annex-b', kind: 'annex', title: 'Intelligence', ownerSection: 'S2', assignees: ['u-contrib'] },
    admin,
  );
  createDocumentMeta(doc, { id: 'opord', kind: 'opord', title: 'OPORD' }, admin);
  for (const id of ['annex-b', 'opord']) {
    const fragment = doc.getXmlFragment(fragmentName(id));
    const paragraph = new Y.XmlElement('paragraph');
    fragment.insert(0, [paragraph]);
    const text = new Y.XmlText();
    paragraph.insert(0, [text]);
    text.insert(0, 'Existing text');
  }
  setStep(doc, 'mission-analysis', { owner: 'u-contrib', status: 'not-started' });
  setStep(doc, 'coa-development', { owner: 'u-other', status: 'not-started' });
  createThread(doc, { id: 'thread-1', anchor: { kind: 'card', cardId: 'fact-s2' }, body: 'Source?' }, admin);
  return doc;
}

/** Runs `fn` on a client copy of `server` and returns the update the client would send. */
function clientEdit(server: Y.Doc, fn: (client: Y.Doc) => void, mode: 'live' | 'sync' = 'live'): Uint8Array {
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(server));
  const updates: Uint8Array[] = [];
  client.on('update', (u: Uint8Array) => updates.push(u));
  fn(client);
  if (mode === 'sync') return Y.encodeStateAsUpdate(client, Y.encodeStateVector(server));
  return Y.mergeUpdates(updates);
}

const contributor: WriteContext = { role: 'contributor', userId: 'u-contrib', staffSection: 'S3' };
const lead: WriteContext = { role: 'section_lead', userId: 'u-lead', staffSection: 'S2' };
const at = { userId: 'u-contrib', now: new Date('2026-12-11T09:00:00Z') };

const text = (doc: Y.Doc, id: string) =>
  (doc.getXmlFragment(fragmentName(id)).get(0) as Y.XmlElement).get(0) as Y.XmlText;

describe('describeUpdate', () => {
  it('traces a text insert in the middle of existing text to its document', () => {
    const server = seedServer();
    const update = clientEdit(server, (c) => text(c, 'opord').insert(4, 'new '));
    const { changes, unattributed } = describeUpdate(server, update);
    expect(unattributed).toBe(0);
    expect(changes).toEqual([{ root: 'doc:opord', path: ['#', '#', '#'], kind: 'insert', values: 'opaque' }]);
  });

  it('traces a nested Card field', () => {
    const server = seedServer();
    const update = clientEdit(server, (c) => updateCard(c, 'task-mine', { fields: { status: 'done' } }, at));
    const roots = describeUpdate(server, update).changes.map((c) => [c.root, ...c.path].join('/'));
    expect(roots).toEqual(
      expect.arrayContaining([
        'cards/task-mine/fields/status',
        'cards/task-mine/updatedBy',
        'cards/task-mine/updatedAt',
      ]),
    );
  });

  it('traces deletions', () => {
    const server = seedServer();
    const update = clientEdit(server, (c) => text(c, 'annex-b').delete(0, 9));
    const { changes } = describeUpdate(server, update);
    expect(changes.every((c) => c.root === 'doc:annex-b' && c.kind === 'delete')).toBe(true);
    expect(changes.length).toBeGreaterThan(0);
  });

  it('counts items it cannot trace', () => {
    const server = seedServer();
    const stranger = new Y.Doc();
    const other = stranger.getXmlFragment('doc:opord');
    other.insert(0, [new Y.XmlElement('paragraph')]);
    // An update that builds on content the server has never seen.
    const base = Y.encodeStateAsUpdate(stranger);
    const s2 = new Y.Doc();
    Y.applyUpdate(s2, base);
    const updates: Uint8Array[] = [];
    s2.on('update', (u: Uint8Array) => updates.push(u));
    (s2.getXmlFragment('doc:opord').get(0) as Y.XmlElement).insert(0, [new Y.XmlText('x')]);
    expect(describeUpdate(server, Y.mergeUpdates(updates)).unattributed).toBeGreaterThan(0);
  });
});

describe('checkUpdate: contributor', () => {
  it('may edit a document assigned to them', () => {
    const server = seedServer();
    const update = clientEdit(server, (c) => text(c, 'annex-b').insert(0, 'Updated: '));
    expect(checkUpdate(server, update, contributor)).toEqual({ allowed: true });
  });

  it('may add a paragraph before existing content and to an empty assigned document', () => {
    const server = seedServer();
    const update = clientEdit(server, (c) =>
      c.getXmlFragment('doc:annex-b').insert(0, [new Y.XmlElement('paragraph')]),
    );
    expect(checkUpdate(server, update, contributor).allowed).toBe(true);

    createDocumentMeta(server, { id: 'empty', kind: 'annex', title: 'Empty', assignees: ['u-contrib'] }, admin);
    const update2 = clientEdit(server, (c) => c.getXmlFragment('doc:empty').insert(0, [new Y.XmlElement('paragraph')]));
    expect(checkUpdate(server, update2, contributor).allowed).toBe(true);
  });

  it('may not edit or delete text in a document that is not assigned to them', () => {
    const server = seedServer();
    const insert = clientEdit(server, (c) => text(c, 'opord').insert(0, 'x'));
    expect(checkUpdate(server, insert, contributor)).toMatchObject({ allowed: false });
    const del = clientEdit(server, (c) => text(c, 'opord').delete(0, 3));
    expect(checkUpdate(server, del, contributor)).toMatchObject({ allowed: false });
  });

  it('may change only the status of a Task assigned to them', () => {
    const server = seedServer();
    const status = clientEdit(server, (c) => updateCard(c, 'task-mine', { fields: { status: 'in-progress' } }, at));
    expect(checkUpdate(server, status, contributor).allowed).toBe(true);

    // A second change to the same key is encoded against the first (parent inferred from the origin item).
    Y.applyUpdate(server, status);
    const again = clientEdit(server, (c) => updateCard(c, 'task-mine', { fields: { status: 'done' } }, at));
    expect(checkUpdate(server, again, contributor).allowed).toBe(true);

    const title = clientEdit(server, (c) => updateCard(c, 'task-mine', { title: 'Something else' }, at));
    expect(checkUpdate(server, title, contributor)).toMatchObject({ allowed: false });

    const other = clientEdit(server, (c) => updateCard(c, 'task-other', { fields: { status: 'done' } }, at));
    expect(checkUpdate(server, other, contributor)).toMatchObject({ allowed: false });
  });

  it('may not create or delete Cards', () => {
    const server = seedServer();
    const create = clientEdit(server, (c) => createCard(c, { type: 'Note', title: 'Mine' }, at));
    expect(checkUpdate(server, create, contributor)).toMatchObject({ allowed: false });
    const remove = clientEdit(server, (c) => deleteCard(c, 'task-mine'));
    expect(checkUpdate(server, remove, contributor)).toMatchObject({ allowed: false });
  });

  it('may comment', () => {
    const server = seedServer();
    const thread = clientEdit(server, (c) =>
      createThread(c, { anchor: { kind: 'document', documentId: 'opord' }, body: 'Typo in para 3' }, at),
    );
    expect(checkUpdate(server, thread, contributor).allowed).toBe(true);
    const reply = clientEdit(server, (c) => addThreadMessage(c, 'thread-1', { body: 'From the S2 log' }, at));
    expect(checkUpdate(server, reply, contributor).allowed).toBe(true);
  });

  it('may update steps they own, not others', () => {
    const server = seedServer();
    const own = clientEdit(server, (c) => setStep(c, 'mission-analysis', { status: 'done' }));
    expect(checkUpdate(server, own, contributor).allowed).toBe(true);
    const others = clientEdit(server, (c) => setStep(c, 'coa-development', { status: 'done' }));
    expect(checkUpdate(server, others, contributor)).toMatchObject({ allowed: false });
  });

  it('is checked the same way for sync step 2 (offline edits on reconnect)', () => {
    const server = seedServer();
    const ok = clientEdit(server, (c) => text(c, 'annex-b').insert(0, 'x'), 'sync');
    expect(checkUpdate(server, ok, contributor).allowed).toBe(true);
    const bad = clientEdit(server, (c) => text(c, 'opord').insert(0, 'x'), 'sync');
    expect(checkUpdate(server, bad, contributor)).toMatchObject({ allowed: false });
  });
});

describe('checkUpdate: section lead', () => {
  it("may create Cards and edit their section's Cards and documents", () => {
    const server = seedServer();
    const create = clientEdit(server, (c) =>
      createCard(c, { type: 'Fact', title: 'New', ownerSection: 'S2' }, { userId: 'u-lead' }),
    );
    expect(checkUpdate(server, create, lead).allowed).toBe(true);
    const edit = clientEdit(server, (c) => updateCard(c, 'fact-s2', { title: 'Enemy company at OBJ RED' }, at));
    expect(checkUpdate(server, edit, lead).allowed).toBe(true);
    const annex = clientEdit(server, (c) => text(c, 'annex-b').insert(0, 'x'));
    expect(checkUpdate(server, annex, lead).allowed).toBe(true);
  });

  it('may not create documents (the body would arrive before its settings exist on the server)', () => {
    const server = seedServer();
    const update = clientEdit(server, (c) =>
      createDocumentMeta(c, { kind: 'annex', title: 'New annex', ownerSection: 'S2' }, { userId: 'u-lead' }),
    );
    expect(checkUpdate(server, update, lead)).toMatchObject({ allowed: false });
  });

  it("may edit their section's document settings", () => {
    const server = seedServer();
    const update = clientEdit(server, (c) =>
      (c.getMap('documents').get('annex-b') as Y.Map<unknown>).set('title', 'Intelligence (revised)'),
    );
    expect(checkUpdate(server, update, lead).allowed).toBe(true);
  });

  it("may not edit another section's Cards or unassigned documents", () => {
    const server = seedServer();
    const edit = clientEdit(server, (c) => updateCard(c, 'fact-s4', { title: 'x' }, at));
    expect(checkUpdate(server, edit, lead)).toMatchObject({ allowed: false });
    const opord = clientEdit(server, (c) => text(c, 'opord').insert(0, 'x'));
    expect(checkUpdate(server, opord, lead)).toMatchObject({ allowed: false });
  });
});

describe('checkUpdate: other roles', () => {
  it('lets planners and commanders change anything', () => {
    const server = seedServer();
    const update = clientEdit(server, (c) => text(c, 'opord').insert(0, 'x'));
    expect(checkUpdate(server, update, { role: 'planner', userId: 'p', staffSection: null }).allowed).toBe(true);
    expect(checkUpdate(server, update, { role: 'commander', userId: 'c', staffSection: null }).allowed).toBe(true);
  });

  it('denies observers and partners', () => {
    const server = seedServer();
    const update = clientEdit(server, (c) => text(c, 'annex-b').insert(0, 'x'));
    expect(checkUpdate(server, update, { role: 'observer', userId: 'u-contrib', staffSection: null }).allowed).toBe(
      false,
    );
    expect(checkUpdate(server, update, { role: 'partner', userId: 'u-contrib', staffSection: null }).allowed).toBe(
      false,
    );
  });
});

describe('checkUpdate: marking ceiling', () => {
  const planner: WriteContext = { role: 'planner', userId: 'u-planner', staffSection: null };
  /** An organization configured with a higher marking above UNCLASSIFIED. */
  const withHigher: MarkingSettings = {
    ...DEFAULT_MARKING_SETTINGS,
    markings: [
      ...DEFAULT_MARKING_SETTINGS.markings,
      { id: 'CUI', label: 'CUI', abbrev: 'CUI', rank: 1, bannerColor: '#502B85', textColor: '#FFFFFF' },
    ],
  };
  /** Content may carry UNCLASSIFIED at most. */
  const ceilingU: MarkingSettings = { ...withHigher, ceilingId: 'U' };
  const portion = (doc: Y.Doc, id: string) => doc.getXmlFragment(fragmentName(id)).get(0) as Y.XmlElement;

  function withMarkedCard(): Y.Doc {
    const server = seedServer();
    createCard(server, { id: 'marked', type: 'Fact', title: 'Bridge class', marking: 'U', fields: {} }, admin);
    return server;
  }

  it('reports the value a changed Card marking sets, also when it replaces an earlier value', () => {
    const server = withMarkedCard();
    const update = clientEdit(server, (c) => updateCard(c, 'marked', { marking: 'CUI' }, at));
    const change = describeUpdate(server, update).changes.find((c) => c.path.join('/') === 'marked/marking');
    expect(change).toMatchObject({ root: 'cards', kind: 'insert', values: ['CUI'] });
  });

  it('denies a Card marking above the highest allowed marking, for planners too', () => {
    const server = withMarkedCard();
    const update = clientEdit(server, (c) => updateCard(c, 'marked', { marking: 'CUI' }, at));
    const decision = checkUpdate(server, update, planner, ceilingU);
    expect(decision).toEqual({
      allowed: false,
      reason: 'Content can carry markings up to UNCLASSIFIED; "CUI" is not allowed.',
    });
    expect(checkUpdate(server, update, planner, withHigher).allowed).toBe(true);
  });

  it('denies a new Card created above the ceiling and allows one at it', () => {
    const server = seedServer();
    const high = clientEdit(server, (c) =>
      createCard(c, { id: 'new', type: 'Fact', title: 'New', marking: 'CUI', fields: {} }, at),
    );
    const ok = clientEdit(server, (c) =>
      createCard(c, { id: 'new', type: 'Fact', title: 'New', marking: 'U', fields: {} }, at),
    );
    expect(checkUpdate(server, high, planner, ceilingU).allowed).toBe(false);
    expect(checkUpdate(server, ok, planner, ceilingU).allowed).toBe(true);
  });

  it('denies markings the organization does not have and allows clearing a marking', () => {
    const server = withMarkedCard();
    const unknown = clientEdit(server, (c) => updateCard(c, 'marked', { marking: 'SECRET' }, at));
    const cleared = clientEdit(server, (c) => updateCard(c, 'marked', { marking: null }, at));
    expect(checkUpdate(server, unknown, planner, DEFAULT_MARKING_SETTINGS).allowed).toBe(false);
    expect(checkUpdate(server, cleared, planner, ceilingU).allowed).toBe(true);
  });

  it('checks the portion marking of order paragraphs, live and on sync step 2', () => {
    const server = seedServer();
    const live = clientEdit(server, (c) => portion(c, 'opord').setAttribute('marking', 'CUI'));
    const sync = clientEdit(server, (c) => portion(c, 'opord').setAttribute('marking', 'CUI'), 'sync');
    expect(checkUpdate(server, live, planner, ceilingU).allowed).toBe(false);
    expect(checkUpdate(server, sync, planner, ceilingU).allowed).toBe(false);
    expect(checkUpdate(server, live, planner, withHigher).allowed).toBe(true);
  });

  it("applies to section leads on their own section's Cards before the role checks", () => {
    const server = seedServer();
    const update = clientEdit(server, (c) => updateCard(c, 'fact-s2', { marking: 'CUI' }, at));
    expect(checkUpdate(server, update, lead).allowed).toBe(true);
    expect(checkUpdate(server, update, lead, ceilingU).allowed).toBe(false);
  });

  it('ignores keys other than marking and text that only mentions a marking', () => {
    const server = withMarkedCard();
    const update = clientEdit(server, (c) => {
      updateCard(c, 'marked', { title: 'CUI' }, at);
      text(c, 'opord').insert(0, 'SECRET ');
    });
    expect(checkMarkings(describeUpdate(server, update).changes, ceilingU)).toEqual({ allowed: true });
  });

  it('denies an update it cannot trace, for planners too, so nothing slips past the ceiling', () => {
    const server = seedServer();
    const stranger = new Y.Doc();
    stranger.getXmlFragment('doc:opord').insert(0, [new Y.XmlElement('paragraph')]);
    const s2 = new Y.Doc();
    Y.applyUpdate(s2, Y.encodeStateAsUpdate(stranger));
    const updates: Uint8Array[] = [];
    s2.on('update', (u: Uint8Array) => updates.push(u));
    (s2.getXmlFragment('doc:opord').get(0) as Y.XmlElement).setAttribute('marking', 'CUI');
    const update = Y.mergeUpdates(updates);
    expect(checkUpdate(server, update, planner).allowed).toBe(false);
    expect(checkUpdate(server, update, planner, DEFAULT_MARKING_SETTINGS)).toEqual({
      allowed: false,
      reason: 'Part of the update could not be checked.',
    });
  });
});

/** Sets a map entry or attribute with hand-built content, as a client that bypasses Y.Map#set could. */
function craftEntry(
  doc: Y.Doc,
  parent: Y.Map<unknown> | Y.XmlElement,
  key: string,
  content: Y.ContentAny | Y.ContentJSON,
) {
  doc.transact((tr) => {
    const left = parent._map.get(key) ?? null;
    const id = Y.createID(doc.clientID, Y.getState(doc.store, doc.clientID));
    new Y.Item(id, left, left?.lastId ?? null, null, null, parent, key, content).integrate(tr, 0);
  });
}

describe('checkUpdate: hand-built marking values', () => {
  const planner: WriteContext = { role: 'planner', userId: 'u-planner', staffSection: null };
  const ceilingU: MarkingSettings = { ...DEFAULT_MARKING_SETTINGS, ceilingId: 'U' };
  const cardOf = (doc: Y.Doc, id: string) => doc.getMap('cards').get(id) as Y.Map<unknown>;

  it('refuses an entry with several values, of which Yjs keeps the last', () => {
    const server = seedServer();
    const update = clientEdit(server, (c) =>
      craftEntry(c, cardOf(c, 'fact-s2'), 'marking', new Y.ContentAny(['U', 'CUI'])),
    );
    // The bypass is real: applied, the Card would read as CUI.
    const applied = new Y.Doc();
    Y.applyUpdate(applied, Y.encodeStateAsUpdate(server));
    Y.applyUpdate(applied, update);
    expect(readCard(applied, 'fact-s2')?.marking).toBe('CUI');
    expect(checkUpdate(server, update, planner, ceilingU)).toEqual({
      allowed: false,
      reason: 'A marking must be a single value.',
    });
  });

  it('refuses a marking written as JSON content or on a paragraph with several values', () => {
    const server = seedServer();
    const json = clientEdit(server, (c) => craftEntry(c, cardOf(c, 'fact-s2'), 'marking', new Y.ContentJSON(['CUI'])));
    const portion = clientEdit(server, (c) =>
      craftEntry(
        c,
        c.getXmlFragment(fragmentName('opord')).get(0) as Y.XmlElement,
        'marking',
        new Y.ContentAny(['U', 'CUI']),
      ),
    );
    expect(checkUpdate(server, json, planner, DEFAULT_MARKING_SETTINGS).allowed).toBe(false);
    expect(checkUpdate(server, portion, planner, DEFAULT_MARKING_SETTINGS).allowed).toBe(false);
  });
});

describe('checkUpdate: long runs of new content in one update', () => {
  const planner: WriteContext = { role: 'planner', userId: 'u-planner', staffSection: null };
  const paste = (doc: Y.Doc, documentId: string, count: number) => {
    const paragraphs = Array.from({ length: count }, (_, i) => {
      const p = new Y.XmlElement('paragraph');
      p.insert(0, [new Y.XmlText(`Line ${i + 1}`)]);
      return p;
    });
    doc.getXmlFragment(fragmentName(documentId)).insert(1, paragraphs);
  };

  it('traces 300 pasted paragraphs, live and on sync step 2', () => {
    const server = seedServer();
    const live = clientEdit(server, (c) => paste(c, 'opord', 300));
    const offline = clientEdit(server, (c) => paste(c, 'opord', 300), 'sync');
    expect(describeUpdate(server, live).unattributed).toBe(0);
    expect(checkUpdate(server, live, planner, DEFAULT_MARKING_SETTINGS)).toEqual({ allowed: true });
    expect(checkUpdate(server, offline, planner, DEFAULT_MARKING_SETTINGS)).toEqual({ allowed: true });
  });

  it("holds 300 paragraphs to the role's rules like one", () => {
    const server = seedServer();
    const assigned = clientEdit(server, (c) => paste(c, 'annex-b', 300));
    const other = clientEdit(server, (c) => paste(c, 'opord', 300));
    expect(checkUpdate(server, assigned, contributor, DEFAULT_MARKING_SETTINGS)).toEqual({ allowed: true });
    expect(checkUpdate(server, other, contributor, DEFAULT_MARKING_SETTINGS)).toMatchObject({ allowed: false });
  });
});

describe('checkUpdate: comment threads keep their authors', () => {
  const planner: WriteContext = { role: 'planner', userId: 'u-planner', staffSection: null };
  const someoneElse = { userId: 'u-other', now: at.now };
  const thread = (doc: Y.Doc) => threadsMap(doc).get('thread-1') as Y.Map<unknown>;

  it('lets anyone who can write start a thread, reply, resolve and reopen as themselves', () => {
    const server = seedServer();
    const start = clientEdit(server, (c) =>
      createThread(c, { anchor: { kind: 'card', cardId: 'task-mine' }, body: 'When?' }, at),
    );
    const reply = clientEdit(server, (c) => addThreadMessage(c, 'thread-1', { body: 'Checking' }, at));
    const resolve = clientEdit(server, (c) => setThreadResolved(c, 'thread-1', true, at));
    for (const update of [start, reply, resolve]) {
      expect(checkUpdate(server, update, contributor, DEFAULT_MARKING_SETTINGS)).toEqual({ allowed: true });
    }
    const resolved = new Y.Doc();
    Y.applyUpdate(resolved, Y.encodeStateAsUpdate(server));
    Y.applyUpdate(resolved, resolve);
    const reopen = clientEdit(resolved, (c) => setThreadResolved(c, 'thread-1', false, at));
    expect(checkUpdate(resolved, reopen, contributor, DEFAULT_MARKING_SETTINGS)).toEqual({ allowed: true });
  });

  it('refuses comments, threads and resolutions written as someone else, for planners too', () => {
    const server = seedServer();
    const forged = [
      clientEdit(server, (c) => addThreadMessage(c, 'thread-1', { body: 'Approved' }, someoneElse)),
      clientEdit(server, (c) =>
        createThread(c, { anchor: { kind: 'card', cardId: 'task-mine' }, body: 'Hi' }, someoneElse),
      ),
      clientEdit(server, (c) => setThreadResolved(c, 'thread-1', true, someoneElse)),
    ];
    for (const update of forged) {
      expect(checkUpdate(server, update, contributor, DEFAULT_MARKING_SETTINGS)).toMatchObject({ allowed: false });
      expect(checkUpdate(server, update, planner, DEFAULT_MARKING_SETTINGS)).toMatchObject({ allowed: false });
    }
  });

  it('refuses changing or deleting comments and threads', () => {
    const server = seedServer();
    const edits = [
      clientEdit(server, (c) => {
        const messages = thread(c).get('messages') as Y.Array<Record<string, unknown>>;
        const first = messages.get(0);
        messages.delete(0, 1);
        messages.insert(0, [{ ...first, body: 'Changed' }]);
      }),
      clientEdit(server, (c) => (thread(c).get('messages') as Y.Array<unknown>).delete(0, 1)),
      clientEdit(server, (c) => thread(c).set('anchor', { kind: 'card', cardId: 'fact-s4' })),
      clientEdit(server, (c) => threadsMap(c).delete('thread-1')),
    ];
    for (const update of edits) {
      expect(checkUpdate(server, update, planner, DEFAULT_MARKING_SETTINGS)).toMatchObject({ allowed: false });
      expect(checkUpdate(server, update, lead, DEFAULT_MARKING_SETTINGS)).toMatchObject({ allowed: false });
    }
  });
});

describe('edit rights for the UI agree with the write policy', () => {
  const contexts: WriteContext[] = [
    { role: 'commander', userId: 'u-cdr', staffSection: null },
    { role: 'planner', userId: 'u-planner', staffSection: 'S3' },
    lead,
    { role: 'section_lead', userId: 'u-lead4', staffSection: 'S4' },
    contributor,
    { role: 'observer', userId: 'u-obs', staffSection: null },
  ];
  const cardIds = ['task-mine', 'task-other', 'fact-s2', 'fact-s4'];
  const allowed = (server: Y.Doc, ctx: WriteContext, fn: (c: Y.Doc) => void) =>
    checkUpdate(server, clientEdit(server, fn), ctx).allowed;

  it('cardEditRight matches what the server accepts for each role and Card', () => {
    for (const ctx of contexts) {
      for (const id of cardIds) {
        const server = seedServer();
        const card = readCard(server, id);
        if (!card) throw new Error('fixture');
        const actor = { userId: ctx.userId };
        const title = allowed(server, ctx, (c) => updateCard(c, id, { title: 'Changed' }, actor));
        const status = allowed(server, ctx, (c) => updateCard(c, id, { fields: { status: 'done' } }, actor));
        const right = cardEditRight(card, ctx);
        expect({ ctx: ctx.userId, id, right }).toEqual({
          ctx: ctx.userId,
          id,
          right: title ? 'all' : status ? 'status' : 'none',
        });
      }
    }
  });

  it('document, step, creation and comment rights match the server', () => {
    for (const ctx of contexts) {
      const server = seedServer();
      const actor = { userId: ctx.userId };
      for (const id of ['annex-b', 'opord']) {
        const meta = readDocument(server, id);
        if (!meta) throw new Error('fixture');
        expect(canEditDocumentBody(meta, ctx)).toBe(allowed(server, ctx, (c) => text(c, id).insert(0, 'x')));
        expect(canEditDocumentSettings(meta, ctx)).toBe(
          allowed(server, ctx, (c) => updateDocumentMeta(c, id, { title: 'Renamed' })),
        );
      }
      for (const stepId of ['mission-analysis', 'coa-development']) {
        expect(canEditStep(readProcess(server)[stepId], ctx)).toBe(
          allowed(server, ctx, (c) => setStep(c, stepId, { status: 'done' })),
        );
      }
      expect(canCreateCards(ctx)).toBe(
        allowed(server, ctx, (c) =>
          createCard(c, { type: 'Fact', title: 'New', ownerSection: ctx.staffSection }, actor),
        ),
      );
      expect(canCreateDocuments(ctx)).toBe(
        allowed(server, ctx, (c) => createDocumentMeta(c, { kind: 'annex', title: 'New annex' }, actor)),
      );
      expect(canComment(ctx)).toBe(
        allowed(server, ctx, (c) => addThreadMessage(c, 'thread-1', { body: 'Reply' }, actor)),
      );
    }
  });
});
