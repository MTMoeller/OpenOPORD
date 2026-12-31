import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { expectAccessible, expectBanners, newPerson, openPlan, waitLive } from './support/helpers';

async function openOrder(page: Page): Promise<void> {
  const planId = await openPlan(page);
  await page.goto(`/plans/${planId}/documents`);
  await page.getByRole('link', { name: 'Operation order' }).first().click();
  await waitLive(page);
  await expect(page.getByRole('textbox', { name: 'Operation order text' })).toContainText('Situation');
}

const editorOf = (page: Page) => page.getByRole('textbox', { name: 'Operation order text' });
/** The main-effort Task on the Cards screen, before or after the test that renames it; not the Phase Card. */
const TASK_SEIZE = /^\(\w+\) Seize (and hold )?OBJ BLUE/;

test('two people see each other’s order edits within a second', async ({ browser }) => {
  const planner = await newPerson(browser, 'planner');
  const commander = await newPerson(browser, 'commander');
  await openOrder(planner);
  await openOrder(commander);

  // Each sees the other as present.
  await expect(planner.getByRole('list', { name: 'People in this plan now' })).toContainText('Avery Stone');
  await expect(commander.getByRole('list', { name: 'People in this plan now' })).toContainText('Casey Morgan');

  await editorOf(planner).getByText('The Saltwash River valley').click();
  await planner.keyboard.press('End');
  await planner.keyboard.type(' Planner edit 4711.');
  await expect(editorOf(commander)).toContainText('Planner edit 4711.', { timeout: 1000 });

  await editorOf(commander).getByText('Planner edit 4711.').click();
  await commander.keyboard.press('End');
  await commander.keyboard.type(' Commander reply 0815.');
  await expect(editorOf(planner)).toContainText('Commander reply 0815.', { timeout: 1000 });

  // Edits persist: a reload shows both.
  await planner.reload();
  await waitLive(planner);
  await expect(editorOf(planner)).toContainText('Planner edit 4711. Commander reply 0815.');
  await planner.context().close();
  await commander.context().close();
});

test('editing a Task updates every place the order shows it', async ({ browser }) => {
  const planner = await newPerson(browser, 'planner');
  const commander = await newPerson(browser, 'commander');
  await openOrder(planner);
  await openOrder(commander);

  // The Task is embedded in the scheme of maneuver and listed under tasks to subordinate units.
  const blocks = (page: Page, title: string) =>
    editorOf(page)
      .locator('[data-card-id]')
      .filter({ has: page.getByText(title, { exact: true }) });
  await expect(blocks(planner, 'Seize OBJ BLUE')).toHaveCount(2);

  await planner.getByRole('button', { name: 'Edit Card Seize OBJ BLUE' }).first().click();
  const dialog = planner.getByRole('dialog', { name: 'Card' });
  await dialog.getByLabel('Title').fill('Seize and hold OBJ BLUE');
  await dialog.getByLabel('Title').press('Tab');
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();

  await expect(blocks(planner, 'Seize and hold OBJ BLUE')).toHaveCount(2);
  await expect(blocks(commander, 'Seize and hold OBJ BLUE')).toHaveCount(2, { timeout: 2000 });
  await expect(blocks(commander, 'Seize OBJ BLUE')).toHaveCount(0);

  // The Cards screen shows the same single Card.
  await commander.getByRole('link', { name: 'Cards', exact: true }).click();
  await expect(commander.getByRole('button', { name: /Seize and hold OBJ BLUE/ })).toHaveCount(1);
  await planner.context().close();
  await commander.context().close();
});

test('a comment thread on the order: start it, reply and resolve it, live for everyone', async ({ browser }) => {
  const planner = await newPerson(browser, 'planner');
  const contributor = await newPerson(browser, 'contributor');
  await openOrder(planner);
  await openOrder(contributor);

  // The planner selects a paragraph of the order (a triple click) and comments on it.
  await editorOf(planner).getByText('The Saltwash River valley').click({ clickCount: 3 });
  await planner.getByRole('button', { name: 'Comment', exact: true }).click();
  const dialog = planner.getByRole('dialog', { name: 'Comment on the selected text' });
  await dialog.getByLabel('Comment').fill('Check the crossing sites, @Jamie Patel. Thread 1357.');
  await dialog.getByRole('button', { name: 'Comment' }).click();
  await expect(dialog).toBeHidden();

  const threadOn = (page: Page) => page.getByRole('article').filter({ hasText: 'Thread 1357.' });
  await expect(threadOn(planner)).toContainText('Casey Morgan');
  await expect(threadOn(planner).getByRole('button', { name: /The Saltwash River valley/ })).toBeVisible();

  // The contributor sees it without reloading, and replies.
  await expect(threadOn(contributor)).toBeVisible({ timeout: 2000 });
  await threadOn(contributor).getByRole('textbox', { name: 'Reply' }).fill('Two sites checked. Reply 2468.');
  await threadOn(contributor).getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(threadOn(planner)).toContainText('Reply 2468.', { timeout: 2000 });
  await expect(threadOn(planner)).toContainText('Jamie Patel');

  // The planner resolves it: it leaves the open list for both people, and shows again under "Show resolved".
  await threadOn(planner).getByRole('button', { name: 'Resolve' }).click();
  await expect(threadOn(planner)).toBeHidden();
  await expect(threadOn(contributor)).toBeHidden({ timeout: 2000 });
  await contributor.getByLabel('Show resolved').check();
  await expect(threadOn(contributor).getByText('Resolved', { exact: true })).toBeVisible();
  await expect(threadOn(contributor).getByRole('textbox', { name: 'Reply' })).toHaveCount(0);
  await expectAccessible(contributor);

  // Reopening brings it back for the planner.
  await threadOn(contributor).getByRole('button', { name: 'Reopen' }).click();
  await expect(threadOn(planner)).toBeVisible({ timeout: 2000 });
  await planner.context().close();
  await contributor.context().close();
});

