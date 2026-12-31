import { describe, expect, it } from 'vitest';
import type { PackLists } from './cards';
import { DEFAULT_MARKING_SETTINGS, highestMarking } from './markings';
import {
  buildOrderModel,
  cardLines,
  cardMatchesList,
  nodeText,
  type PmNode,
  plainText,
  runsOf,
  sectionLabels,
  sortCardsForList,
} from './orderModel';
import type { CardData } from './planDoc';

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

const heading = (level: number, text: string, attrs: Record<string, unknown> = {}): PmNode => ({
  type: 'orderHeading',
  attrs: { level, ...attrs },
  content: [{ type: 'text', text }],
});
const paragraph = (text: string): PmNode => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...content: PmNode[]): PmNode => ({ type: 'doc', content });

const unit = card({ id: 'u1', type: 'Unit', title: 'A Co, 1-12 IN' });
const objective = card({ id: 'l1', type: 'Location', title: 'OBJ IRON', fields: { grid: '33uxp0500444996' } });
const seize = card({
  id: 't1',
  type: 'Task',
  title: 'Seize OBJ IRON',
  marking: 'CUI',
  fields: {
    kind: 'specified',
    who: 'u1',
    what: 'Seize OBJ IRON',
    when: '2026-12-11T09:40:00.000Z',
    where: 'l1',
    status: 'in-progress',
  },
});
const screen = card({
  id: 't2',
  type: 'Task',
  title: 'Screen the northern flank',
  fields: { kind: 'implied', when: '2026-12-11T06:00:00.000Z', status: 'not-started' },
});
const rollover = card({
  id: 'h1',
  type: 'Hazard',
  title: '',
  fields: { initialRisk: 'h', residualRisk: 'm', probability: 'occasional' },
});
const cards = [unit, objective, seize, screen, rollover];
const byId = new Map(cards.map((c) => [c.id, c]));

describe('paragraph numbering in the order model', () => {
  it('numbers headings with the default formats and restarts sub-levels', () => {
    const model = buildOrderModel(
      doc(
        heading(1, 'Situation'),
        heading(2, 'Area of interest'),
        heading(2, 'Enemy forces'),
        heading(1, 'Mission'),
        heading(1, 'Execution'),
        heading(2, 'Concept of operations'),
        heading(3, 'Maneuver'),
        heading(4, 'Phase I'),
      ),
      { cards },
    );
    const numbers = model.blocks.map((b) => (b.kind === 'heading' ? b.number : ''));
    expect(numbers).toEqual(['1.', 'a.', 'b.', '2.', '3.', 'a.', '(1)', '(a)']);
  });

  it('applies the pack formats, including underlining', () => {
    const model = buildOrderModel(doc(heading(1, 'Situation'), heading(2, 'Terrain')), {
      cards,
      formats: [
        { style: 'upper-roman', pattern: '{n}.', underline: true },
        { style: 'upper-alpha', pattern: '{n})' },
      ],
    });
    expect(model.blocks).toMatchObject([
      { kind: 'heading', number: 'I.', underline: true },
      { kind: 'heading', number: 'A)', underline: false },
    ]);
  });

  it('keeps heading text runs, section keys and portion markings', () => {
    const model = buildOrderModel(
      doc({
        type: 'orderHeading',
        attrs: { level: 1, marking: 'CUI', sectionKey: 'mission' },
        content: [
          { type: 'text', text: 'Mission ', marks: [{ type: 'bold' }] },
          { type: 'text', text: 'statement', marks: [{ type: 'italic' }, { type: 'underline' }] },
        ],
      }),
      { cards },
    );
    expect(model.blocks[0]).toEqual({
      kind: 'heading',
      level: 1,
      number: '1.',
      underline: false,
      runs: [
        { text: 'Mission ', bold: true },
        { text: 'statement', italic: true, underline: true },
      ],
      marking: 'CUI',
      releasability: [],
      sectionKey: 'mission',
    });
    expect(model.markingIds).toEqual(['CUI']);
  });

  it('keeps each paragraph’s releasability and releases the document only as far as every portion allows', () => {
    const released = { ...seize, releasability: ['COALITION'] };
    const model = buildOrderModel(
      doc(
        heading(1, 'Situation', { marking: 'CUI', releasability: 'COALITION,NATO' }),
        paragraph('Text under the heading belongs to its portion.'),
        heading(1, 'Mission', { marking: 'CUI', releasability: 'COALITION' }),
        { type: 'cardEmbed', attrs: { cardId: 't1' } },
      ),
      { cards: [unit, objective, released] },
    );
    const first = model.blocks[0];
    expect(first?.kind === 'heading' && first.releasability).toEqual(['COALITION', 'NATO']);
    const embedded = model.blocks[3];
    expect(embedded?.kind === 'card' && embedded.lines?.releasability).toEqual(['COALITION']);
    // The Task names the Unit and the Location, which are not released: their titles are in the product too.
    expect(model.releasableTo).toEqual([]);

    const all = [
      { ...unit, releasability: ['COALITION'] },
      { ...objective, releasability: ['COALITION', 'NATO'] },
      released,
    ];
    expect(
      buildOrderModel(
        doc(
          heading(1, 'Situation', { releasability: 'COALITION,NATO' }),
          heading(1, 'Mission', { releasability: 'COALITION' }),
          { type: 'cardEmbed', attrs: { cardId: 't1' } },
        ),
        { cards: all },
      ).releasableTo,
    ).toEqual(['COALITION']);
    // One paragraph that is not released keeps the whole document from its groups.
    expect(
      buildOrderModel(doc(heading(1, 'Situation', { releasability: 'COALITION' }), heading(1, 'Mission')), {
        cards: all,
      }).releasableTo,
    ).toEqual([]);
  });
});

