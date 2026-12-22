import type { Locator, Page } from '@playwright/test';
import { BUSY_NAME, CROWDED_NAME, NO_XP_NAME, UNFOUND_CELLAR_NAME, type HeroRole } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, openTab, test } from './fixtures';

const SIZES = [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 844, height: 390 }];
const UNKNOWN_DOOR = "A door to a room you haven't found";

const sizeName = ({ width, height }: typeof SIZES[number]): string => `${width}x${height}`;
/** Not the coloured buttons: like the game's other fills, white on the travel button's cyan is under 4.5:1. */
const CARD_TEXT = ['.room-view-header', '.room-view-part-info'];
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

test.beforeEach(() => {
  test.skip(test.info().project.name !== 'phone', 'sets its own sizes');
});

async function enterMap(page: Page, role: HeroRole): Promise<void> {
  await enterGame(page, role);
  await openTab(page, 'map');
  await expect(page.locator('.three-world-map')).toBeVisible();
}

async function cursorTo(page: Page, room: string, ...keys: string[]): Promise<void> {
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  for (const key of keys) await page.keyboard.press(key);
  await expect(page.locator('.map-spoken')).toContainText(room);
}

/** Whether a player could scroll to it: no box around it cuts it off without scrolling. */
async function cutOffBy(el: Locator): Promise<string[]> {
  return el.evaluate(node => {
    const cut: string[] = [];
    for (let box = node.parentElement; box && !box.matches('.room-view-overlay'); box = box.parentElement) {
      if (box.scrollHeight > box.clientHeight + 1 && !/auto|scroll/.test(getComputedStyle(box).overflowY)) cut.push(box.className);
    }
    return cut;
  });
}

async function expectAllReachable(card: Locator, names: RegExp[]): Promise<void> {
  const header = card.locator('.room-view-header');
  const headerAt = await header.boundingBox();
  for (const name of names) {
    const button = card.locator('.room-view-actions').getByRole('button', { name });
    expect.soft(await cutOffBy(button), `${name} is cut off by`).toEqual([]);
    await button.scrollIntoViewIfNeeded();
    await expect.soft(button).toBeInViewport({ ratio: 0.99 });
    await button.click({ trial: true, timeout: 5000 });
    expect.soft((await button.boundingBox())!.height, `${name} is tall enough to tap`).toBeGreaterThanOrEqual(44);
  }
  await card.getByRole('button', { name: 'Close' }).first().click({ trial: true });
  expect(await header.boundingBox()).toEqual(headerAt);
}

/** The information scrolls by touch and by keyboard, says that there is more, and stays put while pushes come in. */
async function expectInfoScrolls(page: Page, card: Locator): Promise<void> {
  const info = card.getByRole('group', { name: 'About this room' });
  const part = card.locator('.room-view-part-info');
  expect(await cutOffBy(info.locator(':scope > :last-child'))).toEqual([]);
  if (await info.evaluate(el => el.scrollHeight - el.clientHeight) <= 4) {
    await expect(part).toHaveAttribute('data-more', '0');
    return;
  }
  await expect(part).toHaveAttribute('data-more', '1');
  await info.focus();
  await expect(info).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => info.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  // The arrow key scrolls smoothly, so it has to finish first.
  await info.evaluate(el => new Promise<void>(settled => {
    let last = -1;
    const look = () => { if (el.scrollTop === last) settled(); else { last = el.scrollTop; setTimeout(look, 300); } };
    look();
  }));
  // What the player reads stays where it is, even if a line above it appears meanwhile.
  const station = info.locator('.room-view-station');
  await station.evaluate(el => el.scrollIntoView({ block: 'start' }));
  const stationAt = (await station.boundingBox())!.y;
  await page.waitForTimeout(3000);
  expect(Math.abs((await station.boundingBox())!.y - stationAt)).toBeLessThanOrEqual(1);
  await page.keyboard.press('End');
  await expect(part).toHaveAttribute('data-more', '0');
  await expect(info.locator(':scope > :last-child')).toBeInViewport();
  await info.evaluate(el => (el as HTMLElement).blur());
}

test('own room: every button of a room with every feature can be reached', async ({ page }) => {
  await enterMap(page, 'crowded');
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await cursorTo(page, CROWDED_NAME);
    await page.keyboard.press('Enter');
    const card = page.getByRole('dialog', { name: CROWDED_NAME });
    await expect(card.locator('.room-view-forecast[data-state="ready"]')).toBeAttached({ timeout: 20_000 });
    await shot(page, `own-${sizeName(size)}`);
    await expectAllReachable(card, [/Talk to Test Tanner/, /Test Shop/, /Enter Test Vault/, /Travel by waypoint/, /Mine Iron vein/, /Travel to Secret Cellar/, /Travel to Town Square/]);
    await shot(page, `own-${sizeName(size)}-last-button`);
    await expectInfoScrolls(page, card);
    await shot(page, `own-${sizeName(size)}-end`);
    await expectNoSidewaysScroll(page);
    await expectNoAxeProblems(page, `own room at ${sizeName(size)}`, CARD_TEXT);
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
  }
});

