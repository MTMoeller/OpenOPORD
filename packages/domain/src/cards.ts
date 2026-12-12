/**
 * Card types (SPEC section 4, ADR-0002). Each type has a field list that drives validation and the schema-driven
 * Card editor. Doctrine-specific labels can be overridden by the pack's `terms`.
 */
import { checkMgrs, formatMgrs } from './grid';

export const CARD_TYPES = [
  'Task',
  'Unit',
  'TimeEvent',
  'Phase',
  'Location',
  'Fact',
  'Assumption',
  'Constraint',
  'Limitation',
  'Question',
  'CCIR',
  'DecisionPoint',
  'Hazard',
  'Resource',
  'Comms',
  'Guidance',
  'COA',
  'EvaluationCriterion',
  'WargameTurn',
  'Report',
  'Lesson',
  'Note',
  'Attachment',
] as const;
export type CardType = (typeof CARD_TYPES)[number];

export function isCardType(value: string): value is CardType {
  return (CARD_TYPES as readonly string[]).includes(value);
}

export type FieldKind =
  | 'text'
  | 'longtext'
  | 'select'
  | 'datetime'
  | 'grid'
  | 'gridList'
  | 'cardRef'
  | 'cardRefs'
  | 'member'
  | 'number';

export interface FieldOption {
  value: string;
  label: string;
}

/**
 * Lists in the doctrine pack that a text field can take its values from. The pack holds the wording; the Card stores
 * the list item's id, and screens and exports show the pack's label.
 */
export type PackListKey = 'risk.probability' | 'risk.severity' | 'risk.levels';
export type PackLists = Partial<Record<PackListKey, readonly FieldOption[]>>;

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  options?: readonly FieldOption[];
  /** For `text` fields: offer and show the items of this pack list. Any text stays valid (packs differ). */
  packList?: PackListKey;
  refTypes?: readonly CardType[];
  help?: string;
}

export interface CardTypeDef {
  type: CardType;
  label: string;
  plural: string;
  /** Phase in which the type gets its own views; the generic editor supports all types from phase 1. */
  phase: number;
  /** Shown in Card lists and pickers next to the title. */
  summaryField?: string;
  fields: readonly FieldDef[];
}

const opts = (...values: [string, string][]): FieldOption[] => values.map(([value, label]) => ({ value, label }));

export const TASK_KINDS = opts(['specified', 'Specified'], ['implied', 'Implied'], ['essential', 'Essential']);
export const TASK_STATUSES = opts(
  ['not-started', 'Not started'],
  ['in-progress', 'In progress'],
  ['done', 'Done'],
  ['blocked', 'Blocked'],
);
const OPEN_CLOSED = opts(['open', 'Open'], ['answered', 'Answered'], ['closed', 'Closed']);
const ASSUMPTION_STATUS = opts(['valid', 'Still valid'], ['invalidated', 'Invalidated'], ['confirmed', 'Confirmed']);
export const LOCATION_KINDS = opts(
  ['objective', 'Objective'],
  ['boundary', 'Boundary'],
  ['phase-line', 'Phase line'],
  ['route', 'Route'],
  ['assembly-area', 'Assembly area'],
  ['checkpoint', 'Checkpoint'],
  ['other', 'Other'],
);

