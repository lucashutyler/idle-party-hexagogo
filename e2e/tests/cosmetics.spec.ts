import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, COSMETICS, LOOKS_SHOP, heroName } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, splashGone, test } from './fixtures';

const DOT_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SIDEWAYS = { width: 844, height: 390 };

/** On the phone project, the same thing with the phone on its side. */
async function checkSideways(page: Page, name: string, look: () => Promise<void>): Promise<void> {
  if (test.info().project.name !== 'phone') return;
  const upright = page.viewportSize()!;
  await page.setViewportSize(SIDEWAYS);
  await look();
  await check(page, `${name} sideways`);
  await page.setViewportSize(upright);
}

async function openOwnRoom(page: Page) {
  await openTab(page, 'map');
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  const room = page.getByRole('dialog', { name: /Peddler's Bend/ });
  await expect(room).toBeVisible();
  return room;
}

async function check(page: Page, name: string, within: string[] = []): Promise<void> {
  await expectNoAxeProblems(page, name, within);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

test('a companion is bought once, worn, and seen by others', async ({ page }) => {
  test.setTimeout(120_000);
  await enterGame(page, 'dandy');
  await (await openOwnRoom(page)).getByRole('button', { name: new RegExp(LOOKS_SHOP) }).click();
  const shop = page.getByRole('dialog', { name: LOOKS_SHOP });
  await shop.getByRole('button', { name: 'Looks', exact: true }).click();
  await expect(shop.getByRole('button', { name: `${COSMETICS.dusk.name}, 9,999g` })).toBeDisabled();
  await check(page, 'shop looks');
  await checkSideways(page, 'shop looks', () => shop.getByRole('button', { name: `${COSMETICS.hedgehog.name}, 40g` }).scrollIntoViewIfNeeded());
  await shop.getByRole('button', { name: `${COSMETICS.hedgehog.name}, 40g` }).click();
  await page.locator('.confirm-ok').click();
  await expect(shop.locator('.shop-notice')).toContainText(`You bought ${COSMETICS.hedgehog.name} for 40 gold.`);
  await expect(shop.getByRole('button', { name: 'Owned' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(shop).toBeHidden();

  await openTab(page, 'items');
  await page.locator('.hero-segments').getByText('Stats', { exact: true }).click();
  const opener = page.locator('.hero-look-btn');
  const look = page.getByRole('dialog', { name: 'Look' });
  await expectModalKeyboard(page, opener, look);
  await opener.click();
  await expect(look).not.toContainText(COSMETICS.secret.name);
  await expect(look.locator('[data-kind="badge"] .look-more')).toHaveText('Others are not found yet.');
  await look.getByRole('button', { name: `${COSMETICS.dusk.name}, not yours yet, sold at ${LOOKS_SHOP}` }).click();
  await expect(look.locator('[data-kind="dye"] .look-about')).toContainText(`Sold at ${LOOKS_SHOP}.`);
  for (const { name } of [COSMETICS.moss, COSMETICS.hedgehog, COSMETICS.title, COSMETICS.badge]) {
    const tile = look.getByRole('button', { name, exact: true });
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(look.locator('.look-preview .look-title')).toHaveText(COSMETICS.title.name);
  const tiles = await look.locator('[data-kind="dye"] .look-tile').evaluateAll(els => els.map(el => el.getBoundingClientRect()).map(({ width, height }) => [width, height]));
  expect(tiles).toEqual(tiles.map(() => [56, 56]));
  const room = await look.locator('[data-kind="dye"] .look-tiles').evaluate(el => el.clientWidth);
  expect(room).toBeGreaterThanOrEqual(4 * 56 + 3 * 6);
  await look.locator('.look-preview').scrollIntoViewIfNeeded();
  await check(page, 'look window', ['.look-dialog']);
  expect(await look.evaluate(el => el.getAnimations({ subtree: true }).length), 'nothing in it moves').toBe(0);
  await expect(look.locator('[data-kind="dye"] .look-wearing')).toHaveText(`Wearing ${COSMETICS.moss.name}`);
  await checkSideways(page, 'look window', async () => {
    await look.locator('.look-kind').last().scrollIntoViewIfNeeded();
    await expect(look.getByRole('button', { name: COSMETICS.badge.name, exact: true })).toBeInViewport({ ratio: 1 });
    await look.locator('.look-preview').scrollIntoViewIfNeeded();
  });
  await look.locator('.look-kind').last().scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('look-window-end.png') });
  await page.keyboard.press('Escape');
  await expect(opener).toContainText(COSMETICS.moss.name);
  await check(page, 'hero stats with a look');
  await page.locator('.hero-segments').getByText('Gear', { exact: true }).click();
  await page.screenshot({ path: test.info().outputPath('hero-gear.png') });

  await openTab(page, 'combat');
  const card = page.locator('.combat-card.self');
  await expect(card.locator('.combat-card-art[data-dye]')).toHaveCSS('background-image', /rgb\(58, 95, 47\)/);
  await expect(card.locator('.look-companion')).toHaveAttribute('aria-hidden', 'true');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('combat-card.png') });
  expect(await card.locator('.combat-card-companion').evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await checkSideways(page, 'battle', () => expect(card).toBeInViewport());

  await openTab(page, 'social');
  const partyRow = page.locator('.social-user-row').filter({ hasText: 'dandy_' }).first();
  await expect(partyRow.locator('.look-title')).toHaveText(COSMETICS.title.name);
  await expect(partyRow.getByRole('img', { name: COSMETICS.badge.name })).toBeVisible();
  await check(page, 'party row with a title');

  await page.getByRole('button', { name: /^Settings/ }).first().click();
  await page.locator('#btn-codex').click();
  const codex = page.getByRole('dialog').last();
  await codex.getByRole('button', { name: /Shops/ }).first().click();
  await codex.getByRole('button', { name: new RegExp(`${LOOKS_SHOP}.*Sells looks`) }).click();
  const looks = codex.locator('.codex-line').filter({ hasText: COSMETICS.hedgehog.name });
  await expect(looks).toContainText('Companion · 40 gold');
  await looks.scrollIntoViewIfNeeded();
  await check(page, 'codex shop with looks');
});

test('others in the room see a look in words, and staff can look at it and change nothing', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { project, retry } = test.info();
  const beau = heroName('beau', project.name, retry);
  await page.route(url => url.pathname.includes(COSMETICS.hedgehog.id), route => route.fulfill({ contentType: 'image/png', body: Buffer.from(DOT_PNG, 'base64') }));
  await enterGame(page, 'admirer');
  const room = await openOwnRoom(page);
  const member = room.locator(`[data-username="${beau}"]`);
  await member.scrollIntoViewIfNeeded();
  await expect(member.locator('.look-title')).toHaveText(COSMETICS.title.name);
  await expect(member.getByRole('img', { name: COSMETICS.badge.name })).toBeVisible();
  await check(page, 'room with a look');
  await member.click();
  const popup = page.locator('.user-popup-menu').filter({ hasText: beau });
  await expect(popup.locator('.look-title')).toHaveText(COSMETICS.title.name);
  await check(page, 'player popup with a look');
  await popup.getByRole('button', { name: 'View Player' }).click();
  const profile = page.locator('.player-profile-modal');
  const worn = profile.locator('.look-worn');
  await expect(worn).toHaveText(`Dye: ${COSMETICS.dusk.name} · Companion: ${COSMETICS.hedgehog.name}`);
  await expect(profile.locator('.profile-portrait[data-dye] .look-companion')).toBeVisible();
  await expect(profile.locator('.look-companion .cosmetic-img')).toHaveCSS('opacity', '1');
  await expect(profile.locator('.look-companion .cosmetic-emoji'), 'artwork takes the place of the emoji').toBeHidden();
  await expect(profile.locator('.profile-name .cosmetic-emoji'), 'no artwork, so the emoji stays').toBeVisible();
  await worn.scrollIntoViewIfNeeded();
  await check(page, 'profile with a look');
  await checkSideways(page, 'profile with a look', () => worn.scrollIntoViewIfNeeded());

  const { viewport, hasTouch, isMobile, baseURL } = project.use;
  const staffContext = await browser.newContext({ baseURL, viewport, hasTouch, isMobile, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const staff = await staffContext.newPage();
  await signInByApi(staff, ADMIN_EMAIL);
  const started = await staff.request.post('/api/admin/views', { data: { username: beau } });
  const { view } = await started.json() as { view: { id: string } };
  await staff.goto(`/index.html?view=${view.id}`);
  await splashGone(staff);
  await openTab(staff, 'items');
  await staff.locator('.hero-segments').getByText('Stats', { exact: true }).click();
  await staff.locator('.hero-look-btn').click();
  const look = staff.getByRole('dialog', { name: 'Look' });
  await look.getByRole('button', { name: 'Dye: None' }).click();
  await expect(look.locator('[role="status"]')).toContainText('only looking');
  await expect(look.getByRole('button', { name: COSMETICS.dusk.name, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await staff.screenshot({ path: test.info().outputPath('staff-view-look.png') });
  await staffContext.close();
});

test('the World Manager makes a dye and a badge in a draft', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`looks ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('looks');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="cosmetics"]').click();
  const row = page.getByRole('row').filter({ hasText: COSMETICS.hedgehog.name });
  await expect(row).toContainText(LOOKS_SHOP);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('cosmetics-tab.png') });
  await page.locator('#cosmetic-add').click();
  await page.locator('#cof-name').fill('Tide Glass');
  await page.locator('#cof-color-a').fill('#2288aa');
  await expect(page.locator('#cof-color-b')).toBeHidden();
  await page.locator('#cof-two').check();
  await page.locator('#cof-color-b').fill('#ffcc88');
  await expect(page.locator('#cof-preview .cosmetic-swatch')).toHaveCSS('background-image', /rgb\(34, 136, 170\).*rgb\(255, 204, 136\)/);
  await page.locator('#cof-preview').scrollIntoViewIfNeeded();
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('cosmetic-form.png') });
  await page.locator('#cof-save').click();
  await expect(page.locator('#cof-save')).toHaveCount(0);
  const made = page.getByRole('row').filter({ hasText: 'Tide Glass' });
  await expect(made.locator('.cosmetic-swatch')).toHaveCSS('background-image', /rgb\(34, 136, 170\)/);
  await made.getByRole('button', { name: 'Edit' }).click();
  await page.locator('#cof-kind').selectOption('badge');
  await page.locator('#cof-emoji').fill('🐚');
  await page.locator('#cof-save').click();
  await expect(made).toContainText('Badge');
  await expect(made).toContainText('🐚');
});
