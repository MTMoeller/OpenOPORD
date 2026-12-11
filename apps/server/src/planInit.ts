/**
 * The starting content of a new plan: the pack's process steps (not started) and the pack's main order.
 */
import type { DoctrinePack } from '@openopord/doctrine';
import { type Actor, PLAN_DOC_SCHEMA_VERSION, ROOTS, setStep } from '@openopord/domain';
import { createDocumentFromFormat } from '@openopord/editor-schema';
import * as Y from 'yjs';

export function initialPlanDoc(pack: DoctrinePack, actor: Actor, options: { withMainOrder?: boolean } = {}): Y.Doc {
  const doc = new Y.Doc();
  doc.transact(() => {
    const meta = doc.getMap(ROOTS.meta);
    meta.set('schemaVersion', PLAN_DOC_SCHEMA_VERSION);
    meta.set('packId', pack.manifest.id);
    meta.set('packVersion', pack.manifest.version);
    for (const step of pack.process.steps) setStep(doc, step.id, { status: 'not-started' });
    const main = pack.orders.formats.find((f) => f.kind === 'opord');
    if (main && options.withMainOrder !== false) createDocumentFromFormat(doc, main, actor);
  });
  return doc;
}
