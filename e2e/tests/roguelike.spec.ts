import type { Locator, Page } from '@playwright/test';
import { ADMIN_EMAIL, BOONS, ROGUELIKES, heroName } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, secondPlayer, signInByApi, splashGone, test } from './fixtures';

const track = (page: Page): Locator => page.locator('.run-track');
const picker = (page: Page): Locator => page.getByRole('dialog', { name: 'Choose a boon' });
const options = (page: Page): Locator => picker(page).locator('.boon-option');
const card = (page: Page): Locator => page.locator('.dungeon-result-modal');

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

async function fits(page: Page, name: string, tappable: string): Promise<void> {
  await expectNoSidewaysScroll(page);
  const boxes = await page.evaluate(selector => [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).map((el) => {
    const { left, right, height } = el.getBoundingClientRect();
    return { text: el.textContent, ok: height >= 43.5 && left >= 0 && right <= window.innerWidth && el.scrollWidth <= el.clientWidth + 1 };
  }), tappable);
  expect(boxes.length, name).toBeGreaterThan(0);
  expect.soft(boxes.filter(box => !box.ok), `too small, off the screen or cut off in ${name}`).toEqual([]);
  await shot(page, name);
}

async function sideways(page: Page, look: () => Promise<void>): Promise<void> {
  const upright = page.viewportSize()!;
  await page.setViewportSize({ width: 844, height: 390 });
  await look();
  await page.setViewportSize(upright);
}

async function enterDungeon(page: Page, name: string): Promise<Locator> {
  await openTab(page, 'map');
  await page.locator('.room-status-chip', { hasText: name }).click();
  return page.locator('.dungeon-entry-modal');
}

/** Taps meant for what was there before don't choose, so a player's tap comes a moment later. */
async function choose(page: Page, option = options(page).first()): Promise<void> {
  await page.waitForTimeout(500);
  await option.click();
}

test('a lone player reads the rules, picks boons and loses the pot', async ({ page }) => {
  test.setTimeout(240_000);
  await enterGame(page, 'delver');
  const entry = await enterDungeon(page, ROGUELIKES.long.name);
  await expect(entry).toContainText('12 floors · different every run');
  await expect(entry).toContainText('Coins and items go into a pot');
  await expect(entry).toContainText('before boons and twists', { timeout: 30_000 });
  await expectNoAxeProblems(page, 'entry popup');
  await fits(page, 'entry popup', '.dungeon-entry-actions button');
  await entry.getByRole('button', { name: 'Enter', exact: true }).click();

  await expect(track(page)).toContainText('Floor 1 of 12');
  await track(page).click();
  const run = page.getByRole('dialog', { name: ROGUELIKES.long.name });
  await expect(run).toContainText('This floor: Fog off the Water');
  await expect(run).toContainText('None yet');
  await run.getByRole('button', { name: 'Close' }).click();

  await expect(picker(page), 'opens by itself').toBeVisible({ timeout: 60_000 });
  await expect(options(page)).toHaveCount(3);
  await expect(picker(page)).toContainText('Next: Floor 2 of 12');
  await expect(picker(page)).toContainText('1 item');
  await expect.poll(() => picker(page).evaluate(el => el.contains(document.activeElement))).toBe(true);
  await expectNoAxeProblems(page, 'picker', ['.boon-overlay']);
  await fits(page, 'picker', '.boon-picker button:not(.item-popup-close)');
  await choose(page, options(page).filter({ hasText: BOONS[0].name }));
  await expect(picker(page)).toBeHidden();
  await expect(page.locator('.toast')).toContainText(`Boon taken: ${BOONS[0].name}. Your party: +10% damage`);

  await expect(picker(page)).toBeVisible({ timeout: 60_000 });
  await expect(options(page).filter({ hasText: BOONS[0].name })).toContainText('You have it once already');
  if (isPhone()) await sideways(page, () => fits(page, 'picker sideways', '.boon-picker button:not(.item-popup-close)'));
  await page.keyboard.press('Escape');
  await expect(picker(page)).toBeHidden();
  await expect(track(page)).toContainText('Choose a boon');
  await shot(page, 'choice put off');
  if (isPhone()) {
    await sideways(page, async () => {
      await expect(page.locator('.combat-run-open')).toContainText('Choose a boon');
      await shot(page, 'choice put off sideways');
    });
  }
  await page.waitForTimeout(1500);
  await expect(picker(page), 'stays closed').toBeHidden();
  await track(page).click();
  await choose(page, picker(page).getByRole('button', { name: 'Leave the run' }));
  const leave = page.getByRole('alertdialog', { name: 'Leave the dungeon?' });
  await expect(leave).toContainText(/you lose your pot: [\d,]+ gold and 2 items/);
  await shot(page, 'leaving');
  await leave.getByRole('button', { name: 'Stay' }).click();
  await choose(page);
  await expect(picker(page)).toBeHidden();

  await expect(track(page)).toContainText('Floor 3 of 12');
  await track(page).click();
  await expect(run.getByRole('listitem').first()).toBeVisible();
  await expectNoAxeProblems(page, 'run window', ['.run-window-overlay']);
  await shot(page, 'run window');
  await run.getByRole('button', { name: 'Close' }).click();
  await expectNoAxeProblems(page, 'battle in a run', ['.combat-dungeon-track', '.combat-header']);
  await fits(page, 'battle in a run', '.run-track');
  if (isPhone()) await sideways(page, () => shot(page, 'battle sideways'));

  for (let floor = 4; floor <= ROGUELIKES.long.easyFloors + 1; floor++) {
    await expect(picker(page)).toBeVisible({ timeout: 60_000 });
    await expect(picker(page)).toContainText(`Next: Floor ${floor} of 12`);
    await choose(page);
    await expect(picker(page)).toBeHidden();
  }
  await expect(card(page)).toBeVisible({ timeout: 60_000 });
  await expect(card(page)).toContainText('the pot is lost with it');
  await expect(card(page)).toContainText('Lost with the pot');
  await expectNoAxeProblems(page, 'lost run', ['.dungeon-result-overlay']);
  await fits(page, 'lost run', '.dungeon-result-actions button');
});

