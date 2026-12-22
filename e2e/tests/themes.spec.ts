import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, TEST_THEME, heroName } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, splashGone, test } from './fixtures';

async function check(page: Page, where: string): Promise<void> {
  await page.screenshot({ path: test.info().outputPath(where.replace(/ /g,'-') + '.png') });
  await expectNoAxeProblems(page, where);
  await expectNoSidewaysScroll(page);
}

async function openPicker(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Settings/ }).first().click();
  await page.locator('#btn-player-options').click();
  await page.locator('.theme-choose').click();
  await expect(page.getByRole('dialog', { name: 'Themes' })).toBeVisible();
}

const token = (page: Page, name: string) => page.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test('a theme is tried, undone, kept, and there again on the next visit', async ({ page }) => {
  test.setTimeout(120_000);
  await enterGame(page, 'themes');
  const standard = await token(page, '--gold');
  await openPicker(page);
  const picker = page.getByRole('dialog', { name: 'Themes' });
  const use = picker.getByRole('button', { name: `Use ${TEST_THEME.name}` });
  await expect(picker.getByText(`by ${TEST_THEME.credit}`)).toBeVisible();
  await check(page, 'theme picker');

  await use.click();
  expect(await token(page, '--gold')).toBe(TEST_THEME.colors.accent);
  await expect(picker.getByRole('button', { name: 'Keep' })).toBeFocused();
  await check(page, 'trying a theme');
  await picker.getByRole('button', { name: 'Undo' }).click();
  expect(await token(page, '--gold')).toBe(standard);
  await expect(use).toBeFocused();

  await use.click();
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  expect(await token(page, '--gold')).toBe(standard);

  await page.locator('.theme-choose').click();
  await use.click();
  await picker.getByRole('button', { name: 'Keep' }).click();
  await expect(picker.getByRole('button', { name: `In use: ${TEST_THEME.name}` })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.theme-setting-name')).toHaveText(TEST_THEME.name);
  await check(page, 'options with a theme');

  await page.reload();
  await splashGone(page);
  for (const screen of ['map', 'items', 'combat', 'craft', 'social']) {
    await openTab(page, screen);
    await check(page, `${screen} with a theme`);
  }
  await page.goto('/index.html?theme=off');
  await splashGone(page);
  expect(await token(page, '--gold')).toBe(standard);
  await openPicker(page);
  await expect(picker.getByText('Themes are off for this visit')).toBeVisible();
  await picker.getByRole('button', { name: 'Use Standard' }).click();
  await page.goto('/');
  await splashGone(page);
  expect(await token(page, '--gold')).toBe(standard);
});

test('the splash has the theme\'s background before the game has loaded', async ({ page }) => {
  await page.addInitScript(background => localStorage.setItem('themeSplash', background), TEST_THEME.colors.background);
  await page.route(/\/assets\/.*\.js$/, route => route.abort());
  await page.goto('/');
  await expect(page.locator('#splash')).toHaveCSS('background-color', 'rgb(26, 5, 8)');
});

test('the theme picker and editor work from the keyboard', async ({ page }) => {
  await enterGame(page, 'themes');
  await page.getByRole('button', { name: /^Settings/ }).first().click();
  await page.locator('#btn-player-options').click();
  await expectModalKeyboard(page, page.locator('.theme-choose'), page.getByRole('dialog', { name: 'Themes' }));
  await page.locator('.theme-choose').click();
  await expect(page.locator('.theme-card')).toHaveCount(2);
  await expectModalKeyboard(page, page.locator('.theme-make'), page.getByRole('dialog', { name: 'Make your own' }));
});

test('a theme can put the docked chat on the left', async ({ page }) => {
  await page.addInitScript(({ id, credit: _, ...design }) => localStorage.setItem('theme', JSON.stringify({ id, design })), TEST_THEME);
  await enterGame(page, 'themes');
  await openTab(page, 'map');
  const chat = page.locator('#chat-popout-root');
  const place = () => page.evaluate(() => ['bottom-nav', 'chat-popout-root', 'screen-container'].map((id) => {
    const { left, right } = document.getElementById(id)!.getBoundingClientRect();
    return { left, right };
  }));
  if (isPhone()) {
    await page.locator('#chat-strip-slot button').first().click();
    await expect(chat).toBeVisible();
    const box = (await chat.boundingBox())!;
    expect([box.x, box.width]).toEqual([0, page.viewportSize()!.width]);
    await check(page, 'phone chat with a theme');
    return;
  }
  await expect(chat.locator('.chat-popout')).toBeVisible();
  const [rail, column, main] = await place();
  expect(column.left).toBe(rail.right);
  expect(main.left).toBe(column.right);
  expect(main.right).toBe(page.viewportSize()!.width);
  await check(page, 'chat on the left');

  await page.setViewportSize({ width: 740, height: 360 });
  await expect.poll(async () => (await place())[2].right).toBe(740);
  const [smallRail, smallColumn] = await place();
  expect(smallColumn.left).toBe(smallRail.right);
  await expectNoSidewaysScroll(page);
});

test('an author makes a theme and sends it in, and staff accept it into a draft', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await enterGame(page, 'author');
  await openPicker(page);
  const picker = page.getByRole('dialog', { name: 'Themes' });
  await expect(picker.getByText('Make your own theme first.')).toBeVisible();
  await picker.getByRole('button', { name: 'Make your own' }).click();
  const editor = page.getByRole('dialog', { name: 'Make your own' });
  const save = editor.getByRole('button', { name: 'Save and try it' });
  await editor.getByLabel('Quiet text', { exact: true }).fill('#333333');
  await expect(editor.getByText(/Quiet text: too faint on panels/)).toBeVisible();
  await expect(save).toBeDisabled();
  await expectNoSidewaysScroll(page);
  await editor.getByLabel('Quiet text', { exact: true }).fill('#d8e4ff');
  const name = `Dusk ${test.info().project.name} ${test.info().retry}`;
  await editor.getByLabel('Name').fill(name);
  await editor.getByLabel('Corners').selectOption('soft');
  await check(page, 'theme editor');
  await save.click();
  await picker.getByRole('button', { name: 'Keep' }).click();
  await picker.getByLabel('Show my name with it').check();
  await picker.getByRole('button', { name: `Send in “${name}”` }).click();
  await expect(picker.getByText('Waiting for an answer')).toBeVisible();
  await check(page, 'sending a theme in');

  await picker.getByRole('button', { name: 'Edit your theme' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit your theme' });
  await edit.getByLabel('Description (optional)').fill('Late evening,\nlast light.');
  await expect(edit.getByRole('button', { name: 'Save and try it' })).toBeEnabled();
  await edit.getByRole('button', { name: 'Discard changes' }).scrollIntoViewIfNeeded();
  await check(page, 'editing a saved theme');
  await edit.getByRole('button', { name: 'Discard changes' }).click();
  await expect(edit.getByLabel('Description (optional)')).toHaveValue('');
  await expect(edit.getByLabel('Name')).toBeFocused();
  await edit.getByRole('button', { name: 'Close' }).click();

  const { baseURL, viewport } = test.info().project.use;
  const staff = await (await browser.newContext({ baseURL, viewport, serviceWorkers: 'block' })).newPage();
  await signInByApi(staff, ADMIN_EMAIL);
  const draft = `Draft ${name}`;
  const made = await staff.request.post('/api/admin/versions', { data: { name: draft, fromVersionId: null } });
  expect(made.ok()).toBe(true);
  const { version } = await made.json() as { version: { id: string } };
  await staff.addInitScript(id => { sessionStorage.setItem('adminVersionId', id); sessionStorage.setItem('adminTab', 'themes'); }, version.id);
  await staff.goto('/admin.html');
  const card = staff.locator('.theme-admin-card').filter({ hasText: name });
  await expect(card).toContainText(`From ${heroName('author', test.info().project.name, test.info().retry)}, who wants to be named`);
  await expectNoSidewaysScroll(staff);
  await staff.screenshot({ path: test.info().outputPath('themes-tab.png'), fullPage: true });
  await card.getByRole('button', { name: 'Accept' }).click();
  await staff.locator('#ta-ok').click();
  await expect(card.getByRole('button', { name: 'Edit' })).toBeVisible();
  await expect(card).toContainText(/player-[0-9a-f]{8} · by author_/);
  await staff.locator('tr').filter({ hasText: name }).getByRole('button', { name: 'Add to a draft' }).click();
  await expect(staff.locator('.admin-modal-overlay .theme-preview')).toBeVisible();
  await staff.screenshot({ path: test.info().outputPath('add-again.png') });
  await expectNoSidewaysScroll(staff);
  await staff.locator('#ta-ok').scrollIntoViewIfNeeded();
  const refusal = staff.waitForEvent('dialog').then(async (dialog) => {
    const text = dialog.message();
    await dialog.accept();
    return text;
  });
  await staff.locator('#ta-ok').click();
  expect(await refusal).toBe('That draft already has this theme.');
  await staff.close();

  const live = await (await page.request.get('/api/themes')).json() as { themes: { name: string }[] };
  expect(live.themes.map(theme => theme.name)).not.toContain(name);
  await page.keyboard.press('Escape');
  await page.locator('.theme-choose').click();
  await expect(picker.getByText(/^Accepted/)).toBeVisible();
});