export const CARD_TYPE_DEFS: Record<CardType, CardTypeDef> = {
  Task: {
    type: 'Task',
    label: 'Task',
    plural: 'Tasks',
    phase: 1,
    summaryField: 'what',
    fields: [
      { key: 'kind', label: 'Kind', kind: 'select', options: TASK_KINDS },
      { key: 'who', label: 'Who', kind: 'cardRef', refTypes: ['Unit'] },
      { key: 'what', label: 'What', kind: 'longtext' },
      { key: 'when', label: 'When', kind: 'datetime' },
      { key: 'where', label: 'Where', kind: 'cardRef', refTypes: ['Location'] },
      { key: 'why', label: 'Why (purpose)', kind: 'longtext' },
      { key: 'phase', label: 'Phase', kind: 'cardRef', refTypes: ['Phase'] },
      { key: 'status', label: 'Status', kind: 'select', options: TASK_STATUSES },
    ],
  },
  Unit: {
    type: 'Unit',
    label: 'Unit',
    plural: 'Units',
    phase: 1,
    summaryField: 'commandRelationship',
    fields: [
      { key: 'echelon', label: 'Echelon', kind: 'text' },
      { key: 'parent', label: 'Parent unit', kind: 'cardRef', refTypes: ['Unit'] },
      { key: 'commandRelationship', label: 'Command relationship', kind: 'text' },
      { key: 'callSign', label: 'Call sign', kind: 'text' },
    ],
  },
  TimeEvent: {
    type: 'TimeEvent',
    label: 'Time event',
    plural: 'Time events',
    phase: 1,
    fields: [
      { key: 'start', label: 'Start', kind: 'datetime' },
      { key: 'end', label: 'End', kind: 'datetime' },
      { key: 'owner', label: 'Owner', kind: 'cardRef', refTypes: ['Unit'] },
      { key: 'phase', label: 'Phase', kind: 'cardRef', refTypes: ['Phase'] },
    ],
  },
  Phase: {
    type: 'Phase',
    label: 'Phase',
    plural: 'Phases',
    phase: 1,
    summaryField: 'purpose',
    fields: [
      { key: 'startCondition', label: 'Start condition', kind: 'longtext' },
      { key: 'endCondition', label: 'End condition', kind: 'longtext' },
      { key: 'purpose', label: 'Purpose', kind: 'longtext' },
    ],
  },
  Location: {
    type: 'Location',
    label: 'Location',
    plural: 'Locations',
    phase: 1,
    summaryField: 'grid',
    fields: [
      { key: 'kind', label: 'Kind', kind: 'select', options: LOCATION_KINDS },
      {
        key: 'grid',
        label: 'Grid (MGRS)',
        kind: 'grid',
        help: 'For a point, or the reference point of a line or area.',
      },
      { key: 'points', label: 'Line or area grids', kind: 'gridList', help: 'One MGRS grid per line, in order.' },
      { key: 'description', label: 'Description', kind: 'longtext' },
    ],
  },
  Fact: {
    type: 'Fact',
    label: 'Fact',
    plural: 'Facts',
    phase: 1,
    summaryField: 'statement',
    fields: [
      { key: 'statement', label: 'Statement', kind: 'longtext' },
      { key: 'source', label: 'Source', kind: 'text' },
    ],
  },
  Assumption: {
    type: 'Assumption',
    label: 'Assumption',
    plural: 'Assumptions',
    phase: 1,
    summaryField: 'statement',
    fields: [
      { key: 'statement', label: 'Statement', kind: 'longtext' },
      { key: 'invalidatedBy', label: 'What would invalidate it', kind: 'longtext' },
      { key: 'status', label: 'Status', kind: 'select', options: ASSUMPTION_STATUS },
    ],
  },
  Constraint: {
    type: 'Constraint',
    label: 'Constraint',
    plural: 'Constraints',
    phase: 1,
    summaryField: 'statement',
    fields: [
      { key: 'statement', label: 'Statement', kind: 'longtext' },
      { key: 'source', label: 'Source', kind: 'text' },
    ],
  },
  Limitation: {
    type: 'Limitation',
    label: 'Limitation',
    plural: 'Limitations',
    phase: 1,
    summaryField: 'statement',
    fields: [
      { key: 'statement', label: 'Statement', kind: 'longtext' },
      { key: 'source', label: 'Source', kind: 'text' },
    ],
  },
  Question: {
    type: 'Question',
    label: 'Question',
    plural: 'Questions',
    phase: 1,
    summaryField: 'status',
    fields: [
      { key: 'question', label: 'Question', kind: 'longtext' },
      { key: 'askedOf', label: 'Asked of', kind: 'text' },
      { key: 'answer', label: 'Answer', kind: 'longtext' },
      { key: 'status', label: 'Status', kind: 'select', options: OPEN_CLOSED },
    ],
  },
  CCIR: {
    type: 'CCIR',
    label: 'CCIR',
    plural: 'CCIRs',
    phase: 1,
    summaryField: 'category',
    fields: [
      { key: 'requirement', label: 'Requirement', kind: 'longtext' },
      {
        key: 'category',
        label: 'Category',
        kind: 'text',
        help: 'As the doctrine pack defines, for example PIR or FFIR.',
      },
      { key: 'decisions', label: 'Decisions supported', kind: 'cardRefs', refTypes: ['DecisionPoint'] },
    ],
  },
  DecisionPoint: {
    type: 'DecisionPoint',
    label: 'Decision point',
    plural: 'Decision points',
    phase: 1,
    summaryField: 'decision',
    fields: [
      { key: 'trigger', label: 'Trigger', kind: 'longtext' },
      { key: 'decision', label: 'Decision', kind: 'longtext' },
      { key: 'owner', label: 'Decision maker', kind: 'text' },
      { key: 'ccirs', label: 'Linked CCIRs', kind: 'cardRefs', refTypes: ['CCIR'] },
      { key: 'branches', label: 'Branches', kind: 'longtext' },
    ],
  },
  Hazard: {
    type: 'Hazard',
    label: 'Hazard',
    plural: 'Hazards',
    phase: 2,
    summaryField: 'initialRisk',
    fields: [
      { key: 'hazard', label: 'Hazard', kind: 'longtext' },
      { key: 'cause', label: 'Cause', kind: 'longtext' },
      // Probability, severity and risk levels come from the plan's doctrine pack risk matrix. Phase 2 adds the risk
      // worksheet that computes the levels.
      { key: 'probability', label: 'Probability', kind: 'text', packList: 'risk.probability' },
      { key: 'severity', label: 'Severity', kind: 'text', packList: 'risk.severity' },
      { key: 'initialRisk', label: 'Initial risk', kind: 'text', packList: 'risk.levels' },
      { key: 'controls', label: 'Controls', kind: 'longtext' },
      { key: 'residualRisk', label: 'Residual risk', kind: 'text', packList: 'risk.levels' },
      { key: 'owner', label: 'Owner', kind: 'text' },
    ],
  },
  Resource: {
    type: 'Resource',
    label: 'Resource',
    plural: 'Resources',
    phase: 2,
    summaryField: 'quantity',
    fields: [
      { key: 'category', label: 'Category', kind: 'text' },
      { key: 'quantity', label: 'Quantity', kind: 'number' },
      { key: 'unitOfIssue', label: 'Unit of issue', kind: 'text' },
      { key: 'consumptionRate', label: 'Consumption rate', kind: 'text' },
      { key: 'owner', label: 'Owner', kind: 'cardRef', refTypes: ['Unit'] },
    ],
  },
  Comms: {
    type: 'Comms',
    label: 'Comms',
    plural: 'Comms',
    phase: 1,
    summaryField: 'callSign',
    fields: [
      { key: 'callSign', label: 'Call sign', kind: 'text' },
      { key: 'net', label: 'Net or channel', kind: 'text' },
      { key: 'signal', label: 'Signal', kind: 'text' },
      { key: 'codeWord', label: 'Code word', kind: 'text' },
    ],
  },
  Guidance: {
    type: 'Guidance',
    label: 'Guidance',
    plural: 'Guidance',
    phase: 1,
    summaryField: 'source',
    fields: [
      { key: 'statement', label: 'Statement', kind: 'longtext' },
      { key: 'source', label: 'Source', kind: 'text' },
      { key: 'date', label: 'Date', kind: 'datetime' },
    ],
  },
  COA: {
    type: 'COA',
    label: 'COA',
    plural: 'COAs',
    phase: 3,
    fields: [{ key: 'concept', label: 'Concept', kind: 'longtext' }],
  },
  EvaluationCriterion: {
    type: 'EvaluationCriterion',
    label: 'Evaluation criterion',
    plural: 'Evaluation criteria',
    phase: 3,
    summaryField: 'weight',
    fields: [
      { key: 'definition', label: 'Definition', kind: 'longtext' },
      { key: 'weight', label: 'Weight', kind: 'number' },
    ],
  },
  WargameTurn: {
    type: 'WargameTurn',
    label: 'Wargame turn',
    plural: 'Wargame turns',
    phase: 3,
    fields: [
      { key: 'action', label: 'Action', kind: 'longtext' },
      { key: 'reaction', label: 'Reaction', kind: 'longtext' },
      { key: 'counteraction', label: 'Counteraction', kind: 'longtext' },
      { key: 'result', label: 'Result', kind: 'longtext' },
    ],
  },
  Report: {
    type: 'Report',
    label: 'Report',
    plural: 'Reports',
    phase: 5,
    fields: [
      { key: 'source', label: 'Source', kind: 'text' },
      { key: 'time', label: 'Time', kind: 'datetime' },
      { key: 'body', label: 'Report', kind: 'longtext' },
      { key: 'affects', label: 'Affects', kind: 'cardRefs' },
    ],
  },
  Lesson: {
    type: 'Lesson',
    label: 'Lesson',
    plural: 'Lessons',
    phase: 5,
    fields: [
      { key: 'observation', label: 'Observation', kind: 'longtext' },
      { key: 'tags', label: 'Tags', kind: 'text' },
    ],
  },
  Note: {
    type: 'Note',
    label: 'Note',
    plural: 'Notes',
    phase: 1,
    fields: [{ key: 'body', label: 'Note', kind: 'longtext' }],
  },
  Attachment: {
    type: 'Attachment',
    label: 'Attachment',
    plural: 'Attachments',
    phase: 2,
    fields: [{ key: 'description', label: 'Description', kind: 'longtext' }],
  },
};

