import { THEME_TOKENS, themeTokens } from '../../shared/src/systems/ThemeTokens';
import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, ELEMENT_RING, ELEMENT_WOLF, TEST_THEME } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, test } from './fixtures';

const THEME = themeTokens({ colors: TEST_THEME.colors });

async function check(page: Page, name: string): Promise<void> {
  for (const mode of ['off', 'redgreen', 'blueyellow']) {
    await page.evaluate(id => { document.documentElement.dataset.colorVision = id; }, mode);
    await expectNoAxeProblems(page, `${name}, colours ${mode}`);
    await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}-${mode}.png`) });
    await page.evaluate(tokens => { for (const [token, value] of Object.entries(tokens)) document.documentElement.style.setProperty(token, value); }, THEME);
    await expectNoAxeProblems(page, `${name} with a theme, colours ${mode}`);
    await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}-${mode}-theme.png`) });
    await page.evaluate(names => { for (const token of names) document.documentElement.style.removeProperty(token); }, THEME_TOKENS);
  }
  await expectNoSidewaysScroll(page);
}

test('elements are told in words and icons, not only colour', async ({ page }) => {
  test.setTimeout(240_000);
  await enterGame(page, 'elements');
  await openTab(page, 'items');
  const hero = page.locator('#screen-items');
  await hero.getByRole('tab', { name: 'Skills' }).click();
  await hero.locator('.charitems-skill-slot[data-slot-index="2"]').click();
  const embers = page.locator('.charitems-skill-row').filter({ hasText: 'Test Embers' });
  await expect(embers).toContainText('🔥');
  await embers.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('skill-choice.png') });
  await embers.click();
  if (await embers.isVisible()) await page.keyboard.press('Escape');
  await expect(hero.locator('.charitems-skill-slot[data-slot-index="2"]')).toContainText('Test Embers');
  await hero.getByRole('tab', { name: 'Stats' }).click();
  await expect(hero.locator('.hero-stat-row').filter({ hasText: 'Fire resist' })).toContainText('10%');
  await check(page, 'hero stats');

  await hero.getByRole('tab', { name: 'Gear' }).click();
  await hero.locator(`.item-cell:has(.item-square[data-item="${ELEMENT_RING}"])`).first().click();
  const item = page.locator('.item-popup');
  await expect(item).toContainText('+10% Fire resistance');
  await check(page, 'item');
  await page.keyboard.press('Escape');
  await hero.locator('.item-cell:has(.item-square[data-item="tarnished_ring"])').first().click();
  await expect(item.locator('.compare-row').filter({ hasText: 'Nature resist' })).toContainText('4%');
  await item.locator('.compare-row').filter({ hasText: 'Nature resist' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('compared-item.png') });
  await expectNoSidewaysScroll(page);
  await page.keyboard.press('Escape');

  // Watched as they are written: a damage number is gone within a second.
  await page.evaluate(() => {
    const seen = document.documentElement.dataset;
    seen.floaters = '';
    new MutationObserver(() => {
      for (const floater of document.querySelectorAll('.combat-floater.live')) {
        const text = `${floater.className} ${floater.textContent}|`;
        if (!seen.floaters!.includes(text)) seen.floaters += text;
      }
    }).observe(document.querySelector('.combat-fx-layer')!, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  });
  await openTab(page, 'combat');
  // A skill put on counts from the next fight, and this one may have just begun.
  for (const [element, icon] of [['fire', '🔥'], ['cold', '❄️'], ['dark', '🌑']]) {
    await expect(page.locator('html')).toHaveAttribute('data-floaters', new RegExp(`combat-floater-${element}[^|]*${icon}`), { timeout: 90_000 });
    await expect(page.locator(`.log-entry .dmg-${element}`).first()).toHaveText(`${icon} ${element}`, { timeout: 30_000 });
  }
  await check(page, 'battle');

  const popup = page.getByRole('dialog', { name: 'Dark Frost Wolf' });
  await expect(async () => {
    await page.locator('.combat-card[data-side="monster"]').first().click({ timeout: 1000 });
    await expect(popup).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
  const traits = ['Attacks with ❄️ cold 🌑 dark', 'Weak to 🔥 fire', 'Resists magical (cold and dark too)', 'Takes normal damage from 🌿 nature'];
  await expect(popup.locator('.monster-trait')).toHaveText(traits);
  await check(page, 'monster');
  await popup.locator('.monster-popup-codex').click();
  await expect(page.locator('.codex-overlay .monster-trait')).toHaveText(traits);
  await check(page, 'Codex monster');
});

test('the World Manager edits elements and keeps them', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`elements ${test.info().project.name} ${test.info().retry}`));
  await page.getByRole('combobox', { name: 'Version' }).selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(page.getByRole('combobox', { name: 'Version' }).locator('option:checked')).toContainText('elements');
  const nav = page.locator('.admin-sidebar-btn[data-tab="monsters"]');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await nav.click();
  await page.locator(`.monster-edit-btn[data-id="${ELEMENT_WOLF}"]`).click();
  const form = page.locator('.admin-modal');
  await expect(form.locator('#mf-damageType')).toHaveValue('cold');
  const row = (type: string) => form.locator(`.monster-resistance-row[data-type="${type}"]`);
  await expect(row('fire').locator('.mf-res-text')).toHaveText('takes 50% more');
  await expect(row('dark').locator('.mf-res-text')).toHaveText('takes 20% less');
  await expect(row('dark').locator('.mf-res-percent')).toBeDisabled();
  await expect(form.locator('.mf-skill-type')).toHaveValue('dark');
  await row('dark').scrollIntoViewIfNeeded();
  expect(await form.evaluate(el => [...el.querySelectorAll('.monster-resistance-row *, .mf-skill-type')]
    .filter(part => part.getBoundingClientRect().right > el.getBoundingClientRect().right).length), 'the element rows fit').toBe(0);
  await page.screenshot({ path: test.info().outputPath('monster-form.png') });
  await expectNoAxeProblems(page, 'monster form', ['#mf-resistances-list', '.monster-skill-row']);

  const saved = page.waitForRequest(req => req.method() === 'PUT' && req.url().includes(ELEMENT_WOLF));
  await form.locator('#mf-save').click();
  const body = (await saved).postDataJSON();
  expect(body).toMatchObject({ damageType: 'cold', skills: [{ damageType: 'dark' }] });
  expect(body.resistances).toHaveLength(3);
  await expect(form).toBeHidden();
  await page.locator('#monster-view-btn').click();
  await expect(page.getByRole('row', { name: /Dark Frost Wolf/ })).toContainText('takes 50% more');
  await page.screenshot({ path: test.info().outputPath('weaknesses.png') });
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'weaknesses', ['.admin-page']);
});
