/**
 * Access to live plan documents. In production the collaboration server owns them, so reads and server-initiated
 * changes go through its internal endpoints (ADR-0001). `DbPlanStore` works on the stored state directly: it is used
 * for a brand-new plan that nobody has opened yet, and in tests.
 */
import { type Db, loadPlanDoc, savePlanDoc } from '@openopord/db';
import type { PlanContent } from '@openopord/domain';
import { writePlanContentJson } from '@openopord/editor-schema';
import * as Y from 'yjs';
import { unavailable } from './errors';

export interface StoreActor {
  userId: string;
  name: string;
}

export interface PlanStore {
  /** The freshest full state of the plan document, as a Yjs update. */
  getState(planId: string): Promise<Uint8Array>;
  /** Applies a Yjs update to the live plan document. */
  applyUpdate(planId: string, update: Uint8Array, actor: StoreActor): Promise<void>;
  /** Makes the live plan document match `content` (restore). */
  replaceContent(planId: string, content: PlanContent, actor: StoreActor): Promise<void>;
}

export async function loadDoc(store: PlanStore, planId: string): Promise<Y.Doc> {
  const doc = new Y.Doc();
  const state = await store.getState(planId);
  if (state.byteLength > 0) Y.applyUpdate(doc, state);
  return doc;
}

export class DbPlanStore implements PlanStore {
  constructor(private readonly db: Db) {}

  async getState(planId: string): Promise<Uint8Array> {
    return Y.encodeStateAsUpdate(await loadPlanDoc(this.db, planId));
  }

  async applyUpdate(planId: string, update: Uint8Array, _actor?: StoreActor): Promise<void> {
    await this.db.transaction(async (tx) => {
      const doc = await loadPlanDoc(tx, planId);
      Y.applyUpdate(doc, update);
      await savePlanDoc(tx, planId, doc);
    });
  }

  async replaceContent(planId: string, content: PlanContent, _actor?: StoreActor): Promise<void> {
    await this.db.transaction(async (tx) => {
      const doc = await loadPlanDoc(tx, planId);
      writePlanContentJson(doc, content);
      await savePlanDoc(tx, planId, doc);
    });
  }
}

/** Talks to the collaboration server's internal endpoints with the shared secret. */
export class CollabPlanStore implements PlanStore {
  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
  ) {}

  private async call(path: string, init: RequestInit & { actor?: StoreActor } = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${this.secret}`);
    if (init.actor) {
      headers.set('x-actor-id', init.actor.userId);
      headers.set('x-actor-name', encodeURIComponent(init.actor.name));
    }
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(15_000) });
    } catch {
      throw unavailable('The collaboration server is not reachable. Try again in a minute.');
    }
    if (!res.ok) throw unavailable(`The collaboration server refused the request (${res.status}).`);
    return res;
  }

  async getState(planId: string): Promise<Uint8Array> {
    const res = await this.call(`/internal/plans/${encodeURIComponent(planId)}/state`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async applyUpdate(planId: string, update: Uint8Array, actor: StoreActor): Promise<void> {
    await this.call(`/internal/plans/${encodeURIComponent(planId)}/update`, {
      method: 'POST',
      body: new Uint8Array(update),
      headers: { 'content-type': 'application/octet-stream' },
      actor,
    });
  }

  async replaceContent(planId: string, content: PlanContent, actor: StoreActor): Promise<void> {
    await this.call(`/internal/plans/${encodeURIComponent(planId)}/content`, {
      method: 'PUT',
      body: JSON.stringify(content),
      headers: { 'content-type': 'application/json' },
      actor,
    });
  }
}
