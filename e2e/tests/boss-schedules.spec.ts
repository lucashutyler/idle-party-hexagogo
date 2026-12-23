import type { Page } from '@playwright/test';
import { lowContrastOf } from '../contrast';
import { ADMIN_EMAIL, BOSSES } from '../world';
import { bossNoticeId } from '../../shared/src/systems/BossScheduleTypes';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, splashGone, test } from './fixtures';

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

async function openOwnRoom(page: Page): Promise<void> {
  const map = page.locator('#game-container');
  await map.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
}

async function sideways(page: Page, name: string): Promise<void> {
  const upright = page.viewportSize()!;
  await page.setViewportSize({ width: 844, height: 390 });
  await expectNoSidewaysScroll(page);
  await shot(page, name);
  await page.setViewportSize(upright);
}

test('a player beats a timed boss once, and is told so', async ({ page }) => {
  const { name, roomName } = BOSSES.weak;
  await enterGame(page, 'slayer');
  await openTab(page, 'map');
  await expect(page.locator('.three-map-boss[data-look="paid"]')).toBeVisible({ timeout: 30_000 });
  await openOwnRoom(page);
  const card = page.getByRole('dialog', { name: roomName });
  await expect(card.locator('.boss-card')).toContainText(name);
  await expect(card.locator('.boss-card')).toContainText('You\'ve had your reward this time.');
  await expect(card.getByRole('button', { name: 'Fight it again' })).toHaveCount(0);
  await expectNoAxeProblems(page, 'room card with a beaten boss');
  await expectNoSidewaysScroll(page);
  await shot(page, 'paid card');
  await page.keyboard.press('Escape');
  await openTab(page, 'combat');
  await expect(page.locator('.boss-bar')).toHaveCount(0);
});

test('a player who lost goes from Battle to the room and tries again', async ({ page }) => {
  const { name, roomName } = BOSSES.deadly;
  await enterGame(page, 'beaten');
  const bar = page.locator('.boss-bar');
  await expect(bar).toContainText(name);
  await expect(bar).toContainText('Lost · tap to try again');
  await expect(bar).toContainText(/\d+ (h|min).* left/);
  await expect(bar).toContainText(roomName);
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'Battle with a timed boss');
  await shot(page, 'battle');
  await bar.click();
  const card = page.getByRole('dialog', { name: roomName });
  const again = card.getByRole('button', { name: 'Fight it again' });
  await expect(again).toBeVisible({ timeout: 30_000 });
  await expect(again).toBeInViewport({ ratio: 1 });
  await expect(card.locator('.room-view-forecast-text')).toContainText('Usual monsters:', { timeout: 30_000 });
  expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const parts = ['.boss-card-title', '.boss-card-time', '.boss-card-text', '.boss-card-status'];
  expect(await lowContrastOf(page, parts.map(selector => ({ selector, needs: 4.5 })), true)).toEqual([]);
  await expectNoAxeProblems(page, 'room card with a lost boss');
  await shot(page, 'lost card');
  const upright = page.viewportSize()!;
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 320, height: 480 });
  await openOwnRoom(page);
  await expect(again).toBeInViewport({ ratio: 1 });
  await shot(page, 'lost card on a short phone');
  await page.setViewportSize(upright);
  await sideways(page, 'lost card sideways');
  await again.click();
  const answer = card.locator('.room-view-notice');
  await expect(answer).toHaveText(`Your party fights 👹 ${name} next.`);
  await expect(answer).toBeInViewport({ ratio: 1 });
  expect(await answer.evaluate(el => { const { x, y, width, height } = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(x + width / 2, y + height / 2)); }), 'nothing covers the answer').toBe(true);
  await shot(page, 'answer on the card');
  await expect(card.locator('.boss-card-status')).toHaveText('Your party fights it next.');
  await expect(again).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Close' })).toBeFocused();
});

test('a player sees a fight with a boss, and one that is about to rise', async ({ page }) => {
  const { endless, coming } = BOSSES;
  await enterGame(page, 'duelist');
  const bar = page.locator('.boss-bar');
  await expect(bar).toContainText('+1 more');
  await expectNoSidewaysScroll(page);
  await shot(page, 'battle');
  await bar.click();
  const list = page.getByRole('dialog', { name: 'Timed bosses' });
  await expect(list).toContainText(endless.name);
  await expect(list).toContainText('rises in');
  await expectNoAxeProblems(page, 'timed boss list');
  await expectNoSidewaysScroll(page);
  await shot(page, 'list');
  await sideways(page, 'list sideways');
  await list.getByRole('button', { name: `Show ${coming.roomName}` }).click();
  const sheet = page.getByRole('region', { name: `Selected room: ${coming.roomName}` });
  await expect(sheet.locator('.room-sheet-boss')).toContainText(`${coming.name} · rises in`);
  await expect(sheet.locator('.room-sheet-sub-zone')).toBeInViewport({ ratio: 1 });
  await expect(sheet.locator('.room-sheet-forecast')).toContainText('Usual', { timeout: 30_000 });
  const boxOf = async (selector: string) => (await sheet.locator(selector).boundingBox())!;
  const [time, whole, sub, go] = [await boxOf('.room-sheet-boss-time'), (await sheet.boundingBox())!, await boxOf('.room-sheet-sub'), await boxOf('.room-sheet-go')];
  expect(time.x + time.width).toBeLessThanOrEqual(whole.x + whole.width);
  expect(sub.y + sub.height).toBeLessThanOrEqual(go.y);
  await expect(page.locator('.three-map-boss[data-look="coming"]')).toBeVisible();
  await expect(page.locator('.three-map-boss[data-look="up"]')).toBeVisible();
  await expectNoAxeProblems(page, 'room sheet with a timed boss');
  await expectNoSidewaysScroll(page);
  await shot(page, 'sheet');
  await sideways(page, 'sheet sideways');
  await sheet.getByRole('button', { name: 'Details' }).click();
  await expect(page.getByRole('dialog', { name: coming.roomName }).locator('.boss-card-status')).toHaveText('Be in this room when it rises to fight it.');
  await shot(page, 'coming card');
  await page.keyboard.press('Escape');
  await openOwnRoom(page);
  await expect(page.locator('.map-spoken')).toContainText(`Timed boss: ${endless.name}`);
  await expect(page.getByRole('dialog', { name: endless.roomName }).locator('.boss-card-status')).toHaveText('Your party is fighting it now.', { timeout: 30_000 });
  await shot(page, 'fighting card');
});

