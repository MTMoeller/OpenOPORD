/**
 * Collaboration server (Hocuspocus). One Yjs document per plan, named "plan:<planId>".
 *
 * - Authentication: an HMAC collaboration token from the API server (5 minutes, bound to user and plan); the role is
 *   re-read from Postgres. Observers connect read-only; partners are refused.
 * - Authorization of writes: every update from a writing role is decoded before it is applied. Markings it sets must not
 *   exceed the organization's highest allowed marking; contributors and section leads are also held to the write
 *   policy for their role. A forbidden update closes that client's session with a "forbidden:" reason.
 * - Persistence: the full state is stored in Postgres (debounced) with a refreshed Card projection and an activity
 *   entry per user summarizing what they changed.
 * - Internal endpoints for the API server (shared secret): read state, apply an update, replace content.
 */
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { type Hocuspocus, Server } from '@hocuspocus/server';
import {
  type Db,
  getOrgSettings,
  loadPlanState,
  planAccessFor,
  plans,
  recordActivity,
  savePlanDoc,
  users,
} from '@openopord/db';
import {
  canPlan,
  checkUpdate,
  describeUpdate,
  documentIdFromFragment,
  type MarkingSettings,
  type PlanContent,
  type PlanRole,
  ROOTS,
  readCard,
  readDocument,
  verifyCollabToken,
} from '@openopord/domain';
import { writePlanContentJson } from '@openopord/editor-schema';
import { eq } from 'drizzle-orm';
import * as Y from 'yjs';

export interface CollabOptions {
  db: Db;
  secret: string;
  port?: number;
  host?: string;
  /** Store debounce in ms (default 2000) and maximum delay (default 10000). */
  debounce?: number;
  maxDebounce?: number;
  /** How often to re-check the roles of connected people, in ms (default 60000; 0 disables). */
  revalidateEvery?: number;
  /** How long an organization's marking settings are cached, in ms (default 10000). */
  settingsTtl?: number;
  log?: (message: string, extra?: unknown) => void;
}

