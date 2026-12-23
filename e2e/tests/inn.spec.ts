import { INN } from '../world';
import { boxOf, enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, openTab, scrollTo, test } from './fixtures';

test('an inn shows on the map and can be made the hero\'s town', async ({ page }) => {
  await enterGame(page, 'lodger');
  await openTab(page, 'map');
  await expect(page.locator('.three-map-marker-icon', { hasText: '🛏️' })).not.toHaveCount(0);

  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.map-spoken')).toContainText(INN.roomName);
  await page.keyboard.press('Enter');
  const card = page.getByRole('dialog', { name: INN.roomName });
  const stay = card.getByRole('button', { name: 'Stay at this inn' });
  await scrollTo(stay);
  expect((await boxOf(stay)).height).toBeGreaterThanOrEqual(44);
  await expect(card.getByRole('button', { name: INN.name })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('inn-card.png') });
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the card of an inn', ['.room-view-header', '.room-view-part-info', '.room-view-actions']);

  await stay.click();
  await expect(page.locator('.map-toast')).toContainText(`now bring you to ${INN.name}.`);
  await page.screenshot({ path: test.info().outputPath('inn-toast.png') });

  await page.locator('.map-maps-btn').click();
  const maps = page.getByRole('dialog', { name: 'Maps' });
  await expect(maps).toContainText(`Return to ${INN.name}`);
  await page.screenshot({ path: test.info().outputPath('inn-maps.png') });
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the Maps sheet with an inn');
});
