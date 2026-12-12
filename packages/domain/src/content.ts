/**
 * Whole-plan content helpers: marking roll-up, the partner (releasable) view and snapshot comparison.
 */
import { CARD_TYPE_DEFS, type FieldDef, isCardType } from './cards';
import { isReleasableTo } from './markings';
import type { LevelFormat } from './numbering';
import { nodeText, type PmNode, sectionLabels } from './orderModel';
import type { CardData, PlanContent } from './planDoc';

function walk(node: PmNode | null | undefined, visit: (n: PmNode) => void): void {
  if (!node) return;
  visit(node);
  for (const child of node.content ?? []) walk(child, visit);
}

/** Every marking in the plan: each Card's marking and each order paragraph's marking. */
export function planMarkingIds(content: PlanContent): (string | null)[] {
  const ids: (string | null)[] = content.cards.map((c) => c.marking);
  for (const d of content.documents) {
    walk(d.content as PmNode | null, (n) => {
      if (n.type === 'orderHeading') ids.push((n.attrs?.marking as string | null | undefined) ?? null);
    });
  }
  return ids;
}

// ---------------------------------------------------------------------------------------------------------------
// Partner view

export interface ReleasableCard {
  id: string;
  type: string;
  title: string;
  marking: string | null;
  releasability: string[];
  ownerSection: string | null;
  fields: Record<string, unknown>;
  updatedAt: string | null;
}

/**
 * Cards releasable to a partner group. References to Cards the group cannot see are removed, and so are user ids
 * (assignee, member fields, created/updated by): partners see content, not the staff's internal identities.
 */
