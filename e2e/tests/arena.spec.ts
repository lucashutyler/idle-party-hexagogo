import type { Locator, Page } from '@playwright/test';
import { ADMIN_EMAIL, ARENA, CLOSED_ARENA, COSMETICS, CUPS, heroName, type HeroRole } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, secondPlayer, signInByApi, splashGone, test } from './fixtures';

const ownName = (role: HeroRole): string => heroName(role, test.info().project.name, test.info().retry);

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

async function expectBigButtons(window: Locator): Promise<void> {
  for (const button of await window.locator('.arena-body button').all()) {
    const box = (await button.boundingBox())!;
    expect.soft(Math.min(box.height, box.width), `${await button.textContent()} is easy to tap`).toBeGreaterThanOrEqual(44);
  }
}

async function openFromSettings(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /^Settings/ }).first().click();
  await page.locator('#btn-arena').click();
  const arena = page.getByRole('dialog', { name: 'Arena', exact: true });
  await expect(arena.getByRole('combobox', { name: 'Arena' })).toHaveValue(ARENA.id);
  return arena;
}

async function openLeaderboardArena(page: Page): Promise<Locator> {
  await openTab(page, 'social');
  await page.locator('#screen-social').getByRole('tab', { name: /People/ }).click();
  await page.getByRole('button', { name: 'Open the leaderboard' }).click();
  const board = page.getByRole('dialog', { name: 'Leaderboard' });
  await board.getByRole('tab', { name: 'Arena' }).click();
  await expect(board.getByRole('combobox', { name: 'Arena' })).toHaveValue(ARENA.id);
  return board;
}

