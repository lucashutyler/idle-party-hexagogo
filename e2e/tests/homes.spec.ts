import type { Locator, Page } from '@playwright/test';
import { ADMIN_EMAIL, HALL, HALL_FLOORS, HOMES, heroName, type HeroRole } from '../world';
import { boxOf, enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, scrollTo, secondPlayer, signInByApi, test } from './fixtures';

const nameOf = (role: HeroRole): string => heroName(role, test.info().project.name, test.info().retry);
const chipOf = (page: Page) => page.locator('.room-status').getByRole('button', { name: 'Homes' });
const shot = (name: string) => ({ path: test.info().outputPath(`${name}.png`) });
const windowOf = (page: Page) => page.locator('.home-modal');

async function expectTall(...targets: ReturnType<Page['locator']>[]): Promise<void> {
  for (const target of targets) {
    await scrollTo(target);
    expect((await boxOf(target)).height).toBeGreaterThanOrEqual(44);
  }
}

async function sidewaysInside(page: Page): Promise<number> {
  return page.locator('.home-body').evaluate(el => el.scrollWidth - el.clientWidth);
}

async function dragByTouch(page: Page, piece: Locator, square: Locator): Promise<void> {
  await scrollTo(piece);
  const [from, to] = [await boxOf(piece), await boxOf(square)];
  const middle = ({ x, y, width, height }: typeof from) => ({ x: x + width / 2, y: y + height / 2 });
  const [start, end] = [middle(from), middle(to)];
  const session = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number }[]) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', [start]);
  await page.waitForTimeout(600);
  for (let step = 1; step <= 8; step++) {
    await touch('touchMove', [{ x: start.x + (end.x - start.x) * step / 8, y: start.y + (end.y - start.y) * step / 8 }]);
  }
  await page.screenshot(shot('homes-dragging'));
  await touch('touchEnd', []);
}

async function visitFromProfile(guest: Page): Promise<void> {
  await openTab(guest, 'social');
  const social = guest.locator('#screen-social');
  await social.getByRole('tab', { name: /People/ }).click();
  const row = social.locator('.social-user-row, .social-row').filter({ hasText: nameOf('homebody') }).first();
  await scrollTo(row);
  await row.locator('.social-user-name-clickable').click();
  await guest.getByRole('dialog', { name: 'Player menu' }).getByRole('button', { name: 'View Player' }).click();
  const visit = guest.locator('.player-profile-modal .profile-home-btn');
  await scrollTo(visit);
  await guest.screenshot(shot('homes-profile'));
  await visit.click();
}

async function withFloorPicture(page: Page): Promise<void> {
  const png = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 800, height: 600 });
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#5a6a4a';
    ctx.fillRect(0, 0, 800, 600);
    ctx.fillStyle = '#4a5a3a';
    for (let x = 0; x < 800; x += 100) ctx.fillRect(x, 0, 50, 600);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.route(`**/home-artwork/${HOMES.plan.id}**`, route => route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') }));
}

