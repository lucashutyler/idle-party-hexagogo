import type { Locator, Page } from '@playwright/test';
import { ADMIN_EMAIL, GALLERY } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, test } from './fixtures';

const SIZE = 64;

async function check(page: Page, name: string, within: string[] = []): Promise<void> {
  await expectNoAxeProblems(page, name, within);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

async function upload(page: Page, tab: 'shops' | 'sets', name: string, color: string): Promise<void> {
  if (isPhone()) await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.locator(`.admin-sidebar-btn[data-tab="${tab}"]`).click();
  await page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Edit' }).click();
  const png = await page.evaluate(([fill, size]) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = fill as string;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1];
  }, [color, SIZE] as const);
  const kind = tab.slice(0, -1);
  await page.locator(`#if-art-${kind}-file`).setInputFiles({ name: 'art.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  const stored = page.waitForResponse(res => res.request().method() === 'POST' && res.url().includes(`/api/admin/assets/${kind}/`));
  await page.locator(`#if-art-${kind}-upload`).click();
  expect((await stored).ok()).toBe(true);
  const preview = page.locator('[data-artwork-preview]');
  await expect(preview).toHaveJSProperty('naturalWidth', SIZE);
  await preview.scrollIntoViewIfNeeded();
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`form-${kind}.png`) });
  await page.locator(tab === 'shops' ? '#shf-cancel' : '#sf-cancel').click();
}

async function expectSetPicture(where: Locator): Promise<void> {
  const head = where.locator('.item-popup-set-head').filter({ hasText: GALLERY.drawn.name });
  await head.scrollIntoViewIfNeeded();
  await expect(head.locator('img')).toBeVisible();
  await expect(head.locator('img')).toHaveJSProperty('naturalWidth', SIZE);
  const [picture, name] = [(await head.locator('img').boundingBox())!, (await head.locator('.item-popup-set-name').boundingBox())!];
  expect([picture.width, picture.height]).toEqual([40, 40]);
  expect(name.x).toBeGreaterThanOrEqual(picture.x + picture.width);
}

test('pictures uploaded for a shop and a set show in the game', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const admin = await (await browser.newContext({ ...test.info().project.use, serviceWorkers: 'block' })).newPage();
  await signInByApi(admin, ADMIN_EMAIL);
  const made = await admin.request.post('/api/admin/versions', { data: { name: `Art ${test.info().project.name} ${Date.now()}` } });
  const { version } = await made.json() as { version: { id: string } };
  admin.on('dialog', dialog => void dialog.accept());
  await admin.goto('/admin.html');
  await admin.locator('#status-version-select').selectOption(version.id);
  await upload(admin, 'shops', GALLERY.shop.name, '#c04040');
  await upload(admin, 'sets', GALLERY.drawn.name, '#4070c0');
  await admin.context().close();

  await enterGame(page, 'curator');
  await openTab(page, 'map');
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  const room = page.getByRole('dialog', { name: /Gallery Row/ });
  const shopPicture = room.locator('.room-view-action-shop img');
  await expect(shopPicture).toBeVisible();
  await expect(shopPicture).toHaveAttribute('src', `/shop-artwork/${GALLERY.shop.id}.png`);
  await expect(shopPicture).toHaveJSProperty('naturalWidth', SIZE);
  await check(page, 'room with a shop picture');
  await page.keyboard.press('Escape');

  await openTab(page, 'items');
  await page.locator('.hero-segments').getByText('Gear', { exact: true }).click();
  const popup = page.locator('.item-popup-overlay');
  const missing = page.waitForResponse(res => res.url().includes(`/set-artwork/${GALLERY.plain.id}.png`));
  await page.getByRole('button', { name: new RegExp(GALLERY.hat.name) }).first().click();
  expect((await missing).status()).toBe(404);
  const plain = popup.locator('.item-popup-set-head');
  await plain.scrollIntoViewIfNeeded();
  await expect(plain).toContainText(GALLERY.plain.name);
  await expect(plain.locator('img.asset-failed')).toBeHidden();
  await expect(plain, 'laid out as if there were no pictures').toHaveCSS('display', 'block');
  await check(page, 'item window without a set picture', ['.item-popup-overlay']);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: new RegExp(GALLERY.ring.name) }).first().click();
  await expectSetPicture(popup);
  await check(page, 'item window with a set picture', ['.item-popup-overlay']);
  await popup.getByRole('button', { name: /Open in Codex/ }).click();
  const codex = page.getByRole('dialog', { name: 'Codex' });
  await expectSetPicture(codex);
  await check(page, 'codex item with a set picture');
});
