/**
 * Write policy for live edits (ADR-0001). The collaboration server calls `checkUpdate` for every Yjs update a person
 * sends before applying it. The update is decoded without applying it; each inserted or deleted item is traced to its
 * place in the plan document (which Card, document, step or thread). For every writing role, each marking it sets
 * must be allowed by the organization's marking settings, and comments keep their authors. Section leads' and
 * contributors' changes are also checked against what their role may change. Anything that cannot be traced is
 * denied.
 */
import * as Y from 'yjs';
import { ceilingMarking, isAllowedMarking, type MarkingSettings } from './markings';
import { cardsMap, documentIdFromFragment, documentsMap, processMap, ROOTS, threadsMap } from './planDoc';
import type { PlanRole } from './roles';

export interface ChangeLocation {
  /** Root type name, for example "cards" or "doc:<documentId>". */
  root: string;
  /** Map keys from the root down to the changed item; "#" for a position in an array or XML node. */
  path: string[];
  kind: 'insert' | 'delete';
  /**
   * For an insert, what the item holds: its plain values (Y.Map#set and setAttribute write exactly one, an array push
   * one per element), "deleted" for content Yjs already collected, or "opaque" for anything else (JSON or text content,
   * a nested type). A map entry or attribute reads as the last of its values, so one with several is suspect.
   */
  values?: readonly unknown[] | 'deleted' | 'opaque';
}

export interface UpdateDescription {
  changes: ChangeLocation[];
  /** Items the decoder could not trace to a place in the document. */
  unattributed: number;
}

type Loc = { root: string; path: string[] };
const NOOP = 'noop' as const;
type Resolved = Loc | typeof NOOP | null;

/** Deepest nesting traced: the plan document nests a few levels; anything deeper is refused as untraceable. */
const MAX_DEPTH = 256;

