import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, EMOTE_ROOM_NAME, POSES, ROOM_EMOTES, heroName } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, secondPlayer, signInByApi, splashGone, test } from './fixtures';

const DOT_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SIDEWAYS = { width: 844, height: 390 };
const [WAVE, CHEER] = ROOM_EMOTES;

async function check(page: Page, name: string, within: string[] = []): Promise<void> {
  await expectNoAxeProblems(page, name, within);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

async function openOwnRoom(page: Page) {
  await openTab(page, 'map');
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  const room = page.getByRole('dialog', { name: EMOTE_ROOM_NAME });
  await expect(room).toBeVisible();
  return room;
}

async function openRoomChat(page: Page) {
  const chat = page.locator('.chat-popout');
  if (!await chat.isVisible()) await page.getByRole('button', { name: /Open chat/ }).first().click();
  await chat.locator('.chat-popout-channel').selectOption('tile');
  return chat;
}

/** Bubbles last under two seconds, so the page writes down each as it appears. */
async function noteBubbles(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { bubblesSeen: seen });
    new MutationObserver(changes => changes.forEach(({ addedNodes }) => addedNodes.forEach((node) => {
      if (node instanceof HTMLElement && node.matches('.emote-bubble')) seen.push(`${node.parentElement!.className}|${node.dataset.by}|${node.innerText.replace(/\s+/g, ' ')}`);
    }))).observe(document.body, { subtree: true, childList: true });
  });
  return () => page.evaluate(() => (window as unknown as { bubblesSeen: string[] }).bubblesSeen);
}

test('an emote goes to the room as a line and a bubble, from chat and from the room card', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const waver = heroName('waver', test.info().project.name);
  await enterGame(page, 'waver');
  const watcher = await secondPlayer(browser, 'watcher');
  await openTab(watcher, 'map');
  await expect(watcher.locator('.three-map-party-face')).toBeVisible();
  const seen = await noteBubbles(watcher);

  await page.getByRole('button', { name: 'Not now' }).click();

  const chat = await openRoomChat(page);
  const button = chat.getByRole('button', { name: 'Emotes' });
  const box = (await button.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  expect((await chat.locator('.chat-popout-input').boundingBox())!.width, 'there is room to type').toBeGreaterThanOrEqual(100);
  const menu = chat.getByRole('menu', { name: 'Emotes' });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: WAVE.name, exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(menu.getByRole('menuitem', { name: CHEER.name, exact: true })).toBeFocused();
  await check(page, 'emotes in chat', ['.chat-popout']);
  const small = await menu.getByRole('menuitem').evaluateAll(els => els.map(el => el.getBoundingClientRect()).filter(r => r.width < 44 || r.height < 44).length);
  expect(small, 'every emote is easy to hit').toBe(0);
  if (isPhone()) {
    const upright = page.viewportSize()!;
    await page.setViewportSize(SIDEWAYS);
    await expect(menu.getByRole('menuitem', { name: WAVE.name, exact: true })).toBeInViewport({ ratio: 1 });
    expect((await chat.locator('.chat-popout-input').boundingBox())!.width, 'there is room to type').toBeGreaterThanOrEqual(100);
    await check(page, 'emotes in chat sideways', ['.emote-panel', '.chat-popout-composer']);
    await page.setViewportSize(upright);
  } else {
    await expect(menu.getByRole('menuitem')).toHaveCount(9);
    await menu.getByRole('menuitem', { name: 'More' }).click();
  }
  await expect(menu.getByRole('menuitem')).toHaveCount(ROOM_EMOTES.length);
  await menu.getByRole('menuitem', { name: CHEER.name, exact: true }).click();
  await expect(chat.getByRole('log').locator('.chat-msg').filter({ hasText: waver }).filter({ hasText: CHEER.line }).last()).toBeVisible();
  await expect(menu, 'it closes by itself').toBeHidden();
  await expect(button).toBeFocused();
  await expect.poll(seen).toContainEqual(`three-map-emotes|${waver}|${CHEER.icon} ${waver}`);
  if (isPhone()) await page.keyboard.press('Escape');

  await openTab(watcher, 'combat');
  await expect(watcher.locator('.combat-player-side .combat-card')).toHaveCount(2, { timeout: 60_000 });
  const room = await openOwnRoom(page);
  const roomButton = room.getByRole('button', { name: 'Emotes' });
  await roomButton.click();
  const roomMenu = room.getByRole('menu', { name: 'Emotes' });
  await check(page, 'emotes on the room card', ['.room-view']);
  if (isPhone()) {
    const upright = page.viewportSize()!;
    await page.setViewportSize(SIDEWAYS);
    await expect(roomMenu.getByRole('menuitem').first()).toBeInViewport({ ratio: 1 });
    await expect(roomButton).toBeInViewport({ ratio: 1 });
    await check(page, 'emotes on the room card sideways', ['.room-view']);
    await page.setViewportSize(upright);
  }
  await roomMenu.getByRole('menuitem', { name: WAVE.name, exact: true }).click();
  await expect(roomButton.locator('.emote-bubble')).toBeVisible();
  await expect(roomMenu, 'it closes by itself').toBeHidden();
  await expect(roomButton).toHaveAttribute('aria-expanded', 'false');
  await roomButton.click();
  await expect(roomMenu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(roomMenu).toBeHidden();
  await expect(room).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('emote-bubble-room.png') });
  await expect.poll(seen).toContainEqual(expect.stringMatching(new RegExp(`^combat-fx-layer\\|${waver}\\|${WAVE.icon}`)));
  await watcher.screenshot({ path: test.info().outputPath('emote-bubble-battle.png') });
  await page.keyboard.press('Escape');
  await expect(room).toBeHidden();

  await watcher.evaluate(() => localStorage.setItem('emotesAndPoses', 'off'));
  await watcher.reload();
  await splashGone(watcher);
  await openTab(watcher, 'map');
  await expect(watcher.locator('.three-map-party-face')).toBeVisible();
  const seenOff = await noteBubbles(watcher);
  const watcherChat = await openRoomChat(watcher);
  const lines = watcherChat.getByRole('log').locator('.chat-msg').filter({ hasText: waver }).filter({ hasText: WAVE.line });
  const before = await lines.count();
  await (await openOwnRoom(page)).getByRole('button', { name: 'Emotes' }).click();
  await roomMenu.getByRole('menuitem', { name: WAVE.name, exact: true }).click();
  await expect(page.locator(`.three-map-emotes > .emote-bubble[data-by="${waver}"]`)).toBeAttached();
  await expect(lines, 'the line still comes').toHaveCount(before + 1);
  expect(await seenOff()).toEqual([]);
  await watcher.context().close();
});