/** Types with full editing and list views in phase 1. */
export const PHASE1_CARD_TYPES: CardType[] = CARD_TYPES.filter((t) => CARD_TYPE_DEFS[t].phase <= 1);

export interface FieldError {
  key: string;
  message: string;
}

/**
 * Validates one field value. Empty values are always allowed (a Card can be filled in over time); unknown keys are
 * rejected so clients cannot smuggle data into Cards.
 */
export function validateField(type: CardType, key: string, value: unknown): string | null {
  const def = CARD_TYPE_DEFS[type].fields.find((f) => f.key === key);
  if (!def) return `Unknown field "${key}" for ${CARD_TYPE_DEFS[type].label}.`;
  if (value === null || value === undefined || value === '') return null;
  switch (def.kind) {
    case 'text':
    case 'longtext':
    case 'member':
    case 'cardRef':
      return typeof value === 'string' ? null : `${def.label} must be text.`;
    case 'cardRefs':
      return Array.isArray(value) && value.every((v) => typeof v === 'string') ? null : `${def.label} must be a list.`;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : `${def.label} must be a number.`;
    case 'select':
      return typeof value === 'string' && (def.options ?? []).some((o) => o.value === value)
        ? null
        : `${def.label} must be one of ${(def.options ?? []).map((o) => o.label).join(', ')}.`;
    case 'datetime':
      return typeof value === 'string' && !Number.isNaN(Date.parse(value))
        ? null
        : `${def.label} must be a date and time.`;
    case 'grid': {
      if (typeof value !== 'string') return `${def.label} must be text.`;
      const check = checkMgrs(value);
      return check.ok ? null : check.error;
    }
    case 'gridList': {
      if (!Array.isArray(value)) return `${def.label} must be a list of grids.`;
      for (const v of value) {
        if (typeof v !== 'string') return `${def.label} must be a list of grids.`;
        const check = checkMgrs(v);
        if (!check.ok) return `${v}: ${check.error}`;
      }
      return null;
    }
  }
}

