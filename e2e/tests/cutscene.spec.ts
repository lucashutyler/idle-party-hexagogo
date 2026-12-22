import { heroName } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, openTab, splashGone, test } from './fixtures';

test('a cutscene plays after its moment, can be skipped, and can be watched again', async ({ page }) => {
  await enterGame(page, 'scene');
  await openTab(page, 'map');
  await expect(page.locator('.three-world-map')).toBeVisible();
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  const room = page.getByRole('dialog', { name: /Story Corner/ });
  await room.getByRole('button', { name: /Test Teller/ }).click();
  await expect(page.locator('.npc-talk-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  const scene = page.getByRole('dialog', { name: 'The Old Tale' });
  await expect(scene).toBeVisible({ timeout: 20_000 });
  const hero = heroName('scene', test.info().project.name, test.info().retry);
  await expect(scene.locator('.cutscene-text')).toContainText(`Long ago, ${hero},`);
  await expectNoAxeProblems(page, 'cutscene');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('scene.png') });
  await scene.getByRole('button', { name: 'Next' }).click();
  await expect(scene.locator('.cutscene-text')).toContainText('What changed?');
  await scene.getByRole('button', { name: 'Skip' }).click();
  await expect(scene).toBeHidden();

  await page.reload();
  await expect(page.locator('#bottom-nav')).toBeVisible();
  await splashGone(page);
  await page.getByRole('button', { name: /^Settings/ }).first().click();
  await page.locator('#btn-codex').click();
  const codex = page.getByRole('dialog').last();
  await codex.getByRole('button', { name: /Cutscenes/ }).click();
  await codex.getByRole('button', { name: /The Old Tale/ }).first().click();
  await expectNoAxeProblems(page, 'cutscene in the Codex');
  await expect(scene).toBeHidden();
  await page.getByRole('button', { name: /Watch again/ }).click();
  await expect(scene.locator('.cutscene-text')).toContainText('Long ago');
  await page.keyboard.press('Escape');
  await expect(scene).toBeHidden();
});
