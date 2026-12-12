/**
 * Order model: the editor's ProseMirror JSON resolved against the plan's Cards and the pack's numbering. Exports (HTML,
 * PDF, DOCX), the usage index and snapshot comparison all read this model, so they agree with the editor.
 */
import { CARD_TYPE_DEFS, cardSummary, fieldValueLabel, isCardType, type PackLists } from './cards';
import { formatMgrs } from './grid';
import { DEFAULT_LEVEL_FORMATS, type LevelFormat, numberParagraphs } from './numbering';
import type { CardData } from './planDoc';
import { formatDtg } from './time';

export interface PmNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

export interface TextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** Line break before this run. */
  breakBefore?: boolean;
}

export type OrderBlock =
  | {
      kind: 'heading';
      level: number;
      number: string;
      underline: boolean;
      runs: TextRun[];
      marking: string | null;
      sectionKey: string | null;
    }
  | { kind: 'paragraph'; runs: TextRun[] }
  | { kind: 'list'; ordered: boolean; items: OrderBlock[][] }
  | { kind: 'card'; cardId: string; card: CardData | null; lines: CardLines | null }
  | { kind: 'cardList'; cardType: string; label: string; cards: { card: CardData; lines: CardLines }[] };

export interface OrderModel {
  blocks: OrderBlock[];
  /** Every marking in the document: section markings and the markings of embedded and listed Cards. */
  markingIds: (string | null)[];
}

export interface CardLines {
  title: string;
  marking: string | null;
  details: { label: string; value: string }[];
}

export interface CardListFilter {
  cardType: string;
  filterField?: string | null;
  filterValue?: string | null;
}

export function cardMatchesList(card: CardData, filter: CardListFilter): boolean {
  if (card.type !== filter.cardType) return false;
  if (filter.filterField && filter.filterValue) return card.fields[filter.filterField] === filter.filterValue;
  return true;
}

/** Card lists in documents show Cards in a stable order: by "when"/"start" time if present, then title. */
export function sortCardsForList(cards: CardData[]): CardData[] {
  const time = (c: CardData) => String(c.fields.when ?? c.fields.start ?? '');
  return [...cards].sort((a, b) => time(a).localeCompare(time(b)) || a.title.localeCompare(b.title));
}

/** Label/value lines for a Card, resolving references to other Cards by title. */
export function cardLines(
  card: CardData,
  cardsById: ReadonlyMap<string, CardData>,
  timeZone = 'UTC',
  lists: PackLists = {},
): CardLines {
  const details: { label: string; value: string }[] = [];
  if (isCardType(card.type)) {
    for (const field of CARD_TYPE_DEFS[card.type].fields) {
      const raw = card.fields[field.key];
      if (raw === undefined || raw === null || raw === '') continue;
      let value: string;
      switch (field.kind) {
        case 'cardRef':
          value = cardsById.get(String(raw))?.title ?? '(missing Card)';
          break;
        case 'cardRefs':
          value = (Array.isArray(raw) ? raw : [])
            .map((id) => cardsById.get(String(id))?.title ?? '(missing Card)')
            .join(', ');
          break;
        case 'datetime': {
          const d = new Date(String(raw));
          value = Number.isNaN(d.getTime()) ? String(raw) : formatDtg(d, timeZone);
          break;
        }
        case 'grid':
          value = formatMgrs(String(raw));
          break;
        case 'gridList':
          value = (Array.isArray(raw) ? raw : []).map((g) => formatMgrs(String(g))).join(' – ');
          break;
        default:
          value = fieldValueLabel(field, raw, lists);
      }
      if (value) details.push({ label: field.label, value });
    }
  }
  return { title: card.title || cardSummary(card, lists) || '(untitled Card)', marking: card.marking, details };
}

/** Text runs of a node's inline content (text with marks and hard breaks). */
export function runsOf(nodes: PmNode[] | undefined): TextRun[] {
  const runs: TextRun[] = [];
  let pendingBreak = false;
  for (const node of nodes ?? []) {
    if (node.type === 'hardBreak') {
      pendingBreak = true;
      continue;
    }
    if (node.type !== 'text' || !node.text) continue;
    const marks = new Set((node.marks ?? []).map((m) => m.type));
    const run: TextRun = { text: node.text };
    if (marks.has('bold')) run.bold = true;
    if (marks.has('italic')) run.italic = true;
    if (marks.has('underline')) run.underline = true;
    if (marks.has('strike')) run.strike = true;
    if (pendingBreak) run.breakBefore = true;
    pendingBreak = false;
    runs.push(run);
  }
  return runs;
}

