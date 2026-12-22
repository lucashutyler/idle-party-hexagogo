import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, type HeroRole } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, test } from './fixtures';

const RECIPE = 'Vest from the Forge';

/** The one card, with the rest of the long list hidden: the sticky tabs cut a neighbour in half at some scroll positions. */
async function openCard(page: Page, role: HeroRole) {
  await enterGame(page, role);
  await openTab(page, 'craft');
  await page.addStyleTag({ content: '.craft-recipe-card:not(:has(.craft-station)) { display: none !important; }' });
  const card = page.locator('.craft-recipe-card', { hasText: RECIPE });
  await card.scrollIntoViewIfNeeded();
  return card;
}

test('a recipe says where it starts and can\'t be started elsewhere', async ({ page }) => {
  const card = await openCard(page, 'craft');
  await expect(card.locator('.craft-station')).toHaveText('Start it in: 🔥 Old Dwarven Smelting Hall or 🏠 Town');
  await expect(card.locator('.craft-recipe-reason')).toContainText('Go there to start this');
  await expect(card.getByRole('button', { name: 'Queue' })).toBeDisabled();
  await expectNoSidewaysScroll(page);
  expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expectNoAxeProblems(page, 'a recipe that starts elsewhere');
  await page.screenshot({ path: test.info().outputPath('away.png') });
});

test('a recipe starts in the kind of room it names', async ({ page }) => {
  const card = await openCard(page, 'smith');
  await expect(card.locator('.craft-station')).toContainText('You are there now.');
  await expectNoAxeProblems(page, 'a recipe that starts here');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('here.png') });
  await card.getByRole('button', { name: 'Queue' }).click();
  await expect(page.locator('.craft-queue-name').first()).toContainText(RECIPE);
});

test('the World Manager edits where a recipe starts', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  const made = await page.request.post('/api/admin/versions', { data: { name: `Stations ${test.info().project.name} ${test.info().retry}` } });
  const { version } = await made.json() as { version: { id: string } };
  await page.goto('/admin');
  await page.locator('#status-version-select').selectOption(version.id);
  if (isPhone()) await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.locator('[data-tab="recipes"]').click();
  const row = page.locator('tr', { hasText: RECIPE });
  await expect(row).toContainText('Old Dwarven Smelting Hall, Town');
  await row.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('checkbox', { name: 'Old Dwarven Smelting Hall' }).uncheck();
  await page.getByRole('checkbox', { name: 'Old Dwarven Smelting Hall' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('form.png') });
  await page.locator('#rcf-save').click();
  await expect(row).not.toContainText('Smelting Hall');
  const { recipes } = await (await page.request.get(`/api/admin/versions/${version.id}/content`)).json() as { recipes: Record<string, { stationTypeIds?: string[] }> };
  expect(recipes.e2e_vest.stationTypeIds).toEqual(['town']);
});