test('a party signs up once everyone agrees, enters a tournament and withdraws', async ({ page, browser }) => {
  const [champion, squire] = [ownName('champion'), ownName('squire')];
  await enterGame(page, 'champion');
  const arena = await openFromSettings(page);
  await expect(arena).toContainText('Teams of 2 · level 5 or higher · a match every day');
  await expect(arena.locator('.arena-cell-taken')).toHaveCount(2);
  await check(page, 'arena sign up');
  await checkSideways(page, 'arena sign up');
  await arena.getByRole('button', { name: 'Sign up my party' }).click();
  await expect(arena).toContainText('You asked your party to sign up');
  await expect(arena.locator('.arena-members li').filter({ hasText: squire })).toContainText('Not answered yet');

  const mate = await secondPlayer(browser, 'squire');
  await mate.getByRole('button', { name: /Notifications/ }).first().click();
  await mate.locator('.notif-row-main').filter({ hasText: ARENA.name }).click();
  const invite = mate.getByRole('dialog', { name: 'Arena', exact: true });
  await expect(invite).toContainText(`${champion} asks you to sign up together`);
  await expect(invite.getByText('Sign up', { exact: true })).toHaveCount(0);
  await expect(invite.getByText('Everyone has 10 times their usual health.')).toBeVisible();
  await expectBigButtons(invite);
  await check(mate, 'arena invite');
  await invite.getByRole('button', { name: 'Join the team' }).click();
  await expect(invite.locator('.arena-own')).toContainText('Rating 1,000');
  await expect(invite).toContainText(`${champion} signed the team up and can change its places.`);
  await expect(invite.getByRole('button', { name: 'Use our party places' })).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(arena).toBeHidden();
  await page.locator('#btn-arena').click();
  await expect(arena.locator('.arena-own')).toContainText('No matches yet');
  await expect(arena.locator('.arena-cell-taken .arena-cell-level')).toHaveCount(2);
  await arena.getByRole('button', { name: 'Use our party places' }).click();
  await expect(arena.locator('[aria-disabled="true"]')).toHaveCount(0);
  await expect(arena.getByRole('alert')).toHaveCount(0);
  await check(page, 'arena new team');
  await arena.getByRole('tab', { name: 'Tournaments' }).click();
  const cup = arena.locator('.arena-cup').filter({ hasText: CUPS.open });
  await cup.getByRole('button', { name: 'Enter my team' }).click();
  await expect(cup).toContainText('Yours is in.');
  await expect(cup).toContainText(`${COSMETICS.title.name} Title`);
  await cup.scrollIntoViewIfNeeded();
  await check(page, 'arena entered');

  await arena.getByRole('tab', { name: 'Team' }).click();
  await arena.getByRole('button', { name: 'Withdraw team' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(arena.getByRole('button', { name: 'Sign up my party' })).toBeVisible();
  await mate.context().close();
});

test('a player reads their matches, a fight that was really fought, the bracket and the ladder', async ({ page }) => {
  const states: string[] = [];
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => { states.push(String(payload)); }));
  const [captain, mate] = [ownName('gladiator'), ownName('myrmidon')];
  await enterGame(page, 'gladiator');
  const arena = await openFromSettings(page);
  await expect(arena.locator('.arena-own')).toContainText(/Rating 1,\d+ · place \d/);
  await expect(arena.locator('.arena-status').first()).toHaveText(/^Next matches in .+ \(/);
  await expectBigButtons(arena);
  await check(page, 'arena team');
  await checkSideways(page, 'arena team');
  const old = arena.locator('.arena-match').filter({ hasText: 'A former player' });
  await expect(old).toContainText('Won · Rating +14');
  await old.scrollIntoViewIfNeeded();
  await check(page, 'arena matches');
  const read = old.getByRole('button', { name: /^Read log: Won against A former player/ });
  await read.click();
  const log = page.getByRole('dialog', { name: 'Match log' });
  await expect(log.locator('.arena-lineup').first()).toContainText('Your team');
  await expect(log.locator('.arena-lineup').first()).toContainText(captain);
  await expect(log).toContainText('Time ran out after 180 seconds. The team with more health left won.');
  await log.getByRole('button', { name: 'Healing' }).click();
  await expect(log.locator('.log-entry')).toHaveCount(1);
  await check(page, 'arena match log');
  await checkSideways(page, 'arena match log');
  await page.keyboard.press('Escape');
  await expect(log).toBeHidden();
  await expect(read).toBeFocused();

  await arena.getByRole('tab', { name: 'Tournaments' }).click();
  const cup = arena.locator('.arena-cup').filter({ hasText: CUPS.running });
  await expect(cup).toContainText(/Next round in/);
  await expect(cup.locator('.arena-round-name')).toHaveText(['Round 1', 'Semi-finals', 'Final']);
  await expect(cup.locator('.arena-round').first().locator('.arena-through')).toHaveCount(4);
  await expect(cup.locator('[data-own="1"]').first()).toContainText(mate);
  await expect(cup.locator('.arena-round').last()).toContainText('Not known yet');
  await check(page, 'arena bracket');
  await cup.locator('.arena-bracket').scrollIntoViewIfNeeded();
  await check(page, 'arena bracket rounds');
  await checkSideways(page, 'arena bracket rounds');

  await arena.getByRole('tab', { name: 'Team' }).click();
  const fought = arena.locator('.arena-match').filter({ hasText: `${CUPS.running}, round 1` });
  if (await fought.count() > 0) {
    await fought.first().getByRole('button').click();
    await expect(log.locator('.arena-cell-taken')).toHaveCount(4);
    expect(await log.locator('.log-entry').count()).toBeGreaterThan(5);
    await check(page, 'arena real log');
    await page.keyboard.press('Escape');
  }

  await arena.getByRole('tab', { name: 'Ladder' }).click();
  await expect(arena.locator('.arena-row.self')).toContainText('Your team');
  await expectBigButtons(arena);
  await check(page, 'arena ladder');
  const picker = arena.getByRole('combobox', { name: 'Arena' });
  await picker.focus();
  await picker.selectOption({ label: CLOSED_ARENA.name });
  await expect(picker).toBeFocused();
  await expect(arena).toContainText('This arena is closed for now.');
  await expect(arena).toContainText('No team has signed up yet.');
  await expect(arena.getByRole('tab', { name: 'Tournaments' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expectModalKeyboard(page, page.locator('#btn-arena'), arena);
  expect(states.filter(text => text.includes('"type":"state"')).join('\n'), 'nothing of the arena is pushed').not.toContain(ARENA.name);
});

test('anyone sees the ladder on the leaderboard and can open a player from it', async ({ page }) => {
  await enterGame(page, 'climber');
  const board = await openLeaderboardArena(page);
  const first = board.locator('.arena-row').first();
  await expect(first).toContainText(/\d wins, \d loss/);
  await expectBigButtons(board);
  await check(page, 'arena leaderboard');
  await checkSideways(page, 'arena leaderboard');
  await first.locator('.arena-who').first().click();
  await expect(page.getByRole('button', { name: 'View Player' })).toBeVisible();
  await page.keyboard.press('Escape');
  await board.getByRole('button', { name: 'Sign up or read more' }).click();
  await expect(page.getByRole('dialog', { name: 'Arena', exact: true })).toContainText('You need a party of exactly 2 players. You are on your own.');
});

test('staff looking at a player see their arena and can change nothing', async ({ page }) => {
  const captain = ownName('gladiator');
  await signInByApi(page, ADMIN_EMAIL);
  const { view } = await (await page.request.post('/api/admin/views', { data: { username: captain } })).json() as { view: { id: string } };
  await page.goto(`/index.html?view=${view.id}`);
  await splashGone(page);
  const board = await openLeaderboardArena(page);
  await board.getByRole('button', { name: 'My team and matches' }).click();
  const arena = page.getByRole('dialog', { name: 'Arena', exact: true });
  await expect(arena.locator('.arena-own')).toContainText('Rating');
  await arena.locator('.arena-match').filter({ hasText: 'A former player' }).getByRole('button').click();
  const log = page.getByRole('dialog', { name: 'Match log' });
  await expect(log.locator('.arena-cell-taken[data-self="1"]')).toContainText(captain);
  await page.keyboard.press('Escape');
  await arena.getByRole('button', { name: 'Use our party places' }).click();
  await expect(arena.getByRole('alert')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('arena-view.png') });
});

test('the World Manager shows an arena on this server and changes it in a draft', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`arenas ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('arenas');
  const show = async (tab: string): Promise<void> => {
    if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
    await page.locator(`.admin-sidebar-btn[data-tab="${tab}"]`).click();
  };
  await show('arenas');
  await expect(page.locator('#admin-content, body').first()).toContainText(ARENA.name);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('arenas-tab.png'), fullPage: true });
  await page.locator(`.ar-edit[data-id="${ARENA.id}"]`).click();
  await expect(page.locator('#arf-name')).toHaveValue(ARENA.name);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('arena-form.png') });
  await page.locator('#arf-name').fill('The Mended Ring');
  await page.locator('#arf-save').click();
  await expect(page.locator('#arf-save')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'The Mended Ring' })).toBeVisible();

  await show('seasons');
  await page.locator('#se-add').click();
  await page.locator('#sef-add-ladder').click();
  await page.locator('.se-board').selectOption('arena');
  await expect(page.locator('.se-ladder').getByRole('combobox', { name: /arena/i }).last()).toBeVisible();
  await page.locator('.se-board').scrollIntoViewIfNeeded();
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('season-arena.png') });
});
