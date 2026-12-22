import { lowContrastOf } from '../contrast';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, test } from './fixtures';

test('a player harvests where the party stands, then has to wait', async ({ page }) => {
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  await enterGame(page, 'gather');
  await openTab(page, 'map');
  await expect(page.locator('.three-world-map')).toBeVisible();
  const chip = page.locator('.room-status-chip', { hasText: 'Gather' });
  await expect(chip).toBeVisible();
  await expectNoSidewaysScroll(page);
  await shot('chip');

  const map = page.locator('#game-container');
  await map.focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.map-spoken')).toContainText('Reeds by the old mill pond');
  await page.keyboard.press('Enter');
  const card = page.getByRole('dialog', { name: 'Mill Pond' });
  const button = card.getByRole('button', { name: 'Gather Reeds by the old mill pond' });
  await expect(button).toBeEnabled();
  await expectNoAxeProblems(page, 'room card with a harvest');
  await shot('card');
  await button.click();
  await expect(card).toBeHidden();
  await expect(page.locator('.map-toast')).toHaveText('Reeds by the old mill pond: 2 Mangy Pelt');
  await shot('found');

  if (isPhone()) await expect(chip.locator('.room-status-chip-badge')).toHaveText('2h');
  else await expect(chip.locator('.room-status-chip-level')).toHaveText('Ready in 1 h 30 min');
  await map.focus();
  await page.keyboard.press('Enter');
  await expect(button).toBeDisabled();
  await expect(button).toContainText('Ready in 1 h 30 min');
  await expect(button).toBeInViewport({ ratio: 1 });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expectNoAxeProblems(page, 'room card while the harvest waits');
  const lines = '.room-view-action-harvest .room-view-action-lines';
  expect(await lowContrastOf(page, [`${lines} > :first-child`, `${lines} > .room-view-action-wait`].map(selector => ({ selector, needs: 4.5 })), true)).toEqual([]);
  await expectNoSidewaysScroll(page);
  await shot('waiting');
  await page.keyboard.press('Escape');

  await page.reload();
  await openTab(page, 'map');
  await chip.click();
  await expect(page.locator('.map-toast')).toHaveText('Reeds by the old mill pond: ready in 1 h 30 min.');
});

test('nobody is told what a harvest gives', async ({ page }) => {
  await enterGame(page, 'gather');
  const world = await (await page.request.get('/api/world')).text();
  expect(world).toContain('Reeds by the old mill pond');
  expect(world).not.toContain('"loot"');
});
