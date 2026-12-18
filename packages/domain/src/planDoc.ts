/**
 * The plan document: one Yjs document per plan holding Cards, links, order documents, process steps and comment
 * threads (ADR-0001, ADR-0002). These helpers are the only code that should know the layout.
 */
import * as Y from 'yjs';
import type { CardType } from './cards';

export const ROOTS = {
  meta: 'meta',
  cards: 'cards',
  links: 'links',
  documents: 'documents',
  process: 'process',
  threads: 'threads',
} as const;
export const MAP_ROOTS: readonly string[] = Object.values(ROOTS);
export const FRAGMENT_PREFIX = 'doc:';
export const PLAN_DOC_SCHEMA_VERSION = 1;

export const fragmentName = (documentId: string): string => `${FRAGMENT_PREFIX}${documentId}`;
export const documentIdFromFragment = (root: string): string | null =>
  root.startsWith(FRAGMENT_PREFIX) ? root.slice(FRAGMENT_PREFIX.length) : null;

/** UUID v4 from getRandomValues, which (unlike randomUUID) also works on plain-HTTP LAN deployments. */
export function newId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = ((b[6] as number) & 0x0f) | 0x40;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface Actor {
  userId: string;
  now?: Date;
}
const stamp = (actor: Actor) => (actor.now ?? new Date()).toISOString();

// ---------------------------------------------------------------------------------------------------------------
// Cards