test('a paragraph is released to a partner group, and its portion mark says so for everyone', async ({ browser }) => {
  const planner = await newPerson(browser, 'planner');
  const commander = await newPerson(browser, 'commander');
  await openOrder(planner);
  await openOrder(commander);
  const situation = (page: Page) =>
    editorOf(page)
      .locator('[data-order-heading]')
      .filter({ hasText: /^Situation$/ });
  await expect(situation(planner)).toHaveAttribute('data-portion', '(U)');

  await situation(planner).click();
  const toolbar = planner.getByRole('toolbar', { name: 'Formatting' });
  await toolbar.getByRole('button', { name: 'Not releasable' }).click();
  const dialog = planner.getByRole('dialog', { name: 'Releasability' });
  await dialog.getByLabel('REL TO COALITION').check();
  await expectAccessible(planner);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();

  await expect(situation(planner)).toHaveAttribute('data-portion', '(U//REL TO COALITION)');
  await expect(situation(commander)).toHaveAttribute('data-portion', '(U//REL TO COALITION)', { timeout: 2000 });
  await expect(toolbar.getByRole('button', { name: 'REL TO COALITION' })).toBeVisible();
  // The rest of the order is not released, so the order as a whole is not.
  await expect(planner.getByText('Document marking:').locator('..')).toHaveText('Document marking: UNCLASSIFIED (U)');

  // Taking the release back restores the mark.
  await toolbar.getByRole('button', { name: 'REL TO COALITION' }).click();
  await dialog.getByLabel('REL TO COALITION').uncheck();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(situation(commander)).toHaveAttribute('data-portion', '(U)', { timeout: 2000 });
  await planner.context().close();
  await commander.context().close();
});

test('the Cards screen filters by type, marks a Card and shows where it is used', async ({ browser }) => {
  const planner = await newPerson(browser, 'planner');
  const planId = await openPlan(planner);
  await planner.goto(`/plans/${planId}/cards`);
  await waitLive(planner);

  // The type filter lists only Tasks, as many as its option counts.
  const type = planner.getByLabel('Type');
  await type.selectOption('Task');
  const count = Number(/\((\d+)\)/.exec((await type.locator('option:checked').textContent()) ?? '')?.[1]);
  expect(count).toBeGreaterThan(0);
  const list = planner.getByRole('list', { name: 'Cards' });
  await expect(list.getByRole('listitem')).toHaveCount(count);

  await list.getByRole('button', { name: TASK_SEIZE }).click();
  const details = planner.getByRole('region', { name: 'Card details' });
  const panel = details.locator('[data-card-panel]');
  // The usage panel names the order that embeds the Card.
  const usedIn = details.getByRole('region', { name: 'Used in' });
  await expect(usedIn).toContainText('(embedded)');
  await expect(usedIn.getByRole('link', { name: 'Operation order' }).first()).toBeVisible();

  // The marking select offers the organization's markings; the badge shows the portion marking.
  const marking = panel.getByLabel('Marking');
  await marking.selectOption('');
  await expect(panel.getByText('(unmarked)', { exact: true })).toBeVisible();
  await expectAccessible(planner);
  await marking.selectOption('U');
  await expect(panel.getByText('(U)', { exact: true })).toBeVisible();
  await planner.context().close();
});

test('the process tracker assigns steps and shares their status', async ({ browser }) => {
  const planner = await newPerson(browser, 'planner');
  const contributor = await newPerson(browser, 'contributor');
  await openPlan(planner);
  await openPlan(contributor);
  await waitLive(planner);
  await waitLive(contributor);

  const step = (page: Page) => page.locator('[data-step="coa-analysis"]');
  await expect(step(planner)).toContainText('Due');
  await expect(step(planner)).toContainText('from reverse planning');
  // A contributor cannot change a step they do not own.
  await expect(step(contributor).getByLabel('Status')).toHaveCount(0);

  await step(planner).getByLabel('Owner').selectOption({ label: 'SFC Jamie Patel' });
  await expect(step(contributor)).toContainText('SFC Jamie Patel');
  // Now the contributor owns it and can report progress.
  await step(contributor).getByLabel('Status').selectOption('in-progress');
  await expect(step(planner).getByLabel('Status')).toHaveValue('in-progress');
  await expect(step(planner)).toContainText('In progress');

  await planner.reload();
  await waitLive(planner);
  await expect(step(planner).getByLabel('Status')).toHaveValue('in-progress');
  await expect(step(planner).getByLabel('Owner')).toHaveValue(/.+/);
  await planner.context().close();
  await contributor.context().close();
});