describe('Cards in the order model', () => {
  it('resolves an embedded Card from the plan, never from a copy in the document', () => {
    const model = buildOrderModel(doc({ type: 'cardEmbed', attrs: { cardId: 't1' } }), {
      cards,
      timeZone: 'Europe/Berlin',
    });
    const block = model.blocks[0];
    expect(block?.kind).toBe('card');
    if (block?.kind !== 'card') return;
    expect(block.card).toBe(seize);
    expect(block.lines?.title).toBe('Seize OBJ IRON');
    expect(block.lines?.details).toEqual([
      { label: 'Kind', value: 'Specified' },
      { label: 'Who', value: 'A Co, 1-12 IN' },
      { label: 'What', value: 'Seize OBJ IRON' },
      { label: 'When', value: '111040A DEC 26' },
      { label: 'Where', value: 'OBJ IRON' },
      { label: 'Status', value: 'In progress' },
    ]);
    expect(model.markingIds).toEqual(['CUI']);
  });

  it('counts the markings of Cards that an embedded or listed Card names by reference', () => {
    const withHigher = {
      ...DEFAULT_MARKING_SETTINGS,
      markings: [
        ...DEFAULT_MARKING_SETTINGS.markings,
        { id: 'CUI', label: 'CUI', abbrev: 'CUI', rank: 1, bannerColor: '#502B85', textColor: '#FFFFFF' },
      ],
    };
    // The Task's "Who" line prints the Unit's title, so the Unit's marking must reach the banner.
    const markedUnit = { ...unit, marking: 'CUI' };
    const plainTask = { ...seize, marking: 'U' };
    const set = [markedUnit, objective, plainTask, screen, rollover];
    const embed = buildOrderModel(doc({ type: 'cardEmbed', attrs: { cardId: 't1' } }), { cards: set });
    const list = buildOrderModel(
      doc({ type: 'cardList', attrs: { cardType: 'Task', filterField: null, filterValue: null } }),
      { cards: set },
    );
    expect(highestMarking(withHigher, embed.markingIds).id).toBe('CUI');
    expect(highestMarking(withHigher, list.markingIds).id).toBe('CUI');
  });

  it('shows the edited Card everywhere it is embedded', () => {
    const tree = doc({ type: 'cardEmbed', attrs: { cardId: 't1' } }, { type: 'cardEmbed', attrs: { cardId: 't1' } });
    const edited = { ...seize, title: 'Seize and hold OBJ IRON' };
    const model = buildOrderModel(tree, { cards: cards.map((c) => (c.id === 't1' ? edited : c)) });
    const titles = model.blocks.map((b) => (b.kind === 'card' ? b.lines?.title : null));
    expect(titles).toEqual(['Seize and hold OBJ IRON', 'Seize and hold OBJ IRON']);
  });

  it('keeps an embed of a deleted Card as a gap rather than dropping it', () => {
    const model = buildOrderModel(doc({ type: 'cardEmbed', attrs: { cardId: 'gone' } }), { cards });
    expect(model.blocks).toEqual([{ kind: 'card', cardId: 'gone', card: null, lines: null }]);
    expect(model.markingIds).toEqual([]);
  });

  it('lists the matching Cards in time order, with the pack label and their markings', () => {
    const withHigher = {
      ...DEFAULT_MARKING_SETTINGS,
      markings: [
        ...DEFAULT_MARKING_SETTINGS.markings,
        { id: 'CUI', label: 'CUI', abbrev: 'CUI', rank: 1, bannerColor: '#502B85', textColor: '#FFFFFF' },
      ],
    };
    const model = buildOrderModel(
      doc({ type: 'cardList', attrs: { cardType: 'Task', filterField: null, filterValue: null } }),
      { cards, typeLabel: (t) => (t === 'Task' ? 'Tasks to subordinate units' : t) },
    );
    const block = model.blocks[0];
    expect(block?.kind).toBe('cardList');
    if (block?.kind !== 'cardList') return;
    expect(block.label).toBe('Tasks to subordinate units');
    expect(block.cards.map((c) => c.card.id)).toEqual(['t2', 't1']);
    expect(model.markingIds).toEqual([null, 'CUI']);
    expect(highestMarking(withHigher, model.markingIds).id).toBe('CUI');
  });

  it('filters a Card list by a field value', () => {
    const model = buildOrderModel(
      doc({ type: 'cardList', attrs: { cardType: 'Task', filterField: 'kind', filterValue: 'specified' } }),
      { cards },
    );
    const block = model.blocks[0];
    expect(block?.kind === 'cardList' ? block.cards.map((c) => c.card.id) : null).toEqual(['t1']);
  });

  it('shows pack labels for risk fields and falls back to the summary for an untitled Card', () => {
    const lists: PackLists = {
      'risk.levels': [
        { value: 'h', label: 'High' },
        { value: 'm', label: 'Medium' },
      ],
    };
    const lines = cardLines(rollover, byId, 'UTC', lists);
    expect(lines.title).toBe('High');
    expect(lines.details).toEqual([
      { label: 'Probability', value: 'occasional' },
      { label: 'Initial risk', value: 'High' },
      { label: 'Residual risk', value: 'Medium' },
    ]);
    const model = buildOrderModel(doc({ type: 'cardEmbed', attrs: { cardId: 'h1' } }), { cards, lists });
    expect(model.blocks[0]?.kind === 'card' ? model.blocks[0].lines?.details[1] : null).toEqual({
      label: 'Initial risk',
      value: 'High',
    });
  });

  it('formats grids and marks references to missing Cards', () => {
    expect(cardLines(objective, byId).details).toEqual([{ label: 'Grid (MGRS)', value: '33U XP 05004 44996' }]);
    const orphan = card({ id: 't9', type: 'Task', title: 'Orphan', fields: { who: 'nobody' } });
    expect(cardLines(orphan, byId).details).toEqual([{ label: 'Who', value: '(missing Card)' }]);
  });
});

