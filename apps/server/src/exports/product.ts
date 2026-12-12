/**
 * An issued product: an order (or annex) and its annexes, resolved against the plan's Cards and the pack's numbering,
 * with the highest marking of everything in it, never below the system marking.
 */
import { type DoctrinePack, findOrderFormat, packLists } from '@openopord/doctrine';
import {
  bannerText,
  buildOrderModel,
  CARD_TYPE_DEFS,
  commonReleasability,
  formatDtg,
  isCardType,
  type MarkingDef,
  type MarkingSettings,
  type OrderModel,
  type PlanContent,
  type PlanDocumentContent,
  type PmNode,
  portionMarkFor,
  releasabilityLabels,
  screenMarking,
} from '@openopord/domain';

export interface ProductPart {
  documentId: string;
  title: string;
  annexLetter: string | null;
  model: OrderModel;
  marking: MarkingDef;
}

export interface OrderProduct {
  /** "OPORD 26-03"; null for a draft preview. */
  orderNumber: string | null;
  planTitle: string;
  unitName: string;
  issuedAt: Date;
  timeZone: string;
  /** Highest marking of everything in the product, never below the system marking. */
  marking: MarkingDef;
  /** The marking and the groups every portion of the product is released to, e.g. "CUI//REL TO COALITION". */
  banner: string;
  parts: ProductPart[];
  /** Portion mark for a marking id and releasability, e.g. "(CUI//REL TO COALITION)"; empty when neither is set. */
  portion: (markingId: string | null, releasability?: readonly string[]) => string;
  dtg: string;
}

export interface ProductInput {
  content: PlanContent;
  documentId: string;
  pack: DoctrinePack | undefined;
  markings: MarkingSettings;
  planTitle: string;
  unitName: string;
  timeZone: string;
  orderNumber: string | null;
  issuedAt: Date;
}

/** The order and the annexes that belong to it, in letter order. */
export function productDocuments(content: PlanContent, documentId: string): PlanDocumentContent[] {
  const main = content.documents.find((d) => d.id === documentId);
  if (!main) return [];
  const annexes = content.documents
    .filter((d) => d.parentDocId === main.id)
    .sort((a, b) => (a.annexLetter ?? '').localeCompare(b.annexLetter ?? '') || a.title.localeCompare(b.title));
  return [main, ...annexes];
}

export function buildProduct(input: ProductInput): OrderProduct {
  const { pack, markings } = input;
  const typeLabel = (t: string) => pack?.terms.cardTypes[t]?.plural ?? (isCardType(t) ? CARD_TYPE_DEFS[t].plural : t);
  const parts = productDocuments(input.content, input.documentId).map((d): ProductPart => {
    const model = buildOrderModel(d.content as PmNode, {
      cards: input.content.cards,
      formats: pack?.orders.numbering,
      timeZone: input.timeZone,
      typeLabel,
      lists: packLists(pack),
    });
    return {
      documentId: d.id,
      title: d.title,
      annexLetter: d.annexLetter,
      model,
      marking: screenMarking(markings, model.markingIds),
    };
  });
  const marking = screenMarking(
    markings,
    parts.flatMap((p) => p.model.markingIds),
  );
  return {
    orderNumber: input.orderNumber,
    planTitle: input.planTitle,
    unitName: input.unitName,
    issuedAt: input.issuedAt,
    timeZone: input.timeZone,
    marking,
    banner: bannerText(
      marking,
      releasabilityLabels(markings, commonReleasability(parts.map((p) => p.model.releasableTo))),
    ),
    parts,
    portion: (id, releasability = []) => portionMarkFor(markings, id, releasability),
    dtg: formatDtg(input.issuedAt, input.timeZone),
  };
}

/** The order type for numbering ("OPORD"), from the document's pack format, or its kind. */
export function orderTypeFor(pack: DoctrinePack | undefined, doc: PlanDocumentContent): string {
  const format = pack && doc.templateId ? findOrderFormat(pack, doc.templateId) : undefined;
  if (format && format.orderType !== 'OTHER') return format.orderType;
  if (format)
    return (
      format.title
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'ORDER'
    );
  const byKind: Record<string, string> = { warno: 'WARNO', opord: 'OPORD', frago: 'FRAGO', annex: 'ANNEX' };
  return byKind[doc.kind] ?? 'ORDER';
}

/** "OPORD 26-03": order type, two-digit year and a per-unit, per-year counter. */
export function formatOrderNumber(orderType: string, year: number, n: number): string {
  return `${orderType} ${String(year % 100).padStart(2, '0')}-${String(n).padStart(2, '0')}`;
}

export function exportFilename(orderNumber: string | null, title: string, ext: string): string {
  const base = [orderNumber, title]
    .filter(Boolean)
    .join(' ')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 100);
  return `${base || 'order'}.${ext}`;
}
