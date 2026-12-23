import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, BAG_SALE_PERCENT, BUYBACK_PERCENT, CROWN } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, secondPlayer, signInByApi, test } from './fixtures';

const paid = (percent: number, count = 1): number => Math.floor(CROWN.value * percent / 100) * count;

async function check(page: Page, name: string, within: string[] = []): Promise<void> {
  await expectNoAxeProblems(page, name, within);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

async function goldOf(page: Page): Promise<number> {
  return Number((await page.locator('.shop-gold').innerText()).replace(/\D/g, ''));
}

test('a shop pays more than selling elsewhere, and a sale never pays less than was shown', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await enterGame(page, 'seller');
  await openTab(page, 'map');
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: /Town Square/ }).getByRole('button', { name: /Test Shop/ }).click();
  const shop = page.getByRole('dialog', { name: 'Test Shop' });
  await shop.getByRole('button', { name: 'Sell', exact: true }).click();
  await expect(shop.locator('.shop-sell-rate')).toHaveText(`This shop pays ${BUYBACK_PERCENT}% of an item's value. Elsewhere you get ${BAG_SALE_PERCENT}%.`);
  const crown = shop.locator('.shop-item-cell').filter({ hasText: CROWN.name });
  await expect(crown.locator('.shop-item-price')).toHaveText(`${paid(BUYBACK_PERCENT)}g`);
  await check(page, 'shop selling');
  if (isPhone()) {
    const upright = page.viewportSize()!;
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(crown).toBeInViewport();
    await check(page, 'shop selling sideways');
    await page.setViewportSize(upright);
  }

  const before = await goldOf(page);
  await crown.click();
  await expect(shop.locator('.shop-detail-total')).toHaveText(`Available: 4 · Total: ${paid(BUYBACK_PERCENT)} gold`);
  await shop.locator('.shop-action-confirm').click();
  await expect(shop.locator('.shop-notice')).toHaveText(`You sold ${CROWN.name} for ${paid(BUYBACK_PERCENT)} gold.`);
  expect(await goldOf(page)).toBeGreaterThanOrEqual(before + paid(BUYBACK_PERCENT));
  await page.keyboard.press('Escape');
  await expect(shop).toBeHidden();

  await openTab(page, 'items');
  const sell = page.locator('.popup-action-sell');
  const openCrown = () => page.locator(`.items-inv-grid .item-square[data-item="${CROWN.id}"]`).click();
  await openCrown();
  await expect(sell).toHaveText(`Sell (${paid(BUYBACK_PERCENT)}g each)`);
  await sell.click();
  await expect(page.locator('.items-modal-total')).toHaveText(`Total: ${paid(BUYBACK_PERCENT)} gold`);

  const elsewhere = await secondPlayer(browser, 'seller');
  const spoken = elsewhere.locator('.map-spoken');
  await openTab(elsewhere, 'map');
  await expect(elsewhere.locator('.three-world-map')).toBeVisible();
  await elsewhere.locator('#game-container').focus();
  await elsewhere.keyboard.press('Home');
  await expect(spoken).toContainText('Town Square');
  await elsewhere.keyboard.press('ArrowRight');
  await expect(spoken).toContainText('1 right from your party');
  await elsewhere.keyboard.press('Enter');
  const go = elsewhere.getByRole('region', { name: /^Selected room/ }).getByRole('button', { name: /^Go/ });
  await go.focus();
  await elsewhere.keyboard.press('Enter');
  await expect(spoken).toContainText('You are here', { timeout: 45_000 });

  await page.locator('.items-modal-confirm').click();
  await expect(page.getByText('Prices have changed since you looked. Nothing was sold.')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('prices-changed.png') });
  await openCrown();
  await expect(sell).toHaveText(`Sell (${paid(BAG_SALE_PERCENT)}g each)`);
  await check(page, 'selling from the bags', ['.item-popup']);
  await sell.click();
  await page.locator('.items-modal-max').click();
  await expect(page.locator('.items-modal-total')).toHaveText(`Total: ${paid(BAG_SALE_PERCENT, 3)} gold`);
  await page.locator('.items-modal-confirm').click();
  await expect(page.locator(`.items-inv-grid .item-square[data-item="${CROWN.id}"]`)).toHaveCount(0);
  await elsewhere.context().close();
});

test('the World Manager sets the sale price and a shop\'s percents in a draft', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  const dialogs: string[] = [];
  page.on('dialog', dialog => dialogs.push(dialog.message()));
  page.on('dialog', dialog => dialog.accept(`economy ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  const openAdminTab = async (id: string): Promise<void> => {
    if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
    await page.locator(`.admin-sidebar-btn[data-tab="${id}"]`).click();
  };
  await openAdminTab('game-rules');
  const economy = page.getByRole('form', { name: 'Economy' });
  const percent = economy.getByLabel('Sale price anywhere (percent)');
  await expect(percent).toHaveValue(String(BAG_SALE_PERCENT));
  await expect(percent).toBeDisabled();

  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('economy');
  await percent.fill('30');
  await economy.scrollIntoViewIfNeeded();
  await economy.getByRole('button', { name: 'Save economy' }).click();
  await expect(economy.getByRole('status')).toHaveText('Saved.');
  await check(page, 'economy rules', ['.admin-page']);
  await page.reload();
  await expect(percent).toHaveValue('30');

  await openAdminTab('shops');
  const row = page.getByRole('row').filter({ hasText: 'Test Shop' });
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByLabel('Buyback (percent)')).toHaveValue(String(BUYBACK_PERCENT));
  const waterskin = page.locator('.shf-item-price[data-item-id="waterskin"]');
  await expect(waterskin).toHaveValue('');
  await expect(waterskin).toHaveAttribute('placeholder', '20');
  await page.getByLabel('Markup (percent)').fill('');
  await page.getByLabel('Markup (percent)').pressSequentially('4e');
  await page.locator('#shf-save').click();
  await expect.poll(() => dialogs.at(-1)).toContain('"Markup (percent)" must be a whole number');
  await expect(page.locator('#shf-save')).toBeVisible();
  await page.getByLabel('Markup (percent)').fill('3000');
  await expect(page.locator('#shf-own-prices')).toContainText('2 of 3.');
  await page.locator('#shf-own-prices').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('shop-form-own-prices.png') });
  await expect(waterskin).toHaveAttribute('placeholder', '30');
  await page.getByLabel('Show only stocked').check();
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('shop-form.png') });
  await waterskin.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('shop-form-prices.png') });
  await page.locator('#shf-save').click();
  await expect(page.locator('#shf-save')).toHaveCount(0);
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByLabel('Markup (percent)')).toHaveValue('3000');
  await expect(waterskin).toHaveAttribute('placeholder', '30');
});
