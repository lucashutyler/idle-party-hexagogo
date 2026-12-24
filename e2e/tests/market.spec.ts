import type { Locator, Page } from '@playwright/test';
import { ADMIN_EMAIL, MARKET_VEST, heroName } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, scrollTo, secondPlayer, signInByApi, splashGone, test } from './fixtures';

const PLACES = ['phone', 'phone-320', 'desktop'];
const gold = (amount: number): string => amount.toLocaleString('en-US');
/** Prices of their own, since every project and retry shares one Market. */
const own = (base: number): number => base + PLACES.indexOf(test.info().project.name) + 10 * test.info().retry;
const market = (page: Page): Locator => page.getByRole('dialog', { name: 'Market', exact: true });
const said = (page: Page): Locator => market(page).getByRole('status');
const row = (page: Page, text: string | RegExp): Locator => market(page).locator('.market-row').filter({ hasText: text });

async function check(page: Page, name: string, within: string[] = []): Promise<void> {
  await expectNoAxeProblems(page, name, within);
  await expectNoSidewaysScroll(page);
  const small = !isPhone() ? [] : await page.evaluate(() =>
    [...document.querySelectorAll('.market-body :is(button, select, input), .market-sell :is(button, input)')].filter(el => el.checkVisibility() && el.getBoundingClientRect().height < 43.5).map(el => `${el.textContent} ${el.getBoundingClientRect().height}`));
  expect.soft(small, `too small to tap in ${name}`).toEqual([]);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
  if (!isPhone()) return;
  const upright = page.viewportSize()!;
  await page.setViewportSize({ width: 844, height: 390 });
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}-sideways.png`) });
  await page.setViewportSize(upright);
}

async function openMarket(page: Page): Promise<void> {
  await openTab(page, 'items');
  await page.getByRole('button', { name: 'Market', exact: true }).click();
  await expect(market(page).locator('.market-note, .ui-empty').first()).not.toHaveText('Loading…');
}

async function find(page: Page, text: string): Promise<void> {
  await market(page).getByRole('searchbox').fill(text);
}

test('one player sells on the Market, another buys, and staff can see it', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const vest = own(500 - 90);
  // Heroes earn gold while other tests run, so this has to stay out of reach.
  const pelts = own(60_000);
  const rune = own(210);
  await enterGame(page, 'vendor');
  await openTab(page, 'items');
  await expect(page.getByRole('button', { name: 'Market', exact: true })).toBeVisible();
  await scrollTo(page.getByRole('button', { name: 'Market', exact: true }));
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('hero.png') });
  await expectModalKeyboard(page, page.getByRole('button', { name: 'Market', exact: true }), market(page));

  await openTab(page, 'craft');
  await page.locator('.craft-recipe-card', { hasText: 'Carve a Teleport Rune' }).getByRole('button', { name: 'Pick room' }).click();
  const picker = page.getByRole('dialog', { name: 'Where should it lead?' });
  await picker.getByRole('searchbox').fill('overgrown');
  await picker.locator('.map-search-item').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Make it' }).click();

  await openMarket(page);
  await market(page).getByRole('tab', { name: 'Sell' }).click();
  const runeRow = market(page).locator('.guild-bank-row', { hasText: 'Teleport Rune: Overgrown Trail' });
  await expect(runeRow).toBeVisible({ timeout: 20_000 });
  await check(page, 'picking something to sell');
  await runeRow.getByRole('button').click();
  const form = page.locator('.market-sell');
  await form.getByLabel('Price in gold').fill(String(rune));
  await form.getByRole('button', { name: 'List it' }).click();
  await expect(said(page)).toHaveText(`Teleport Rune: Overgrown Trail is on the Market for ${rune} gold.`);

  await market(page).getByRole('tab', { name: 'Sell' }).click();
  await market(page).locator(`.guild-bank-move[data-item-id="${MARKET_VEST}"]`).click();
  await expect(form).toContainText('Enhanced');
  await form.getByLabel('Price in gold').fill('0');
  await expect(form.locator('.market-sell-payout')).toContainText('Ask for at least');
  await form.getByRole('button', { name: 'List it' }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  await form.getByLabel('Price in gold').fill(String(vest));
  await expect(form.locator('.market-sell-payout')).toContainText(`You get ${vest - Math.floor(vest * 0.05)} gold after the 5% fee. Listed for 48 hours.`);
  await check(page, 'naming a price', ['.market-sell']);
  await form.getByRole('button', { name: 'List it' }).click();
  await expect(row(page, 'Leather Vest')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.locator('.items-inv-grid .item-square[data-item="mangy_pelt"]').click();
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('item-popup.png') });
  await page.locator('.item-popup').getByRole('button', { name: 'Sell on Market' }).click();
  await form.getByLabel(/^How many/).fill('20');
  await form.getByLabel('Price in gold').fill(String(pelts));
  await check(page, 'selling a stack', ['.market-sell']);
  await form.getByRole('button', { name: 'List it' }).click();
  await expect(market(page).locator('.market-note')).toContainText('3 of 20 lots used.');
  await expect(row(page, 'Mangy Pelt')).toContainText('×20');
  await check(page, 'my listings');

  const buyer = await secondPlayer(browser, 'shopper');
  await openMarket(buyer);
  await find(buyer, 'teleport');
  const runeLot = row(buyer, `${rune}g`);
  await expect(runeLot).toContainText("Teleport Rune: a room you haven't found");
  await expect(market(buyer)).not.toContainText('Overgrown');
  await find(buyer, 'overgrown');
  await expect(market(buyer)).toContainText('Nothing for sale matches that.');
  await find(buyer, 'leather vest');
  await market(buyer).getByLabel('Kind of item').selectOption('armor');
  await market(buyer).getByRole('button', { name: 'I can wear' }).click();
  const vestLot = row(buyer, `${vest}g`);
  await expect(vestLot).toBeVisible();
  await expect(market(buyer)).not.toContainText(heroName('vendor', test.info().project.name, test.info().retry));
  await check(buyer, 'browsing the Market');
  await vestLot.locator('.market-item').click();
  await expect(buyer.locator('.item-popup')).toContainText('Work');
  await check(buyer, 'looking at a lot', ['.item-popup']);
  await buyer.keyboard.press('Escape');
  await expect(market(buyer)).toBeVisible();
  await vestLot.getByRole('button', { name: /^Buy / }).click();
  const ask = buyer.getByRole('alertdialog');
  await expect(ask).toContainText('gold left.');
  await check(buyer, 'buying', ['.confirm-dialog']);
  await ask.getByRole('button', { name: 'Buy' }).click();
  await expect(said(buyer)).toContainText('You bought');
  await expect(vestLot).toHaveCount(0);

  await find(buyer, 'mangy');
  await market(buyer).getByLabel('Kind of item').selectOption('any');
  await market(buyer).getByRole('button', { name: 'I can wear' }).click();
  await row(buyer, `${gold(pelts)}g`).getByRole('button', { name: /^Buy / }).click();
  await expect(ask).toContainText('more gold.');
  await expect(ask.getByRole('button', { name: 'Buy' })).toBeDisabled();
  await check(buyer, 'too dear', ['.confirm-dialog']);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await buyer.keyboard.press('Escape');
  await expect(buyer.locator(`.items-inv-grid .item-square[data-item="${MARKET_VEST}"]`)).toBeVisible();

  await market(page).getByRole('tab', { name: 'Browse' }).click();
  await find(page, 'Teleport Rune: Overgrown Trail');
  await expect(row(page, `${rune}g`)).toBeVisible();
  await market(page).getByRole('tab', { name: 'My listings' }).click();
  await expect(row(page, 'Leather Vest')).toHaveCount(0);
  await row(page, 'Teleport Rune').getByRole('button', { name: /^Take down/ }).focus();
  await page.keyboard.press('Enter');
  await expect(said(page)).toContainText('You took Teleport Rune: Overgrown Trail down.');
  await expect(row(page, 'Teleport Rune')).toHaveCount(0);
  await expect(market(page).locator('.market-results')).toBeFocused();

  const { viewport, hasTouch, isMobile, baseURL } = test.info().project.use;
  const staffContext = await browser.newContext({ baseURL, viewport, hasTouch, isMobile, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const staff = await staffContext.newPage();
  await signInByApi(staff, ADMIN_EMAIL);
  const vendor = heroName('vendor', test.info().project.name, test.info().retry);
  const shopper = heroName('shopper', test.info().project.name, test.info().retry);
  const started = await staff.request.post('/api/admin/views', { data: { username: shopper } });
  const { view } = await started.json() as { view: { id: string } };
  await staff.goto(`/index.html?view=${view.id}`);
  await splashGone(staff);
  await openMarket(staff);
  await find(staff, 'teleport');
  await find(staff, 'mangy');
  await row(staff, `${gold(pelts)}g`).getByRole('button', { name: /^Buy / }).click();
  await expect(staff.getByRole('alertdialog')).toContainText('more gold.');
  await staff.screenshot({ path: test.info().outputPath('view-as-player.png') });
  await staff.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await market(staff).getByRole('tab', { name: 'Sell' }).click();
  await market(staff).locator(`.guild-bank-move[data-item-id="${MARKET_VEST}"]`).click();
  await staff.locator('.market-sell').getByLabel('Price in gold').fill('400');
  await staff.locator('.market-sell').getByRole('button', { name: 'List it' }).click();
  await expect(staff.locator('.market-sell').getByRole('alert')).toContainText('only looking');

  await staff.goto('/admin.html');
  if (isPhone()) await staff.locator('#admin-sidebar-toggle').click();
  await staff.locator('.admin-sidebar-btn[data-tab="market"]').click();
  await staff.getByLabel('Search').fill(vendor);
  const sold = staff.getByRole('row').filter({ hasText: shopper });
  await expect(sold).toContainText(`${vest}g`);
  await expectNoAxeProblems(staff, 'the staff Market page', ['.admin-page']);
  await expectNoSidewaysScroll(staff);
  await staff.screenshot({ path: test.info().outputPath('staff.png') });
  staff.on('dialog', dialog => dialog.accept());
  await staff.getByRole('button', { name: `Give back Mangy Pelt to ${vendor}` }).click();
  await expect(staff.getByRole('status')).toHaveText(`Mangy Pelt x20 went back to ${vendor}.`);
  await staffContext.close();

  await market(page).getByRole('tab', { name: 'Browse' }).click();
  await market(page).getByRole('tab', { name: 'My listings' }).click();
  await expect(market(page)).toContainText('You have nothing on the Market.');
  await buyer.context().close();
});
