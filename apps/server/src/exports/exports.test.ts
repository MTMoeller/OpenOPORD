import { DEFAULT_MARKING_SETTINGS, type PlanContent, type PmNode } from '@openopord/domain';
import { readPlanContentJson } from '@openopord/editor-schema';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { demoPlanDoc } from '../seed/demo';
import { testPacks } from '../testing';
import { orderDocx } from './docx';
import { orderHtml, pdfHeaderFooter } from './html';
import { createChromiumPdf } from './pdf';
import { buildProduct, exportFilename, formatOrderNumber, orderTypeFor } from './product';

const pack = testPacks().get('us-army-mdmp', '2026.1');
const ids = { planner: 'u-planner', commander: 'u-cdr', s2: 'u-s2', s4: 'u-s4', contributor: 'u-con' };
const exec = new Date('2026-12-13T06:00:00Z');
const demo = readPlanContentJson(
  demoPlanDoc(pack as NonNullable<typeof pack>, {
    now: new Date('2026-12-11T08:00:00Z'),
    missionReceivedAt: new Date(exec.getTime() - 46 * 3600_000),
    executionAt: exec,
    userIds: ids,
  }),
);
const opord = demo.documents.find((d) => d.kind === 'opord');

const product = (content: PlanContent, documentId = opord?.id as string) =>
  buildProduct({
    content,
    documentId,
    pack,
    markings: DEFAULT_MARKING_SETTINGS,
    planTitle: 'OPERATION GRANITE SHIELD',
    unitName: '2 BCT',
    timeZone: 'UTC',
    orderNumber: 'OPORD 26-01',
    issuedAt: new Date('2026-12-11T10:40:00Z'),
  });

/** A copy of the demo content with every marking removed. */
function unmarked(): PlanContent {
  const c = structuredClone(demo);
  for (const card of c.cards) card.marking = null;
  const strip = (n: PmNode) => {
    if (n.type === 'orderHeading' && n.attrs) n.attrs.marking = null;
    for (const child of n.content ?? []) strip(child);
  };
  for (const d of c.documents) strip(d.content as PmNode);
  return c;
}

describe('order product', () => {
  it('includes the order and its annexes in letter order', () => {
    const p = product(demo);
    expect(p.parts.map((x) => x.annexLetter)).toEqual([null, 'A', 'B', 'C', 'F']);
  });

  it('carries the highest marking of its contents', () => {
    expect(product(demo).marking.id).toBe('CUI');
    expect(product(unmarked()).marking.id).toBe('U');
    const unknown = unmarked();
    const first = unknown.cards.find((c) => c.title === 'Seize OBJ BLUE');
    if (first) first.marking = 'SOMETHING-ELSE';
    // Unknown markings count as the highest configured marking (fail safe).
    expect(product(unknown).marking.id).toBe('CUI');
  });

  it('numbers order types per unit and year', () => {
    expect(formatOrderNumber('OPORD', 2026, 3)).toBe('OPORD 26-03');
    expect(formatOrderNumber('FRAGO', 2031, 12)).toBe('FRAGO 31-12');
    expect(orderTypeFor(pack, opord as NonNullable<typeof opord>)).toBe('OPORD');
    expect(exportFilename('OPORD 26-03', 'Operation order / "Granite"', 'pdf')).toBe(
      'OPORD-26-03-Operation-order-Granite.pdf',
    );
  });
});

describe('HTML', () => {
  const html = orderHtml(product(demo), { withBanners: true });

  it('numbers paragraphs from the pack and shows portion marks', () => {
    expect(html).toContain('<span class="num">1.</span> (U) <span class="ht">Situation</span>');
    expect(html).toContain('<span class="num">a.</span> (U) <span class="ht">Area of interest</span>');
    expect(html).toMatch(/\(CUI\) <span class="ht">Commander(&#39;|')s critical information requirements/);
  });

  it('renders embedded Cards and Card lists from the Cards, not copies', () => {
    expect(html).toContain('Seize OBJ BLUE');
    expect(html).toContain('<span class="dl">Who:</span> 1-23 NI');
    expect(html).toContain('PIR 1: Enemy tank battalion moves south');
  });

  it('draws the banner at the top and bottom of previews, and on every PDF page', () => {
    expect(html.match(/class="banner"/g)).toHaveLength(2);
    const { headerHtml, footerHtml } = pdfHeaderFooter(product(demo));
    expect(headerHtml).toContain('>CUI<');
    expect(footerHtml).toContain('>CUI<');
    expect(footerHtml).toContain('<span class="pageNumber"></span> of <span class="totalPages"></span>');
  });

  it('escapes text from the plan', () => {
    const c = structuredClone(demo);
    const card = c.cards.find((x) => x.title === 'Seize OBJ BLUE');
    if (card) card.title = '<script>alert(1)</script>';
    const out = orderHtml(product(c));
    expect(out).not.toContain('<script>alert(1)</script>');
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});

describe('DOCX', () => {
  it('has the banner in every header and footer, page numbers and the order text', async () => {
    const bytes = await orderDocx(product(demo));
    const files = unzipSync(bytes);
    const names = Object.keys(files);
    const headers = names.filter((n) => /^word\/header\d+\.xml$/.test(n));
    const footers = names.filter((n) => /^word\/footer\d+\.xml$/.test(n));
    expect(headers.length).toBeGreaterThan(0);
    for (const h of headers) expect(strFromU8(files[h] as Uint8Array)).toContain('>CUI<');
    for (const f of footers) {
      const xml = strFromU8(files[f] as Uint8Array);
      expect(xml).toContain('>CUI<');
      expect(xml).toMatch(/PAGE/);
      expect(xml).toMatch(/NUMPAGES/);
    }
    const body = strFromU8(files['word/document.xml'] as Uint8Array);
    expect(body).toContain('OPORD 26-01');
    expect(body).toContain('Seize OBJ BLUE');
    expect(body).toContain('Annex B – Intelligence');
    expect(body).toContain('to OPORD 26-01 (OPERATION GRANITE SHIELD)');
  });
});

describe('PDF', () => {
  const chromium = createChromiumPdf();
  afterAll(async () => {
    await chromium.close();
  });

  it('renders a PDF in headless Chromium', async () => {
    const p = product(demo);
    const pdf = await chromium.render({ html: orderHtml(p), ...pdfHeaderFooter(p) });
    const text = Buffer.from(pdf).toString('latin1');
    expect(text.startsWith('%PDF-')).toBe(true);
    const pages = Number(/\/Count (\d+)/.exec(text)?.[1] ?? 0);
    expect(pages).toBeGreaterThan(3);
  });
});
