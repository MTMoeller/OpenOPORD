/**
 * Where a Card is used: embedded in documents, included by filtered Card lists, referenced by other Cards' fields
 * and linked. Feeds the Card panel ("used in") and, in phase 4, impact alerts.
 */
import { CARD_TYPE_DEFS, isCardType } from './cards';
import type { LevelFormat } from './numbering';
import { cardMatchesList, type PmNode, sectionLabels } from './orderModel';
import type { CardData, LinkData } from './planDoc';

export type CardUsage =
  | { kind: 'embed'; documentId: string; documentTitle: string; section: string }
  | { kind: 'list'; documentId: string; documentTitle: string; section: string }
  | { kind: 'field'; cardId: string; cardTitle: string; field: string }
  | { kind: 'link'; cardId: string; cardTitle: string; linkType: string; direction: 'from' | 'to' };

export interface UsageSource {
  cards: readonly CardData[];
  links: readonly LinkData[];
  documents: readonly { id: string; title: string; content: unknown }[];
}

function walk(node: PmNode, visit: (n: PmNode) => void): void {
  visit(node);
  for (const child of node.content ?? []) walk(child, visit);
}

export function findCardUsages(target: CardData, source: UsageSource, formats?: readonly LevelFormat[]): CardUsage[] {
  const usages: CardUsage[] = [];
  const byId = new Map(source.cards.map((c) => [c.id, c]));

  for (const document of source.documents) {
    const root = document.content as PmNode | null;
    const top = root?.content ?? [];
    const labels = sectionLabels(root, formats);
    top.forEach((node, index) => {
      walk(node, (n) => {
        const section = labels[index] ?? '';
        if (n.type === 'cardEmbed' && n.attrs?.cardId === target.id) {
          usages.push({ kind: 'embed', documentId: document.id, documentTitle: document.title, section });
        }
        if (
          n.type === 'cardList' &&
          cardMatchesList(target, {
            cardType: String(n.attrs?.cardType ?? ''),
            filterField: (n.attrs?.filterField as string | null | undefined) ?? null,
            filterValue: (n.attrs?.filterValue as string | null | undefined) ?? null,
          })
        ) {
          usages.push({ kind: 'list', documentId: document.id, documentTitle: document.title, section });
        }
      });
    });
  }

  for (const card of source.cards) {
    if (card.id === target.id || !isCardType(card.type)) continue;
    for (const field of CARD_TYPE_DEFS[card.type].fields) {
      const value = card.fields[field.key];
      const refs = field.kind === 'cardRef' ? [value] : field.kind === 'cardRefs' && Array.isArray(value) ? value : [];
      if (refs.includes(target.id)) {
        usages.push({ kind: 'field', cardId: card.id, cardTitle: card.title, field: field.label });
      }
    }
  }

  for (const link of source.links) {
    if (link.from === target.id || link.to === target.id) {
      const otherId = link.from === target.id ? link.to : link.from;
      usages.push({
        kind: 'link',
        cardId: otherId,
        cardTitle: byId.get(otherId)?.title ?? '(missing Card)',
        linkType: link.type,
        direction: link.from === target.id ? 'from' : 'to',
      });
    }
  }
  return usages;
}
