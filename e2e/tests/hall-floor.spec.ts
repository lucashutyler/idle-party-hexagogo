import type { Page } from '@playwright/test';
import { HALL_FLOORS, HOMES, carverGuild } from '../world';
import { boxOf, enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, openTab, scrollTo, secondPlayer, test } from './fixtures';

const chipOf = (page: Page) => page.locator('.room-status').getByRole('button', { name: /^Look/ });
const windowOf = (page: Page) => page.locator('.home-modal');
const shot = (name: string) => ({ path: test.info().outputPath(`${name}.png`) });

async function expectTall(...targets: ReturnType<Page['locator']>[]): Promise<void> {
  for (const target of targets) {
    await scrollTo(target);
    expect((await boxOf(target)).height).toBeGreaterThanOrEqual(44);
  }
}

async function check(page: Page, name: string): Promise<void> {
  await expectNoSidewaysScroll(page);
  expect(await page.locator('.home-body').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot(shot(`hall-${name.replaceAll(' ', '-')}`));
  await expectNoAxeProblems(page, name, ['.home-modal']);
}

/** A look for the hall, so its picture is the floor. */
async function withHallPicture(page: Page): Promise<void> {
  const png = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
    const ctx = canvas.getContext('2d')!;
    for (let y = 0; y < 360; y += 40) {
      ctx.fillStyle = y % 80 ? '#7a4a30' : '#8a5a3a';
      ctx.fillRect(0, y, 640, 40);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.route('**/guild-hall-artwork/e2e_embers**', route => route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') }));
}

test('a guild lays a floor in its hall and furnishes it from the bank', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { project, retry } = test.info();
  await enterGame(page, 'joiner');
  await withHallPicture(page);
  await openTab(page, 'map');
  await expect(page.locator('.room-status').getByRole('button', { name: 'Homes' })).toHaveCount(0);
  const hall = windowOf(page);
  await expectModalKeyboard(page, chipOf(page), hall);
  await chipOf(page).click();
  await expect(page.locator('.player-options-title')).toHaveText(`${carverGuild(project.name, retry).name}'s hall`);
  await expect(hall).toContainText('There is no floor here yet');
  await expect(hall).toContainText('The guild bank needs 88,500 more gold');
  const lay = hall.getByRole('button', { name: 'Lay it for 400 gold' });
  await expectTall(lay);
  await check(page, 'floors to lay');

  const footman = await secondPlayer(browser, 'footman');
  await openTab(footman, 'map');
  await expect(footman.locator('.room-status').getByRole('button', { name: /Training/ })).toBeVisible();
  await expect(chipOf(footman)).toHaveCount(0);

  await lay.click();
  await page.locator('.confirm-overlay').getByRole('button', { name: 'Lay it' }).click();
  await expect(hall.getByRole('heading', { name: HALL_FLOORS.boards.name })).toBeVisible();
  await expect(hall).toContainText('It holds 1,100 gold');
  await expect(hall.locator('.home-floor.styled').first()).toHaveClass(/has-art/);

  await chipOf(footman).click();
  const visited = windowOf(footman);
  await expect(visited).toContainText('There is no furniture here yet');
  await expect(visited.getByRole('button')).toHaveCount(1);

  await hall.getByRole('button', { name: `Place ${HOMES.table.name}` }).click();
  await expectTall(hall.getByRole('button', { name: 'Put it here' }), hall.getByRole('button', { name: 'One square right' }));
  await check(page, 'placing furniture');
  await hall.getByRole('button', { name: 'Put it here' }).click();
  await expect(visited).toContainText(`In this hall: ${HOMES.table.name}`);
  await hall.getByRole('button', { name: `Place ${HOMES.stool.name}` }).click();
  const square = hall.locator('[data-square="4,3"]');
  await scrollTo(square);
  await square.click();
  await expect(visited).toContainText(`In this hall: ${HOMES.table.name}, ${HOMES.stool.name}`);
  await expect(hall).toContainText('1 by 1, 3 in the guild bank');
  await scrollTo(hall.locator('.home-floor').first());
  await check(page, 'the own hall');
  await check(footman, 'a hall for a member');

  await hall.getByRole('button', { name: `${HOMES.stool.name}, column 5, row 4` }).click();
  await hall.getByRole('button', { name: 'To bank', exact: true }).click();
  await expect(hall).toContainText('1 by 1, 4 in the guild bank');
  await hall.getByRole('button', { name: 'Close' }).click();

  await openTab(page, 'social');
  const social = page.locator('#screen-social');
  await social.getByRole('tab', { name: /Guild/ }).click();
  const furnish = social.getByRole('button', { name: 'Furnish the hall' });
  await scrollTo(furnish);
  await page.screenshot(shot('hall-guild-panel'));
  await furnish.click();
  await expect(hall.getByRole('button', { name: new RegExp(`^${HOMES.table.name}, column`) })).toBeVisible();
  await hall.getByRole('button', { name: 'Close' }).click();
  await social.getByRole('button', { name: 'Guild log' }).click();
  await expect(page.getByRole('dialog', { name: 'Guild log' })).toContainText(`laid a floor in the guild hall: ${HALL_FLOORS.boards.name}, for 400 gold from the bank.`);
  await page.screenshot(shot('hall-guild-log'));
  await page.keyboard.press('Escape');
  await social.getByRole('button', { name: 'Guild bank' }).click();
  const bank = page.getByRole('dialog', { name: 'Guild bank' });
  await bank.locator('[data-bank-tab="log"]').click();
  await expect(bank).toContainText('spent 400 gold on the guild hall.');
  await expect(bank).toContainText('back from the guild hall.');
  await page.screenshot(shot('hall-bank-log'));
  await page.keyboard.press('Escape');

  await social.getByRole('button', { name: 'Manage guild' }).click();
  await page.getByRole('dialog', { name: 'Manage guild' }).getByRole('button', { name: /Rank settings/ }).click();
  const right = page.getByLabel('Furnish the guild hall from the bank').first();
  await scrollTo(right);
  await expect(right).toBeChecked();
  await page.screenshot(shot('hall-rank-settings'));
  await expectNoSidewaysScroll(page);
  await footman.context().close();
});