export function describeUpdate(doc: Y.Doc, update: Uint8Array): UpdateDescription {
  const { structs, ds } = Y.decodeUpdate(update);

  const decoded = new Map<number, Y.Item[]>();
  for (const s of structs) {
    if (!(s instanceof Y.Item)) continue; // GC and Skip structs carry no content
    const list = decoded.get(s.id.client) ?? [];
    list.push(s);
    decoded.set(s.id.client, list);
  }
  for (const list of decoded.values()) list.sort((a, b) => a.id.clock - b.id.clock);

  const findDecoded = (id: Y.ID): Y.Item | undefined => {
    const list = decoded.get(id.client);
    if (!list) return undefined;
    let lo = 0;
    let hi = list.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const item = list[mid] as Y.Item;
      if (id.clock < item.id.clock) hi = mid - 1;
      else if (id.clock >= item.id.clock + item.length) lo = mid + 1;
      else return item;
    }
    return undefined;
  };

  const findIntegrated = (id: Y.ID): Y.Item | Y.GC | undefined => {
    const list = doc.store.clients.get(id.client);
    if (!list || id.clock >= Y.getState(doc.store, id.client)) return undefined;
    return list[Y.findIndexSS(list, id.clock)];
  };

  const locIntegrated = (item: Y.Item): Resolved => {
    const path: string[] = [];
    let current: Y.Item = item;
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
      path.unshift(current.parentSub ?? '#');
      const parent = current.parent;
      if (!(parent instanceof Y.AbstractType)) return null;
      const parentItem = parent._item;
      if (parentItem === null) return { root: Y.findRootTypeKey(parent), path };
      current = parentItem;
    }
    return null;
  };

  const locIntegratedId = (id: Y.ID): Resolved => {
    const integrated = findIntegrated(id);
    if (!integrated) return null;
    if (integrated instanceof Y.GC) return NOOP; // relative to collected content: Yjs drops it as well
    return locIntegrated(integrated);
  };

  // Locations of the update's own items. Within one update, items form long chains (each new paragraph's position
  // refers to the one before it), so they are resolved in a loop and remembered, never by recursion.
  const memo = new Map<Y.Item, Resolved>();
  const locDecoded = (start: Y.Item): Resolved => {
    const known = memo.get(start);
    if (known !== undefined) return known;
    // Walk towards something already located, noting for each item whether it shares the next item's place
    // ("same": its parent info was omitted because it has a neighbor) or sits inside it ("child").
    const chain: { item: Y.Item; step: 'same' | 'child' }[] = [];
    const seen = new Set<Y.Item>();
    let current = start;
    let loc: Resolved;
    for (;;) {
      const cached = memo.get(current);
      if (cached !== undefined) {
        loc = cached;
        break;
      }
      if (seen.has(current)) {
        loc = null; // a cycle, which only a hand-built update can contain
        break;
      }
      seen.add(current);
      const parent = current.parent as unknown;
      let next: Y.ID | null;
      if (parent === null || parent === undefined) {
        // An item with a neighbor shares the neighbor's parent and key. Map entries and attributes that replace an
        // earlier value refer to that value, so their key comes from it too.
        next = current.origin ?? current.rightOrigin;
        chain.push({ item: current, step: 'same' });
        if (!next) {
          loc = null;
          break;
        }
      } else if (typeof parent === 'string') {
        loc = { root: parent, path: [current.parentSub ?? '#'] };
        memo.set(current, loc);
        break;
      } else if (parent instanceof Y.ID) {
        next = parent;
        chain.push({ item: current, step: 'child' });
      } else {
        loc = null;
        memo.set(current, loc);
        break;
      }
      const fromUpdate = findDecoded(next);
      if (!fromUpdate) {
        loc = locIntegratedId(next);
        break;
      }
      current = fromUpdate;
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      const { item, step } = chain[i] as { item: Y.Item; step: 'same' | 'child' };
      if (step === 'child' && loc !== null && loc !== NOOP) {
        loc = loc.path.length >= MAX_DEPTH ? null : { root: loc.root, path: [...loc.path, item.parentSub ?? '#'] };
      }
      memo.set(item, loc);
    }
    return loc;
  };

  const changes: ChangeLocation[] = [];
  let unattributed = 0;
  const record = (loc: Resolved, kind: ChangeLocation['kind'], item?: Y.Item) => {
    if (loc === NOOP) return;
    if (loc === null) {
      unattributed++;
      return;
    }
    const change: ChangeLocation = { root: loc.root, path: [...loc.path], kind };
    if (item) {
      const { content } = item;
      change.values =
        content instanceof Y.ContentAny
          ? content.getContent()
          : content instanceof Y.ContentDeleted
            ? 'deleted'
            : 'opaque';
    }
    changes.push(change);
  };

  for (const list of decoded.values()) {
    for (const item of list) record(locDecoded(item), 'insert', item);
  }

  for (const [client, deletes] of ds.clients) {
    for (const del of deletes) {
      let clock = del.clock;
      const end = del.clock + del.len;
      while (clock < end) {
        const id = Y.createID(client, clock);
        const fromUpdate = findDecoded(id);
        if (fromUpdate) {
          record(locDecoded(fromUpdate), 'delete');
          clock = fromUpdate.id.clock + fromUpdate.length;
          continue;
        }
        const integrated = findIntegrated(id);
        if (!integrated) {
          unattributed++;
          break;
        }
        if (integrated instanceof Y.Item && !integrated.deleted) record(locIntegrated(integrated), 'delete');
        clock = integrated.id.clock + integrated.length;
      }
    }
  }

  return { changes, unattributed };
}

export interface WriteContext {
  role: PlanRole;
  userId: string;
  staffSection: string | null;
}

export type PolicyDecision = { allowed: true } | { allowed: false; reason: string };

const CARD_STAMP_KEYS = new Set(['updatedBy', 'updatedAt']);

