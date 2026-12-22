import type { Page } from '@playwright/test';
import { ADMIN_EMAIL } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, test } from './fixtures';

const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="#345"/><circle cx="300" cy="300" r="180" fill="#db6"/></svg>';

async function check(page: Page, name: string): Promise<void> {
  await expectNoAxeProblems(page, name);
  await expectNoSidewaysScroll(page);
  const codex = page.locator('.codex-body');
  if (await codex.count() > 0) expect(await codex.evaluate(el => el.scrollWidth - el.clientWidth), `sideways scroll in ${name}`).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
}

test('a lore page is found by playing, and read in the Codex', async ({ page }) => {
  await page.route('**/lore-artwork/e2e_lore_1.png', route => route.fulfill({ contentType: 'image/svg+xml', body: PICTURE }));
  await enterGame(page, 'reader');
  await openTab(page, 'map');
  await expect(page.locator('.three-world-map')).toBeVisible();
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: /Town Square/ }).getByRole('button', { name: /Test Shop/ }).click();
  const shop = page.getByRole('dialog', { name: 'Test Shop' });
  await shop.getByRole('button', { name: /Waterskin/ }).first().click();
  await shop.locator('.shop-action-confirm').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await openTab(page, 'combat');
  await page.getByRole('button', { name: 'Expand log' }).click();
  await page.getByRole('button', { name: 'New in your Codex: Fresh Water.' }).first().click();
  const codex = page.getByRole('dialog').last();
  await expect(codex.getByText('The well went dry the same week.')).toBeVisible();
  await expect(codex.getByText('The Quiet Harbor · Page 2')).toBeVisible();
  await expect(codex.getByRole('button', { name: /^Next/ })).toHaveCount(0);
  await check(page, 'lore page');

  await codex.getByRole('button', { name: /^Previous: The Night the Bells/ }).click();
  await expect(codex.getByRole('heading', { name: /The Night the Bells/ })).toBeFocused();
  const text = codex.locator('.codex-lore-text');
  await expect(text.locator('p')).toHaveCount(3);
  await expect.poll(async () => parseFloat(await text.evaluate(el => getComputedStyle(el).fontSize)), 'measured again if a repaint takes the text away').toBeGreaterThanOrEqual(16);
  const picture = codex.locator('.codex-lore-picture img');
  await expect(picture).toBeVisible();
  await expect.poll(async () => (await picture.boundingBox())?.height ?? Infinity, 'measured again if a repaint takes the picture away').toBeLessThanOrEqual(page.viewportSize()!.height * 0.4 + 1);
  await check(page, 'lore page with a picture');

  await codex.getByRole('button', { name: 'Codex home' }).click();
  await check(page, 'codex home with lore');
  await codex.getByRole('button', { name: /^Lore 3/ }).click();
  await expect(codex.locator('.codex-row')).toHaveCount(3);
  await expect(codex.getByText('Who Cut the Ropes')).toHaveCount(0);
  await expect(codex.locator('.codex-lore-name').first(), 'letter tails are not cut off').toHaveCSS('overflow', 'visible');
  await check(page, 'lore list');
});

test('a lore page is written in the World Manager', async ({ page }) => {
  const { project, retry } = test.info();
  const title = `Written on ${project.name} ${retry}`;
  await signInByApi(page, ADMIN_EMAIL);
  const made = await page.request.post('/api/admin/versions', { data: { name: title } });
  const { version } = await made.json() as { version: { id: string } };
  await page.goto('/admin');
  await page.locator('#status-version-select').selectOption(version.id);
  if (isPhone()) await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.locator('[data-tab="lore"]').click();
  await expect(page.getByRole('row', { name: /Fresh Water/ })).toContainText('Gets an item: Waterskin');
  await page.screenshot({ path: test.info().outputPath('lore tab.png') });

  await page.getByRole('button', { name: '+ Add Page' }).click();
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Not saved: fix the 2 problems marked above.');
  await page.getByLabel(/^Text/).fill('One.\n\nTwo.');
  await page.getByLabel('Way 1', { exact: true }).selectOption('monster');
  await page.getByLabel('Which monster').selectOption({ label: 'Goblin' });
  await page.getByLabel(/^Times defeated/).fill('3');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('lore form.png') });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const row = page.getByRole('row', { name: new RegExp(title) });
  await expect(row).toContainText('Meets or defeats a monster: Goblin, 3 defeated');

  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByLabel(/^Text/)).toHaveValue('One.\n\nTwo.');
  await expect(page.locator('#if-art-lore-upload')).toBeVisible();
  await page.locator('.admin-modal-overlay').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.screenshot({ path: test.info().outputPath('lore form below.png') });
});
