/**
 * Order product → DOCX (docx library), with the marking banner in every page header and footer and page numbers.
 */
import type { TextRun as ModelRun, OrderBlock } from '@openopord/domain';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  TextRun,
} from 'docx';
import { partTitles } from './html';
import type { OrderProduct } from './product';

const hex = (color: string) => color.replace('#', '').toUpperCase();
const INDENT_PER_LEVEL = 360; // twentieths of a point (0.25 in)

function bannerParagraph(p: OrderProduct): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    shading: { type: ShadingType.CLEAR, fill: hex(p.marking.bannerColor), color: 'auto' },
    children: [new TextRun({ text: p.banner, bold: true, color: hex(p.marking.textColor), font: 'Arial', size: 18 })],
  });
}

function runs(list: readonly ModelRun[]): TextRun[] {
  return list.map(
    (r) =>
      new TextRun({
        text: r.text,
        bold: r.bold,
        italics: r.italic,
        underline: r.underline ? {} : undefined,
        strike: r.strike,
        break: r.breakBefore ? 1 : undefined,
      }),
  );
}

function cardParagraphs(
  lines: { title: string; marking: string | null; details: { label: string; value: string }[] },
  p: OrderProduct,
  indent: number,
): Paragraph[] {
  const border = { style: BorderStyle.SINGLE, size: 4, color: '555555', space: 2 };
  const pm = p.portion(lines.marking);
  return [
    new Paragraph({
      indent: { left: indent },
      border: { top: border, left: border, right: border },
      keepNext: true,
      children: [new TextRun({ text: `${pm ? `${pm} ` : ''}${lines.title}`, bold: true })],
    }),
    ...lines.details.map(
      (d, i) =>
        new Paragraph({
          indent: { left: indent },
          border: { left: border, right: border, ...(i === lines.details.length - 1 ? { bottom: border } : {}) },
          keepNext: i < lines.details.length - 1,
          children: [new TextRun({ text: `${d.label}: `, italics: true }), new TextRun({ text: d.value })],
        }),
    ),
  ];
}

function blocks(list: readonly OrderBlock[], p: OrderProduct, indent = 0): Paragraph[] {
  const out: Paragraph[] = [];
  let level = 1;
  for (const b of list) {
    switch (b.kind) {
      case 'heading': {
        level = b.level;
        const pm = p.portion(b.marking);
        out.push(
          new Paragraph({
            indent: { left: indent + (b.level - 1) * INDENT_PER_LEVEL },
            spacing: { before: 160, after: 60 },
            keepNext: true,
            children: [
              ...(b.number
                ? [new TextRun({ text: b.number, bold: true, underline: b.underline ? {} : undefined })]
                : []),
              new TextRun({ text: `${b.number ? ' ' : ''}${pm ? `${pm} ` : ''}`, bold: true }),
              ...runs(b.runs).map((r) => r),
            ],
            run: { bold: true },
          }),
        );
        break;
      }
      case 'paragraph':
        if (b.runs.length > 0) {
          out.push(
            new Paragraph({
              indent: { left: indent + (level - 1) * INDENT_PER_LEVEL },
              spacing: { after: 80 },
              children: runs(b.runs),
            }),
          );
        }
        break;
      case 'list':
        b.items.forEach((item, i) => {
          const [first, ...rest] = item;
          const lead = b.ordered ? `${i + 1}. ` : '• ';
          if (first?.kind === 'paragraph') {
            out.push(
              new Paragraph({
                indent: { left: indent + level * INDENT_PER_LEVEL, hanging: 240 },
                children: [new TextRun(lead), ...runs(first.runs)],
              }),
            );
            out.push(...blocks(rest, p, indent + level * INDENT_PER_LEVEL));
          } else {
            out.push(...blocks(item, p, indent + level * INDENT_PER_LEVEL));
          }
        });
        break;
      case 'card':
        if (b.lines) out.push(...cardParagraphs(b.lines, p, indent + (level - 1) * INDENT_PER_LEVEL));
        else
          out.push(new Paragraph({ children: [new TextRun({ text: '[Card no longer in the plan]', italics: true })] }));
        break;
      case 'cardList':
        if (b.cards.length === 0) {
          out.push(
            new Paragraph({
              indent: { left: indent + (level - 1) * INDENT_PER_LEVEL },
              children: [new TextRun({ text: `No ${b.label.toLowerCase()} yet.`, italics: true })],
            }),
          );
        }
        for (const c of b.cards) out.push(...cardParagraphs(c.lines, p, indent + (level - 1) * INDENT_PER_LEVEL));
        break;
    }
  }
  return out;
}

export async function orderDocx(p: OrderProduct): Promise<Uint8Array> {
  const header = new Header({ children: [bannerParagraph(p)] });
  const footer = new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({
            children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES],
            size: 16,
            font: 'Arial',
          }),
          ...(p.orderNumber ? [new TextRun({ text: ` – ${p.orderNumber}`, size: 16, font: 'Arial' })] : []),
        ],
      }),
      bannerParagraph(p),
    ],
  });

  const meta = [
    p.unitName,
    p.planTitle,
    p.orderNumber ? `Issued ${p.dtg}` : `Draft as of ${p.dtg}`,
    `Time zone: ${p.timeZone}`,
  ].map((text) => new Paragraph({ children: [new TextRun(text)] }));

  const sections = p.parts.map((part, i) => ({
    headers: { default: header },
    footers: { default: footer },
    properties: { page: { margin: { top: 1152, bottom: 1296, left: 1080, right: 1080, header: 360, footer: 360 } } },
    children: [
      ...(i === 0 ? meta : []),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 240 },
        children: [new TextRun({ text: partTitles(p, i).title, bold: true })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 240 },
        children: [new TextRun({ text: partTitles(p, i).subtitle })],
      }),
      ...blocks(part.model.blocks, p),
    ],
  }));

  const doc = new Document({
    creator: 'OpenOPORD',
    title: [p.orderNumber, p.parts[0]?.title, p.planTitle].filter(Boolean).join(' – '),
    styles: { default: { document: { run: { font: 'Times New Roman', size: 24 } } } },
    sections,
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}
