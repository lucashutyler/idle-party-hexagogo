import type { Page } from '@playwright/test';
import { INN, heroName, type HeroRole } from '../world';
import { boxOf, enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, openTab, scrollTo, secondPlayer, test } from './fixtures';

const nameOf = (role: HeroRole): string => heroName(role, test.info().project.name, test.info().retry);
const chipOf = (page: Page) => page.locator('.room-status').getByRole('button', { name: INN.name });
const windowOf = (page: Page) => page.getByRole('dialog', { name: INN.name });
const rowOf = (page: Page, role: HeroRole) => windowOf(page).locator('.inn-row', { has: page.locator(`[data-player="${nameOf(role)}"]`) });
const shot = (name: string) => ({ path: test.info().outputPath(`${name}.png`) });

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
  await expect(card.getByRole('button', { name: INN.name })).toHaveCount(1);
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

test('the notice board brings players together', async ({ page, browser }) => {
  const drifter = await secondPlayer(browser, 'drifter');
  await openTab(drifter, 'map');
  await expectModalKeyboard(drifter, chipOf(drifter), windowOf(drifter));
  await chipOf(drifter).click();
  const inn = windowOf(drifter);
  await inn.getByRole('button', { name: 'Put up a notice' }).click();
  for (const aim of ['Leveling', 'A regular party', 'New players welcome']) await inn.getByRole('checkbox', { name: aim }).check();
  await expect(inn.getByRole('checkbox', { name: 'Quests' })).toBeDisabled();
  await inn.getByRole('checkbox', { name: /Join the first party/ }).check();
  await drifter.screenshot(shot('inn-form'));
  await expectNoSidewaysScroll(drifter);
  await expectNoAxeProblems(drifter, 'the form for an inn notice', ['.inn-modal']);
  const put = inn.getByRole('button', { name: 'Put it up' });
  await scrollTo(put);
  expect((await boxOf(put)).height).toBeGreaterThanOrEqual(44);
  await put.click();
  await expect(inn).toContainText('Your notice is on the inn board until');
  await drifter.screenshot(shot('inn-own-notice'));

  await inn.getByRole('button', { name: 'Take down' }).press('Enter');
  const again = inn.getByRole('button', { name: 'Put up a notice' });
  await expect(again).toBeFocused();
  await again.press('Enter');
  await expect(inn.getByRole('checkbox', { name: /Join the first party/ })).toBeChecked();
  await inn.getByRole('checkbox', { name: 'Leveling' }).check();
  await put.click();
  await expect(inn).toContainText('Your notice is on the inn board until');

  await enterGame(page, 'tapster');
  await openTab(page, 'map');
  await chipOf(page).click();
  const found = rowOf(page, 'drifter');
  await expect(found).toContainText('Joins at once');
  await scrollTo(found);
  await page.screenshot(shot('inn-board'));
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the inn notice board', ['.inn-modal']);
  await found.getByRole('button', { name: /^Invite/ }).press('Enter');
  await expect(found).toContainText('In your party');
  await expect(found.locator('.inn-row-action')).toBeFocused();
  await expect(inn).not.toContainText('Your notice is on the inn board');
  await expect(inn).toContainText('owner or leaders can put up its notice');

  await windowOf(page).getByRole('button', { name: 'Put up a notice' }).click();
  await windowOf(page).getByRole('checkbox', { name: 'Dungeons' }).check();
  await windowOf(page).getByRole('button', { name: 'Put it up' }).click();
  await expect(windowOf(page)).toContainText('Your notice is on the inn board until');

  const wayfarer = await secondPlayer(browser, 'wayfarer');
  await openTab(wayfarer, 'map');
  await chipOf(wayfarer).click();
  const party = rowOf(wayfarer, 'tapster');
  await expect(party).toContainText('Party of 2, 3 places free');
  await scrollTo(party);
  await wayfarer.screenshot(shot('inn-party-row'));
  await party.getByRole('button', { name: /^Ask to join/ }).click();
  await wayfarer.getByRole('button', { name: 'Ask to Join', exact: true }).click();
  await expect(party).toContainText('Asked');

  await windowOf(page).getByRole('button', { name: 'Close' }).click();
  await openTab(page, 'social');
  const line = page.getByRole('region', { name: 'Your inn notice' });
  await expect(line).toContainText('Dungeons');
  await scrollTo(line);
  await page.screenshot(shot('inn-party-line'));
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the inn notice on the Party screen', ['[aria-label="Your inn notice"]']);
  await line.getByRole('button', { name: 'Take down' }).click();
  await expect(line).toHaveCount(0);
});