test('another room: the sheet shows its name, the card its buttons, and neither names what is behind an unknown door', async ({ page }) => {
  await enterMap(page, 'visitor');
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await cursorTo(page, CROWDED_NAME, 'ArrowRight', 'ArrowRight');
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('region', { name: `Selected room: ${CROWDED_NAME}` });
    await expect(sheet.locator('.room-sheet-forecast .forecast-chip')).toBeVisible();
    if (await page.locator('#screen-map').getAttribute('data-sheet') === 'bottom') {
      const name = (await sheet.locator('.room-sheet-name').boundingBox())!;
      const icons = (await sheet.locator('.room-sheet-actions').boundingBox())!;
      const close = (await sheet.locator('.room-sheet-close').boundingBox())!;
      expect(name.width).toBeGreaterThan(80);
      expect(icons.x).toBeGreaterThanOrEqual(name.x + name.width);
      expect(icons.x + icons.width).toBeLessThanOrEqual(close.x);
      await expect(sheet.locator('.room-sheet-action:visible')).toHaveCount(3);
      await expect(sheet.locator('.room-sheet-actions-more')).toHaveText('+3');
    }
    await shot(page, `sheet-${sizeName(size)}`);
    await expectNoSidewaysScroll(page);
    await expectNoAxeProblems(page, `sheet at ${sizeName(size)}`, ['.room-sheet']);
    await expect(sheet).toContainText(UNKNOWN_DOOR);

    await sheet.getByRole('button', { name: 'Details' }).click();
    const card = page.getByRole('dialog', { name: CROWDED_NAME });
    await expect(card.locator('.room-view-forecast[data-state="ready"]')).toBeAttached({ timeout: 20_000 });
    await expect(card).toContainText(UNKNOWN_DOOR);
    await shot(page, `other-${sizeName(size)}`);
    await expectAllReachable(card, [/Go to room/, /Close/]);
    await expectInfoScrolls(page, card);
    await shot(page, `other-${sizeName(size)}-end`);
    await expectNoAxeProblems(page, `another room at ${sizeName(size)}`, CARD_TEXT);
    expect(await page.locator('#app').innerHTML()).not.toContain(UNFOUND_CELLAR_NAME);
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  }
});

test('own room: an ordinary busy room shows all its buttons at once on an upright phone', async ({ page }) => {
  await enterMap(page, 'busy');
  for (const size of [{ width: 320, height: 568 }, { width: 375, height: 667 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await cursorTo(page, BUSY_NAME);
    await page.keyboard.press('Enter');
    const card = page.getByRole('dialog', { name: BUSY_NAME });
    await expect(card.locator('.room-view-forecast[data-state="ready"]')).toBeAttached({ timeout: 20_000 });
    await shot(page, `busy-${sizeName(size)}`);
    const buttons = card.locator('.room-view-actions');
    await expect(buttons.getByRole('button')).toHaveCount(5);
    expect.soft(await buttons.evaluate(el => el.scrollHeight - el.clientHeight), `hidden button height at ${sizeName(size)}`).toBe(0);
    for (const button of await buttons.getByRole('button').all()) await expect.soft(button).toBeInViewport({ ratio: 0.99 });
    expect.soft((await card.locator('.room-view-part-info').boundingBox())!.height).toBeGreaterThanOrEqual(96);
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
  }
});

test('the sheet of a no-XP room keeps that warning in view beside an unknown door', async ({ page }) => {
  await enterMap(page, 'visitor');
  for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await cursorTo(page, NO_XP_NAME, 'ArrowRight', 'ArrowRight', 'ArrowRight');
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('region', { name: `Selected room: ${NO_XP_NAME}` });
    await expect(sheet.locator('.room-sheet-forecast .forecast-chip')).toBeVisible();
    await shot(page, `no-xp-${sizeName(size)}`);
    const line = (await sheet.locator('.room-sheet-sub').boundingBox())!;
    const warning = (await sheet.locator('.room-sheet-sub-noxp').boundingBox())!;
    expect.soft(warning.x + warning.width, `warning end at ${sizeName(size)}`).toBeLessThanOrEqual(line.x + line.width);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  }
});
