import type { Locator, Page } from '@playwright/test';
import { COMBAT_SCROLL_REFUSAL_TEXT } from '../../shared/src/systems/CombatScrolls';
import { ADMIN_EMAIL, LONG_SKILL, SCROLLS, heroName } from '../world';
import { boxOf, enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, secondPlayer, signInByApi, splashGone, test } from './fixtures';

const scrollButton = (page: Page): Locator => page.locator('.combat-scroll-btn');
const picker = (page: Page): Locator => page.locator('.scroll-picker');
const row = (page: Page, text: string): Locator => picker(page).locator('.scroll-picker-row').filter({ hasText: text });
const card = (page: Page, skill: string): Locator => page.locator('.combat-skill').filter({ hasText: skill });

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

async function check(page: Page, name: string, tappable: string, within: string[] = []): Promise<void> {
  await expectNoAxeProblems(page, name, within);
  await fits(page, name, tappable);
  if (!isPhone()) return;
  const upright = page.viewportSize()!;
  await page.setViewportSize({ width: 844, height: 390 });
  await fits(page, `${name} sideways`, tappable);
  await page.setViewportSize(upright);
}

async function fits(page: Page, name: string, tappable: string): Promise<void> {
  await expectNoSidewaysScroll(page);
  const boxes = await page.evaluate(selector => [...document.querySelectorAll(selector)].filter(el => el.checkVisibility()).map((el) => {
    const { left, right, height } = el.getBoundingClientRect();
    return { text: el.textContent, ok: height >= 43.5 && left >= 0 && right <= window.innerWidth && el.scrollWidth <= el.clientWidth + 1 };
  }), tappable);
  expect(boxes.length).toBeGreaterThan(0);
  expect.soft(boxes.filter(box => !box.ok), `too small, off the screen or cut off in ${name}`).toEqual([]);
  await shot(page, name);
}

/** Waits as a player would: a second tap in the same place right away counts as a double tap. */
async function choose(page: Page, text: string): Promise<void> {
  await page.waitForTimeout(550);
  await row(page, text).click();
}

async function back(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(picker(page).getByRole('heading')).toHaveText('Use it on whom?');
}

/** Double taps an ally where a skill's row is about to appear. */
async function doubleTapAlly(page: Page, allies: string[]): Promise<void> {
  for (const ally of allies) {
    await choose(page, ally);
    const skill = await boxOf(row(page, LONG_SKILL.name));
    await back(page);
    const box = await boxOf(row(page, ally));
    const top = Math.max(skill.y, box.y);
    const bottom = Math.min(skill.y + skill.height, box.y + box.height);
    if (bottom - top < 4) continue;
    const [x, y] = [box.x + box.width / 2, (top + bottom) / 2];
    await page.waitForTimeout(550);
    if (isPhone()) {
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);
    } else {
      await page.mouse.dblclick(x, y);
    }
    await expect(picker(page).getByRole('heading'), 'a double tap chooses once').toHaveText('Make which skill ready?');
    await expect(scrollButton(page)).toHaveAttribute('data-state', 'ready');
    await back(page);
    return;
  }
  throw new Error('No skill row lands on an ally row, so this proves nothing');
}

