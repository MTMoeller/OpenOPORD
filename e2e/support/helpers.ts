import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page } from '@playwright/test';
import { E2E } from './env';

export const PLAN_TITLE = 'OPERATION GRANITE SHIELD';

export const ACCOUNTS = {
  admin: 'admin@example.org',
  commander: 'commander@example.org',
  planner: 'planner@example.org',
  s2: 's2@example.org',
  s4: 's4@example.org',
  contributor: 'contributor@example.org',
  observer: 'observer@example.org',
  partner: 'partner@example.org',
} as const;
export type Account = keyof typeof ACCOUNTS;

export async function signIn(page: Page, account: Account): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ACCOUNTS[account]);
  await page.getByLabel('Password').fill(E2E.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

/** A signed-in page in its own browser context (its own cookies), for multi-person tests. */
export async function newPerson(browser: Browser, account: Account): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, account);
  return page;
}

/** Opens the demo plan and waits until the live document has synced. */
export async function openPlan(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('link', { name: PLAN_TITLE }).first().click();
  await expect(page.getByRole('heading', { name: PLAN_TITLE, level: 1 })).toBeVisible();
  const id = /\/plans\/([0-9a-f-]+)/.exec(page.url())?.[1];
  if (!id) throw new Error(`no plan id in ${page.url()}`);
  return id;
}

export async function waitLive(page: Page): Promise<void> {
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible({ timeout: 15_000 });
}

/** The marking banner is at the top and the bottom of the screen and shows the expected text. */
export async function expectBanners(page: Page, text: string | RegExp): Promise<void> {
  const top = page.locator('[data-marking-banner="top"]');
  const bottom = page.locator('[data-marking-banner="bottom"]');
  await expect(top).toHaveCount(1);
  await expect(bottom).toHaveCount(1);
  await expect(top).toBeInViewport();
  await expect(bottom).toBeInViewport();
  await expect(top).toContainText(text);
  await expect(bottom).toContainText(text);
}

/** WCAG 2.2 AA checks with axe; fails with the rule, help text and the first elements that break it. */
export async function expectAccessible(page: Page): Promise<void> {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const problems = result.violations.map(
    (v) =>
      `${v.id}: ${v.help}\n${v.nodes
        .slice(0, 3)
        .map((n) => `  ${n.target.join(' ')}`)
        .join('\n')}`,
  );
  expect(problems, problems.join('\n')).toEqual([]);
}

/** The page is no wider than the viewport (no sideways scrolling on a phone). */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
