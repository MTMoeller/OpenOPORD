/**
 * Order product → self-contained HTML (no scripts, no external resources). Used for the PDF and for previews.
 */
import type { OrderBlock, TextRun } from '@openopord/domain';
import type { OrderProduct } from './product';

export function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function runs(list: readonly TextRun[]): string {
  return list
    .map((r) => {
      let t = esc(r.text);
      if (r.bold) t = `<strong>${t}</strong>`;
      if (r.italic) t = `<em>${t}</em>`;
      if (r.underline) t = `<u>${t}</u>`;
      if (r.strike) t = `<s>${t}</s>`;
      return r.breakBefore ? `<br>${t}` : t;
    })
    .join('');
}

function block(b: OrderBlock, p: OrderProduct): string {
  switch (b.kind) {
    case 'heading': {
      const level = Math.min(Math.max(b.level, 1), 5);
      const num = b.number ? `<span class="num${b.underline ? ' u' : ''}">${esc(b.number)}</span> ` : '';
      const pm = p.portion(b.marking);
      return `<p class="h h${level}">${num}${pm ? `${esc(pm)} ` : ''}<span class="ht">${runs(b.runs)}</span></p>`;
    }
    case 'paragraph':
      return b.runs.length > 0 ? `<p>${runs(b.runs)}</p>` : '';
    case 'list': {
      const tag = b.ordered ? 'ol' : 'ul';
      return `<${tag}>${b.items.map((item) => `<li>${item.map((x) => block(x, p)).join('')}</li>`).join('')}</${tag}>`;
    }
    case 'card': {
      if (!b.card || !b.lines) return '<p class="missing">[Card no longer in the plan]</p>';
      return cardHtml(b.lines, p);
    }
    case 'cardList': {
      if (b.cards.length === 0) return `<p class="empty">No ${esc(b.label.toLowerCase())} yet.</p>`;
      return `<div class="list">${b.cards.map((c) => cardHtml(c.lines, p)).join('')}</div>`;
    }
  }
}

function cardHtml(
  lines: { title: string; marking: string | null; details: { label: string; value: string }[] },
  p: OrderProduct,
) {
  const pm = p.portion(lines.marking);
  const details = lines.details
    .map((d) => `<div class="d"><span class="dl">${esc(d.label)}:</span> ${esc(d.value)}</div>`)
    .join('');
  return `<div class="card"><div class="ct">${pm ? `${esc(pm)} ` : ''}${esc(lines.title)}</div>${details}</div>`;
}

export const ORDER_CSS = `
  @page { size: Letter; }
  * { box-sizing: border-box; }
  body { font-family: "Liberation Serif", "Times New Roman", serif; font-size: 12pt; line-height: 1.35; color: #000; margin: 0; }
  .banner { text-align: center; font-family: Arial, sans-serif; font-weight: bold; font-size: 10pt; padding: 3px 0; }
  .meta { margin: 0 0 12pt; }
  .meta div { margin: 0; }
  .title { text-align: center; font-weight: bold; margin: 12pt 0; }
  .part { margin-bottom: 18pt; }
  .part + .part { page-break-before: always; }
  .h { font-weight: bold; margin: 10pt 0 4pt; page-break-after: avoid; break-after: avoid; }
  .sub { text-align: center; margin: -8pt 0 12pt; }
  .h2 { margin-left: 0.25in; } .h3 { margin-left: 0.5in; } .h4 { margin-left: 0.75in; } .h5 { margin-left: 1in; }
  .num.u { text-decoration: underline; }
  p { margin: 4pt 0; }
  .card { border: 1px solid #555; padding: 4pt 6pt; margin: 4pt 0 6pt; page-break-inside: avoid; }
  .ct { font-weight: bold; }
  .dl { font-style: italic; }
  .empty, .missing { font-style: italic; color: #444; }
`;

/** Title lines of each part: "OPORD 26-03 (OPERATION X)" / "Operation order"; "Annex B – Intelligence" / "to …". */
export function partTitles(p: OrderProduct, index: number): { title: string; subtitle: string } {
  const order = `${p.orderNumber ?? 'DRAFT'} (${p.planTitle})`;
  const part = p.parts[index];
  if (!part) return { title: order, subtitle: '' };
  if (index === 0) return { title: order, subtitle: part.title };
  return {
    title: part.annexLetter ? `Annex ${part.annexLetter} – ${part.title}` : part.title,
    subtitle: `to ${order}`,
  };
}

/** The page body. The banner and page numbers are added per page by the PDF header and footer. */
export function orderBodyHtml(p: OrderProduct): string {
  const parts = p.parts
    .map((part, i) => {
      const t = partTitles(p, i);
      const heading = `<div class="title">${esc(t.title)}</div><div class="sub">${esc(t.subtitle)}</div>`;
      return `<section class="part">${heading}${part.model.blocks.map((b) => block(b, p)).join('')}</section>`;
    })
    .join('');
  const meta = `<div class="meta"><div>${esc(p.unitName)}</div><div>${esc(p.planTitle)}</div><div>${esc(
    p.orderNumber ? `Issued ${p.dtg}` : `Draft as of ${p.dtg}`,
  )}</div><div>Time zone: ${esc(p.timeZone)}</div></div>`;
  return `${meta}${parts}`;
}

export function bannerStyle(p: OrderProduct): string {
  return `background:${p.marking.bannerColor};color:${p.marking.textColor};`;
}

/** A complete HTML document. With `withBanners`, the banner is drawn at the top and bottom (previews). */
export function orderHtml(p: OrderProduct, options: { withBanners?: boolean } = {}): string {
  const banner = `<div class="banner" style="${bannerStyle(p)}">${esc(p.banner)}</div>`;
  const title = esc([p.orderNumber, p.parts[0]?.title, p.planTitle].filter(Boolean).join(' – '));
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${ORDER_CSS}</style></head><body>${
    options.withBanners ? banner : ''
  }<main>${orderBodyHtml(p)}</main>${options.withBanners ? banner : ''}</body></html>`;
}

/** Chromium header and footer templates: the banner on every page, page numbers in the footer. */
export function pdfHeaderFooter(p: OrderProduct): { headerHtml: string; footerHtml: string } {
  const style = `${bannerStyle(p)}-webkit-print-color-adjust:exact;print-color-adjust:exact;font-family:Arial,sans-serif;font-weight:bold;font-size:9pt;text-align:center;width:100%;padding:2px 0;`;
  const banner = `<div style="${style}">${esc(p.banner)}</div>`;
  const pageNo = `<div style="font-family:Arial,sans-serif;font-size:8pt;text-align:center;width:100%;margin-bottom:2px;">Page <span class="pageNumber"></span> of <span class="totalPages"></span>${
    p.orderNumber ? ` – ${esc(p.orderNumber)}` : ''
  }</div>`;
  return {
    headerHtml: `<div style="width:100%;margin:0 0.5in;">${banner}</div>`,
    footerHtml: `<div style="width:100%;margin:0 0.5in;">${pageNo}${banner}</div>`,
  };
}