export interface CardData {
  id: string;
  type: CardType | string;
  title: string;
  marking: string | null;
  releasability: string[];
  ownerSection: string | null;
  assignee: string | null;
  fields: Record<string, unknown>;
  createdBy: string | null;
  createdAt: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export type CardInput = Partial<Omit<CardData, 'type' | 'title'>> & { type: CardType; title: string };

export interface CardPatch {
  title?: string;
  marking?: string | null;
  releasability?: string[];
  ownerSection?: string | null;
  assignee?: string | null;
  /** Field values; null, undefined or "" remove the field. */
  fields?: Record<string, unknown>;
}

export function cardsMap(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(ROOTS.cards);
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export function readCardMap(m: Y.Map<unknown>): CardData {
  const fields = m.get('fields');
  const releasability = m.get('releasability');
  return {
    id: str(m.get('id')) ?? '',
    type: str(m.get('type')) ?? 'Note',
    title: str(m.get('title')) ?? '',
    marking: str(m.get('marking')),
    releasability: Array.isArray(releasability) ? releasability.filter((r): r is string => typeof r === 'string') : [],
    ownerSection: str(m.get('ownerSection')),
    assignee: str(m.get('assignee')),
    fields: fields instanceof Y.Map ? (fields.toJSON() as Record<string, unknown>) : {},
    createdBy: str(m.get('createdBy')),
    createdAt: str(m.get('createdAt')),
    updatedBy: str(m.get('updatedBy')),
    updatedAt: str(m.get('updatedAt')),
  };
}

export function readCards(doc: Y.Doc): CardData[] {
  const out: CardData[] = [];
  cardsMap(doc).forEach((m) => {
    if (m instanceof Y.Map) out.push(readCardMap(m));
  });
  return out;
}

export function readCard(doc: Y.Doc, id: string): CardData | null {
  const m = cardsMap(doc).get(id);
  return m instanceof Y.Map ? readCardMap(m) : null;
}

const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

function setIfChanged(m: Y.Map<unknown>, key: string, value: unknown): boolean {
  if (isEmpty(value)) {
    if (m.has(key)) {
      m.delete(key);
      return true;
    }
    return false;
  }
  if (JSON.stringify(m.get(key)) === JSON.stringify(value)) return false;
  m.set(key, value);
  return true;
}

export function createCard(doc: Y.Doc, input: CardInput, actor: Actor): string {
  const id = input.id ?? newId();
  doc.transact(() => {
    const m = new Y.Map<unknown>();
    cardsMap(doc).set(id, m);
    m.set('id', id);
    m.set('type', input.type);
    m.set('title', input.title);
    for (const key of ['marking', 'releasability', 'ownerSection', 'assignee'] as const) {
      setIfChanged(m, key, input[key]);
    }
    m.set('createdBy', input.createdBy ?? actor.userId);
    m.set('createdAt', input.createdAt ?? stamp(actor));
    m.set('updatedBy', input.updatedBy ?? actor.userId);
    m.set('updatedAt', input.updatedAt ?? stamp(actor));
    const fields = new Y.Map<unknown>();
    m.set('fields', fields);
    for (const [k, v] of Object.entries(input.fields ?? {})) setIfChanged(fields, k, v);
  });
  return id;
}

/** Applies only the keys that change, so concurrent edits to different fields both survive. */
export function updateCard(doc: Y.Doc, id: string, patch: CardPatch, actor: Actor): boolean {
  const m = cardsMap(doc).get(id);
  if (!(m instanceof Y.Map)) return false;
  let changed = false;
  doc.transact(() => {
    if (patch.title !== undefined) changed = setIfChanged(m, 'title', patch.title) || changed;
    for (const key of ['marking', 'releasability', 'ownerSection', 'assignee'] as const) {
      if (patch[key] !== undefined) changed = setIfChanged(m, key, patch[key]) || changed;
    }
    if (patch.fields) {
      let fields = m.get('fields');
      if (!(fields instanceof Y.Map)) {
        fields = new Y.Map<unknown>();
        m.set('fields', fields);
      }
      for (const [k, v] of Object.entries(patch.fields)) {
        changed = setIfChanged(fields as Y.Map<unknown>, k, v) || changed;
      }
    }
    if (changed) {
      m.set('updatedBy', actor.userId);
      m.set('updatedAt', stamp(actor));
    }
  });
  return changed;
}

export function deleteCard(doc: Y.Doc, id: string): void {
  doc.transact(() => {
    cardsMap(doc).delete(id);
    const links = linksMap(doc);
    links.forEach((link, linkId) => {
      if (link.from === id || link.to === id) links.delete(linkId);
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Links

export const LINK_TYPES = ['assigned-to', 'at', 'during', 'affects', 'supports', 'invalidates', 'relates-to'] as const;
export type LinkType = (typeof LINK_TYPES)[number];

export interface LinkData {
  id: string;
  type: LinkType | string;
  from: string;
  to: string;
}

export function linksMap(doc: Y.Doc): Y.Map<LinkData> {
  return doc.getMap<LinkData>(ROOTS.links);
}

export function readLinks(doc: Y.Doc): LinkData[] {
  return Array.from(linksMap(doc).values());
}

export function addLink(doc: Y.Doc, link: Omit<LinkData, 'id'> & { id?: string }): string {
  const id = link.id ?? newId();
  linksMap(doc).set(id, { id, type: link.type, from: link.from, to: link.to });
  return id;
}

export function removeLink(doc: Y.Doc, id: string): void {
  linksMap(doc).delete(id);
}

// ---------------------------------------------------------------------------------------------------------------
// Documents (orders, annexes)

export const DOCUMENT_KINDS = ['warno', 'opord', 'annex', 'frago', 'other'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export interface DocumentMeta {
  id: string;
  kind: DocumentKind | string;
  title: string;
  templateId: string | null;
  annexLetter: string | null;
  parentDocId: string | null;
  ownerSection: string | null;
  assignees: string[];
  createdBy: string | null;
  createdAt: string | null;
}

export type DocumentInput = Partial<DocumentMeta> & { kind: DocumentKind; title: string };

export function documentsMap(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(ROOTS.documents);
}

export function readDocumentMap(m: Y.Map<unknown>): DocumentMeta {
  const assignees = m.get('assignees');
  return {
    id: str(m.get('id')) ?? '',
    kind: str(m.get('kind')) ?? 'other',
    title: str(m.get('title')) ?? '',
    templateId: str(m.get('templateId')),
    annexLetter: str(m.get('annexLetter')),
    parentDocId: str(m.get('parentDocId')),
    ownerSection: str(m.get('ownerSection')),
    assignees: Array.isArray(assignees) ? assignees.filter((a): a is string => typeof a === 'string') : [],
    createdBy: str(m.get('createdBy')),
    createdAt: str(m.get('createdAt')),
  };
}

const KIND_ORDER: Record<string, number> = { warno: 0, opord: 1, annex: 2, frago: 3, other: 4 };

/** Orders first, then annexes by letter, then FRAGOs and other documents by creation time. */
export function readDocuments(doc: Y.Doc): DocumentMeta[] {
  const out: DocumentMeta[] = [];
  documentsMap(doc).forEach((m) => {
    if (m instanceof Y.Map) out.push(readDocumentMap(m));
  });
  return out.sort(
    (a, b) =>
      (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) ||
      (a.annexLetter ?? '').localeCompare(b.annexLetter ?? '') ||
      (a.createdAt ?? '').localeCompare(b.createdAt ?? ''),
  );
}

export function readDocument(doc: Y.Doc, id: string): DocumentMeta | null {
  const m = documentsMap(doc).get(id);
  return m instanceof Y.Map ? readDocumentMap(m) : null;
}

export function createDocumentMeta(doc: Y.Doc, input: DocumentInput, actor: Actor): string {
  const id = input.id ?? newId();
  doc.transact(() => {
    const m = new Y.Map<unknown>();
    documentsMap(doc).set(id, m);
    m.set('id', id);
    m.set('kind', input.kind);
    m.set('title', input.title);
    for (const key of ['templateId', 'annexLetter', 'parentDocId', 'ownerSection', 'assignees'] as const) {
      setIfChanged(m, key, input[key]);
    }
    m.set('createdBy', input.createdBy ?? actor.userId);
    m.set('createdAt', input.createdAt ?? stamp(actor));
  });
  return id;
}

export function updateDocumentMeta(
  doc: Y.Doc,
  id: string,
  patch: Partial<Pick<DocumentMeta, 'title' | 'ownerSection' | 'assignees' | 'annexLetter'>>,
): boolean {
  const m = documentsMap(doc).get(id);
  if (!(m instanceof Y.Map)) return false;
  let changed = false;
  doc.transact(() => {
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) changed = setIfChanged(m, k, v) || changed;
    }
  });
  return changed;
}

export function deleteDocument(doc: Y.Doc, id: string): void {
  doc.transact(() => {
    documentsMap(doc).delete(id);
    const fragment = doc.getXmlFragment(fragmentName(id));
    if (fragment.length > 0) fragment.delete(0, fragment.length);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Process tracker

export const STEP_STATUSES = ['not-started', 'in-progress', 'done'] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export interface StepState {
  owner: string | null;
  status: StepStatus;
  /** ISO time overriding the reverse-planning deadline. */
  due: string | null;
}

export function processMap(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(ROOTS.process);
}

export function readProcess(doc: Y.Doc): Record<string, StepState> {
  const out: Record<string, StepState> = {};
  processMap(doc).forEach((m, stepId) => {
    if (!(m instanceof Y.Map)) return;
    const status = str(m.get('status'));
    out[stepId] = {
      owner: str(m.get('owner')),
      status: (STEP_STATUSES as readonly string[]).includes(status ?? '') ? (status as StepStatus) : 'not-started',
      due: str(m.get('due')),
    };
  });
  return out;
}

export function setStep(doc: Y.Doc, stepId: string, patch: Partial<StepState>): void {
  doc.transact(() => {
    let m = processMap(doc).get(stepId);
    if (!(m instanceof Y.Map)) {
      m = new Y.Map<unknown>();
      processMap(doc).set(stepId, m);
    }
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) setIfChanged(m, k, v);
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Comment threads

export type ThreadAnchor = { kind: 'card'; cardId: string } | { kind: 'document'; documentId: string; quote?: string };

export interface ThreadMessage {
  id: string;
  authorId: string;
  body: string;
  mentions: string[];
  createdAt: string;
}

export interface ThreadData {
  id: string;
  anchor: ThreadAnchor;
  resolved: boolean;
  resolvedBy: string | null;
  createdBy: string | null;
  createdAt: string | null;
  messages: ThreadMessage[];
}

export function threadsMap(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(ROOTS.threads);
}

export function readThreadMap(m: Y.Map<unknown>): ThreadData {
  const messages = m.get('messages');
  return {
    id: str(m.get('id')) ?? '',
    anchor: (m.get('anchor') as ThreadAnchor | undefined) ?? { kind: 'document', documentId: '' },
    resolved: m.get('resolved') === true,
    resolvedBy: str(m.get('resolvedBy')),
    createdBy: str(m.get('createdBy')),
    createdAt: str(m.get('createdAt')),
    messages: messages instanceof Y.Array ? (messages.toArray() as ThreadMessage[]) : [],
  };
}

export function readThreads(doc: Y.Doc): ThreadData[] {
  const out: ThreadData[] = [];
  threadsMap(doc).forEach((m) => {
    if (m instanceof Y.Map) out.push(readThreadMap(m));
  });
  return out.sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
}

export function createThread(
  doc: Y.Doc,
  input: { id?: string; anchor: ThreadAnchor; body: string; mentions?: string[] },
  actor: Actor,
): string {
  const id = input.id ?? newId();
  doc.transact(() => {
    const m = new Y.Map<unknown>();
    threadsMap(doc).set(id, m);
    m.set('id', id);
    m.set('anchor', input.anchor);
    m.set('resolved', false);
    m.set('createdBy', actor.userId);
    m.set('createdAt', stamp(actor));
    const messages = new Y.Array<ThreadMessage>();
    m.set('messages', messages);
    messages.push([
      {
        id: newId(),
        authorId: actor.userId,
        body: input.body,
        mentions: input.mentions ?? [],
        createdAt: stamp(actor),
      },
    ]);
  });
  return id;
}

export function addThreadMessage(
  doc: Y.Doc,
  threadId: string,
  input: { body: string; mentions?: string[] },
  actor: Actor,
): boolean {
  const m = threadsMap(doc).get(threadId);
  const messages = m instanceof Y.Map ? m.get('messages') : null;
  if (!(messages instanceof Y.Array)) return false;
  messages.push([
    { id: newId(), authorId: actor.userId, body: input.body, mentions: input.mentions ?? [], createdAt: stamp(actor) },
  ]);
  return true;
}

export function setThreadResolved(doc: Y.Doc, threadId: string, resolved: boolean, actor: Actor): boolean {
  const m = threadsMap(doc).get(threadId);
  if (!(m instanceof Y.Map)) return false;
  doc.transact(() => {
    m.set('resolved', resolved);
    if (resolved) m.set('resolvedBy', actor.userId);
    else m.delete('resolvedBy');
  });
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Whole-plan content (snapshots, exports, restore)

export interface PlanDocumentContent extends DocumentMeta {
  /** ProseMirror JSON of the document body. */
  content: unknown;
}

export interface PlanContent {
  schemaVersion: number;
  cards: CardData[];
  links: LinkData[];
  documents: PlanDocumentContent[];
  process: Record<string, StepState>;
  threads: ThreadData[];
}

export type FragmentToJson = (fragment: Y.XmlFragment) => unknown;
export type JsonToFragment = (json: unknown, fragment: Y.XmlFragment) => void;

export function readPlanContent(doc: Y.Doc, fragmentToJson: FragmentToJson): PlanContent {
  return {
    schemaVersion: PLAN_DOC_SCHEMA_VERSION,
    cards: readCards(doc),
    links: readLinks(doc),
    documents: readDocuments(doc).map((meta) => ({
      ...meta,
      content: fragmentToJson(doc.getXmlFragment(fragmentName(meta.id))),
    })),
    process: readProcess(doc),
    threads: readThreads(doc),
  };
}

/**
 * Makes the live document match `content` (restore, seed). Cards and documents not in `content` are removed; each
 * document body is reconciled by `jsonToFragment`, so connected editors see a normal edit.
 */
export function writePlanContent(doc: Y.Doc, content: PlanContent, jsonToFragment: JsonToFragment): void {
  doc.transact(() => {
    doc.getMap(ROOTS.meta).set('schemaVersion', content.schemaVersion);

    const cards = cardsMap(doc);
    const keepCards = new Set(content.cards.map((c) => c.id));
    for (const id of Array.from(cards.keys())) if (!keepCards.has(id)) cards.delete(id);
    for (const card of content.cards) {
      const existing = cards.get(card.id);
      if (!(existing instanceof Y.Map) || existing.get('type') !== card.type) {
        cards.delete(card.id);
        createCard(doc, { ...card, type: card.type as CardType }, { userId: card.createdBy ?? 'system' });
        continue;
      }
      for (const key of [
        'title',
        'marking',
        'releasability',
        'ownerSection',
        'assignee',
        'createdBy',
        'createdAt',
        'updatedBy',
        'updatedAt',
      ] as const) {
        setIfChanged(existing, key, card[key]);
      }
      let fields = existing.get('fields');
      if (!(fields instanceof Y.Map)) {
        fields = new Y.Map<unknown>();
        existing.set('fields', fields);
      }
      const f = fields as Y.Map<unknown>;
      for (const key of Array.from(f.keys())) if (!(key in card.fields)) f.delete(key);
      for (const [k, v] of Object.entries(card.fields)) setIfChanged(f, k, v);
    }

    const links = linksMap(doc);
    links.clear();
    for (const link of content.links) links.set(link.id, link);

    const docs = documentsMap(doc);
    const keepDocs = new Set(content.documents.map((d) => d.id));
    for (const id of Array.from(docs.keys())) {
      if (!keepDocs.has(id)) deleteDocument(doc, id);
    }
    for (const d of content.documents) {
      const { content: body, ...meta } = d;
      docs.delete(d.id);
      createDocumentMeta(doc, { ...meta, kind: meta.kind as DocumentKind }, { userId: meta.createdBy ?? 'system' });
      jsonToFragment(body, doc.getXmlFragment(fragmentName(d.id)));
    }

    const process = processMap(doc);
    process.clear();
    for (const [stepId, state] of Object.entries(content.process)) setStep(doc, stepId, state);

    const threads = threadsMap(doc);
    threads.clear();
    for (const t of content.threads) {
      const m = new Y.Map<unknown>();
      threads.set(t.id, m);
      m.set('id', t.id);
      m.set('anchor', t.anchor);
      m.set('resolved', t.resolved);
      if (t.resolvedBy) m.set('resolvedBy', t.resolvedBy);
      if (t.createdBy) m.set('createdBy', t.createdBy);
      if (t.createdAt) m.set('createdAt', t.createdAt);
      const messages = new Y.Array<ThreadMessage>();
      m.set('messages', messages);
      messages.push(t.messages);
    }
  });
}