/** Returns a reason when the change is not allowed, or null. */
function checkChange(doc: Y.Doc, change: ChangeLocation, ctx: WriteContext): string | null {
  const isLead = ctx.role === 'section_lead';
  const { root, path } = change;
  const key = path[0];

  if (root === ROOTS.threads) return null; // checked for every role by checkThreadChange

  if (root === ROOTS.cards) {
    if (!key || key === '#') return 'Unexpected change to the Card list.';
    const card = cardsMap(doc).get(key);
    if (!(card instanceof Y.Map)) {
      return isLead ? null : 'Only planners and section leads can create Cards.';
    }
    const owner = card.get('ownerSection');
    if (isLead && ((ctx.staffSection && owner === ctx.staffSection) || card.get('createdBy') === ctx.userId)) {
      return null;
    }
    if (card.get('assignee') === ctx.userId) {
      const isStatus = path[1] === 'fields' && path[2] === 'status' && path.length === 3;
      const isStamp = path.length === 2 && CARD_STAMP_KEYS.has(path[1] ?? '');
      if (isStatus || isStamp) return null;
      return 'You can change only the status of a Task assigned to you.';
    }
    return 'This Card is not assigned to you or your section.';
  }

  if (root === ROOTS.links) {
    return isLead ? null : 'Only planners and section leads can link Cards.';
  }

  if (root === ROOTS.documents) {
    if (!isLead) return 'Only planners and section leads can change document settings.';
    if (!key || key === '#') return 'Unexpected change to the document list.';
    const meta = documentsMap(doc).get(key);
    if (!(meta instanceof Y.Map)) return 'Only planners and commanders can create documents.';
    return ctx.staffSection && meta.get('ownerSection') === ctx.staffSection
      ? null
      : 'This document belongs to another section.';
  }

  const documentId = documentIdFromFragment(root);
  if (documentId !== null) {
    const meta = documentsMap(doc).get(documentId);
    if (!(meta instanceof Y.Map)) return 'Unknown document.';
    const assignees = meta.get('assignees');
    if (Array.isArray(assignees) && assignees.includes(ctx.userId)) return null;
    if (isLead && ctx.staffSection && meta.get('ownerSection') === ctx.staffSection) return null;
    return 'This document is not assigned to you or your section.';
  }

  if (root === ROOTS.process) {
    if (!key || key === '#') return 'Unexpected change to the process tracker.';
    const step = processMap(doc).get(key);
    if (step instanceof Y.Map && step.get('owner') === ctx.userId) return null;
    return 'Only the step owner or a planner can update this step.';
  }

  return `Changes to "${root}" are not allowed for your role.`;
}

/**
 * Every marking an update sets (a Card's marking, the portion marking of an order heading or paragraph) must be a
 * single configured marking at or below the highest allowed marking. Clearing a marking is always allowed.
 */
export function checkMarkings(changes: readonly ChangeLocation[], settings: MarkingSettings): PolicyDecision {
  for (const change of changes) {
    if (change.kind !== 'insert' || change.path[change.path.length - 1] !== 'marking') continue;
    const { values } = change;
    if (values === 'deleted') continue;
    if (!Array.isArray(values) || values.length !== 1) {
      return { allowed: false, reason: 'A marking must be a single value.' };
    }
    const value: unknown = values[0];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'string' && isAllowedMarking(settings, value)) continue;
    return {
      allowed: false,
      reason: `Content can carry markings up to ${ceilingMarking(settings).label}; "${String(value)}" is not allowed.`,
    };
  }
  return { allowed: true };
}

const isOwn = (change: ChangeLocation, userId: string) =>
  Array.isArray(change.values) && change.values.length === 1 && change.values[0] === userId;

/**
 * Comment threads keep who wrote what, for every role: anyone who can write may start a thread, reply, resolve or
 * reopen one, as themselves. Comments and threads are never changed or deleted afterwards.
 */
export function checkThreadChange(doc: Y.Doc, change: ChangeLocation, userId: string): string | null {
  const [threadId, key, position, ...rest] = change.path;
  if (!threadId || threadId === '#') return 'Unexpected change to the comment threads.';
  const existing = threadsMap(doc).get(threadId) instanceof Y.Map;
  if (key === undefined) {
    return change.kind === 'insert' && !existing ? null : 'Comment threads cannot be replaced or deleted.';
  }
  switch (key) {
    case 'messages': {
      if (position === undefined) return existing ? 'Comments cannot be replaced or deleted.' : null;
      if (position !== '#' || rest.length > 0) return 'Unexpected change to a comment.';
      if (change.kind === 'delete') return 'Comments cannot be changed or deleted.';
      const { values } = change;
      if (values === 'deleted') return null;
      const own =
        Array.isArray(values) &&
        values.every((m) => typeof m === 'object' && m !== null && (m as { authorId?: unknown }).authorId === userId);
      return own ? null : 'You can add comments only as yourself.';
    }
    case 'resolved':
      return rest.length === 0 && position === undefined ? null : 'Unexpected change to a comment thread.';
    case 'resolvedBy':
      return change.kind === 'delete' || isOwn(change, userId) ? null : 'You can resolve threads only as yourself.';
    case 'createdBy':
      if (existing) return 'Comment threads cannot be changed.';
      return change.kind === 'insert' && isOwn(change, userId) ? null : 'You can start threads only as yourself.';
    default:
      return existing ? 'Comment threads cannot be changed.' : null;
  }
}

