/**
 * Doctrine pack schema (SPEC section 5). A pack is a versioned folder of YAML files. Doctrinal content cites a source
 * or carries a `todo` that starts with "TODO(SME):" naming the publication to check.
 */
import type { PackLists } from '@openopord/domain';
import { z } from 'zod';

const todo = z
  .string()
  .regex(/^TODO\(SME\): /, 'A todo must start with "TODO(SME): " and name what to check.')
  .optional();

const id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lowercase letters, digits and hyphens.');

export const Reference = z.object({
  id,
  title: z.string().min(1),
  date: z.string().optional(),
  url: z.url().optional(),
});

export const PackManifest = z.object({
  id,
  version: z.string().regex(/^\d{4}\.\d+$/, 'Use YEAR.N, for example 2026.1.'),
  name: z.string().min(1),
  description: z.string().min(1),
  kind: z.enum(['doctrinal', 'community', 'non-doctrinal']),
  references: z.array(Reference),
  review: z.object({
    status: z.enum(['unreviewed', 'reviewed']),
    reviewers: z.array(z.string()).default([]),
    date: z.string().optional(),
    notes: z.string().optional(),
  }),
  defaults: z.object({
    symbolStandard: z.enum(['MIL-STD-2525', 'APP-6', 'none']),
    gridSystem: z.enum(['MGRS', 'latlong']),
    timeFormat: z.enum(['DTG', 'ISO']),
  }),
  planningTime: z.object({
    staffFraction: z.number().gt(0).lt(1),
    source: z.string().optional(),
    todo,
  }),
  staffSections: z.array(z.object({ id: z.string().min(1).max(20), label: z.string().min(1) })),
});

export const ProcessStep = z.object({
  id,
  title: z.string().min(1),
  summary: z.string().min(1),
  /** Share of the staff's planning time; null means "split evenly" and needs a todo. */
  share: z.number().gt(0).lt(1).nullable(),
  inputs: z.array(z.string()).default([]),
  outputs: z.array(z.string()).default([]),
  checklist: z.array(z.string()).default([]),
  /** AI tools allowed in this step (phase 4+). */
  aiTools: z.array(z.string()).default([]),
  source: z.string().optional(),
  todo,
});

export const ProcessFile = z.object({
  name: z.string().min(1),
  source: z.string().optional(),
  todo,
  steps: z.array(ProcessStep).min(1),
});

export const CardListSpec = z.object({
  cardType: z.string().min(1),
  filterField: z.string().optional(),
  filterValue: z.string().optional(),
});

export interface ParagraphNode {
  key: string;
  title: string;
  prompt?: string | undefined;
  cardLists?: z.infer<typeof CardListSpec>[] | undefined;
  todo?: string | undefined;
  children?: ParagraphNode[] | undefined;
}

export const ParagraphNodeSchema: z.ZodType<ParagraphNode> = z.lazy(() =>
  z.object({
    key: id,
    title: z.string().min(1),
    prompt: z.string().optional(),
    cardLists: z.array(CardListSpec).optional(),
    todo,
    children: z.array(ParagraphNodeSchema).optional(),
  }),
);

export const LevelFormatSchema = z.object({
  style: z.enum(['decimal', 'lower-alpha', 'upper-alpha', 'lower-roman', 'upper-roman']),
  pattern: z.string().includes('{n}'),
  underline: z.boolean().optional(),
});

export const OrderFormat = z.object({
  id,
  kind: z.enum(['warno', 'opord', 'frago', 'annex', 'other']),
  /** Short name used in order numbers, for example "OPORD". */
  orderType: z.enum(['WARNO', 'OPORD', 'FRAGO', 'ANNEX', 'OTHER']),
  title: z.string().min(1),
  annexLetter: z
    .string()
    .regex(/^[A-Z]$/)
    .optional(),
  ownerSection: z.string().optional(),
  description: z.string().optional(),
  source: z.string().optional(),
  todo,
  paragraphs: z.array(ParagraphNodeSchema).min(1),
});

export const OrdersFile = z.object({
  numbering: z.array(LevelFormatSchema).min(1),
  numberingSource: z.string().optional(),
  numberingTodo: todo,
  formats: z.array(OrderFormat).min(1),
});

export const TermsFile = z.object({
  cardTypes: z.record(z.string(), z.object({ label: z.string(), plural: z.string() })).default({}),
  terms: z.record(z.string(), z.string()).default({}),
});

export const ChecklistsFile = z.object({
  checklists: z.array(
    z.object({
      id,
      title: z.string().min(1),
      source: z.string().optional(),
      todo,
      items: z.array(z.object({ key: z.string().min(1), label: z.string().min(1), prompt: z.string().optional() })),
    }),
  ),
});

export const RiskFile = z.object({
  source: z.string().optional(),
  todo,
  probability: z.array(z.object({ id, label: z.string() })).min(1),
  severity: z.array(z.object({ id, label: z.string() })).min(1),
  levels: z.array(z.object({ id, label: z.string(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/) })).min(1),
  /** matrix[severity][probability] = level id */
  matrix: z.record(z.string(), z.record(z.string(), z.string())),
});