test('an observer reads the order but cannot change it', async ({ browser }) => {
  const observer = await newPerson(browser, 'observer');
  await openOrder(observer);
  await expect(observer.getByText('Read-only for you')).toBeVisible();
  await expect(editorOf(observer)).toHaveAttribute('contenteditable', 'false');
  await expect(observer.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name: 'Bold' })).toHaveCount(
    0,
  );
  await observer.context().close();
});

test('the commander issues the order and downloads the PDF and Word files', async ({ browser }) => {
  const commander = await newPerson(browser, 'commander');
  await openOrder(commander);
  await commander.getByRole('button', { name: 'Issue order' }).click();
  const dialog = commander.getByRole('dialog');
  await expect(dialog).toContainText('Issue “Operation order”?');
  await dialog.getByRole('button', { name: 'Issue order' }).click();
  await expect(dialog.getByRole('heading', { name: /^Issued / })).toBeVisible({ timeout: 30_000 });

  const pdfDownload = commander.waitForEvent('download');
  await dialog.getByRole('link', { name: /Download PDF/ }).click();
  const pdf = await pdfDownload;
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);
  const pdfBytes = await readFile(await pdf.path());
  expect(pdfBytes.subarray(0, 5).toString()).toBe('%PDF-');

  const docxDownload = commander.waitForEvent('download');
  await dialog.getByRole('link', { name: /Download DOCX/ }).click();
  const docx = await docxDownload;
  expect(docx.suggestedFilename()).toMatch(/\.docx$/);
  const docxBytes = await readFile(await docx.path());
  expect(docxBytes.subarray(0, 2).toString()).toBe('PK');

  await dialog.getByRole('button', { name: 'Done' }).click();
  await commander.getByRole('link', { name: 'History', exact: true }).click();
  await expect(commander.getByText('Issued order').first()).toBeVisible();
  await commander.context().close();
});

test('comparing with an older version raises the banner to what that version holds', async ({ browser }) => {
  // An administrator adds a marking above anything in the plan; one version uses it, the live plan no longer does.
  type Markings = { markings: { id: string; label: string; abbrev: string; rank: number }[] };
  const admin = await newPerson(browser, 'admin');
  const org = (await (await admin.request.get('/api/admin/org')).json()) as { settings: { markings: Markings } };
  const original = org.settings.markings;
  const restricted = { ...original.markings[0], id: 'R', label: 'RESTRICTED', abbrev: 'R', rank: 9 };
  const setMarkings = (markings: Markings) => admin.request.patch('/api/admin/org', { data: { markings } });
  expect((await setMarkings({ ...original, markings: [...original.markings, restricted] })).ok()).toBe(true);
  const planner = await newPerson(browser, 'planner');
  try {
    const planId = await openPlan(planner);
    const openCard = async () => {
      await planner.goto(`/plans/${planId}/cards`);
      await waitLive(planner);
      await planner.getByRole('list', { name: 'Cards' }).getByRole('button', { name: TASK_SEIZE }).click();
      return planner.getByRole('region', { name: 'Card details' }).locator('[data-card-panel]').getByLabel('Marking');
    };
    const marking = await openCard();
    const before = await marking.inputValue();
    await marking.selectOption('R');
    await expectBanners(planner, 'RESTRICTED');

    await planner.getByRole('link', { name: 'History', exact: true }).click();
    await planner.getByRole('button', { name: 'Save a version' }).click();
    const dialog = planner.getByRole('dialog', { name: 'Save a version' });
    await dialog.getByLabel('Label (optional)').fill('With RESTRICTED');
    await dialog.getByRole('button', { name: 'Save version' }).click();
    await expect(dialog).toBeHidden();

    await (await openCard()).selectOption(before);
    await expectBanners(planner, 'UNCLASSIFIED');
    await planner.getByRole('link', { name: 'History', exact: true }).click();
    await expectBanners(planner, 'UNCLASSIFIED');
    await planner
      .getByRole('listitem')
      .filter({ hasText: 'With RESTRICTED' })
      .getByRole('button', { name: /Compare with now/ })
      .click();
    await expect(
      planner
        .getByRole('region', { name: 'Compare' })
        .getByText(/Seize (and hold )?OBJ BLUE/)
        .first(),
    ).toBeVisible();
    await expectBanners(planner, 'RESTRICTED');
  } finally {
    await setMarkings(original);
    await planner.context().close();
    await admin.context().close();
  }
});
