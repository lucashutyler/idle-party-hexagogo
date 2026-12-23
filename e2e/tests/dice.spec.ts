import { ADMIN_EMAIL, DICE_TABLE, LOOKS_SHOP, heroName } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, splashGone, test } from './fixtures';
import type { Page } from '@playwright/test';

const GAMBLER_GOLD = 500;

async function openDice(page: Page) {
  await openTab(page, 'map');
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: /Peddler's Bend/ }).getByRole('button', { name: new RegExp(LOOKS_SHOP) }).click();
  const shop = page.getByRole('dialog', { name: LOOKS_SHOP });
  await shop.getByRole('button', { name: 'Dice', exact: true }).click();
  return shop;
}

async function check(page: Page, name: string): Promise<void> {
  await expectNoAxeProblems(page, name);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

test('a dice table says its odds, rolls for gold, and staff can only look', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await enterGame(page, 'gambler');
  const shop = await openDice(page);
  await expect(shop).toContainText('on average you lose about 17 of every 100 gold you stake');
  await expect(shop.getByRole('button', { name: /^Exactly 7/ })).toContainText('Wins 6 of 36 rolls (17%)');
  const roll = shop.getByRole('button', { name: /^Roll for/ });
  await expect(roll).toBeDisabled();
  await check(page, 'dice before a roll');

  await shop.getByRole('button', { name: '50 gold', exact: true }).click();
  await shop.getByRole('button', { name: /^Under 7/ }).click();
  await expect(shop.getByRole('button', { name: /^Under 7/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(shop.getByRole('button', { name: /^Under 7/ })).toContainText('A win gives you 100 gold');
  const purse = async () => Number((await shop.locator('.shop-gold').textContent())!.replace(/\D/g, ''));
  await roll.focus();
  await page.keyboard.press('Enter');
  const result = shop.locator('.dice-result');
  await expect(result).toContainText('You rolled');
  await expect(shop.locator('.dice-left')).toContainText('You can stake 100,005 gold more today, of 100,055 a day.');
  await expect(shop.getByRole('status')).toHaveText(/^You rolled .*(gone|more)\.$/);
  await expect(roll).toBeFocused();
  const won = (await result.textContent())!.includes('wins');
  // Fights pay gold meanwhile, so the purse can only be told from below.
  expect(await purse()).toBeGreaterThanOrEqual(GAMBLER_GOLD + (won ? 50 : -50));
  await shop.locator('.dice-left').scrollIntoViewIfNeeded();
  await check(page, 'dice after a roll');

  await page.reload();
  await splashGone(page);
  await openDice(page);
  await expect(shop.locator('.dice-left')).toContainText('You can stake 100,005 gold more today');
  await shop.getByRole('button', { name: '100,000 gold', exact: true }).click();
  await expect(shop.locator('.dice-left')).toContainText('Not enough gold for this stake.');

  const { project, retry } = test.info();
  const { viewport, hasTouch, isMobile, baseURL } = project.use;
  const staffContext = await browser.newContext({ baseURL, viewport, hasTouch, isMobile, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const staff = await staffContext.newPage();
  await signInByApi(staff, ADMIN_EMAIL);
  const { view } = await (await staff.request.post('/api/admin/views', { data: { username: heroName('gambler', project.name, retry) } })).json() as { view: { id: string } };
  await staff.goto(`/index.html?view=${view.id}`);
  await splashGone(staff);
  const seen = await openDice(staff);
  await expect(seen.locator('.dice-left')).toContainText('You can stake 100,005 gold more today');
  await seen.getByRole('button', { name: /^Over 7/ }).click();
  await seen.getByRole('button', { name: /^Roll for/ }).click();
  await expect(seen.locator('.shop-notice')).toContainText('only looking');
  await expect(seen.locator('.dice-left')).toContainText('You can stake 100,005 gold more today');
  await staffContext.close();
});

test('the World Manager gives a shop a dice table in a draft', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`dice ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('dice');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="shops"]').click();
  await page.getByRole('row').filter({ hasText: LOOKS_SHOP }).getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#shf-dice-stakes')).toHaveValue(DICE_TABLE.stakes.join(', '));
  await page.locator('#shf-cancel').click();
  const row = page.getByRole('row').filter({ hasText: 'Test Shop' });
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#shf-dice-fields')).toBeHidden();
  await page.locator('#shf-dice').check();
  await page.locator('#shf-dice-stakes').fill('5, 20');
  await page.locator('#shf-dice-dailyStakeLimit').fill('200');
  await expect(page.locator('#shf-dice-note')).toContainText('players lose about 17 on Under 7 or Over 7 and 17 on Exactly 7');
  await page.locator('#shf-dice-note').scrollIntoViewIfNeeded();
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('dice-form.png') });
  await page.locator('#shf-save').click();
  await expect(page.locator('#shf-save')).toHaveCount(0);
  await expect(row).toContainText('Yes');
});
