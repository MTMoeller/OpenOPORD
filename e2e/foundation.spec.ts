import { type ConsoleMessage, expect, test } from '@playwright/test';
import {
  expectAccessible,
  expectBanners,
  expectNoHorizontalScroll,
  openPlan,
  PLAN_TITLE,
  signIn,
  waitLive,
} from './support/helpers';

// The demo organization: system marking UNCLASSIFIED; the demo plan holds CUI Cards.
const SYSTEM = 'UNCLASSIFIED';

test.describe('public pages', () => {
  test('sign-in, invite and reset pages show the system banner and pass axe', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expectBanners(page, SYSTEM);
    await expectAccessible(page);

    await page.goto('/invite/not-a-real-token');
    await expect(page.getByRole('heading', { name: 'Invite not valid' })).toBeVisible();
    await expectBanners(page, SYSTEM);
    await expectAccessible(page);

    await page.goto('/reset/not-a-real-token');
    await expect(page.getByRole('heading', { name: 'Link not valid' })).toBeVisible();
    await expectBanners(page, SYSTEM);
    await expectAccessible(page);
  });

  test('a wrong password is refused', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill('planner@example.org');
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toContainText('Email or password is incorrect.');
    await expect(page).toHaveURL(/\/login/);
  });

  test('a signed-out visitor is sent to sign-in and back to the page they asked for', async ({ page }) => {
    await page.goto('/account');
    await expect(page).toHaveURL(/\/login\?returnTo=/);
    await page.getByLabel('Email').fill('planner@example.org');
    await page.getByLabel('Password').fill('openopord-demo');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  });
});

test.describe('signed in', () => {
  test('every planner route shows the banner top and bottom and passes axe', async ({ page }) => {
    await signIn(page, 'planner');
    await expect(page.getByRole('heading', { name: 'Plans', level: 1 })).toBeVisible();
    await expectBanners(page, SYSTEM);
    await expectAccessible(page);

    await page.goto('/account');
    await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
    await expectBanners(page, SYSTEM);
    await expectAccessible(page);

    const planId = await openPlan(page);
    await waitLive(page);
    // The plan holds CUI Cards, so every plan screen shows CUI.
    const routes: [string, string][] = [
      [`/plans/${planId}`, 'Reverse planning'],
      [`/plans/${planId}/cards`, 'Cards'],
      [`/plans/${planId}/documents`, 'Orders and annexes'],
      [`/plans/${planId}/history`, 'Versions'],
      [`/plans/${planId}/activity`, 'Activity'],
    ];
    for (const [url, heading] of routes) {
      await page.goto(url);
      await waitLive(page);
      await expect(page.getByRole('heading', { name: heading }).first()).toBeAttached();
      await expectBanners(page, 'CUI');
      await expectAccessible(page);
    }

    await page.goto(`/plans/${planId}/documents`);
    await page.getByRole('link', { name: 'Operation order' }).first().click();
    await expect(page.getByRole('textbox', { name: 'Operation order text' })).toBeVisible();
    await expectBanners(page, 'CUI');
    await expectAccessible(page);

    // An unknown address shows the not-found page without first failing inside the signed-in shell.
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.goto('/no-such-page');
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expectBanners(page, SYSTEM);
    expect(errors).toEqual([]);
  });

  test('a screen that fails to render keeps the banner and offers a reload', async ({ page }) => {
    await signIn(page, 'planner');
    // A malformed plan list makes the home screen fail.
    await page.route('**/api/plans', (route) => route.fulfill({ json: { unexpected: true } }));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
    await expectBanners(page, SYSTEM);
    await expectAccessible(page);
    await page.unroute('**/api/plans');
    await page.getByRole('button', { name: 'Reload the page' }).click();
    await expect(page.getByRole('heading', { name: 'Plans', level: 1 })).toBeVisible();
  });

  test('admin screens show the banner and pass axe; other roles cannot open them', async ({ page }) => {
    await signIn(page, 'admin');
    for (const tab of ['Organization', 'Units', 'Members', 'Invites', 'Activity']) {
      await page.goto(`/admin?tab=${tab.toLowerCase()}`);
      await expect(page.getByRole('tab', { name: tab, selected: true })).toBeVisible();
      await expectBanners(page, SYSTEM);
      await expectAccessible(page);
    }
    // Signing out leaves the signed-in shell cleanly, without a screen failing on the way out.
    const errors: string[] = [];
    const onConsole = (m: ConsoleMessage) => {
      if (m.type() === 'error') errors.push(m.text());
    };
    page.on('console', onConsole);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    page.off('console', onConsole);
    expect(errors.filter((e) => !e.includes('401'))).toEqual([]);

    await signIn(page, 'planner');
    await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/$/);
    const response = await page.request.get('/api/admin/org');
    expect(response.status()).toBe(403);
  });

  test('a partner sees only released Cards, under the releasability banner', async ({ page }) => {
    await signIn(page, 'partner');
    await page.getByRole('link', { name: PLAN_TITLE }).first().click();
    await expect(page.getByRole('heading', { name: PLAN_TITLE, level: 1 })).toBeVisible();
    await expect(page.getByText('You see items released to REL TO COALITION')).toBeVisible();
    await expectBanners(page, 'REL TO COALITION');
    // A CUI Card that is not released stays out of the view.
    await expect(page.getByText('PIR 1: Enemy tank battalion moves south')).toHaveCount(0);
    await expectAccessible(page);
  });

  test('screens work on a 375-pixel-wide phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    await signIn(page, 'planner');
    await expectNoHorizontalScroll(page);
    const planId = await openPlan(page);
    await waitLive(page);
    for (const path of ['', '/cards', '/documents', '/history']) {
      await page.goto(`/plans/${planId}${path}`);
      await waitLive(page);
      await expectBanners(page, 'CUI');
      await expectNoHorizontalScroll(page);
    }
  });
});