test('a scroll makes an ally\'s skill ready, both players see it, and staff can only look', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { project, retry } = test.info();
  const [scribe, patient] = (['scribe', 'patient'] as const).map(role => heroName(role, project.name, retry));
  await enterGame(page, 'scribe');
  const friend = await secondPlayer(browser, 'patient');
  await openTab(friend, 'combat');
  await openTab(page, 'combat');
  await expect(page.locator('.combat-player-side .combat-card')).toHaveCount(2, { timeout: 60_000 });
  await expect(scrollButton(page)).toHaveAccessibleName('Scroll ×5', { timeout: 60_000 });
  await expect(scrollButton(friend), 'no scrolls, no button').toBeHidden();
  await expect(card(friend, LONG_SKILL.name)).toHaveAttribute('data-state', 'cooldown', { timeout: 60_000 });
  await check(page, 'battle with a scroll', '.combat-scroll-btn', ['.combat-skillbar']);

  const { viewport, hasTouch, isMobile, baseURL } = project.use;
  const staffContext = await browser.newContext({ baseURL, viewport, hasTouch, isMobile, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const staff = await staffContext.newPage();
  await signInByApi(staff, ADMIN_EMAIL);
  const started = await staff.request.post('/api/admin/views', { data: { username: scribe } });
  const { view } = await started.json() as { view: { id: string } };
  await staff.goto(`/index.html?view=${view.id}`);
  await splashGone(staff);
  await openTab(staff, 'combat');
  await scrollButton(staff).click();
  await choose(staff, SCROLLS.haste.name);
  await choose(staff, patient);
  await choose(staff, LONG_SKILL.name);
  await expect(staff.locator('.map-toast')).toContainText('only looking');
  await expect(scrollButton(staff)).toHaveAttribute('data-state', 'ready');
  await shot(staff, 'staff view');

  await expectModalKeyboard(page, scrollButton(page), picker(page));
  await scrollButton(page).click();
  const buttons = '.scroll-picker button:not(.item-popup-close)';
  await check(page, 'pick a scroll', buttons, ['.scroll-picker-overlay']);
  await choose(page, SCROLLS.clean.name);
  await expect(row(page, `${scribe} (you)`)).toContainText(/Plague|No poison or bleed/);
  await check(page, 'whose poison to end', buttons, ['.scroll-picker-overlay']);
  await page.keyboard.press('Escape');
  await expect(picker(page).getByRole('heading')).toHaveText('Use which scroll?');
  await choose(page, SCROLLS.haste.name);
  await expect(row(page, patient)).toContainText('1 skill charging');
  await check(page, 'pick an ally', buttons, ['.scroll-picker-overlay']);
  await doubleTapAlly(page, [patient, `${scribe} (you)`]);
  await choose(page, patient);
  await expect(picker(page).getByRole('heading')).toBeFocused();
  await check(page, 'pick a skill', buttons, ['.scroll-picker-overlay']);
  await choose(page, LONG_SKILL.name);
  await expect(picker(page)).toHaveCount(0);
  await expect(scrollButton(page)).toHaveAccessibleName('Scroll Used in this fight');
  await expect(friend.locator('.combat-announcer')).toContainText(`${scribe} read a scroll and made ${LONG_SKILL.name} ready for you`);
  await shot(friend, 'friend');
  await expect(friend.locator('.combat-log-wrapper')).toContainText(`${scribe} reads a ${SCROLLS.haste.name}`);
  // Playwright waits for a control that is aria-disabled, and this one answers a tap.
  await scrollButton(page).click({ force: true });
  await expect(page.locator('.map-toast')).toHaveText(COMBAT_SCROLL_REFUSAL_TEXT.used);
  await check(page, 'after a scroll', '.combat-scroll-btn', ['.combat-skillbar']);

  await page.reload();
  await splashGone(page);
  await openTab(page, 'combat');
  await expect(scrollButton(page), 'still used after a reload').toHaveAttribute('data-state', 'used', { timeout: 30_000 });

  await openTab(staff, 'items');
  await expect(staff.locator(`.items-inv-grid .item-square[data-item="${SCROLLS.haste.id}"] .item-square-qty`), 'one copy is gone').toHaveText('2');
  await staffContext.close();
  await friend.context().close();
});

test('a scroll explains itself in the bags, on the Market and in Help', async ({ page }) => {
  test.setTimeout(120_000);
  await enterGame(page, 'scribe');
  await openTab(page, 'items');
  await page.locator('.hero-segments').getByText('Gear', { exact: true }).click();
  await page.locator(`.items-inv-grid .item-square[data-item="${SCROLLS.clean.id}"]`).click();
  const popup = page.locator('.item-popup:visible');
  await expect(popup).toContainText('Combat scroll');
  await expect(popup).toContainText('One scroll per fight');
  await check(page, 'item popup', '.item-popup-overlay .popup-action-sell', ['.item-popup-overlay']);
  await popup.getByRole('button', { name: 'Sell on Market' }).click();
  await expect(page.locator('.market-sell')).toContainText(SCROLLS.clean.name);
  await expectNoSidewaysScroll(page);
  await shot(page, 'market');
  await page.reload();
  await splashGone(page);
  await page.locator('.top-hud-player').click();
  await page.locator('#screen-settings').getByRole('button', { name: /^Help/ }).click();
  await page.locator('.help-topic[data-topic="combat-scrolls"] summary').click();
  await expect(page.locator('.help-topic[data-topic="combat-scrolls"]')).toContainText('one scroll in each fight');
  await expectNoAxeProblems(page, 'help on scrolls', ['.help-modal']);
  await expectNoSidewaysScroll(page);
  await shot(page, 'help');
});
