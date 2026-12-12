import { describe, expect, it } from 'vitest';
import type { PmNode } from './orderModel';
import type { CardData, LinkData } from './planDoc';
import { findCardUsages, type UsageSource } from './usage';

function card(partial: Partial<CardData> & Pick<CardData, 'id' | 'type' | 'title'>): CardData {
  return {
    marking: null,
    releasability: [],
    ownerSection: null,
    assignee: null,
    fields: {},
    createdBy: null,
    createdAt: null,
    updatedBy: null,
    updatedAt: null,
    ...partial,
  };
}

const heading = (level: number, text: string): PmNode => ({
  type: 'orderHeading',
  attrs: { level },
  content: [{ type: 'text', text }],
});

const unit = card({ id: 'u1', type: 'Unit', title: 'A Co' });
const task = card({ id: 't1', type: 'Task', title: 'Seize OBJ IRON', fields: { kind: 'specified', who: 'u1' } });
const other = card({ id: 't2', type: 'Task', title: 'Screen', fields: { kind: 'implied' } });
const dp = card({ id: 'd1', type: 'DecisionPoint', title: 'DP 1', fields: { ccirs: ['c1'] } });
const ccir = card({ id: 'c1', type: 'CCIR', title: 'PIR 1' });

const opord = {
  id: 'doc1',
  title: 'Operation order',
  content: {
    type: 'doc',
    content: [
      heading(1, 'Situation'),
      heading(1, 'Mission'),
      { type: 'cardEmbed', attrs: { cardId: 't1' } },
      heading(1, 'Execution'),
      heading(2, 'Tasks to subordinate units'),
      {
        type: 'bulletList',
        content: [{ type: 'listItem', content: [{ type: 'cardEmbed', attrs: { cardId: 't1' } }] }],
      },
      heading(2, 'Specified tasks'),
      { type: 'cardList', attrs: { cardType: 'Task', filterField: 'kind', filterValue: 'specified' } },
    ],
  } satisfies PmNode,
};
const annex = {
  id: 'doc2',
  title: 'Annex C',
  content: {
    type: 'doc',
    content: [heading(1, 'All tasks'), { type: 'cardList', attrs: { cardType: 'Task' } }],
  } satisfies PmNode,
};
const links: LinkData[] = [
  { id: 'k1', type: 'supports', from: 't2', to: 't1' },
  { id: 'k2', type: 'answers', from: 't1', to: 'gone' },
];
const source: UsageSource = { cards: [unit, task, other, dp, ccir], links, documents: [opord, annex] };

describe('findCardUsages', () => {
  it('finds embeds and matching Card lists with their section labels', () => {
    const usages = findCardUsages(task, source).filter((u) => u.kind === 'embed' || u.kind === 'list');
    expect(usages).toEqual([
      { kind: 'embed', documentId: 'doc1', documentTitle: 'Operation order', section: '2. Mission' },
      {
        kind: 'embed',
        documentId: 'doc1',
        documentTitle: 'Operation order',
        section: '3.a. Tasks to subordinate units',
      },
      { kind: 'list', documentId: 'doc1', documentTitle: 'Operation order', section: '3.b. Specified tasks' },
      { kind: 'list', documentId: 'doc2', documentTitle: 'Annex C', section: '1. All tasks' },
    ]);
  });

  it('leaves out Card lists whose filter does not match', () => {
    const usages = findCardUsages(other, source);
    expect(usages.filter((u) => u.kind === 'list').map((u) => (u.kind === 'list' ? u.documentId : ''))).toEqual([
      'doc2',
    ]);
  });

  it('finds references from other Cards, single and multiple', () => {
    expect(findCardUsages(unit, source)).toEqual([
      { kind: 'field', cardId: 't1', cardTitle: 'Seize OBJ IRON', field: 'Who' },
    ]);
    expect(findCardUsages(ccir, source).filter((u) => u.kind === 'field')).toHaveLength(1);
  });

  it('finds links in both directions and names missing Cards', () => {
    const usages = findCardUsages(task, source).filter((u) => u.kind === 'link');
    expect(usages).toEqual([
      { kind: 'link', cardId: 't2', cardTitle: 'Screen', linkType: 'supports', direction: 'to' },
      { kind: 'link', cardId: 'gone', cardTitle: '(missing Card)', linkType: 'answers', direction: 'from' },
    ]);
  });

  it('applies pack numbering formats to section labels', () => {
    const usages = findCardUsages(task, { ...source, documents: [opord] }, [
      { style: 'upper-roman', pattern: '{n}.' },
      { style: 'upper-alpha', pattern: '{n}.' },
    ]);
    expect(usages[0]).toMatchObject({ kind: 'embed', section: 'II. Mission' });
  });

  it('returns nothing for an unused Card', () => {
    const lonely = card({ id: 'n1', type: 'Note', title: 'Lonely' });
    expect(findCardUsages(lonely, { ...source, cards: [...source.cards, lonely] })).toEqual([]);
  });
});
