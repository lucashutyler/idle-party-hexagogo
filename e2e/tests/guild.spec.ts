import type { Page } from '@playwright/test';
import { heroName } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, openTab, test } from './fixtures';

async function check(page: Page, name: string): Promise<void> {
  await expectNoAxeProblems(page, name);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

test('a guild picks a team for a guild room, and the map shows the room', async ({ page }) => {
  test.setTimeout(120_000);
  const { project, retry } = test.info();
  await enterGame(page, 'warden');
  await openTab(page, 'social');
  const social = page.locator('#screen-social');
  await social.getByRole('tab', { name: /Guild/ }).click();
  const fields = social.locator('.social-guild-form input');
  await fields.nth(0).fill(`Wardens ${project.name.replace('-', ' ')}${' again'.repeat(retry)}`);
  await fields.nth(1).fill(`W${project.name.length}${retry || ''}`);
  await social.getByRole('button', { name: 'Create Guild' }).click();
  const opener = social.getByRole('button', { name: 'Guild rooms' });
  await expect(opener).toBeVisible();

  const rooms = page.getByRole('dialog', { name: 'Guild rooms' });
  await expectModalKeyboard(page, opener, rooms);
  await opener.click();
  const ready = rooms.getByRole('switch', { name: /Fight for my guild/ });
  await expect(ready).toHaveAttribute('aria-checked', 'false');
  await ready.click();
  await expect(ready).toHaveAttribute('aria-checked', 'true');
  await expect(rooms.locator('.war-room')).toHaveCount(1);
  await check(page, 'guild rooms');

  await rooms.getByRole('button', { name: /Old Watchtower/ }).click();
  await expect(rooms.getByText('No guild holds it')).toBeVisible();
  await expect(rooms.getByText('It hasn\'t changed hands lately.')).toBeVisible();
  await check(page, 'guild room');

  const team = page.getByRole('dialog', { name: 'Team for Old Watchtower' });
  const pick = rooms.getByRole('button', { name: 'Pick team' });
  await expectModalKeyboard(page, pick, team);
  await pick.click();
  await expect.poll(() => rooms.evaluate(el => !!el.closest('[inert]')), 'the window behind is inert').toBe(true);
  expect(await team.evaluate(el => !!el.closest('[inert]'))).toBe(false);
  const hero = heroName('warden', project.name, retry);
  await team.getByRole('button', { name: new RegExp(`^${hero}`) }).click();
  await expect(team.getByRole('status')).toHaveText(`Now tap a place for ${hero}.`);
  await check(page, 'guild room team');
  await team.getByRole('button', { name: 'Front, row 2: empty' }).click();
  await expect(team.getByRole('button', { name: `Front, row 2: ${hero}` })).toBeVisible();
  await check(page, 'guild room team picked');
  await team.getByRole('button', { name: 'Save team' }).click();
  await expect(team).toBeHidden();
  await expect(rooms.getByText('Attacking with 1 fighter')).toBeVisible();
  expect(await rooms.evaluate(el => !!el.closest('[inert]'))).toBe(false);

  await rooms.getByRole('tab', { name: 'History' }).click();
  await expect(rooms.locator('.guild-log-body .ui-empty')).toHaveText(/yet\.$/);
  await check(page, 'guild rooms without history');
  await rooms.getByRole('tab', { name: 'Rooms' }).click();
  await rooms.getByRole('button', { name: /Old Watchtower/ }).click();
  await rooms.getByRole('button', { name: 'Show on map' }).click();
  await expect(rooms).toBeHidden();

  const sheet = page.getByRole('region', { name: 'Selected room: Old Watchtower' });
  const link = sheet.getByRole('button', { name: /No guild holds it/ });
  await expect(link).toContainText('250 gold');
  await expect(page.locator('.three-map-guild-room')).toHaveCount(1);
  await expect(page.locator('.three-map-guild-room')).toBeVisible();
  const boxes = await page.locator('.three-map-zone-label:visible, .three-map-guild-tag:visible').evaluateAll(els => els.map((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return { tag: el.matches('.three-map-guild-tag'), left, right, top, bottom };
  }));
  const tags = boxes.filter(box => box.tag);
  expect(tags).toHaveLength(1);
  expect(boxes.filter(box => !box.tag && tags.some(tag => box.left < tag.right && box.right > tag.left && box.top < tag.bottom && box.bottom > tag.top)), 'zone names over the guild tag').toEqual([]);
  await check(page, 'guild room on the map');
  await link.click();
  await expect(rooms.getByText('Attacking with 1 fighter')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(rooms).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  const map = page.locator('#game-container');
  await map.focus();
  for (const key of ['Home', 'ArrowUp', 'ArrowRight']) await page.keyboard.press(key);
  const spoken = page.locator('.map-spoken');
  await expect(spoken).toHaveText(/^Old Watchtower, .* from your party\. Guild room\. No guild holds it\./);
  await page.keyboard.press('ArrowRight');
  await expect(spoken).toHaveText('Unexplored room. Locked. 2 right, 1 up from your party.');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Selected room: Unexplored Room' })).toBeVisible();
  await expect(page.locator('.guild-room-link:visible')).toHaveCount(0);
});

test('a guild\'s past battles, the ranking and a battle\'s log', async ({ page }) => {
  await enterGame(page, 'veteran');
  await openTab(page, 'social');
  await page.locator('#screen-social').getByRole('tab', { name: /Guild/ }).click();
  await page.locator('#screen-social').getByRole('button', { name: 'Guild rooms' }).click();
  const rooms = page.getByRole('dialog', { name: 'Guild rooms' });
  await rooms.getByRole('tab', { name: 'Ranks' }).click();
  await expect(rooms.locator('.social-rank-row')).toHaveCount(2);
  await check(page, 'guild room ranks');
  await rooms.getByRole('tab', { name: 'History' }).click();
  await expect(rooms.getByText('A room you haven\'t found')).toBeVisible();
  await check(page, 'guild room history');

  const read = rooms.getByRole('button', { name: 'Read log: Old Veterans beat Lost Rivals' });
  const log = page.getByRole('dialog', { name: 'Battle log' });
  await expectModalKeyboard(page, read, log);
  await read.click();
  await expect(log.locator('.war-log .log-entry')).toHaveCount(5);
  const offsets = await log.locator('.war-lineup li').evaluateAll(rows => rows.map((row) => {
    const icon = row.querySelector('.icon-inline')!.getBoundingClientRect();
    const name = row.querySelector('.war-lineup-name')!.getBoundingClientRect();
    return { drop: Math.abs((icon.top + icon.bottom - name.top - name.bottom) / 2), gap: name.left - icon.right };
  }));
  expect(offsets.length).toBeGreaterThan(0);
  for (const { drop, gap } of offsets) {
    expect(drop, 'class icon level with the name').toBeLessThan(3.5);
    expect(gap, 'space between class icon and name').toBeGreaterThanOrEqual(3);
  }
  await check(page, 'guild room battle log');
});
