/**
 * Persisted plan documents (Yjs state) and the searchable Card projection derived from them.
 */
import { type CardData, readCards } from '@openopord/domain';
import { eq } from 'drizzle-orm';
import * as Y from 'yjs';
import type { DbOrTx } from './client';
import { cards, planStates } from './schema';

export async function loadPlanState(db: DbOrTx, planId: string): Promise<Uint8Array | null> {
  const [row] = await db.select({ state: planStates.state }).from(planStates).where(eq(planStates.planId, planId));
  return row ? row.state : null;
}

/** Loads the plan document into a new Y.Doc (empty when nothing is stored yet). */
export async function loadPlanDoc(db: DbOrTx, planId: string): Promise<Y.Doc> {
  const doc = new Y.Doc();
  const state = await loadPlanState(db, planId);
  if (state && state.byteLength > 0) Y.applyUpdate(doc, state);
  return doc;
}

/** Replaces the Card projection of a plan with the given Cards. */
export async function refreshCardProjection(db: DbOrTx, planId: string, list: readonly CardData[]): Promise<void> {
  await db.delete(cards).where(eq(cards.planId, planId));
  const now = new Date();
  for (let i = 0; i < list.length; i += 500) {
    await db.insert(cards).values(
      list.slice(i, i + 500).map((c) => ({
        planId,
        id: c.id,
        type: c.type,
        title: c.title,
        marking: c.marking,
        releasability: c.releasability,
        ownerSection: c.ownerSection,
        fields: c.fields,
        updatedAt: c.updatedAt ? new Date(c.updatedAt) : now,
      })),
    );
  }
}

/** Stores the full state of a plan document and refreshes its Card projection, in one transaction when given one. */
export async function savePlanDoc(db: DbOrTx, planId: string, doc: Y.Doc): Promise<void> {
  const state = Y.encodeStateAsUpdate(doc);
  await db
    .insert(planStates)
    .values({ planId, state, updatedAt: new Date() })
    .onConflictDoUpdate({ target: planStates.planId, set: { state, updatedAt: new Date() } });
  await refreshCardProjection(db, planId, readCards(doc));
}