test('the World Manager edits a roguelike dungeon, and asks before floors are lost', async ({ page }) => {
  test.setTimeout(120_000);
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  const asked: string[] = [];
  page.on('dialog', (dialog) => {
    asked.push(dialog.message());
    void (dialog.type() === 'confirm' ? dialog.dismiss() : dialog.accept(`roguelike ${test.info().project.name} ${test.info().retry}`));
  });
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('roguelike');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="dungeons"]').click();
  const open = (name: string) => page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Edit' }).click();

  await open(ROGUELIKES.long.name);
  const form = page.locator('#df-roguelike');
  const boon = form.locator('.rl-boon').first();
  await expect(boon.locator('.rl-boon-name')).toBeHidden();
  await expect(boon.locator('summary')).toContainText('+10% damage');
  await boon.locator('summary').click();
  await expect(boon.locator('.rl-boon-name')).toBeVisible();
  await expectNoAxeProblems(page, 'roguelike editor', ['#df-roguelike']);
  await expectNoSidewaysScroll(page);
  await shot(page, 'boon editor');
  await form.getByRole('button', { name: 'Roll a sample' }).click();
  await expect(form.locator('.rl-sample-result li')).toHaveCount(12);
  await page.locator('#df-cancel').click();

  await open('Test Vault');
  await page.locator('#df-kind').selectOption('roguelike');
  await form.locator('.rl-floor-count').fill('1');
  await form.locator('.rl-add-band').click();
  await form.locator('.rl-add-enc').click();
  for (const [index, id] of ['one', 'two'].entries()) {
    await form.locator('.rl-add-boon').click();
    const added = form.locator('.rl-boon').nth(index);
    await expect(added.locator('.rl-boon-id')).toBeFocused();
    await added.locator('.rl-boon-id').fill(id);
    await added.locator('.rl-boon-name').fill(id);
    await added.locator('[data-field="damagePercent"]').fill('5');
  }
  await page.locator('#df-save').click();
  await expect.poll(() => asked.at(-1)).toBe('Its fixed floor will be removed. Save it as a roguelike?');
  await expect(form).toBeVisible();
});

test('a party votes, staff only look, and the pot is paid at the end', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { project, retry } = test.info();
  await enterGame(page, 'caver');
  const friend = await secondPlayer(browser, 'torch');
  await openTab(friend, 'map');
  await page.locator('.party-prompt-dismiss').click();

  const staffContext = await browser.newContext({ ...project.use, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const staff = await staffContext.newPage();
  await signInByApi(staff, ADMIN_EMAIL);
  const started = await staff.request.post('/api/admin/views', { data: { username: heroName('caver', project.name, retry) } });
  const { view } = await started.json() as { view: { id: string } };
  await staff.goto(`/index.html?view=${view.id}`);
  await splashGone(staff);
  await openTab(staff, 'combat');

  const entry = await enterDungeon(page, ROGUELIKES.short.name);
  await entry.getByRole('button', { name: 'Enter', exact: true }).click();
  await expect(picker(page)).toBeVisible({ timeout: 60_000 });
  const toast = friend.locator('.toast', { hasText: 'Choose a boon' });
  await expect(toast, 'a member elsewhere is asked without being interrupted').toBeVisible();
  await expect(picker(staff), 'staff who look at a game are not asked').toBeHidden();
  await expect(track(staff)).toContainText('Choose a boon');
  await track(staff).click();
  await choose(staff);
  await expect(staff.locator('.toast', { hasText: 'only looking' })).toBeVisible();

  await toast.click();
  await expect(friend.locator('#screen-combat')).toBeVisible();
  await expect(picker(friend)).not.toContainText('Leave the run');
  const mine = options(page).nth(0);
  await choose(page, mine);
  await expect(mine).toHaveAttribute('aria-pressed', 'true');
  await expect(picker(page).locator('.boon-status')).toContainText('You can change it until everyone here has chosen.');
  await expect(options(friend).nth(0)).toContainText('1 vote');
  await shot(page, 'voted');
  await shot(friend, 'a vote to see');
  await options(friend).nth(1).click();
  for (const player of [page, friend]) await expect(picker(player)).toBeHidden();
  await expect(picker(staff)).toBeHidden();

  await expect(picker(friend), 'opens by itself on Battle').toBeVisible({ timeout: 60_000 });
  await page.reload();
  await splashGone(page);
  await expect(picker(page), 'asked again after a reload').toBeVisible();
  for (const player of [friend, page]) await choose(player);

  for (const player of [page, friend]) {
    await expect(card(player)).toBeVisible({ timeout: 60_000 });
    await expect(card(player)).toContainText('3 of 3 floors cleared');
    await expect(card(player)).toContainText(/\+[\d,]+ gold/);
    await expect(card(player)).not.toContainText('Lost');
  }
  await expect(staff.locator('.toast'), 'staff get no card and no wrong word instead').toHaveCount(0);
  await fits(page, 'cleared', '.dungeon-result-actions button');
  await Promise.all([staffContext.close(), friend.context().close()]);
});
