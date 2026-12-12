/**
 * Write policy for live edits (ADR-0001). The collaboration server calls `checkUpdate` for every Yjs update a person
 * sends before applying it. The update is decoded without applying it; each inserted or deleted item is traced to its
 * place in the plan document (which Card, document, step or thread). Every marking it sets must be allowed by the
 * organization's marking settings; section leads' and contributors' changes are also checked against what their role
 * may change. Anything that cannot be traced is denied.
 */
import * as Y from 'yjs';
import { ceilingMarking, isAllowedMarking, type MarkingSettings } from './markings';
import { cardsMap, documentIdFromFragment, documentsMap, processMap, ROOTS } from './planDoc';
import type { PlanRole } from './roles';

export interface ChangeLocation {
  /** Root type name, for example "cards" or "doc:<documentId>". */
  root: string;
  /** Map keys from the root down to the changed item; "#" for a position in an array or XML node. */
  path: string[];
  kind: 'insert' | 'delete';
  /** For an inserted map entry or element attribute: the plain value it sets (strings, numbers, null). */
  value?: unknown;
}

export interface UpdateDescription {
  changes: ChangeLocation[];
  /** Items the decoder could not trace to a place in the document. */
  unattributed: number;
}

type Loc = { root: string; path: string[] };
const NOOP = 'noop' as const;
type Resolved = Loc | typeof NOOP | null;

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

  const resolveId = (id: Y.ID, depth: number): Resolved => {
    const fromUpdate = findDecoded(id);
    if (fromUpdate) return locDecoded(fromUpdate, depth + 1);
    const integrated = findIntegrated(id);
    if (!integrated) return null;
    if (integrated instanceof Y.GC) return NOOP; // relative to collected content: Yjs drops it as well
    return locIntegrated(integrated);
  };

  const locDecoded = (item: Y.Item, depth: number): Resolved => {
    if (depth > MAX_DEPTH) return null;
    const parent = item.parent as unknown;
    if (parent === null || parent === undefined) {
      // Parent info is omitted when the item has a neighbor: it shares the neighbor's parent and key.
      const neighbor = item.origin ?? item.rightOrigin;
      return neighbor ? resolveId(neighbor, depth) : null;
    }
    if (typeof parent === 'string') return { root: parent, path: [item.parentSub ?? '#'] };
    if (parent instanceof Y.ID) {
      const holder = resolveId(parent, depth);
      if (holder === null || holder === NOOP) return holder;
      return { root: holder.root, path: [...holder.path, item.parentSub ?? '#'] };
    }
    return null;
  };

  const changes: ChangeLocation[] = [];
  let unattributed = 0;
  const record = (loc: Resolved, kind: ChangeLocation['kind'], item?: Y.Item) => {
    if (loc === NOOP) return;
    if (loc === null) {
      unattributed++;
      return;
    }
    const change: ChangeLocation = { root: loc.root, path: loc.path, kind };
    // A map entry or attribute holds one plain value (ContentAny). An item that replaces an earlier value of the same
    // key carries no key of its own; its location, and so the key, comes from the item it replaces.
    if (item && loc.path[loc.path.length - 1] !== '#' && item.content instanceof Y.ContentAny) {
      change.value = item.content.getContent()[0];
    }
    changes.push(change);
  };

  for (const list of decoded.values()) {
    for (const item of list) record(locDecoded(item, 0), 'insert', item);
  }

  for (const [client, deletes] of ds.clients) {
    for (const del of deletes) {
      let clock = del.clock;
      const end = del.clock + del.len;
      while (clock < end) {
        const id = Y.createID(client, clock);
        const fromUpdate = findDecoded(id);
        if (fromUpdate) {
          record(locDecoded(fromUpdate, 0), 'delete');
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

  if (root === ROOTS.threads) return null;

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
 * configured marking at or below the highest allowed marking. Clearing a marking is always allowed.
 */
export function checkMarkings(changes: readonly ChangeLocation[], settings: MarkingSettings): PolicyDecision {
  for (const change of changes) {
    if (change.kind !== 'insert' || change.path[change.path.length - 1] !== 'marking') continue;
    const { value } = change;
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'string' && isAllowedMarking(settings, value)) continue;
    return {
      allowed: false,
      reason: `Content can carry markings up to ${ceilingMarking(settings).label}; "${String(value)}" is not allowed.`,
    };
  }
  return { allowed: true };
}

/**
 * Checks one update before it is applied. With `markings`, every role's update is decoded and its markings checked;
 * without, planners' and commanders' updates are not decoded.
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
  if (fullRole && !markings) return { allowed: true };
  const { changes, unattributed } = describeUpdate(doc, update);
  if (unattributed > 0) return { allowed: false, reason: 'Part of the update could not be checked.' };
  if (markings) {
    const decision = checkMarkings(changes, markings);
    if (!decision.allowed) return decision;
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
