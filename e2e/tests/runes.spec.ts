import { ADMIN_EMAIL } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, test } from './fixtures';

test('a player carves a rune for a room they pick, then takes the party there', async ({ page }) => {
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  await enterGame(page, 'runes');
  await openTab(page, 'craft');
  const pick = page.locator('.craft-recipe-card', { hasText: 'Carve a Teleport Rune' }).getByRole('button', { name: 'Pick room' });
  await pick.scrollIntoViewIfNeeded();
  await shot('card');
  await pick.click();

  const picker = page.getByRole('dialog', { name: 'Where should it lead?' });
  await expect(picker.locator('.map-search-item')).toHaveText(/Town Square.*This room/s);
  await expectNoAxeProblems(page, 'picking a room for a rune');
  await shot('picker');
  await picker.getByRole('searchbox').fill('mossy');
  await expect(picker).toContainText('No room you have found matches.');
  await picker.getByRole('searchbox').fill('healer');
  await expect(picker.locator('.map-search-item')).toContainText('Locked to your party for now');
  await expectNoAxeProblems(page, 'a locked room for a rune');
  await shot('locked');
  await picker.getByRole('searchbox').fill('pond');
  await expect(picker.locator('.map-search-item')).toHaveCount(1);
  expect((await picker.locator('.map-search-item').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await shot('found');
  await picker.locator('.map-search-item').click();
  const ask = page.getByRole('alertdialog', { name: 'Make Teleport Rune to Mill Pond?' });
  await expectNoAxeProblems(page, 'making a rune');
  await shot('confirm');
  await ask.getByRole('button', { name: 'Make it' }).click();
  await expect(ask).toBeHidden();

  await openTab(page, 'items');
  const cell = page.locator('.items-inv-grid .item-cell', { hasText: 'To Mill Pond' });
  await cell.scrollIntoViewIfNeeded();
  await expect(page.locator('.items-inv-grid')).toContainText('To a room that is gone');
  await expectNoSidewaysScroll(page);
  await shot('bag');
  await cell.click();
  const popup = page.locator('.item-popup');
  await expect(popup.locator('.item-popup-leads')).toContainText('Mill Pond');
  await expectNoAxeProblems(page, 'a teleport rune');
  await shot('popup');
  await popup.getByRole('button', { name: 'Use rune' }).click();
  await page.getByRole('alertdialog', { name: 'Use the rune to Mill Pond?' }).getByRole('button', { name: 'Go' }).click();
  await expect(cell).toHaveCount(0);

  await openTab(page, 'map');
  await expect(page.locator('.three-world-map')).toBeVisible();
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.map-spoken')).toContainText('Mill Pond');
});

test('the World Manager turns an item into a teleport rune', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  const made = await page.request.post('/api/admin/versions', { data: { name: `Runes ${test.info().project.name} ${test.info().retry}` } });
  const { version } = await made.json() as { version: { id: string } };
  await page.goto('/admin');
  await page.locator('#status-version-select').selectOption(version.id);
  if (isPhone()) await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.locator('[data-tab="items"]').click();
  const row = page.locator('tr', { hasText: 'Mangy Pelt' });
  await row.getByRole('button', { name: 'Edit' }).click();
  await page.locator('#if-use-kind').selectOption('rune');
  await expect(page.locator('.if-use-rune')).toBeVisible();
  await page.locator('.if-use-rune').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('form.png') });
  await page.locator('#if-save').click();
  await expect(row).toContainText('Teleport rune');
  const { items } = await (await page.request.get(`/api/admin/versions/${version.id}/content`)).json() as { items: Record<string, { rune?: boolean }> };
  expect(items.mangy_pelt.rune).toBe(true);
});