export const FactorsFile = z.object({
  factors: z.array(
    z
      .object({
        id,
        label: z.string().min(1),
        unit: z.string().min(1),
        value: z.number().nullable(),
        source: z.string().optional(),
        todo,
      })
      .refine((f) => (f.value === null ? Boolean(f.todo) : Boolean(f.source) || Boolean(f.todo)), {
        message: 'A planning factor needs a source, or a todo when its value is unknown.',
      }),
  ),
});

export const CoaFile = z.object({
  source: z.string().optional(),
  todo,
  screening: z.array(z.object({ id, label: z.string(), description: z.string() })),
  evaluation: z.array(
    z.object({ id, label: z.string(), description: z.string(), defaultWeight: z.number().optional() }),
  ),
});

export const DoctrinePackSchema = z.object({
  manifest: PackManifest,
  process: ProcessFile,
  orders: OrdersFile,
  terms: TermsFile,
  checklists: ChecklistsFile,
  risk: RiskFile.optional(),
  factors: FactorsFile,
  coa: CoaFile.optional(),
});

export type DoctrinePack = z.infer<typeof DoctrinePackSchema>;
export type PackManifestT = z.infer<typeof PackManifest>;
export type ProcessStepT = z.infer<typeof ProcessStep>;
export type OrderFormatT = z.infer<typeof OrderFormat>;
export type RiskFileT = z.infer<typeof RiskFile>;

export interface PackSummary {
  id: string;
  version: string;
  name: string;
  description: string;
  kind: PackManifestT['kind'];
  review: PackManifestT['review'];
}

export function summarize(pack: DoctrinePack): PackSummary {
  const { id, version, name, description, kind, review } = pack.manifest;
  return { id, version, name, description, kind, review };
}

/** Cross-file checks the per-file schemas cannot express. Returns error messages. */
export function checkPackConsistency(pack: DoctrinePack): string[] {
  const errors: string[] = [];
  const stepIds = new Set<string>();
  for (const step of pack.process.steps) {
    if (stepIds.has(step.id)) errors.push(`Step id "${step.id}" is used twice.`);
    stepIds.add(step.id);
    if (step.share === null && !step.todo && !pack.process.todo) {
      errors.push(`Step "${step.id}" has no share of planning time and no TODO(SME).`);
    }
  }
  const shares = pack.process.steps.map((s) => s.share).filter((s): s is number => s !== null);
  if (shares.reduce((a, b) => a + b, 0) > 1.0001) errors.push('Step shares add up to more than 1.');

  const formatIds = new Set<string>();
  const letters = new Set<string>();
  const sections = new Set(pack.manifest.staffSections.map((s) => s.id));
  for (const format of pack.orders.formats) {
    if (formatIds.has(format.id)) errors.push(`Order format id "${format.id}" is used twice.`);
    formatIds.add(format.id);
    if (format.kind === 'annex') {
      if (!format.annexLetter) errors.push(`Annex "${format.id}" needs a letter.`);
      else if (letters.has(format.annexLetter)) errors.push(`Annex letter ${format.annexLetter} is used twice.`);
      else letters.add(format.annexLetter);
    }
    if (format.ownerSection && !sections.has(format.ownerSection)) {
      errors.push(`Format "${format.id}" names unknown staff section "${format.ownerSection}".`);
    }
    const keys = new Set<string>();
    const walk = (nodes: ParagraphNode[]) => {
      for (const n of nodes) {
        if (keys.has(n.key)) errors.push(`Format "${format.id}" uses paragraph key "${n.key}" twice.`);
        keys.add(n.key);
        walk(n.children ?? []);
      }
    };
    walk(format.paragraphs);
  }

  if (pack.risk) {
    for (const sev of pack.risk.severity) {
      for (const prob of pack.risk.probability) {
        const level = pack.risk.matrix[sev.id]?.[prob.id];
        if (!level) errors.push(`Risk matrix has no level for ${sev.id} × ${prob.id}.`);
        else if (!pack.risk.levels.some((l) => l.id === level))
          errors.push(`Risk matrix uses unknown level "${level}".`);
      }
    }
  }
  return errors;
}

export function findOrderFormat(pack: DoctrinePack, formatId: string): OrderFormatT | undefined {
  return pack.orders.formats.find((f) => f.id === formatId);
}

/** Card type label with the pack's terms applied. */
export function cardTypeLabel(pack: DoctrinePack | null | undefined, cardType: string, plural = false): string | null {
  const t = pack?.terms.cardTypes[cardType];
  if (!t) return null;
  return plural ? t.plural : t.label;
}

/** Risk level for a probability and severity, from the pack matrix. */
export function riskLevel(pack: DoctrinePack, severityId: string, probabilityId: string): string | null {
  return pack.risk?.matrix[severityId]?.[probabilityId] ?? null;
}

/** The pack lists that Card fields draw on (`FieldDef.packList`), as field options. */
export function packLists(pack: DoctrinePack | null | undefined): PackLists {
  const risk = pack?.risk;
  if (!risk) return {};
  const options = (items: readonly { id: string; label: string }[]) =>
    items.map((item) => ({ value: item.id, label: item.label }));
  return {
    'risk.probability': options(risk.probability),
    'risk.severity': options(risk.severity),
    'risk.levels': options(risk.levels),
  };
}
