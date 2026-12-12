import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { expectAccessible, newPerson, openPlan, waitLive } from './support/helpers';

async function openOrder(page: Page): Promise<void> {
  const planId = await openPlan(page);
  await page.goto(`/plans/${planId}/documents`);
  await page.getByRole('link', { name: 'Operation order' }).first().click();
  await waitLive(page);
  await expect(page.getByRole('textbox', { name: 'Operation order text' })).toContainText('Situation');
}

const editorOf = (page: Page) => page.getByRole('textbox', { name: 'Operation order text' });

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

  await list.getByRole('button', { name: /Seize OBJ BLUE/ }).click();
  const details = planner.getByRole('region', { name: 'Card details' });
  const panel = details.locator('[data-card-panel]');
  // The usage panel names the order that embeds the Card.
  const usedIn = details.getByRole('region', { name: 'Used in' });
  await expect(usedIn).toContainText('(embedded)');
  await expect(usedIn.getByRole('link', { name: 'Operation order' }).first()).toBeVisible();

  // The marking select offers the organization's markings; the badge shows the portion marking.
  const marking = panel.getByLabel('Marking');
  await marking.selectOption('CUI');
  await expect(panel.getByText('(CUI)', { exact: true })).toBeVisible();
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
