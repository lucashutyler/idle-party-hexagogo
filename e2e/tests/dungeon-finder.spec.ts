import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, FINDER_DUNGEONS, finderDungeon, heroName, type HeroRole } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, openTab, secondPlayer, signInByApi, splashGone, test } from './fixtures';

async function check(page: Page, name: string): Promise<void> {
  await expectNoAxeProblems(page, name);
  await expectNoSidewaysScroll(page);
  const cut = await page.evaluate(() => [...document.querySelectorAll('.finder-modal button, #dungeon-finder-line')]
    .filter(el => el.checkVisibility() && !el.matches('.player-options-close'))
    .filter(el => el.getBoundingClientRect().height < 44 || el.scrollWidth > el.clientWidth + 1)
    .map(el => el.textContent));
  expect.soft(cut, `buttons too small or cut off on ${name}`).toEqual([]);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

const line = (page: Page) => page.locator('#dungeon-finder-line');
const found = (page: Page) => page.getByRole('dialog', { name: 'Group found' });
const group = (page: Page) => page.getByRole('dialog', { name: 'Your dungeon group' });
const readyCheck = (page: Page) => page.getByRole('dialog', { name: 'Are you ready?' });

async function look(page: Page): Promise<void> {
  await openTab(page, 'social');
  await page.locator('#screen-social').getByRole('button', { name: 'Find a dungeon group' }).click();
  const choice = page.getByRole('dialog', { name: 'Find a dungeon group' });
  await choice.getByRole('checkbox', { name: new RegExp(finderDungeon(test.info().project.name).name) }).check();
  await choice.getByRole('button', { name: 'Find a group' }).click();
  await expect(choice).toBeHidden();
}

test('three strangers find each other, meet and go in together', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { project, retry } = test.info();
  const dungeon = finderDungeon(project.name);
  const name = (role: HeroRole) => heroName(role, project.name, retry);
  await enterGame(page, 'seeker');
  const [ally, stranger] = await Promise.all([secondPlayer(browser, 'ally'), secondPlayer(browser, 'stranger')]);

  await openTab(page, 'social');
  const opener = page.locator('#screen-social').getByRole('button', { name: 'Find a dungeon group' });
  const choice = page.getByRole('dialog', { name: 'Find a dungeon group' });
  await expectModalKeyboard(page, opener, choice);
  await opener.click();
  await expect(choice.getByRole('button', { name: 'Find a group' })).toBeDisabled();
  await expect(choice.getByRole('checkbox')).toHaveCount(FINDER_DUNGEONS.length);
  await choice.getByRole('checkbox', { name: new RegExp(dungeon.name) }).check();
  await check(page, 'choosing a dungeon');
  await choice.getByRole('button', { name: 'Find a group' }).click();
  await expect(choice).toBeHidden();
  await expect(line(page)).toContainText('Looking for a group');
  await expect(line(page)).toContainText(dungeon.name);
  await check(page, 'looking for a group');
  await openTab(page, 'map');
  await check(page, 'looking for a group on the map');

  const staffContext = await browser.newContext({ ...project.use, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const staff = await staffContext.newPage();
  await signInByApi(staff, ADMIN_EMAIL);
  const started = await staff.request.post('/api/admin/views', { data: { username: name('seeker') } });
  const { view } = await started.json() as { view: { id: string } };
  await staff.goto(`/index.html?view=${view.id}`);
  await splashGone(staff);
  await expect(line(staff)).toContainText('Looking for a group');

  await line(page).click();
  await expect(choice.getByRole('checkbox', { name: new RegExp(dungeon.name) })).toBeChecked();
  await choice.getByRole('button', { name: 'Stop looking' }).click();
  await expect(line(page)).toBeHidden();
  await look(page);
  await page.reload();
  await splashGone(page);
  await expect(line(page), 'still in line after a reload').toContainText('Looking for a group');

  await look(ally);
  await openTab(stranger, 'map');
  await stranger.locator('.room-status-chip', { hasText: dungeon.name }).click();
  const entry = stranger.locator('.dungeon-entry-modal');
  const find = entry.getByRole('button', { name: 'Find a group' });
  await expect(find).toBeVisible();
  await expectNoAxeProblems(stranger, 'dungeon popup');
  await stranger.screenshot({ path: test.info().outputPath('dungeon-popup.png') });
  await find.click();
  const strangerChoice = stranger.getByRole('dialog', { name: 'Find a dungeon group' });
  await expect(strangerChoice.getByRole('checkbox', { name: new RegExp(dungeon.name) })).toBeChecked();
  await strangerChoice.getByRole('button', { name: 'Find a group' }).click();

  for (const player of [page, ally, stranger]) {
    await expect(found(player)).toBeVisible();
    await expect(found(player).getByRole('listitem')).toHaveCount(3);
    for (const role of ['seeker', 'ally', 'stranger'] as const) await expect(found(player), 'nobody is named yet').not.toContainText(name(role));
  }
  await expect(line(staff)).toContainText('Tap to answer');
  await expect(found(staff), 'staff who look at a game are not asked').toBeHidden();
  await line(staff).click();
  await found(staff).getByRole('button', { name: 'Accept' }).click();
  await expect(staff.locator('.toast').first()).toBeVisible();
  await expect(found(staff).getByRole('button', { name: 'Accept' })).toBeEnabled();
  await expect(found(staff)).toContainText('0 of 3 said yes');
  await staffContext.close();
  await check(page, 'group found');
  await page.keyboard.press('Escape');
  await expect(found(page)).toBeHidden();
  await expect(line(page)).toContainText('Tap to answer');
  await page.reload();
  await splashGone(page);
  await expect(found(page), 'asked again after a reload').toBeVisible();
  await expect(found(page).getByText(/Answer within \d+ seconds?\./)).toBeVisible();
  await found(page).getByRole('button', { name: 'Accept' }).click();
  await expect(found(page).getByRole('button', { name: 'Accepted' })).toBeDisabled();
  await check(page, 'accepted');
  await found(ally).getByRole('button', { name: 'Accept' }).click();
  await found(stranger).getByRole('button', { name: 'Accept' }).click();

  await expect(group(ally)).toContainText(name('seeker'));
  await check(ally, 'gathering');
  await ally.reload();
  await splashGone(ally);
  await expect(line(ally), 'still in the group after a reload').toContainText(/gathering|Are you ready/);

  for (const player of [page, ally, stranger]) await expect(readyCheck(player)).toBeVisible({ timeout: 120_000 });
  await check(page, 'ready');
  await readyCheck(page).getByRole('button', { name: 'Ready', exact: true }).click();
  await expect(readyCheck(page).getByRole('button', { name: 'You\'re ready' })).toBeDisabled();
  await readyCheck(ally).getByRole('button', { name: 'Ready', exact: true }).click();
  await stranger.reload();
  await splashGone(stranger);
  await expect(readyCheck(stranger), 'asked again after a reload').toBeVisible();
  await expect(readyCheck(stranger).getByRole('listitem').filter({ hasText: name('ally') })).toContainText('Ready');
  await check(stranger, 'last one to be ready');
  await readyCheck(stranger).getByRole('button', { name: 'Ready', exact: true }).click();

  for (const player of [page, ally, stranger]) {
    await expect(readyCheck(player)).toBeHidden();
    await expect(line(player)).toBeHidden();
    await expect(player.locator('#screen-combat')).toBeVisible();
    await expect(player.locator('#screen-combat')).toContainText(dungeon.name);
  }
  await Promise.all([ally.context().close(), stranger.context().close()]);
});
