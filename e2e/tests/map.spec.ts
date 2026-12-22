import type { Locator, Page } from '@playwright/test';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, openTab, test } from './fixtures';

const spoken = (page: Page): Locator => page.locator('.map-spoken');

async function focusMap(page: Page): Promise<void> {
  await openTab(page, 'map');
  await expect(page.locator('.three-world-map')).toBeVisible();
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await expect(spoken(page)).toContainText('Town Square');
}

test('the cursor walks room by room and says what is there', async ({ page }) => {
  await enterGame(page, 'cursor');
  await focusMap(page);
  const cursor = page.locator('.three-map-cursor');
  await expect(cursor).toBeVisible();
  await expect(spoken(page)).toHaveAttribute('role', 'status');
  await expect(spoken(page)).toContainText('Town Square, Hatchetmill. You are here. ');
  await expect(spoken(page)).toContainText('Test Shop');
  await page.screenshot({ path: test.info().outputPath('cursor.png') });

  await page.keyboard.press('ArrowUp');
  await expect(spoken(page)).toHaveText(/^Healer's Hut, Hatchetmill\. Explored\. Locked\. 1 up from your party\./);
  await page.keyboard.press('ArrowRight');
  await expect(spoken(page)).toContainText('Explored. 1 right, 1 up from your party.');
  await page.keyboard.press('ArrowRight');
  await expect(spoken(page)).toHaveText('Unexplored room. Locked. 2 right, 1 up from your party.');
  await expect(cursor).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('cursor-unexplored.png') });
});

test('nothing on the page names an unexplored room', async ({ page }) => {
  await enterGame(page, 'cursor');
  await focusMap(page);
  for (const key of ['ArrowUp', 'ArrowRight', 'ArrowRight', 'Enter']) await page.keyboard.press(key);
  const sheet = page.getByRole('region', { name: 'Selected room: Unexplored Room' });
  await expect(sheet).toBeFocused();
  await expect(page.locator('body')).not.toContainText('Mossy Clearing');
  expect(await page.locator('#app').innerHTML()).not.toContain('Mossy Clearing');
});

test('Enter opens the sheet, Tab reaches Go, Escape returns to the map', async ({ page }) => {
  await enterGame(page, 'sheet');
  await focusMap(page);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('region', { name: /^Selected room/ });
  await expect(sheet).toBeFocused();
  await expectNoAxeProblems(page, 'room sheet');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('sheet.png') });
  const go = sheet.getByRole('button', { name: /^Go/ });
  for (let i = 0; i < 8 && !await go.evaluate(el => el === document.activeElement); i++) await page.keyboard.press('Tab');
  await expect(go).toBeFocused();
  await go.click({ trial: true });
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page.locator('#game-container')).toBeFocused();
  await expect(page.locator('.three-map-cursor')).toBeVisible();
});

test('the map does not trap Tab, and Shift with an arrow pans', async ({ page }) => {
  await enterGame(page, 'cursor');
  await focusMap(page);
  const map = page.locator('#game-container');
  const before = await page.locator('.three-map-cursor').boundingBox();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await page.locator('.three-map-cursor').boundingBox())!.x).toBeLessThan(before!.x - 40);
  await expect(spoken(page)).toContainText('Town Square');
  await page.keyboard.press('Tab');
  await expect(map).not.toBeFocused();
  await expect(page.locator('.three-map-cursor')).toBeHidden();
  await page.keyboard.press('Shift+Tab');
  await expect(map).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(map).not.toBeFocused();
});

test('tapping a room shows no keyboard cursor', async ({ page }) => {
  await enterGame(page, 'sheet');
  await openTab(page, 'map');
  await expect(page.locator('.three-world-map')).toBeVisible();
  const box = (await page.locator('.three-world-map').boundingBox())!;
  if (test.info().project.use.hasTouch) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('.three-map-cursor')).toBeHidden();
});

const partyLeft = (page: Page): Promise<number> => page.locator('.three-map-party').evaluate(el => Math.round(el.getBoundingClientRect().x));

test('focus coming back to the map leaves the view where the player put it', async ({ page }) => {
  await enterGame(page, 'cursor');
  await focusMap(page);
  const start = await partyLeft(page);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => partyLeft(page)).toBeLessThan(start - 150);
  const panned = await partyLeft(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#game-container')).toBeFocused();
  await expect(spoken(page)).toContainText('Town Square');
  expect(await partyLeft(page)).toBe(panned);
});

test('the cursor is on the room picked by search', async ({ page }) => {
  await enterGame(page, 'cursor');
  await focusMap(page);
  await page.getByRole('button', { name: /Search/ }).filter({ visible: true }).first().click();
  const search = page.getByRole('dialog', { name: 'Search the map' });
  await search.locator('input').fill('Healer');
  await expect(search.getByText("Healer's Hut").first()).toBeVisible();
  await search.locator('input').press('Enter');
  await expect(page.getByRole('region', { name: /^Selected room: Healer/ })).toBeVisible();
  const map = page.locator('#game-container');
  for (let i = 0; i < 40 && !await map.evaluate(el => el === document.activeElement); i++) await page.keyboard.press('Shift+Tab');
  await expect(spoken(page)).toContainText("Healer's Hut");
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: /^Selected room: Healer/ })).toBeFocused();
});

test('arriving is announced while the cursor is on the room', async ({ page }) => {
  await enterGame(page, 'walker');
  await focusMap(page);
  await page.keyboard.press('ArrowRight');
  await expect(spoken(page)).toContainText('1 right from your party');
  await page.keyboard.press('Enter');
  const go = page.getByRole('region', { name: /^Selected room/ }).getByRole('button', { name: /^Go/ });
  await go.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#game-container')).toBeFocused();
  await expect(spoken(page)).toContainText('You are here', { timeout: 45_000 });
  await expect(spoken(page)).not.toContainText('Town Square');
});
