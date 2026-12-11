/**
 * PDF rendering in headless Chromium (Playwright). The page has no network access and no JavaScript.
 */
import { type Browser, chromium } from 'playwright';

export interface PdfInput {
  html: string;
  headerHtml: string;
  footerHtml: string;
}

export type PdfRenderer = (input: PdfInput) => Promise<Uint8Array>;

export interface ChromiumPdf {
  render: PdfRenderer;
  close: () => Promise<void>;
}

export function createChromiumPdf(): ChromiumPdf {
  let browser: Promise<Browser> | null = null;
  const getBrowser = () => {
    browser ??= chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }).catch((error: unknown) => {
      browser = null;
      throw error;
    });
    return browser;
  };

  const render: PdfRenderer = async ({ html, headerHtml, footerHtml }) => {
    const context = await (await getBrowser()).newContext({ javaScriptEnabled: false, offline: true });
    try {
      const page = await context.newPage();
      await page.route('**/*', (route) => route.abort());
      await page.setContent(html, { waitUntil: 'load' });
      const pdf = await page.pdf({
        format: 'Letter',
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: headerHtml,
        footerTemplate: footerHtml,
        margin: { top: '0.8in', bottom: '0.9in', left: '0.75in', right: '0.75in' },
      });
      return new Uint8Array(pdf);
    } finally {
      await context.close();
    }
  };

  return {
    render,
    close: async () => {
      const b = browser;
      browser = null;
      if (b) await (await b).close();
    },
  };
}
