import type { Locator, Page } from '@playwright/test';
import { ADMIN_EMAIL, COSMETICS, PAST_SEASONS, SEASON, heroName } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, splashGone, test } from './fixtures';

async function check(page: Page, name: string): Promise<void> {
  await expectNoAxeProblems(page, name);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

/** On the phone project, the same thing with the phone on its side. */
async function checkSideways(page: Page, name: string): Promise<void> {
  if (test.info().project.name !== 'phone') return;
  const upright = page.viewportSize()!;
  await page.setViewportSize({ width: 844, height: 390 });
  await check(page, `${name} sideways`);
  await page.setViewportSize(upright);
}

async function openSeasonTab(page: Page): Promise<Locator> {
  await openTab(page, 'social');
  await page.locator('#screen-social').getByRole('tab', { name: /People/ }).click();
  await page.getByRole('button', { name: 'Open the leaderboard' }).click();
  const board = page.getByRole('dialog', { name: 'Leaderboard' });
  await board.getByRole('tab', { name: 'Season' }).click();
  await expect(board.locator('.season-title')).toContainText(SEASON.name);
  return board;
}

test('a player reads the running season, its prizes and their own place', async ({ page }) => {
  const states: string[] = [];
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => { states.push(String(payload)); }));
  await enterGame(page, 'climber');
  const climber = heroName('climber', test.info().project.name);
  const board = await openSeasonTab(page);
  await expect(board.locator('.season-time')).toHaveText(/^Ends in 12 d( \d+ h)? \(/);
  await expect(board.locator('.season-own')).toContainText(/You: #\d{3} of \d{3} · [\d,]+ XP/);
  await expect(board).toContainText(`${COSMETICS.title.name} Title`);
  await expect(board).toContainText('Your character keeps everything when a season ends.');
  for (const tab of await board.getByRole('tab').all()) {
    await tab.scrollIntoViewIfNeeded();
    expect(await tab.locator('.ui-segment-label').evaluate(el => el.scrollWidth - el.clientWidth), 'a tab shows its whole name').toBeLessThanOrEqual(0);
  }
  await check(page, 'season');
  await checkSideways(page, 'season');
  const own = board.locator('.leaderboard-season .social-rank-row').last();
  await expect(own).toContainText(climber);
  await own.scrollIntoViewIfNeeded();
  await expect(own).toHaveClass(/self/);
  const first = board.locator('button.season-who').first();
  expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await check(page, 'season own row');

  const ladder = board.getByRole('combobox', { name: 'Ladder' });
  await ladder.focus();
  await ladder.selectOption({ label: 'Guild Halls' });
  await expect(ladder).toBeFocused();
  await expect(board.locator('.season-own')).toHaveText('Join a guild to take part in this ladder.');
  await expect(board.locator('.leaderboard-season .social-rank-row').first()).toContainText('Old Veterans');
  await check(page, 'season guild ladder');

  await board.getByRole('button', { name: 'Past seasons' }).click();
  await expect(board.locator('.season-title')).toHaveText(PAST_SEASONS[0]);
  await expect(board).toContainText('A former player');
  await check(page, 'season past');
  await board.getByRole('combobox', { name: 'Past season' }).selectOption({ index: 1 });
  await expect(board).toContainText('Nobody got a place on this ladder.');
  await page.keyboard.press('Escape');
  await expect(board).toBeHidden();
  await expectModalKeyboard(page, page.getByRole('button', { name: 'Open the leaderboard' }), board);
  expect(states.filter(text => text.includes('"type":"state"')).join('\n'), 'nothing of the season is pushed').not.toContain(SEASON.name);
});

test('a prize arrives by itself, and its notification opens the season it came from', async ({ page }) => {
  await enterGame(page, 'laureate');
  await page.getByRole('button', { name: /Notifications/ }).first().click();
  await page.locator('.notif-row-main').filter({ hasText: `${PAST_SEASONS[0]} is over` }).click();
  const board = page.getByRole('dialog', { name: 'Leaderboard' });
  await expect(board.getByRole('tab', { name: 'Season' })).toHaveAttribute('aria-selected', 'true');
  await expect(board.locator('.season-title')).toHaveText(PAST_SEASONS[0]);
  await expect(board.locator('.leaderboard-season .social-rank-row.self')).toContainText('You');
  await check(page, 'season won');
  await page.keyboard.press('Escape');
  await openTab(page, 'items');
  await page.locator('.hero-segments').getByText('Stats', { exact: true }).click();
  await page.locator('.hero-look-btn').click();
  await expect(page.getByRole('dialog', { name: 'Look' }).getByRole('button', { name: COSMETICS.badge.name, exact: true })).toBeVisible();
});

test('staff looking at a player see their season', async ({ page }) => {
  const climber = heroName('climber', test.info().project.name);
  await signInByApi(page, ADMIN_EMAIL);
  const { view } = await (await page.request.post('/api/admin/views', { data: { username: climber } })).json() as { view: { id: string } };
  await page.goto(`/index.html?view=${view.id}`);
  await splashGone(page);
  const board = await openSeasonTab(page);
  await expect(board.locator('.season-own')).toContainText('You: #');
  await expect(board.locator('.leaderboard-season .social-rank-row.self')).toContainText(climber);
  await page.screenshot({ path: test.info().outputPath('season-view.png') });
});

test('the World Manager makes a season in a draft and shows the one on this server', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`seasons ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('seasons');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="seasons"]').click();
  await expect(page.locator('#se-status')).toContainText(SEASON.name);

  await page.locator('#se-add').click();
  await page.locator('#sef-name').fill('Probe Frost');
  await page.locator('#sef-description').fill('Climb.');
  await expect(page.locator('#sef-once')).toBeHidden();
  await page.locator('#sef-add-ladder').click();
  await page.locator('.se-ladder-name').fill('Everyone');
  await page.locator('.se-add-reward').click();
  const prize = page.locator('.se-prize').first();
  await prize.selectOption({ index: 1 });
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('season-form.png') });
  await page.locator('.se-board').selectOption('guild_xp');
  await expect(page.locator('.se-min')).toBeHidden();
  await page.locator('#sef-save').click();
  await expect(page.locator('#sef-save')).toHaveCount(0);
  const made = page.getByRole('row').filter({ hasText: 'Probe Frost' });
  await expect(made).toContainText('Everyone (Guild XP)');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('seasons-tab.png') });
});