test('a player moves in, furnishes the home and has a friend round', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await enterGame(page, 'homebody');
  await withFloorPicture(page);
  await openTab(page, 'map');
  await expect(page.locator('.three-map-marker-icon', { hasText: '🏠' })).not.toHaveCount(0);
  const home = windowOf(page);
  await expectModalKeyboard(page, chipOf(page), home);
  await chipOf(page).click();
  await expect(home).toContainText('You have no home yet');
  const moveIn = home.getByRole('button', { name: 'Move in for 120 gold' });
  await expectTall(moveIn);
  await page.screenshot(shot('homes-offers'));
  await expectNoAxeProblems(page, 'homes to move into', ['.home-modal']);
  await moveIn.click();
  await page.locator('.confirm-overlay').getByRole('button', { name: 'Move in' }).click();
  await expect(home).toContainText(`${HOMES.plan.name}`);
  await expect(home.getByRole('heading', { name: 'Your furniture' })).toBeVisible();
  await expect(home.locator('.home-floor').first()).toHaveClass(/has-art/);

  await home.getByRole('button', { name: `Place ${HOMES.table.name}` }).click();
  const put = home.getByRole('button', { name: 'Put it here' });
  await expectTall(put, home.getByRole('button', { name: 'One square down' }), home.getByRole('button', { name: 'Cancel' }));
  await home.getByRole('button', { name: 'One square down' }).click();
  await scrollTo(home.locator('.home-floor').first());
  await page.screenshot(shot('homes-placing'));
  await expectNoAxeProblems(page, 'placing furniture', ['.home-modal']);
  await put.press('Enter');
  const table = home.getByRole('button', { name: new RegExp(`^${HOMES.table.name}, column`) });
  await expect(table).toHaveCount(1);
  await expect(home.getByRole('status')).toContainText(`Placed ${HOMES.table.name}, column`);
  await expect(table).toBeFocused();

  await home.getByRole('button', { name: `Place ${HOMES.stool.name}` }).press('Enter');
  const square = home.locator('[data-square="5,3"]');
  await scrollTo(square);
  await square.click();
  const stool = home.getByRole('button', { name: `${HOMES.stool.name}, column 6, row 4` });
  await expect(stool).toBeVisible();
  await stool.click();
  await expect(stool).toHaveAttribute('aria-pressed', 'true');
  await home.getByRole('button', { name: 'One square left' }).click();
  await home.getByRole('button', { name: 'Put it here' }).click();
  await expect(home.getByRole('button', { name: `${HOMES.stool.name}, column 5, row 4` })).toBeVisible();
  await scrollTo(home.locator('.home-floor').first());
  await page.screenshot(shot('homes-own'));
  await expectNoSidewaysScroll(page);
  expect(await sidewaysInside(page)).toBeLessThanOrEqual(0);
  await expectNoAxeProblems(page, 'the own home', ['.home-modal']);

  const guest = await secondPlayer(browser, 'houseguest');
  await openTab(guest, 'map');
  await chipOf(guest).click();
  const visited = windowOf(guest);
  const visit = visited.getByRole('button', { name: `Visit ${nameOf('homebody')}` });
  await expectTall(visit);
  await visit.click();
  await expect(guest.locator('.player-options-title')).toHaveText(`${nameOf('homebody')}'s home`);
  await expect(visited).toContainText(`In this home: ${HOMES.table.name}, ${HOMES.stool.name}`);
  await expect(home).toContainText(`Here now: ${nameOf('houseguest')}`);
  await expect(visited).toContainText(`Here now: ${nameOf('homebody')}`);
  await guest.screenshot(shot('homes-visit'));
  await expectNoSidewaysScroll(guest);
  await expectNoAxeProblems(guest, 'a home on a visit', ['.home-modal']);

  await table.click();
  await home.getByRole('button', { name: 'To bags', exact: true }).click();
  await expect(visited).toContainText(`In this home: ${HOMES.stool.name}`);

  const visitors = home.getByLabel('Who may come in');
  await scrollTo(visitors);
  await page.screenshot(shot('homes-visitors'));
  await visitors.selectOption('everyone');
  await expect(visited).toContainText(`In this home: ${HOMES.stool.name}`);
  await guest.keyboard.press('Escape');
  await expect(visited).toHaveCount(0);
  await visitFromProfile(guest);
  await expect(visited).toContainText(`In this home: ${HOMES.stool.name}`);
  await visitors.selectOption('nobody');
  await expect(home.getByRole('button', { name: 'Invite' })).toHaveCount(0);
  await expect(visited).toContainText('You have no home yet');
  await expect(visited.getByRole('button', { name: /^Visit / })).toHaveCount(0);
  await visitors.selectOption('friends');
  await expect(home.getByRole('button', { name: 'Invite' })).toBeVisible();
  await home.getByRole('button', { name: 'Invite' }).click();
  await expect(page.locator('.toast-stack')).toContainText(`Invited ${nameOf('houseguest')}`);
  await guest.keyboard.press('Escape');
  await openTab(guest, 'combat');
  await guest.getByRole('button', { name: /Notifications/ }).first().click();
  const invite = guest.locator('.notif-row-main').filter({ hasText: nameOf('homebody') });
  await expect(invite).toBeVisible();
  await guest.screenshot(shot('homes-invite'));
  await invite.click();
  await expect(guest.locator('#screen-map')).toBeVisible();
  await expect(guest.getByText(HOMES.roomName).filter({ visible: true }).first()).toBeVisible();
  await guest.screenshot(shot('homes-invite-room'));
  await home.getByRole('button', { name: 'Close' }).click();

  await openTab(page, 'items');
  await page.locator('.hero-segments').getByText('Stats', { exact: true }).click();
  const button = page.locator('.hero-home-btn');
  await scrollTo(button);
  await expect(button).toContainText(HOMES.plan.name);
  await page.screenshot(shot('homes-hero'));
  await button.click();
  const placed = home.getByRole('button', { name: `${HOMES.stool.name}, column 5, row 4` });
  await expect(placed).toBeVisible();
  if (isPhone()) {
    await dragByTouch(page, placed, home.locator('[data-square="2,2"]'));
    await expect(home.getByRole('button', { name: `${HOMES.stool.name}, column 3, row 3` })).toBeVisible();
    return;
  }
  const [from, to] = [await boxOf(placed), await boxOf(home.locator('[data-square="2,2"]'))];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(home.getByRole('button', { name: `${HOMES.stool.name}, column 3, row 3` })).toBeVisible();
});

test('the World Manager edits home plans and floors for halls', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`homes ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('homes');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="home-plans"]').click();
  const row = page.locator('tr').filter({ hasText: HALL_FLOORS.boards.name });
  await expect(row).toContainText('Floor for guild halls');
  await expect(row).toContainText(HALL.roomName);
  await expectNoSidewaysScroll(page);
  await page.screenshot(shot('homes-admin-list'));
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#hpf-kind')).toHaveValue('guild');
  await page.screenshot(shot('homes-admin-form'));
  await expectNoSidewaysScroll(page);
  await scrollTo(page.locator('#hpf-save'));
  await page.screenshot(shot('homes-admin-form-end'));
  await page.locator('#hpf-save').click();
  await expect(page.locator('#hpf-kind')).toHaveCount(0);
});