describe('lists, text runs and section labels', () => {
  it('converts nested lists and hard breaks', () => {
    const model = buildOrderModel(
      doc({
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Line one' }, { type: 'hardBreak' }, { type: 'text', text: 'two' }],
              },
              { type: 'orderedList', content: [{ type: 'listItem', content: [paragraph('Nested')] }] },
            ],
          },
        ],
      }),
      { cards },
    );
    expect(model.blocks).toEqual([
      {
        kind: 'list',
        ordered: false,
        items: [
          [
            {
              kind: 'paragraph',
              runs: [{ text: 'Line one' }, { text: 'two', breakBefore: true }],
            },
            { kind: 'list', ordered: true, items: [[{ kind: 'paragraph', runs: [{ text: 'Nested' }] }]] },
          ],
        ],
      },
    ]);
  });

  it('flattens runs and node text', () => {
    const runs = runsOf([
      { type: 'text', text: 'a', marks: [{ type: 'strike' }] },
      { type: 'hardBreak' },
      { type: 'text', text: 'b' },
    ]);
    expect(runs).toEqual([
      { text: 'a', strike: true },
      { text: 'b', breakBefore: true },
    ]);
    expect(plainText(runs)).toBe('a\nb');
    expect(nodeText(doc(paragraph('One'), paragraph('Two')))).toBe('One\nTwo');
    expect(nodeText(null)).toBe('');
  });

  it('labels each top-level node with the section it falls under', () => {
    const tree = doc(
      paragraph('Preamble'),
      heading(1, 'Situation'),
      heading(1, 'Mission'),
      heading(1, 'Execution'),
      heading(2, 'Concept of operations'),
      paragraph('Body'),
      heading(3, 'Maneuver'),
      heading(2, 'Tasks to subordinate units'),
    );
    expect(sectionLabels(tree)).toEqual([
      '',
      '1. Situation',
      '2. Mission',
      '3. Execution',
      '3.a. Concept of operations',
      '3.a. Concept of operations',
      '3.a.(1) Maneuver',
      '3.b. Tasks to subordinate units',
    ]);
  });
});

describe('Card list helpers', () => {
  it('matches by type and optional field filter', () => {
    expect(cardMatchesList(seize, { cardType: 'Task' })).toBe(true);
    expect(cardMatchesList(seize, { cardType: 'Unit' })).toBe(false);
    expect(cardMatchesList(seize, { cardType: 'Task', filterField: 'kind', filterValue: 'implied' })).toBe(false);
    expect(cardMatchesList(seize, { cardType: 'Task', filterField: 'kind', filterValue: '' })).toBe(true);
  });

  it('sorts by time, then title, without changing the input', () => {
    const untimed = card({ id: 'x', type: 'Task', title: 'Alpha' });
    const input = [seize, screen, untimed];
    expect(sortCardsForList(input).map((c) => c.id)).toEqual(['x', 't2', 't1']);
    expect(input.map((c) => c.id)).toEqual(['t1', 't2', 'x']);
  });
});
