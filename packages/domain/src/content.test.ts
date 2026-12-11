import { describe, expect, it } from 'vitest';
import { comparePlanContent, planMarkingIds, releasableCards } from './content';
import type { CardData, PlanContent } from './planDoc';

const card = (over: Partial<CardData> & Pick<CardData, 'id' | 'type' | 'title'>): CardData => ({
  marking: null,
  releasability: [],
  ownerSection: null,
  assignee: null,
  fields: {},
  createdBy: 'u1',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedBy: 'u1',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

const heading = (level: number, text: string, sectionKey: string, marking: string | null = null) => ({
  type: 'orderHeading',
  attrs: { level, sectionKey, marking, prompt: null },
  content: [{ type: 'text', text }],
});
const para = (text: string) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] });

const content = (over: Partial<PlanContent> = {}): PlanContent => ({
  schemaVersion: 1,
  cards: [],
  links: [],
  documents: [],
  process: {},
  threads: [],
  ...over,
});

const docMeta = {
  kind: 'opord',
  templateId: 'opord',
  annexLetter: null,
  parentDocId: null,
  ownerSection: null,
  assignees: [],
  createdBy: 'u1',
  createdAt: '2026-12-01T00:00:00.000Z',
};

describe('planMarkingIds', () => {
  it('collects Card markings and section markings from every document', () => {
    const c = content({
      cards: [card({ id: 'a', type: 'Task', title: 'A', marking: 'CUI' }), card({ id: 'b', type: 'Task', title: 'B' })],
      documents: [
        {
          ...docMeta,
          id: 'd1',
          title: 'OPORD',
          content: { type: 'doc', content: [heading(1, 'Situation', 'situation', 'U'), para('x')] },
        },
      ],
    });
    expect(planMarkingIds(c)).toEqual(['CUI', null, 'U']);
  });
});

describe('releasableCards', () => {
  const unit = card({ id: 'unit', type: 'Unit', title: '1-23 NI', releasability: ['COALITION'] });
  const secretLoc = card({ id: 'loc', type: 'Location', title: 'OBJ BLUE', releasability: [] });
  const task = card({
    id: 'task',
    type: 'Task',
    title: 'Seize OBJ BLUE',
    marking: 'U',
    releasability: ['COALITION'],
    assignee: 'user-7',
    fields: { who: 'unit', where: 'loc', purpose: 'Deny the crossing' },
  });

  it('keeps only Cards releasable to the group', () => {
    const out = releasableCards([unit, secretLoc, task], 'COALITION');
    expect(out.map((c) => c.id)).toEqual(['unit', 'task']);
  });

  it('removes references to Cards the group cannot see, and user ids', () => {
    const out = releasableCards([unit, secretLoc, task], 'COALITION');
    const t = out.find((c) => c.id === 'task');
    expect(t?.fields).toEqual({ who: 'unit', purpose: 'Deny the crossing' });
    expect(t).not.toHaveProperty('assignee');
    expect(t).not.toHaveProperty('createdBy');
    expect(t).not.toHaveProperty('updatedBy');
  });

  it('returns nothing for an empty group', () => {
    expect(releasableCards([unit, task], '')).toEqual([]);
  });
});

describe('comparePlanContent', () => {
  it('reports added, removed and changed Cards with field-level changes', () => {
    const before = content({
      cards: [
        card({ id: 'unit', type: 'Unit', title: '1-23 NI' }),
        card({ id: 'unit2', type: 'Unit', title: '2-23 NI' }),
        card({ id: 'gone', type: 'Assumption', title: 'Bridge intact' }),
        card({ id: 't', type: 'Task', title: 'Seize OBJ BLUE', fields: { who: 'unit', purpose: 'Deny' } }),
      ],
    });
    const after = content({
      cards: [
        card({ id: 'unit', type: 'Unit', title: '1-23 NI' }),
        card({ id: 'unit2', type: 'Unit', title: '2-23 NI' }),
        card({ id: 'new', type: 'Fact', title: 'Enemy company at OBJ BLUE' }),
        card({
          id: 't',
          type: 'Task',
          title: 'Seize OBJ BLUE',
          marking: 'CUI',
          fields: { who: 'unit2', purpose: 'Deny' },
          updatedAt: '2026-12-02T00:00:00.000Z',
        }),
      ],
    });
    const diff = comparePlanContent(before, after);
    expect(diff.cards).toEqual([
      expect.objectContaining({ id: 'new', change: 'added', title: 'Enemy company at OBJ BLUE' }),
      expect.objectContaining({ id: 'gone', change: 'removed', title: 'Bridge intact' }),
      expect.objectContaining({
        id: 't',
        change: 'changed',
        fields: [
          { key: 'marking', label: 'Marking', before: '', after: 'CUI' },
          { key: 'who', label: 'Who', before: '1-23 NI', after: '2-23 NI' },
        ],
      }),
    ]);
  });

  it('ignores Cards that only have new timestamps', () => {
    const a = card({ id: 'x', type: 'Fact', title: 'Same' });
    const b = { ...a, updatedAt: '2027-01-01T00:00:00.000Z', updatedBy: 'u2' };
    expect(comparePlanContent(content({ cards: [a] }), content({ cards: [b] })).cards).toEqual([]);
  });

  it('reports changed sections of a document by section key', () => {
    const before = content({
      documents: [
        {
          ...docMeta,
          id: 'd1',
          title: 'OPORD',
          content: {
            type: 'doc',
            content: [
              heading(1, 'Situation', 'situation'),
              para('Enemy holds the ridge.'),
              heading(1, 'Mission', 'mission'),
              para('Attack at 0600.'),
            ],
          },
        },
      ],
    });
    const after = content({
      documents: [
        {
          ...docMeta,
          id: 'd1',
          title: 'OPORD',
          content: {
            type: 'doc',
            content: [
              heading(1, 'Situation', 'situation'),
              para('Enemy holds the ridge.'),
              heading(1, 'Mission', 'mission'),
              para('Attack at 0630.'),
            ],
          },
        },
        { ...docMeta, id: 'd2', title: 'Annex B', kind: 'annex', content: { type: 'doc', content: [para('New')] } },
      ],
    });
    const diff = comparePlanContent(before, after);
    expect(diff.documents).toEqual([
      {
        id: 'd1',
        title: 'OPORD',
        change: 'changed',
        sections: [{ label: '2. Mission', before: 'Mission\nAttack at 0600.', after: 'Mission\nAttack at 0630.' }],
      },
      { id: 'd2', title: 'Annex B', change: 'added', sections: [] },
    ]);
  });

  it('reports process step status changes', () => {
    const diff = comparePlanContent(
      content({ process: { 'mission-analysis': { status: 'in-progress', owner: null, due: null } } }),
      content({ process: { 'mission-analysis': { status: 'done', owner: null, due: null } } }),
    );
    expect(diff.process).toEqual([{ stepId: 'mission-analysis', before: 'in-progress', after: 'done' }]);
  });

  it('is empty for identical content', () => {
    const c = content({ cards: [card({ id: 'x', type: 'Fact', title: 'Same' })] });
    expect(comparePlanContent(c, structuredClone(c))).toEqual({ cards: [], documents: [], process: [] });
  });
});