/**
 * Checks one update before it is applied: every writing role's update is decoded, its markings checked against
 * `markings` (when given) and its comments against the author; contributors and section leads are also held to the
 * write policy for their role.
 */
export function checkUpdate(
  doc: Y.Doc,
  update: Uint8Array,
  ctx: WriteContext,
  markings?: MarkingSettings,
): PolicyDecision {
  const fullRole = ctx.role === 'commander' || ctx.role === 'planner';
  if (!fullRole && ctx.role !== 'section_lead' && ctx.role !== 'contributor') {
    return { allowed: false, reason: 'Your role is read-only for this plan.' };
  }
  const { changes, unattributed } = describeUpdate(doc, update);
  if (unattributed > 0) return { allowed: false, reason: 'Part of the update could not be checked.' };
  if (markings) {
    const decision = checkMarkings(changes, markings);
    if (!decision.allowed) return decision;
  }
  for (const change of changes) {
    if (change.root !== ROOTS.threads) continue;
    const reason = checkThreadChange(doc, change, ctx.userId);
    if (reason) return { allowed: false, reason };
  }
  if (fullRole) return { allowed: true };
  for (const change of changes) {
    const reason = checkChange(doc, change, ctx);
    if (reason) return { allowed: false, reason };
  }
  return { allowed: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Edit rights for the UI. These mirror `checkChange`, so the UI offers only edits the server accepts. The server
// remains the authority: it checks every update whatever the UI offers.

export type CardEditRight = 'all' | 'status' | 'none';

const writes = (ctx: WriteContext) =>
  ctx.role === 'commander' || ctx.role === 'planner' || ctx.role === 'section_lead' || ctx.role === 'contributor';
const full = (ctx: WriteContext) => ctx.role === 'commander' || ctx.role === 'planner';

/** What this person may change on a Card: everything, only the status (assigned Task), or nothing. */
export function cardEditRight(
  card: { ownerSection: string | null; createdBy: string | null; assignee: string | null },
  ctx: WriteContext,
): CardEditRight {
  if (full(ctx)) return 'all';
  if (!writes(ctx)) return 'none';
  if (
    ctx.role === 'section_lead' &&
    ((ctx.staffSection && card.ownerSection === ctx.staffSection) || card.createdBy === ctx.userId)
  ) {
    return 'all';
  }
  return card.assignee === ctx.userId ? 'status' : 'none';
}

export function canCreateCards(ctx: WriteContext): boolean {
  return full(ctx) || ctx.role === 'section_lead';
}

export function canLinkCards(ctx: WriteContext): boolean {
  return canCreateCards(ctx);
}

export function canCreateDocuments(ctx: WriteContext): boolean {
  return full(ctx);
}

/** The document body (text, headings, embeds). */
export function canEditDocumentBody(
  meta: { ownerSection: string | null; assignees: readonly string[] },
  ctx: WriteContext,
): boolean {
  if (full(ctx)) return true;
  if (!writes(ctx)) return false;
  if (meta.assignees.includes(ctx.userId)) return true;
  return ctx.role === 'section_lead' && Boolean(ctx.staffSection) && meta.ownerSection === ctx.staffSection;
}

/** The document's settings (title, owner section, assignees). */
export function canEditDocumentSettings(meta: { ownerSection: string | null }, ctx: WriteContext): boolean {
  if (full(ctx)) return true;
  return ctx.role === 'section_lead' && Boolean(ctx.staffSection) && meta.ownerSection === ctx.staffSection;
}

/** A process step's status and due time; planners also set the owner. */
export function canEditStep(step: { owner: string | null } | undefined, ctx: WriteContext): boolean {
  if (full(ctx)) return true;
  if (!writes(ctx)) return false;
  return Boolean(step && step.owner === ctx.userId);
}

export function canComment(ctx: WriteContext): boolean {
  return writes(ctx);
}
