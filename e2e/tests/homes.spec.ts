import type { Page } from '@playwright/test';
import { HOMES, heroName, type HeroRole } from '../world';
import { boxOf, enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, scrollTo, secondPlayer, test } from './fixtures';

const nameOf = (role: HeroRole): string => heroName(role, test.info().project.name, test.info().retry);
const chipOf = (page: Page) => page.locator('.room-status').getByRole('button', { name: 'Homes' });
const shot = (name: string) => ({ path: test.info().outputPath(`${name}.png`) });
const windowOf = (page: Page) => page.locator('.home-modal');

async function expectTall(...targets: ReturnType<Page['locator']>[]): Promise<void> {
  for (const target of targets) {
    await scrollTo(target);
    expect((await boxOf(target)).height).toBeGreaterThanOrEqual(44);
  }
}

async function sidewaysInside(page: Page): Promise<number> {
  return page.locator('.home-body').evaluate(el => el.scrollWidth - el.clientWidth);
}

test('a player moves in, furnishes the home and has a friend round', async ({ page, browser }) => {
  await enterGame(page, 'homebody');
  await openTab(page, 'map');
  await expect(page.locator('.three-map-marker-icon', { hasText: '🏠' })).not.toHaveCount(0);
  const home = windowOf(page);
  await expectModalKeyboard(page, chipOf(page), home);
  await chipOf(page).click();
  await expect(home).toContainText('You have no home yet');
  const moveIn = home.getByRole('button', { name: 'Move in for 120 gold' });
  await expectTall(moveIn);
  await page.screenshot(shot('homes-offers'));
  await expectNoAxeProblems(page, 'homes to move into', ['.home-modal']);
  await moveIn.click();
  await page.locator('.confirm-overlay').getByRole('button', { name: 'Move in' }).click();
  await expect(home).toContainText(`${HOMES.plan.name}`);
  await expect(home.getByRole('heading', { name: 'Your furniture' })).toBeVisible();

  await home.getByRole('button', { name: `Place ${HOMES.table.name}` }).click();
  const put = home.getByRole('button', { name: 'Put it here' });
  await expectTall(put, home.getByRole('button', { name: 'One square down' }), home.getByRole('button', { name: 'Cancel' }));
  await home.getByRole('button', { name: 'One square down' }).click();
  await scrollTo(home.locator('.home-floor').first());
  await page.screenshot(shot('homes-placing'));
  await expectNoAxeProblems(page, 'placing furniture', ['.home-modal']);
  await put.click();
  const table = home.getByRole('button', { name: new RegExp(`^${HOMES.table.name}, column`) });
  await expect(table).toHaveCount(1);

  await home.getByRole('button', { name: `Place ${HOMES.stool.name}` }).press('Enter');
  const square = home.locator('[data-square="5,3"]');
  await scrollTo(square);
  await square.click();
  const stool = home.getByRole('button', { name: `${HOMES.stool.name}, column 6, row 4` });
  await expect(stool).toBeVisible();
  await stool.click();
  await expect(stool).toHaveAttribute('aria-pressed', 'true');
  await home.getByRole('button', { name: 'One square left' }).click();
  await home.getByRole('button', { name: 'Put it here' }).click();
  await expect(home.getByRole('button', { name: `${HOMES.stool.name}, column 5, row 4` })).toBeVisible();
  await scrollTo(home.locator('.home-floor').first());
  await page.screenshot(shot('homes-own'));
  await expectNoSidewaysScroll(page);
  expect(await sidewaysInside(page)).toBeLessThanOrEqual(0);
  await expectNoAxeProblems(page, 'the own home', ['.home-modal']);

  const guest = await secondPlayer(browser, 'houseguest');
  await openTab(guest, 'map');
  await chipOf(guest).click();
  const visited = windowOf(guest);
  const visit = visited.getByRole('button', { name: `Visit ${nameOf('homebody')}` });
  await expectTall(visit);
  await visit.click();
  await expect(guest.locator('.player-options-title')).toHaveText(`${nameOf('homebody')}'s home`);
  await expect(visited).toContainText(`In this home: ${HOMES.table.name}, ${HOMES.stool.name}`);
  await expect(home).toContainText(`Here now: ${nameOf('houseguest')}`);
  await guest.screenshot(shot('homes-visit'));
  await expectNoSidewaysScroll(guest);
  await expectNoAxeProblems(guest, 'a home on a visit', ['.home-modal']);

  await table.click();
  await home.getByRole('button', { name: 'To bags', exact: true }).click();
  await expect(visited).toContainText(`In this home: ${HOMES.stool.name}`);

  const visitors = home.getByLabel('Who may come in');
  await scrollTo(visitors);
  await page.screenshot(shot('homes-visitors'));
  await visitors.selectOption('nobody');
  await expect(visited).toContainText('You have no home yet');
  await expect(visited.getByRole('button', { name: /^Visit / })).toHaveCount(0);
  await visitors.selectOption('friends');
  await expect(home.getByRole('button', { name: 'Invite' })).toBeVisible();
  await home.getByRole('button', { name: 'Invite' }).click();
  await expect(page.locator('.toast-stack')).toContainText(`Invited ${nameOf('houseguest')}`);
  await home.getByRole('button', { name: 'Close' }).click();

  await openTab(page, 'items');
  await page.locator('.hero-segments').getByText('Stats', { exact: true }).click();
  const button = page.locator('.hero-home-btn');
  await scrollTo(button);
  await expect(button).toContainText(HOMES.plan.name);
  await page.screenshot(shot('homes-hero'));
  await button.click();
  const placed = home.getByRole('button', { name: `${HOMES.stool.name}, column 5, row 4` });
  await expect(placed).toBeVisible();
  if (isPhone()) return;
  const [from, to] = [await boxOf(placed), await boxOf(home.locator('[data-square="2,2"]'))];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(home.getByRole('button', { name: `${HOMES.stool.name}, column 3, row 3` })).toBeVisible();
});