test('a player hears nothing of a boss in a room they have not found', async ({ page }) => {
  const states: string[] = [];
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => { states.push(String(payload)); }));
  await enterGame(page, 'screens');
  await expect.poll(() => states.filter(text => text.includes('"type":"state"')).length).toBeGreaterThan(0);
  await expect(page.locator('.combat-stage')).toBeVisible();
  await expect(page.locator('.boss-bar')).toHaveCount(0);
  for (const { name, roomName } of Object.values(BOSSES)) {
    expect(states.join('\n')).not.toContain(name);
    expect(states.join('\n')).not.toContain(roomName);
  }
});

test('a player turns boss notifications on, and a tapped one opens the room', async ({ page }) => {
  const { id, roomName } = BOSSES.coming;
  const states: string[] = [];
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => { states.push(String(payload)); }));
  await enterGame(page, 'duelist');
  const startOf = () => states.filter(text => text.includes(id)).map(text => (JSON.parse(text) as { bosses?: { id: string; startsAt: number }[] }).bosses?.find(boss => boss.id === id)?.startsAt).find(at => at !== undefined);
  await expect.poll(startOf).toBeDefined();

  const openSettings = async () => {
    await page.getByRole('button', { name: /^Settings/ }).first().click();
    await page.locator('#btn-notifications').click();
    return page.getByRole('dialog', { name: 'Notifications' });
  };
  const label = 'A timed boss is about to rise in a room you\'ve found';
  const settings = await openSettings();
  const inGame = settings.locator('input[data-event="boss_rising"][data-channel="in_app"]');
  await expect(inGame).toHaveAttribute('aria-label', new RegExp(label));
  await expect(settings.locator('input[data-event="boss_rising"]:checked')).toHaveCount(0);
  await expectNoAxeProblems(page, 'notification settings');
  await inGame.check();
  await settings.getByText(label).scrollIntoViewIfNeeded();
  await expectNoSidewaysScroll(page);
  await shot(page, 'notification settings');
  await expect.poll(() => states.some(text => text.includes('"boss_rising":["in_app"]'))).toBe(true);

  // The test site hands / with a query to the game server for the socket.
  await page.goto(`/index.html?notif=${bossNoticeId({ id, startsAt: startOf()! })}&event=boss_rising`);
  await expect(page.getByRole('region', { name: `Selected room: ${roomName}` })).toBeVisible({ timeout: 30_000 });
  await splashGone(page);
  await shot(page, 'tapped notification');
  await (await openSettings()).locator('input[data-event="boss_rising"][data-channel="in_app"]').uncheck();
});

test('an author schedules a timed boss in a draft', async ({ page }) => {
  const { project, retry } = test.info();
  const name = `Warden of ${project.name} ${retry}`;
  await signInByApi(page, ADMIN_EMAIL);
  const { version } = await (await page.request.post('/api/admin/versions', { data: { name } })).json() as { version: { id: string } };
  const query = `?versionId=${version.id}`;
  const monster = { id: 'e2e_king', name: 'Test King', hp: 50, damage: 1, damageType: 'physical', xp: 5, goldMin: 1, goldMax: 1, level: 3, tier: 'boss' };
  const encounter = { id: 'e2e_court', name: 'Test Court', type: 'explicit', placements: [{ monsterId: monster.id, gridPosition: 4 }] };
  expect((await page.request.put(`/api/admin/monsters/${monster.id}${query}`, { data: monster })).status()).toBe(200);
  expect((await page.request.put(`/api/admin/encounters/${encounter.id}${query}`, { data: encounter })).status()).toBe(200);

  await page.goto('/admin');
  await page.locator('#status-version-select').selectOption(version.id);
  if (isPhone()) await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.locator('[data-tab="boss-schedules"]').click();
  await page.getByRole('button', { name: '+ Add Timed Boss' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('What players read').fill('Rises from the pond.');
  await page.locator('#bsf-encounter').selectOption({ label: encounter.name });
  await page.locator('#bsf-room').selectOption({ index: 3 });
  await page.locator('#wef-kind').selectOption('weekly');
  await page.locator('.wef-day[value="6"]').check();
  await page.getByRole('button', { name: '+ Add item' }).click();
  await page.locator('.hn-loot-row select').first().selectOption({ index: 1 });
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('boss form.png') });
  await page.getByRole('button', { name: 'Add', exact: true }).click();

  const row = page.getByRole('row', { name: new RegExp(name) });
  await expect(row).toContainText('Sat at 18:00 UTC for 60 min');
  await expect(row).toContainText('1 item');
  await page.screenshot({ path: test.info().outputPath('boss tab.png') });
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#wef-kind')).toHaveValue('weekly');
  await expect(page.locator('.wef-day[value="6"]')).toBeChecked();
});