test('a refused emote says why on the room card', async ({ page }) => {
  await enterGame(page, 'hasty');
  const room = await openOwnRoom(page);
  const notice = room.getByRole('status');
  for (let i = 0; i < 4; i++) {
    await room.getByRole('button', { name: 'Emotes' }).click();
    const menu = room.getByRole('menu', { name: 'Emotes' });
    await menu.getByRole('menuitem').first().click();
    if (i < 3) await expect(menu).toBeHidden();
  }
  await expect(notice).toHaveText(/lot of emotes/);
  await expect(notice).toBeInViewport({ ratio: 1 });
  const onTop = await notice.evaluate((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
  expect(onTop, 'nothing covers it').toBe(true);
  await check(page, 'emote refused on the room card', ['.room-view']);
});

test('the World Manager makes an emote and a pose in a draft', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`emotes ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('emotes');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="emotes"]').click();
  await expect(page.getByRole('row').filter({ hasText: POSES.own.name }).locator('.emote-missing'), 'its picture was never uploaded').toHaveText('Knight');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('emotes-tab.png') });
  await page.locator('#emote-add').click();
  await page.locator('#emf-name').fill('Tip the hat');
  await page.locator('#emf-icon').fill('🎩');
  await page.locator('#emf-line').fill('tips a hat.');
  await page.locator('#emf-motion').selectOption('bow');
  await expect.poll(() => page.locator('#emf-preview').evaluate(el => el.getAnimations().length)).toBeGreaterThan(0);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('emote-form.png') });
  await page.locator('#emf-save').click();
  await expect(page.locator('#emf-save')).toHaveCount(0);
  const made = page.getByRole('row').filter({ hasText: 'Tip the hat' });
  await expect(made).toContainText('tips a hat.');
  await made.getByRole('button', { name: 'Edit' }).click();
  await page.locator('#emf-victory').check();
  await page.locator('[data-class-field="classArt"][value="Mage"]').check();
  await expect(page.locator('#emf-art-Mage-upload')).toBeVisible();
  await page.locator('#emf-art').scrollIntoViewIfNeeded();
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('emote-form-pose.png') });
  await page.locator('#emf-save').click();
  await expect(made).toContainText('In a room, Victory pose');
  await expect(made.locator('.emote-missing')).toHaveText('Mage');
});

test('a victory pose is picked in the Look window and struck after a win', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await page.route(url => url.pathname.startsWith('/class-pose-artwork/'), route => route.fulfill({ contentType: 'image/png', body: Buffer.from(DOT_PNG, 'base64') }));
  await enterGame(page, 'poser');
  await openTab(page, 'items');
  await page.locator('.hero-segments').getByText('Stats', { exact: true }).click();
  const opener = page.locator('.hero-look-btn');
  const look = page.getByRole('dialog', { name: 'Look' });
  await expectModalKeyboard(page, opener, look);
  await opener.click();
  const own = look.getByRole('button', { name: `${POSES.own.name} (your class)` });
  const bow = look.getByRole('button', { name: POSES.bow.name });
  await own.click();
  await expect(own).toHaveAttribute('aria-pressed', 'true');
  await expect(look.locator('.look-pose-img')).toHaveCSS('opacity', '1');
  await bow.click();
  await expect(bow).toHaveAttribute('aria-pressed', 'true');
  await expect(bow).toBeFocused();
  await expect(own).toHaveAttribute('aria-pressed', 'false');
  expect(await look.evaluate(el => el.getAnimations({ subtree: true }).length), 'nothing moves when motion is reduced').toBe(0);
  await look.locator('[data-kind="pose"]').scrollIntoViewIfNeeded();
  await check(page, 'victory poses', ['.look-dialog']);
  if (isPhone()) {
    const upright = page.viewportSize()!;
    await page.setViewportSize(SIDEWAYS);
    await bow.scrollIntoViewIfNeeded();
    await expect(bow).toBeInViewport({ ratio: 1 });
    await check(page, 'victory poses sideways', ['.look-dialog']);
    await page.setViewportSize(upright);
  }
  await page.keyboard.press('Escape');
  await expect(opener).toContainText(POSES.bow.name);
  await opener.click();
  await own.click();
  await expect(own).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openTab(page, 'combat');
  await expect(page.locator('.combat-card.self .combat-card-art.posing .combat-card-pose.loaded')).toBeVisible({ timeout: 90_000 });
  await page.screenshot({ path: test.info().outputPath('victory-pose.png') });
  await expect(page.locator('.combat-card.self .posing')).toHaveCount(0);

  const { viewport, hasTouch, isMobile, baseURL } = test.info().project.use;
  const staffContext = await browser.newContext({ baseURL, viewport, hasTouch, isMobile, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const staff = await staffContext.newPage();
  await signInByApi(staff, ADMIN_EMAIL);
  const started = await staff.request.post('/api/admin/views', { data: { username: heroName('poser', test.info().project.name) } });
  const { view } = await started.json() as { view: { id: string } };
  await staff.goto(`/index.html?view=${view.id}`);
  await splashGone(staff);
  const room = await openOwnRoom(staff);
  await expect(room.getByRole('button', { name: 'Emotes' }), 'staff are only looking').toHaveCount(0);
  await staff.keyboard.press('Escape');
  await openTab(staff, 'items');
  await staff.locator('.hero-segments').getByText('Stats', { exact: true }).click();
  await staff.locator('.hero-look-btn').click();
  await staff.getByRole('button', { name: POSES.bow.name }).click();
  await expect(staff.locator('.look-dialog [role="status"]')).toContainText('only looking');
  await expect(staff.getByRole('button', { name: `${POSES.own.name} (your class)` })).toHaveAttribute('aria-pressed', 'true');
  await staffContext.close();
});
