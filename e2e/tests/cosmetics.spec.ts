import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, COSMETICS, LOOKS_SHOP } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, test } from './fixtures';

async function check(page: Page, name: string, within: string[] = []): Promise<void> {
  await expectNoAxeProblems(page, name, within);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

test('a companion is bought once, worn, and seen by others', async ({ page }) => {
  test.setTimeout(120_000);
  await enterGame(page, 'dandy');
  await openTab(page, 'map');
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: /Peddler's Bend/ }).getByRole('button', { name: new RegExp(LOOKS_SHOP) }).click();
  const shop = page.getByRole('dialog', { name: LOOKS_SHOP });
  await shop.getByRole('button', { name: 'Looks', exact: true }).click();
  await expect(shop.getByRole('button', { name: `${COSMETICS.dusk.name}, 9,999g` })).toBeDisabled();
  await check(page, 'shop looks');
  await shop.getByRole('button', { name: `${COSMETICS.hedgehog.name}, 40g` }).click();
  await page.locator('.confirm-ok').click();
  await expect(shop.locator('.shop-notice')).toContainText(`You bought ${COSMETICS.hedgehog.name} for 40 gold.`);
  await expect(shop.getByRole('button', { name: 'Owned' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(shop).toBeHidden();

  await openTab(page, 'items');
  await page.locator('.hero-segments').getByText('Stats', { exact: true }).click();
  const opener = page.locator('.hero-look-btn');
  const look = page.getByRole('dialog', { name: 'Look' });
  await expectModalKeyboard(page, opener, look);
  await opener.click();
  await expect(look).not.toContainText(COSMETICS.secret.name);
  await expect(look.locator('[data-kind="badge"] .look-more')).toHaveText('Others are not found yet.');
  await look.getByRole('button', { name: `${COSMETICS.dusk.name}, not yours yet, sold at ${LOOKS_SHOP}` }).click();
  await expect(look.locator('[data-kind="dye"] .look-about')).toContainText(`Sold at ${LOOKS_SHOP}.`);
  for (const { name } of [COSMETICS.moss, COSMETICS.hedgehog, COSMETICS.title, COSMETICS.badge]) {
    const tile = look.getByRole('button', { name, exact: true });
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(look.locator('.look-preview .look-title')).toHaveText(COSMETICS.title.name);
  const tiles = await look.locator('[data-kind="dye"] .look-tile').evaluateAll(els => els.map(el => el.getBoundingClientRect()).map(({ width, height }) => [width, height]));
  expect(tiles).toEqual(tiles.map(() => [56, 56]));
  const room = await look.locator('[data-kind="dye"] .look-tiles').evaluate(el => el.clientWidth);
  expect(room).toBeGreaterThanOrEqual(4 * 56 + 3 * 6);
  await look.locator('.look-preview').scrollIntoViewIfNeeded();
  await check(page, 'look window', ['.look-dialog']);
  await look.locator('.look-kind').last().scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('look-window-end.png') });
  await page.keyboard.press('Escape');
  await expect(opener).toContainText(COSMETICS.moss.name);
  await check(page, 'hero stats with a look');
  await page.locator('.hero-segments').getByText('Gear', { exact: true }).click();
  await page.screenshot({ path: test.info().outputPath('hero-gear.png') });

  await openTab(page, 'combat');
  const card = page.locator('.combat-card.self');
  await expect(card.locator('.combat-card-art[data-dye]')).toHaveCSS('background-image', /rgb\(58, 95, 47\)/);
  await expect(card.locator('.look-companion')).toHaveAttribute('aria-hidden', 'true');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('combat-card.png') });

  await openTab(page, 'social');
  const partyRow = page.locator('.social-user-row').filter({ hasText: 'dandy_' }).first();
  await expect(partyRow.locator('.look-title')).toHaveText(COSMETICS.title.name);
  await expect(partyRow.getByRole('img', { name: COSMETICS.badge.name })).toBeVisible();
  await check(page, 'party row with a title');
});

test('the World Manager makes a dye and a badge in a draft', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`looks ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('looks');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="cosmetics"]').click();
  const row = page.getByRole('row').filter({ hasText: COSMETICS.hedgehog.name });
  await expect(row).toContainText(LOOKS_SHOP);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('cosmetics-tab.png') });
  await page.locator('#cosmetic-add').click();
  await page.locator('#cof-name').fill('Tide Glass');
  await page.locator('#cof-color-a').fill('#2288aa');
  await page.screenshot({ path: test.info().outputPath('cosmetic-form.png') });
  await page.locator('#cof-save').click();
  await expect(page.locator('#cof-save')).toHaveCount(0);
  const made = page.getByRole('row').filter({ hasText: 'Tide Glass' });
  await expect(made.locator('.cosmetic-swatch')).toHaveCSS('background-image', /rgb\(34, 136, 170\)/);
  await made.getByRole('button', { name: 'Edit' }).click();
  await page.locator('#cof-kind').selectOption('badge');
  await page.locator('#cof-emoji').fill('🐚');
  await page.locator('#cof-save').click();
  await expect(made).toContainText('Badge');
  await expect(made).toContainText('🐚');
});