export function plainText(runs: readonly TextRun[]): string {
  return runs.map((r) => (r.breakBefore ? `\n${r.text}` : r.text)).join('');
}

/** All text under a node, blocks separated by newlines. */
export function nodeText(node: PmNode | null | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const inline = (node.content ?? []).every((c) => c.type === 'text' || c.type === 'hardBreak');
  return (node.content ?? []).map(nodeText).join(inline ? '' : '\n');
}

export interface BuildOrderOptions {
  cards: readonly CardData[];
  formats?: readonly LevelFormat[];
  timeZone?: string;
  /** Display label for a Card type in lists (pack terms). */
  typeLabel?: (cardType: string) => string;
  /** Pack lists for fields that store pack ids, such as risk levels. */
  lists?: PackLists;
}

export function buildOrderModel(doc: PmNode | null | undefined, options: BuildOrderOptions): OrderModel {
  const cardsById = new Map(options.cards.map((c) => [c.id, c]));
  const formats = options.formats && options.formats.length > 0 ? options.formats : DEFAULT_LEVEL_FORMATS;
  const timeZone = options.timeZone ?? 'UTC';
  const typeLabel = options.typeLabel ?? ((t: string) => (isCardType(t) ? CARD_TYPE_DEFS[t].plural : t));
  const top = doc?.content ?? [];

  const headingLevels = top.filter((n) => n.type === 'orderHeading').map((n) => Number(n.attrs?.level ?? 1));
  const numbers = numberParagraphs(headingLevels, formats);
  let headingIndex = 0;
  const markingIds: (string | null)[] = [];

  const convert = (node: PmNode): OrderBlock | null => {
    switch (node.type) {
      case 'orderHeading': {
        const n = numbers[headingIndex++] ?? { label: '', underline: false };
        const marking = (node.attrs?.marking as string | null | undefined) ?? null;
        markingIds.push(marking);
        return {
          kind: 'heading',
          level: Number(node.attrs?.level ?? 1),
          number: n.label,
          underline: n.underline,
          runs: runsOf(node.content),
          marking,
          sectionKey: (node.attrs?.sectionKey as string | null | undefined) ?? null,
        };
      }
      case 'paragraph':
        return { kind: 'paragraph', runs: runsOf(node.content) };
      case 'bulletList':
      case 'orderedList':
        return {
          kind: 'list',
          ordered: node.type === 'orderedList',
          items: (node.content ?? []).map((item) =>
            (item.content ?? []).map(convert).filter((b): b is OrderBlock => b !== null),
          ),
        };
      case 'cardEmbed': {
        const cardId = String(node.attrs?.cardId ?? '');
        const card = cardsById.get(cardId) ?? null;
        if (card) markingIds.push(card.marking);
        return { kind: 'card', cardId, card, lines: card ? cardLines(card, cardsById, timeZone, options.lists) : null };
      }
      case 'cardList': {
        const filter: CardListFilter = {
          cardType: String(node.attrs?.cardType ?? ''),
          filterField: (node.attrs?.filterField as string | null | undefined) ?? null,
          filterValue: (node.attrs?.filterValue as string | null | undefined) ?? null,
        };
        const cards = sortCardsForList(options.cards.filter((c) => cardMatchesList(c, filter)));
        for (const c of cards) markingIds.push(c.marking);
        return {
          kind: 'cardList',
          cardType: filter.cardType,
          label: typeLabel(filter.cardType),
          cards: cards.map((card) => ({ card, lines: cardLines(card, cardsById, timeZone, options.lists) })),
        };
      }
      default:
        return null;
    }
  };

  const blocks = top.map(convert).filter((b): b is OrderBlock => b !== null);
  return { blocks, markingIds };
}

/** Section labels ("3.a. Concept of operations") for each top-level node index, for usage panels. */
export function sectionLabels(doc: PmNode | null | undefined, formats?: readonly LevelFormat[]): string[] {
  const top = doc?.content ?? [];
  const f = formats && formats.length > 0 ? formats : DEFAULT_LEVEL_FORMATS;
  const levels = top.filter((n) => n.type === 'orderHeading').map((n) => Number(n.attrs?.level ?? 1));
  const numbers = numberParagraphs(levels, f);
  const labels: string[] = [];
  const stack: string[] = [];
  let i = 0;
  let current = '';
  for (const node of top) {
    if (node.type === 'orderHeading') {
      const level = Number(node.attrs?.level ?? 1);
      stack.length = level - 1;
      stack[level - 1] = numbers[i++]?.label ?? '';
      current = `${stack.filter(Boolean).join('')} ${plainText(runsOf(node.content))}`.trim();
    }
    labels.push(current);
  }
  return labels;
}