export function releasableCards(cards: readonly CardData[], group: string): ReleasableCard[] {
  if (!group) return [];
  const visible = cards.filter((c) => isReleasableTo(c.releasability, group));
  const visibleIds = new Set(visible.map((c) => c.id));
  return visible.map((c) => {
    const defs = isCardType(c.type) ? CARD_TYPE_DEFS[c.type].fields : [];
    const kinds = new Map(defs.map((f) => [f.key, f.kind]));
    const fields: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(c.fields)) {
      const kind = kinds.get(key);
      if (kind === 'member') continue;
      if (kind === 'cardRef') {
        if (typeof value === 'string' && visibleIds.has(value)) fields[key] = value;
        continue;
      }
      if (kind === 'cardRefs') {
        const ids = (Array.isArray(value) ? value : []).filter((id) => typeof id === 'string' && visibleIds.has(id));
        if (ids.length > 0) fields[key] = ids;
        continue;
      }
      fields[key] = value;
    }
    return {
      id: c.id,
      type: c.type,
      title: c.title,
      marking: c.marking,
      releasability: [...c.releasability],
      ownerSection: c.ownerSection,
      fields,
      updatedAt: c.updatedAt,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Comparison

export interface FieldChange {
  key: string;
  label: string;
  before: string;
  after: string;
}

export interface CardChange {
  id: string;
  type: string;
  title: string;
  change: 'added' | 'removed' | 'changed';
  fields: FieldChange[];
}

export interface SectionChange {
  label: string;
  before: string;
  after: string;
}

export interface DocumentChange {
  id: string;
  title: string;
  change: 'added' | 'removed' | 'changed';
  sections: SectionChange[];
}

export interface StepChange {
  stepId: string;
  before: string;
  after: string;
}

export interface PlanComparison {
  cards: CardChange[];
  documents: DocumentChange[];
  process: StepChange[];
}

/** A comparison as the API serves it, with the highest marking in either version for the screen banner. */
export interface PlanComparisonView extends PlanComparison {
  overallMarking: string;
}

const TOP_LEVEL_FIELDS: { key: keyof CardData; label: string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'marking', label: 'Marking' },
  { key: 'releasability', label: 'Releasable to' },
  { key: 'ownerSection', label: 'Owner section' },
  { key: 'assignee', label: 'Assignee' },
];

function display(value: unknown, def: FieldDef | undefined, cardsById: ReadonlyMap<string, CardData>): string {
  if (value === undefined || value === null || value === '') return '';
  const title = (id: unknown) => cardsById.get(String(id))?.title ?? String(id);
  if (def?.kind === 'cardRef') return title(value);
  if (def?.kind === 'cardRefs' && Array.isArray(value)) return value.map(title).join(', ');
  if (def?.kind === 'select') return def.options?.find((o) => o.value === value)?.label ?? String(value);
  if (Array.isArray(value)) return value.map(String).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function compareCard(
  a: CardData,
  b: CardData,
  beforeById: ReadonlyMap<string, CardData>,
  afterById: ReadonlyMap<string, CardData>,
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const { key, label } of TOP_LEVEL_FIELDS) {
    const before = display(a[key], undefined, beforeById);
    const after = display(b[key], undefined, afterById);
    if (before !== after) changes.push({ key, label, before, after });
  }
  const defs = isCardType(b.type) ? CARD_TYPE_DEFS[b.type].fields : [];
  const keys = [...defs.map((d) => d.key)];
  for (const k of [...Object.keys(a.fields), ...Object.keys(b.fields)]) if (!keys.includes(k)) keys.push(k);
  for (const key of keys) {
    const def = defs.find((d) => d.key === key);
    const before = display(a.fields[key], def, beforeById);
    const after = display(b.fields[key], def, afterById);
    if (before !== after) changes.push({ key, label: def?.label ?? key, before, after });
  }
  return changes;
}

interface Section {
  key: string;
  label: string;
  text: string;
}

/** Splits a document body into sections at each heading; text before the first heading is its own section. */
function sections(content: unknown, formats?: readonly LevelFormat[]): Section[] {
  const root = content as PmNode | null;
  const top = root?.content ?? [];
  const labels = sectionLabels(root, formats);
  const out: Section[] = [];
  let current: Section | null = null;
  top.forEach((node, i) => {
    if (node.type === 'orderHeading' || current === null) {
      const key = node.type === 'orderHeading' ? String(node.attrs?.sectionKey ?? labels[i] ?? `#${i}`) : '#preamble';
      current = {
        key,
        label: node.type === 'orderHeading' ? (labels[i] ?? '') : '(before the first paragraph)',
        text: '',
      };
      out.push(current);
    }
    let text = nodeText(node);
    if (node.type === 'cardEmbed') text = `[Card ${String(node.attrs?.cardId ?? '')}]`;
    if (node.type === 'cardList') text = `[List of ${String(node.attrs?.cardType ?? '')}]`;
    if (text) current.text = current.text ? `${current.text}\n${text}` : text;
  });
  // Keys must be unique to match sections between versions; repeated keys get a suffix.
  const seen = new Map<string, number>();
  for (const s of out) {
    const n = seen.get(s.key) ?? 0;
    seen.set(s.key, n + 1);
    if (n > 0) s.key = `${s.key}#${n}`;
  }
  return out;
}

export function comparePlanContent(
  before: PlanContent,
  after: PlanContent,
  options: { formats?: readonly LevelFormat[] } = {},
): PlanComparison {
  const beforeCards = new Map(before.cards.map((c) => [c.id, c]));
  const afterCards = new Map(after.cards.map((c) => [c.id, c]));

  const cards: CardChange[] = [];
  for (const c of after.cards) {
    if (!beforeCards.has(c.id)) cards.push({ id: c.id, type: c.type, title: c.title, change: 'added', fields: [] });
  }
  for (const c of before.cards) {
    if (!afterCards.has(c.id)) cards.push({ id: c.id, type: c.type, title: c.title, change: 'removed', fields: [] });
  }
  for (const b of after.cards) {
    const a = beforeCards.get(b.id);
    if (!a) continue;
    const fields = compareCard(a, b, beforeCards, afterCards);
    if (fields.length > 0) cards.push({ id: b.id, type: b.type, title: b.title, change: 'changed', fields });
  }

  const beforeDocs = new Map(before.documents.map((d) => [d.id, d]));
  const afterDocs = new Map(after.documents.map((d) => [d.id, d]));
  const documents: DocumentChange[] = [];
  for (const d of after.documents) {
    const a = beforeDocs.get(d.id);
    if (!a) {
      documents.push({ id: d.id, title: d.title, change: 'added', sections: [] });
      continue;
    }
    const sa = sections(a.content, options.formats);
    const sb = sections(d.content, options.formats);
    const aByKey = new Map(sa.map((s) => [s.key, s]));
    const bKeys = new Set(sb.map((s) => s.key));
    const changed: SectionChange[] = [];
    for (const s of sb) {
      const old = aByKey.get(s.key);
      if (!old) changed.push({ label: s.label, before: '', after: s.text });
      else if (old.text !== s.text) changed.push({ label: s.label, before: old.text, after: s.text });
    }
    for (const s of sa) if (!bKeys.has(s.key)) changed.push({ label: s.label, before: s.text, after: '' });
    if (changed.length > 0 || a.title !== d.title) {
      documents.push({ id: d.id, title: d.title, change: 'changed', sections: changed });
    }
  }
  for (const d of before.documents) {
    if (!afterDocs.has(d.id)) documents.push({ id: d.id, title: d.title, change: 'removed', sections: [] });
  }

  const process: StepChange[] = [];
  const stepIds = new Set([...Object.keys(before.process), ...Object.keys(after.process)]);
  for (const stepId of stepIds) {
    const a = before.process[stepId]?.status ?? 'not-started';
    const b = after.process[stepId]?.status ?? 'not-started';
    if (a !== b) process.push({ stepId, before: a, after: b });
  }

  return { cards, documents, process };
}