export function validateFields(type: CardType, fields: Record<string, unknown>): FieldError[] {
  const errors: FieldError[] = [];
  for (const [key, value] of Object.entries(fields)) {
    const message = validateField(type, key, value);
    if (message) errors.push({ key, message });
  }
  return errors;
}

/**
 * Display text for a field value: select values and pack-list ids show their labels and grids are spaced; other
 * values show as stored. Card references and times need plan context and are formatted by the order model instead.
 */
export function fieldValueLabel(def: FieldDef, value: unknown, lists: PackLists = {}): string {
  if (value === null || value === undefined || value === '') return '';
  if (def.kind === 'grid' && typeof value === 'string') return formatMgrs(value);
  if (def.kind === 'gridList' && Array.isArray(value)) return value.map((g) => formatMgrs(String(g))).join(', ');
  if (typeof value === 'string') {
    const options = def.kind === 'select' ? def.options : def.packList ? lists[def.packList] : undefined;
    const option = options?.find((o) => o.value === value);
    if (option) return option.label;
  }
  return Array.isArray(value) ? value.map(String).join(', ') : String(value);
}

type CardFields = { type: string; fields: Record<string, unknown> };

/** Display text for one field of a Card, or '' when the field is empty or unknown. */
export function cardFieldLabel(card: CardFields, key: string, lists: PackLists = {}): string {
  if (!isCardType(card.type)) return '';
  const def = CARD_TYPE_DEFS[card.type].fields.find((f) => f.key === key);
  return def ? fieldValueLabel(def, card.fields[key], lists) : '';
}

/** One-line summary of a Card for lists, embeds and pickers. */
export function cardSummary(card: CardFields, lists: PackLists = {}): string {
  if (!isCardType(card.type)) return '';
  const key = CARD_TYPE_DEFS[card.type].summaryField;
  return key ? cardFieldLabel(card, key, lists) : '';
}
