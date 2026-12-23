import type { Locator, Page } from '@playwright/test';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, secondPlayer, test } from './fixtures';
import { ENHANCED_VEST, heroName } from '../world';

const project = (): string => test.info().project.name;

async function checkWindow(page: Page, name: string): Promise<void> {
  await expectNoAxeProblems(page, name);
  await expectNoSidewaysScroll(page);
}

async function openRoomHere(page: Page): Promise<Locator> {
  await openTab(page, 'map');
  await expect(page.locator('.three-world-map')).toBeVisible();
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  const room = page.getByRole('dialog', { name: /Town Square/ });
  await expect(room).toBeVisible();
  return room;
}

test('room view', async ({ page }) => {
  await enterGame(page, 'view');
  await openTab(page, 'map');
  await expect(page.locator('.three-world-map')).toBeVisible();
  const map = page.locator('#game-container');
  const room = page.getByRole('dialog', { name: /Town Square/ });
  await expectModalKeyboard(page, map, room);
  await map.focus();
  await page.keyboard.press('Enter');
  await checkWindow(page, 'room view');
});

test('shop, and an item in it', async ({ page }) => {
  await enterGame(page, 'shop');
  const room = await openRoomHere(page);
  await room.getByRole('button', { name: /Test Shop/ }).focus();
  await page.keyboard.press('Enter');
  const shop = page.getByRole('dialog', { name: 'Test Shop' });
  await expect(shop).toBeVisible();
  await checkWindow(page, 'shop');
  await expect(shop).toMatchAriaSnapshot({ name: 'shop.yml' });
  await shop.getByRole('button', { name: /Leather Vest/ }).first().focus();
  await page.keyboard.press('Enter');
  await expect(shop.getByRole('button', { name: 'One more' })).toBeVisible();
  await checkWindow(page, 'shop item');
  await expect.poll(() => shop.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(shop).toBeHidden();
});

test('talking to someone, and the quest log', async ({ page }) => {
  await enterGame(page, 'quests');
  const room = await openRoomHere(page);
  await room.getByRole('button', { name: /Test Tanner/ }).focus();
  await page.keyboard.press('Enter');
  const talk = page.locator('.npc-talk-modal');
  await expect(talk).toBeVisible();
  await expect.poll(() => talk.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await checkWindow(page, 'talk');
  await talk.getByRole('button', { name: /Accept/ }).first().click();
  await expect(talk.getByRole('button', { name: /Accept/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(talk).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('.room-view')).toBeHidden();

  const opener = page.getByRole('button', { name: /^Quests/ }).filter({ visible: true }).first();
  const log = page.getByRole('dialog', { name: 'Quest Log' });
  await expectModalKeyboard(page, opener, log);
  await opener.click();
  await expect(log.getByText('Pelts for the Tanner').first()).toBeVisible();
  await checkWindow(page, 'quest log');
});

test('item popup', async ({ page }) => {
  await enterGame(page, 'items');
  await openTab(page, 'items');
  const item = page.locator('.item-cell').filter({ hasText: 'Leather Vest' });
  await expect(item).toHaveAccessibleName('2 Common Leather Vest');
  const popup = page.locator('.item-popup');
  await expectModalKeyboard(page, item, popup);
  await item.click();
  await checkWindow(page, 'item popup');
});

test('crafting', async ({ page }) => {
  await enterGame(page, 'craft');
  await openTab(page, 'craft');
  await expect(page.locator('.craft-recipe-card').first()).toBeVisible();
  const media = page.locator('.craft-recipe-media').first();
  const popup = page.locator('.item-popup');
  await expectModalKeyboard(page, media, popup);
  await media.click();
  await checkWindow(page, 'recipe item');
});

test('party and people', async ({ page, browser }) => {
  const mate = await secondPlayer(browser, 'mate');
  await enterGame(page, 'people');
  await openTab(page, 'social');
  const social = page.locator('#screen-social');
  const mateName = heroName('mate', project());
  await expect(social.getByText(mateName).first()).toBeVisible();
  await checkWindow(page, 'party of two');
  await social.getByRole('tab', { name: /People/ }).click();
  const row = social.getByRole('button', { name: new RegExp(mateName) }).first();
  await expect(row).toBeVisible();
  await checkWindow(page, 'people');
  const menu = page.getByRole('dialog', { name: 'Player menu' });
  await expectModalKeyboard(page, row, menu);
  await row.click();
  await checkWindow(page, 'player menu');
  await menu.getByRole('button', { name: 'View Player' }).click();
  await page.locator(`.profile-slot-square[data-item-id="${ENHANCED_VEST}"]`).click();
  const vest = page.getByRole('dialog', { name: 'Leather Vest +1' });
  await expect(vest).toContainText('Sockets: Test Ruby');
  await checkWindow(page, 'item on a profile');
  await mate.context().close();
});

test('trade between two players', async ({ page, browser }) => {
  const other = await secondPlayer(browser, 'trader');
  await enterGame(page, 'trade');
  await openTab(page, 'social');
  await page.locator('#screen-social').getByRole('tab', { name: /People/ }).click();
  const row = page.locator('#screen-social').getByRole('button', { name: new RegExp(`\\b${heroName('trader', project())}`) }).first();
  await row.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Trade' }).click();
  const trade = page.getByRole('dialog', { name: 'Trade' });
  await expect(trade).toBeVisible();
  await expect.poll(() => trade.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await checkWindow(page, 'trade');
  await page.keyboard.press('Escape');
  await expect(trade).toBeHidden();
  await other.context().close();
});

test('guild', async ({ page }) => {
  await enterGame(page, 'guild');
  await openTab(page, 'social');
  const social = page.locator('#screen-social');
  await social.getByRole('tab', { name: /Guild/ }).click();
  await expect(social.getByRole('button', { name: 'Create Guild' })).toBeVisible();
  await checkWindow(page, 'no guild');
  const fields = social.locator('.social-guild-form input');
  await fields.nth(0).fill(`Testers ${project().replace('-', ' ')}${' again'.repeat(test.info().retry)}`);
  await fields.nth(1).fill(`T${project().length}${test.info().retry || ''}`);
  await social.getByRole('button', { name: 'Create Guild' }).click();
  const confirm = page.locator('.confirm-dialog');
  if (await confirm.isVisible()) await confirm.getByRole('button').last().click();
  const bank = social.getByRole('button', { name: /bank/i }).first();
  await expect(bank).toBeVisible();
  await checkWindow(page, 'guild');
  await expectModalKeyboard(page, bank, page.getByRole('dialog', { name: 'Guild bank' }));
  await bank.click();
  await checkWindow(page, 'guild bank');
});

test('chat', async ({ page }) => {
  await enterGame(page, 'chat');
  if (isPhone()) {
    const opener = page.getByRole('button', { name: /Open chat/ }).first();
    await opener.focus();
    await page.keyboard.press('Enter');
  }
  const message = page.getByRole('textbox', { name: 'Message' });
  await expect(message).toBeVisible();
  await message.fill('hello room');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('log', { name: 'Chat messages' })).toContainText('hello room');
  await checkWindow(page, 'chat');
  if (isPhone()) {
    await page.keyboard.press('Escape');
    await expect(message).toBeHidden();
  }
});

test('settings and its windows', async ({ page }) => {
  test.setTimeout(120_000);
  await enterGame(page, 'settings');
  await page.getByRole('button', { name: /^Settings/ }).first().click();
  const settings = page.locator('#screen-settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await checkWindow(page, 'settings');
  await expect(settings.locator('.settings-title')).toHaveCount(1);
  for (const id of ['btn-help', 'btn-leaderboard', 'btn-player-options', 'btn-notifications', 'btn-privacy', 'btn-patch-notes']) {
    const opener = page.locator(`#${id}`);
    const dialog = page.getByRole('dialog').last();
    await expectModalKeyboard(page, opener, dialog);
    await opener.click();
    await expect(dialog).toBeVisible();
    await checkWindow(page, id);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});

test('map search and map list', async ({ page }) => {
  await enterGame(page, 'view');
  await openTab(page, 'map');
  const search = page.getByRole('button', { name: /Search/ }).first();
  await expectModalKeyboard(page, search, page.getByRole('dialog', { name: 'Search the map' }));
  await search.click();
  await checkWindow(page, 'map search');
  await page.keyboard.press('Escape');
  const maps = page.locator('.map-maps-btn');
  const list = page.getByRole('dialog', { name: 'Maps' });
  await expectModalKeyboard(page, maps, list);
  await maps.click();
  await expect(list).toBeVisible();
  await checkWindow(page, 'map list');
});

test('Codex', async ({ page }) => {
  await enterGame(page, 'settings');
  await page.getByRole('button', { name: /^Settings/ }).first().click();
  const opener = page.locator('#btn-codex');
  await expect(opener).toBeVisible();
  const codex = page.getByRole('dialog').last();
  await expectModalKeyboard(page, opener, codex);
  await opener.click();
  await checkWindow(page, 'codex');
  await codex.locator('[data-codex]').first().click();
  await checkWindow(page, 'codex list');
});

test('loadouts, skills and the bestiary', async ({ page }) => {
  await enterGame(page, 'items');
  await openTab(page, 'items');
  const hero = page.locator('#screen-items');
  const loadouts = hero.getByRole('button', { name: 'Loadouts' }).filter({ visible: true }).first();
  await expectModalKeyboard(page, loadouts, page.locator('[role="dialog"]').filter({ hasText: 'Loadouts' }));
  await loadouts.click();
  await checkWindow(page, 'loadouts');
  await page.keyboard.press('Escape');
  await hero.getByRole('tab', { name: 'Stats' }).click();
  const bestiary = hero.locator('.charitems-bestiary').getByRole('button').last();
  await expectModalKeyboard(page, bestiary, page.getByRole('dialog').last());
  await bestiary.click();
  await checkWindow(page, 'bestiary');
});

test('notifications', async ({ page }) => {
  await enterGame(page, 'chat');
  const bell = page.getByRole('button', { name: /^Notifications/ });
  await expectModalKeyboard(page, bell, page.locator('.notif-dropdown'));
  await bell.click();
  await checkWindow(page, 'notifications');
});

test('a fighter opens from the keyboard', async ({ page }) => {
  await enterGame(page, 'screens');
  const monster = page.locator('.combat-card[data-side="monster"][role="button"]').first();
  await expect(monster).toBeVisible({ timeout: 30_000 });
  const popup = page.locator('.monster-popup');
  await expect(async () => {
    await monster.focus();
    await page.keyboard.press('Enter');
    await expect(popup).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect.poll(() => popup.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await checkWindow(page, 'monster');
  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
});
