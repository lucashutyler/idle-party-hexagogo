import type { Page } from '@playwright/test';
import { RARITY_SAMPLES } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, openTab, test } from './fixtures';

const MODES = ['off', 'redgreen', 'blueyellow'] as const;
const RARITIES = ['janky', 'common', 'uncommon', 'rare', 'epic', 'legendary', 'heirloom'] as const;

async function check(page: Page, where: string): Promise<void> {
  await expectNoAxeProblems(page, where);
  await expectNoSidewaysScroll(page);
}

for (const mode of MODES) {
  test(`${mode}: Hero, shop, Battle and Codex can be read`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(id => localStorage.setItem('colorVision', id), mode);
    await enterGame(page, 'colours');

    await openTab(page, 'combat');
    await expect(page.locator('.combat-card[data-side="monster"]').first()).toBeVisible({ timeout: 30_000 });
    await check(page, `${mode} Battle`);

    await openTab(page, 'items');
    for (const rarity of RARITIES) {
      const square = page.locator(`.item-square[data-item="${RARITY_SAMPLES[rarity]}"]`);
      await expect(square).toHaveAttribute('data-rarity', rarity);
      await expect(page.locator('.item-cell').filter({ has: square })).toHaveAccessibleName(new RegExp(rarity, 'i'));
      expect(await square.evaluate(el => getComputedStyle(el, '::before').content), `${rarity} bar`).toBe(mode === 'off' ? 'none' : '""');
    }
    await page.locator('.item-cell').first().scrollIntoViewIfNeeded();
    await check(page, `${mode} Hero`);

    await page.locator('.item-cell').filter({ hasText: 'Test epic ring' }).click();
    await expect(page.locator('.item-popup')).toBeVisible();
    await check(page, `${mode} item`);
    await page.keyboard.press('Escape');

    await openTab(page, 'map');
    await expect(page.locator('.three-world-map')).toBeVisible();
    await page.locator('#game-container').focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: /Town Square/ }).getByRole('button', { name: /Test Shop/ }).click();
    const shop = page.getByRole('dialog', { name: 'Test Shop' });
    const dear = shop.locator('.shop-item-price.unaffordable');
    await expect(dear).toHaveText('99999g');
    expect(await dear.evaluate(el => getComputedStyle(el, '::before').content)).toContain('✕');
    expect(await dear.evaluate(el => el.scrollWidth - el.clientWidth), 'the price fits').toBeLessThanOrEqual(0);
    await check(page, `${mode} shop`);
    await shop.getByRole('button', { name: 'Sell', exact: true }).click();
    await expect(shop.getByText('Ancestral Blade')).toBeVisible();
    await check(page, `${mode} shop, selling`);
    await shop.getByRole('button', { name: 'Sell several' }).click();
    for (const name of ['Leather Vest', 'Ancestral Blade']) await shop.locator('.shop-item-cell').filter({ hasText: name }).click();
    await shop.locator('.shop-bulk-sell').click();
    const word = page.locator('.confirm-list-text .rarity-word');
    await expect(word).toHaveText(' (Common)');
    expect(await word.evaluate(el => el.getBoundingClientRect().width > 1), 'rarity in words').toBe(mode !== 'off');
    await check(page, `${mode} sell window`);
    await page.locator('.confirm-cancel').click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /^Settings/ }).first().click();
    await page.locator('#btn-codex').click();
    const codex = page.getByRole('dialog').last();
    await codex.getByRole('navigation', { name: 'Codex sections' }).getByRole('button', { name: /^Items/ }).click();
    await expect(codex.locator('.codex-item-art').first()).toBeVisible();
    await check(page, `${mode} Codex`);
  });
}

test('the rarity samples pass under the Player Options header', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('colorVision', 'redgreen'));
  await enterGame(page, 'colours');
  await page.getByRole('button', { name: /^Settings/ }).first().click();
  await page.locator('#btn-player-options').click();
  const chip = page.locator('.rarity-swatch-chip').first();
  const header = page.locator('.player-options-modal .player-options-header');
  await chip.evaluate((el) => {
    const head = el.closest('.player-options-modal')!.querySelector('.player-options-header')!;
    let scroller = el.parentElement!;
    while (scroller.scrollHeight <= scroller.clientHeight || !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement!;
    scroller.scrollTop += el.getBoundingClientRect().bottom - head.getBoundingClientRect().bottom + 8;
  });
  const [chipBox, headerBox] = [(await chip.boundingBox())!, (await header.boundingBox())!];
  expect(chipBox.y).toBeGreaterThanOrEqual(headerBox.y);
  expect(chipBox.y + chipBox.height).toBeLessThan(headerBox.y + headerBox.height);
  const shot = () => page.screenshot({ clip: chipBox });
  const withSamples = await shot();
  await page.addStyleTag({ content: '.rarity-swatches { visibility: hidden; }' });
  expect(withSamples.equals(await shot())).toBe(true);
});

test('Player Options changes the colours at once and keeps them', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('textSize', 'largest'));
  await enterGame(page, 'colours');
  const openOptions = async () => {
    await page.getByRole('button', { name: /^Settings/ }).first().click();
    await page.locator('#btn-player-options').click();
  };
  await openOptions();
  const row = page.locator('.settings-option-row-colours');
  const colours = () => row.locator('.rarity-swatches li').evaluateAll(items => items.map(li => getComputedStyle(li).color));
  const seen = [await colours()];
  for (const name of ['Red-green', 'Blue-yellow']) {
    await row.getByRole('radio', { name }).click();
    await row.scrollIntoViewIfNeeded();
    seen.push(await colours());
    await check(page, `options ${name}`);
    expect(await row.evaluate(el => el.scrollWidth - el.clientWidth), 'the row fits').toBeLessThanOrEqual(0);
  }
  await row.evaluate(el => { el.querySelectorAll<HTMLElement>('.settings-seg-btn').forEach(b => { b.style.letterSpacing = '0.12em'; }); });
  expect(await row.evaluate(el => el.scrollWidth - el.clientWidth), 'the row fits in a wider font').toBeLessThanOrEqual(0);
  expect(new Set(seen.map(String)).size).toBe(3);
  await page.reload();
  await openOptions();
  await expect(row.getByRole('radio', { name: 'Blue-yellow' })).toBeChecked();
  expect(await colours()).toEqual(seen[2]);
});
