import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, GUILD_LEVELS, HALL, hallGuild, heroName } from '../world';
import { boxOf, enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, scrollTo, secondPlayer, signInByApi, test } from './fixtures';

const [MOONLIT] = GUILD_LEVELS.perks.filter(perk => perk.effect.kind === 'hall_style').map(perk => perk.name);

async function check(page: Page, name: string, within: string[] = []): Promise<void> {
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
  await expectNoAxeProblems(page, name, within);
}

const sheetOf = (page: Page) => page.locator('.room-sheet');

/** Through the Guild panel, which is how a player finds the hall. */
async function showHall(page: Page): Promise<void> {
  await openTab(page, 'social');
  await page.locator('#screen-social').getByRole('tab', { name: /Guild/ }).click();
  await page.locator('#screen-social').getByRole('button', { name: 'Guild hall', exact: true }).click();
  await expect(page.locator('#screen-map')).toBeVisible();
}

test('a leader picks a look for the hall and walks in', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { project, retry } = test.info();
  const guild = hallGuild(project.name, retry);
  await enterGame(page, 'castellan');
  await openTab(page, 'social');
  const social = page.locator('#screen-social');
  await social.getByRole('tab', { name: /Guild/ }).click();
  await check(page, 'guild panel with a hall');

  await social.getByRole('button', { name: 'Manage guild' }).click();
  const manage = page.getByRole('dialog', { name: 'Manage guild' });
  const opener = manage.getByRole('button', { name: /Guild hall look/ });
  const looks = page.getByRole('dialog', { name: 'Guild hall look' });
  await expectModalKeyboard(page, opener, looks);
  await opener.click();
  await expect(looks.getByRole('button', { name: /The usual look/ })).toHaveAttribute('aria-pressed', 'true');
  const moonlit = looks.getByRole('button', { name: MOONLIT });
  expect((await boxOf(moonlit)).height).toBeGreaterThanOrEqual(44);
  await moonlit.press('Enter');
  await expect(moonlit).toHaveAttribute('aria-pressed', 'true');
  await expect(looks.getByRole('status')).toHaveText('The look of your guild hall has changed.');
  await check(page, 'looks for the hall');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await showHall(page);
  const sheet = sheetOf(page);
  await expect(sheet).toContainText(HALL.roomName);
  await expect(sheet).toContainText('Training, pays nothing');
  await check(page, 'sheet of the hall', ['.room-sheet']);
  await sheet.locator('.room-sheet-details').click();
  const remote = page.getByRole('dialog', { name: HALL.roomName });
  await expect(remote).toContainText('Guild hall. Training: fights here pay nothing');
  await check(page, 'details of the hall', ['.room-view-info']);
  await page.keyboard.press('Escape');

  await sheet.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(page.locator('.arrival-toast', { hasText: 'Your party earns nothing here' })).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: test.info().outputPath('hall-toast.png') });
  const chip = page.locator('.room-status').getByRole('button', { name: /Training/ });
  await chip.click();
  const card = page.getByRole('dialog', { name: HALL.roomName });
  await expect(card.locator('.room-view-hall')).toContainText(`${guild.name}'s hall`);
  await expect(card.locator('.room-view-hall')).toContainText('Guild level 3');
  await expect(card.locator(`[data-username="${heroName('steward', project.name, retry)}"]`)).toHaveCount(1);
  await expect(card.locator('.room-view-bg')).toHaveAttribute('style', /guild-hall-artwork\/e2e_moonlit/);
  await expect(card).not.toContainText('Monsters unknown');
  await check(page, 'in the hall', ['.room-view-info']);
  await page.keyboard.press('Escape');

  await openTab(page, 'combat');
  await expect(page.locator('.combat-world-bar')).toContainText('Training');
  await check(page, 'training on the battle screen', ['.combat-world-bar']);

  const steward = await secondPlayer(browser, 'steward');
  await openTab(steward, 'social');
  await steward.locator('#screen-social').getByRole('tab', { name: /Guild/ }).click();
  await expect(steward.locator('#screen-social').getByRole('button', { name: 'Manage guild' })).toHaveCount(0);
  await steward.locator('#screen-social').getByRole('button', { name: 'Guild log' }).click();
  await expect(steward.getByRole('dialog', { name: 'Guild log' })).toContainText(`changed the look of the guild hall: ${MOONLIT}.`);
  await steward.context().close();
});

test('a hero without a guild is told why the hall is shut', async ({ page }) => {
  await enterGame(page, 'vagrant');
  await openTab(page, 'map');
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.map-spoken')).toContainText(HALL.gateName);
  const spoken = page.locator('.map-spoken');
  for (const back of ['ArrowRight', 'ArrowRight']) {
    await page.keyboard.press('ArrowLeft');
    if ((await spoken.textContent())?.includes(HALL.roomName)) break;
    await page.keyboard.press(back);
  }
  await expect(spoken).toContainText(HALL.roomName);
  await page.keyboard.press('Enter');
  const sheet = sheetOf(page);
  await expect(sheet.locator('.room-sheet-lock')).toBeVisible();
  await expect(sheet.locator('.room-sheet-lock')).toContainText(/guild/i);
  expect(await sheet.locator('.room-sheet-lock').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  await expect(sheet.getByRole('button', { name: 'Go', exact: true })).toHaveCount(0);
  await check(page, 'a shut hall', ['.room-sheet']);
});

test('the World Manager gives a look its picture and a hall its mark', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`guild hall ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('guild hall');
  const tab = async (name: string): Promise<void> => {
    if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
    await page.locator(`.admin-sidebar-btn[data-tab="${name}"]`).click();
  };
  await tab('game-rules');
  const perk = page.locator('.gl-perk').filter({ has: page.locator('summary', { hasText: MOONLIT }) });
  await perk.locator('summary').click();
  await expect(perk.getByLabel('What it does')).toHaveValue('hall_style');
  await expect(perk.getByLabel('How many more')).toBeHidden();
  await expect(perk.locator('#if-art-guild-hall-upload')).toBeVisible();
  const png = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#22365c';
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = '#3a4a6a';
    for (let x = 60; x < 640; x += 140) ctx.fillRect(x, 40, 60, 220);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await perk.locator('#if-art-guild-hall-file').setInputFiles({ name: 'hall.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await perk.locator('#if-art-guild-hall-upload').click();
  await expect(perk.locator('[data-artwork-preview]')).toHaveJSProperty('naturalWidth', 640);
  await scrollTo(perk.locator('.gl-art'));
  await check(page, 'form of a look', ['.gl-perk[open]']);

  await tab('tile-types');
  await page.locator('.tile-type-card').filter({ hasText: 'Guild hall' }).getByRole('button', { name: 'Edit' }).click();
  const mark = page.locator('#ttf-guild-hall');
  await expect(mark).toBeChecked();
  await scrollTo(mark);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('form-of-a-hall-type.png') });
});