export interface ConnectionContext {
  userId: string;
  name: string;
  planId: string;
  orgId: string;
  role: PlanRole;
  staffSection: string | null;
  readOnly: boolean;
  /** Set for changes made by the API server through the internal endpoints. */
  system?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function planIdFromDocumentName(name: string): string | null {
  const id = name.startsWith('plan:') ? name.slice(5) : '';
  return UUID.test(id) ? id : null;
}

/** Hocuspocus sends `reason` to the client: as the permission-denied message, or as the close reason. */
class ReasonError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

class PolicyError extends ReasonError {
  readonly code = 4403;
}

interface PendingChanges {
  name: string;
  cards: Set<string>;
  documents: Set<string>;
  steps: Set<string>;
  comments: number;
}

export function createCollabServer(options: CollabOptions): Server & { revalidate: () => Promise<void> } {
  const { db } = options;
  const log = options.log ?? ((m: string, e?: unknown) => console.log(m, e ?? ''));
  /** Changes since the last store, per plan, per user. */
  const pending = new Map<string, Map<string, PendingChanges>>();

  const recordChanges = (planId: string, ctx: ConnectionContext, doc: Y.Doc, update: Uint8Array) => {
    let byUser = pending.get(planId);
    if (!byUser) {
      byUser = new Map();
      pending.set(planId, byUser);
    }
    let entry = byUser.get(ctx.userId);
    if (!entry) {
      entry = { name: ctx.name, cards: new Set(), documents: new Set(), steps: new Set(), comments: 0 };
      byUser.set(ctx.userId, entry);
    }
    for (const change of describeUpdate(doc, update).changes) {
      const key = change.path[0];
      if (change.root === ROOTS.cards && key && key !== '#') entry.cards.add(key);
      else if (change.root === ROOTS.documents && key && key !== '#') entry.documents.add(key);
      else if (change.root === ROOTS.process && key && key !== '#') entry.steps.add(key);
      else if (change.root === ROOTS.threads) entry.comments++;
      else {
        const docId = documentIdFromFragment(change.root);
        if (docId) entry.documents.add(docId);
      }
    }
  };

  const flushActivity = async (planId: string, orgId: string, doc: Y.Doc) => {
    const byUser = pending.get(planId);
    if (!byUser || byUser.size === 0) return;
    pending.delete(planId);
    for (const [userId, c] of byUser) {
      const parts: string[] = [];
      const list = (ids: Set<string>, title: (id: string) => string | null, one: string, many: string) => {
        if (ids.size === 0) return;
        const names = [...ids].map(title).filter((n): n is string => Boolean(n));
        const shown = names.slice(0, 3).join(', ');
        const more = names.length > 3 ? ` and ${names.length - 3} more` : '';
        parts.push(`${ids.size === 1 ? one : `${ids.size} ${many}`}${shown ? ` (${shown}${more})` : ''}`);
      };
      list(c.cards, (id) => readCard(doc, id)?.title ?? 'deleted Card', 'a Card', 'Cards');
      list(c.documents, (id) => readDocument(doc, id)?.title ?? 'deleted document', 'a document', 'documents');
      list(c.steps, (id) => id, 'a process step', 'process steps');
      if (c.comments > 0) parts.push('comments');
      if (parts.length === 0) continue;
      await recordActivity(db, {
        orgId,
        planId,
        actorUserId: UUID.test(userId) ? userId : null,
        actorKind: UUID.test(userId) ? 'user' : 'system',
        action: 'plan.edited',
        summary: `${c.name} edited ${parts.join(', ')}`,
        details: { cards: [...c.cards], documents: [...c.documents], steps: [...c.steps] },
      });
    }
  };

  const authorized = (req: IncomingMessage) => {
    const header = req.headers.authorization ?? '';
    const expected = Buffer.from(`Bearer ${options.secret}`);
    const given = Buffer.from(header);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  const readBody = (req: IncomingMessage, limit = 20 * 1024 * 1024) =>
    new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > limit) {
          reject(new Error('body too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });

  const send = (res: ServerResponse, status: number, body: string | Uint8Array, type = 'text/plain') => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };

  /** The system context for changes from the API server, attributed to the person who asked for them. */
  const systemContext = async (planId: string, req: IncomingMessage): Promise<ConnectionContext | null> => {
    const userId = String(req.headers['x-actor-id'] ?? '');
    const name = decodeURIComponent(String(req.headers['x-actor-name'] ?? 'System'));
    const found = await planLookup(planId);
    if (!found) return null;
    return {
      userId: UUID.test(userId) ? userId : 'system',
      name,
      planId,
      orgId: found.orgId,
      role: 'planner',
      staffSection: null,
      readOnly: false,
      system: true,
    };
  };

  /**
   * The organization's marking settings, cached briefly: they are read for every update from a writing role. `maxAge`
   * 0 reads them afresh.
   */
  const settingsTtl = options.settingsTtl ?? 10_000;
  const markingCache = new Map<string, { at: number; markings: Promise<MarkingSettings> }>();
  const markingsFor = (orgId: string, maxAge = settingsTtl): Promise<MarkingSettings> => {
    const hit = markingCache.get(orgId);
    if (hit && Date.now() - hit.at < maxAge) return hit.markings;
    const markings = getOrgSettings(db, orgId).then((s) => s.markings);
    markingCache.set(orgId, { at: Date.now(), markings });
    // Don't keep a failed read: the next update tries again.
    markings.catch(() => markingCache.delete(orgId));
    return markings;
  };

  const planLookup = async (planId: string) => {
    const [row] = await db.select({ orgId: plans.orgId }).from(plans).where(eq(plans.id, planId));
    return row ?? null;
  };

  const handleInternal = async (instance: Hocuspocus, req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://collab');
    const m = /^\/internal\/plans\/([^/]+)\/(state|update|content)$/.exec(url.pathname);
    if (!m) return send(res, 404, 'not found');
    if (!authorized(req)) return send(res, 401, 'unauthorized');
    const planId = m[1] ?? '';
    if (!UUID.test(planId)) return send(res, 404, 'not found');
    const name = `plan:${planId}`;
    const action = m[2];

    if (action === 'state' && req.method === 'GET') {
      const loaded = instance.documents.get(name);
      if (loaded) return send(res, 200, Y.encodeStateAsUpdate(loaded), 'application/octet-stream');
      if (!(await planLookup(planId))) return send(res, 404, 'not found');
      const state = await loadPlanState(db, planId);
      return send(res, 200, state ?? Y.encodeStateAsUpdate(new Y.Doc()), 'application/octet-stream');
    }

    if ((action === 'update' && req.method === 'POST') || (action === 'content' && req.method === 'PUT')) {
      const ctx = await systemContext(planId, req);
      if (!ctx) return send(res, 404, 'not found');
      const body = await readBody(req);
      const connection = await instance.openDirectConnection(name, ctx);
      try {
        if (action === 'update') {
          await connection.transact((doc) => Y.applyUpdate(doc, new Uint8Array(body)));
        } else {
          const content = JSON.parse(body.toString('utf8')) as PlanContent;
          await connection.transact((doc) => writePlanContentJson(doc, content));
        }
      } finally {
        await connection.disconnect();
      }
      return send(res, 200, 'ok');
    }
    return send(res, 405, 'method not allowed');
  };

  const server = new Server({
    name: 'openopord-collab',
    port: options.port ?? 3001,
    address: options.host,
    quiet: true,
    stopOnSignals: false,
    debounce: options.debounce ?? 2000,
    maxDebounce: options.maxDebounce ?? 10000,

    async onAuthenticate({ token, documentName, connectionConfig }) {
      const planId = planIdFromDocumentName(documentName);
      if (!planId) throw new ReasonError('Unknown document.');
      const payload = await verifyCollabToken(token, options.secret);
      if (!payload || payload.pid !== planId)
        throw new ReasonError('Your session for this plan has expired. Reload the page.');
      const found = await planAccessFor(db, payload.uid, planId);
      const role = found?.access?.role;
      if (!found || !role || !canPlan(role, 'plan.read')) throw new ReasonError('You do not have access to this plan.');
      const readOnly = !canPlan(role, 'plan.edit') && !canPlan(role, 'plan.editRestricted');
      connectionConfig.readOnly = readOnly;
      const [user] = await db.select({ name: users.name }).from(users).where(eq(users.id, payload.uid));
      const context: ConnectionContext = {
        userId: payload.uid,
        name: user?.name ?? 'Someone',
        planId,
        orgId: found.plan.orgId,
        role,
        staffSection: found.access?.grant.staffSection ?? null,
        readOnly,
      };
      return context;
    },

    async beforeSync({ type, payload, document, context, connection }) {
      // 1 = sync step 2 (the client's missing updates), 2 = a live update. Step 1 only carries a state vector.
      if (type !== 1 && type !== 2) return;
      const ctx = context as ConnectionContext;
      if (connection.readOnly) return;
      const writer = { role: ctx.role, userId: ctx.userId, staffSection: ctx.staffSection };
      let decision = checkUpdate(document, payload, writer, await markingsFor(ctx.orgId));
      // Before refusing, check against fresh settings: a marking an administrator has just allowed works at once.
      // A lowered ceiling still takes effect within the cache time.
      if (!decision.allowed) decision = checkUpdate(document, payload, writer, await markingsFor(ctx.orgId, 0));
      if (!decision.allowed) {
        log(`Rejected an update from ${ctx.userId} on ${document.name}: ${decision.reason}`);
        throw new PolicyError(`forbidden: ${decision.reason}`);
      }
    },

    async onChange({ documentName, document, context, update }) {
      const planId = planIdFromDocumentName(documentName);
      const ctx = context as ConnectionContext | undefined;
      if (planId && ctx?.userId) recordChanges(planId, ctx, document, update);
    },

    async onLoadDocument({ document, documentName }) {
      const planId = planIdFromDocumentName(documentName);
      if (!planId || !(await planLookup(planId))) throw new Error('Plan not found.');
      const state = await loadPlanState(db, planId);
      if (state && state.byteLength > 0) Y.applyUpdate(document, state);
      return document;
    },

    async onStoreDocument({ document, documentName }) {
      const planId = planIdFromDocumentName(documentName);
      if (!planId) return;
      const plan = await planLookup(planId);
      if (!plan) return;
      await db.transaction(async (tx) => {
        await savePlanDoc(tx, planId, document);
      });
      await flushActivity(planId, plan.orgId, document);
    },

    async onRequest({ request, response, instance }) {
      const url = request.url ?? '/';
      if (url === '/health') {
        send(response, 200, 'ok');
        throw null;
      }
      if (url.startsWith('/internal/')) {
        try {
          await handleInternal(instance, request, response);
        } catch (error) {
          log('Internal request failed', error);
          if (!response.headersSent) send(response, 500, 'error');
        }
        throw null;
      }
    },
  });

  /** Closes sessions of people whose role on the plan was removed or reduced since they connected. */
  const revalidate = async () => {
    for (const document of server.hocuspocus.documents.values()) {
      for (const connection of document.getConnections()) {
        const ctx = connection.context as ConnectionContext | undefined;
        if (!ctx?.userId || ctx.system) continue;
        const found = await planAccessFor(db, ctx.userId, ctx.planId);
        const role = found?.access?.role;
        const stillReadOnly = role ? !canPlan(role, 'plan.edit') && !canPlan(role, 'plan.editRestricted') : true;
        const same =
          role === ctx.role &&
          (found?.access?.grant.staffSection ?? null) === ctx.staffSection &&
          stillReadOnly === ctx.readOnly;
        if (!role || !canPlan(role, 'plan.read') || !same) {
          connection.close({
            code: 4401,
            reason: 'access-changed: Your access to this plan changed. Reload the page.',
          });
        }
      }
    }
  };

  const every = options.revalidateEvery ?? 60_000;
  if (every > 0) {
    const timer = setInterval(() => {
      revalidate().catch((error: unknown) => log('Revalidation failed', error));
    }, every);
    timer.unref();
    server.hocuspocus.configuration.extensions.push({
      async onDestroy() {
        clearInterval(timer);
      },
    });
  }

  return Object.assign(server, { revalidate });
}
