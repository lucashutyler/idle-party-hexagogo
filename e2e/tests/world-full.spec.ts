import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { GAME_PORT, WEB_PORT } from '../ports';
import { ADMIN_EMAIL, PROJECTS } from '../world';
import { expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, splashGone, test } from './fixtures';

/** A full world would turn away every other test's new players, so each project fills one of its own. */
const REPO = path.resolve(import.meta.dirname, '../..');
const VETERAN = 'veteran@full.test';
const LINK = 'friendfriendfriendfrie';
/** The test site sends `/?…` to the shared game server, so the page is asked for by its file. */
const INVITED = `/index.html?invite=${LINK}`;
const DAY_MS = 24 * 60 * 60_000;
let game: ChildProcess;
let origin: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const port = GAME_PORT + 1 + PROJECTS.findIndex(name => name === test.info().project.name);
  origin = `http://localhost:${port}`;
  const cwd = path.join(REPO, 'e2e/.run', String(WEB_PORT), `full-${port}`);
  const data = path.join(cwd, 'data');
  rmSync(cwd, { recursive: true, force: true });
  mkdirSync(path.join(data, 'friend-invites'), { recursive: true });
  const old = '2020-01-01T00:00:00.000Z';
  const account = (email: string, username: string, extra = {}) => ({ [email]: { email, username, verified: true, createdAt: old, lastActiveAt: old, ...extra } });
  writeFileSync(path.join(data, 'accounts.json'), JSON.stringify({ ...account(VETERAN, 'Oldtimer'), ...account(ADMIN_EMAIL, 'e2e_admin', { role: 'superadmin' }) }));
  const now = Date.now();
  writeFileSync(path.join(data, 'friend-invites/invites.json'), JSON.stringify([{ id: 'link', code: LINK, inviterEmail: VETERAN, createdAt: now, expiresAt: now + DAY_MS }]));
  game = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'server/src/index.ts')], {
    cwd,
    env: { ...process.env, NODE_ENV: 'test', PORT: String(port), APP_URL: origin, SESSION_SECRET: 'e2e', ADMIN_EMAILS: '', INVITE_ONLY: '', SERVER_ROLE: '', SES_FROM_EMAIL: '' },
    stdio: 'ignore',
  });
  await expect.poll(() => fetch(`${origin}/api/server-info`).then(res => res.ok, () => false), { timeout: 100_000 }).toBe(true);
});
test.afterAll(() => { game?.kill(); });

/** This page talks to the full world instead of the shared one. */
async function openWorld(page: Page, address = '/'): Promise<void> {
  await page.route(url => /^\/(auth|api)\//.test(url.pathname) && url.port === String(WEB_PORT), async (route) => {
    const url = new URL(route.request().url());
    await route.continue({ url: `${origin}${url.pathname}${url.search}` });
  });
  await page.goto(address);
  await splashGone(page);
}

async function signIn(page: Page, email: string): Promise<void> {
  await page.locator('#login-email').fill(email);
  await page.locator('.login-fields .login-button').click();
}

async function setCap(page: Page, playerCap: number | null): Promise<void> {
  const { token } = await (await page.request.post(`${origin}/auth/login`, { data: { email: ADMIN_EMAIL } })).json() as { token: string };
  expect((await page.request.get(`${origin}/auth/verify?token=${token}`)).ok()).toBe(true);
  expect((await page.request.put(`${origin}/api/admin/world-places`, { data: { playerCap } })).ok()).toBe(true);
  await page.request.post(`${origin}/auth/logout`);
}

test('a world that fills up while somebody picks a name turns them away, and they can sign out', async ({ page }) => {
  await setCap(page, null);
  await openWorld(page);
  await expect(page.locator('.login-invite')).toBeHidden();
  await signIn(page, `early-${test.info().retry}@full.test`);
  const screen = page.locator('#screen-username');
  await expect(screen).toBeVisible();

  const staff = await page.context().browser()!.newContext();
  await setCap(await staff.newPage(), 1);
  await staff.close();
  await screen.getByRole('textbox').fill('TooLate');
  await screen.getByRole('button', { name: 'Continue' }).click();
  await expect(screen.getByRole('alert')).toContainText('This world is full');
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the name screen of a full world', ['#screen-username']);
  await page.screenshot({ path: test.info().outputPath('name.png') });

  await screen.getByRole('link', { name: 'Use a different email' }).click();
  await expect(page.locator('#login-email')).toBeVisible();
  await expect(page.locator('.login-invite')).toContainText('This world is full');
  await page.reload();
  await expect(page.locator('#login-email')).toBeVisible();
  await expect(page.locator('.login-invite')).toContainText('This world is full');
});

test('the sign-in screen says so first, and turns a new player away once the address is proved', async ({ page }) => {
  await openWorld(page);
  const card = page.locator('.login-invite');
  await expect(card).toContainText('New players need an invite link from a friend who plays here');
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the sign-in screen of a full world', ['#screen-login']);
  await page.locator('#login-email').scrollIntoViewIfNeeded();
  await expect(page.locator('#login-email')).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('notice.png') });

  await signIn(page, 'new@full.test');
  await expect(page.locator('#screen-login').getByRole('alert')).toContainText('Your email address was right');
  await expect(page.locator('#login-email')).toHaveValue('new@full.test');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('refused.png') });
  if (isPhone()) {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.locator('.login-fields .login-button').scrollIntoViewIfNeeded();
    await expect(page.locator('.login-fields .login-button')).toBeInViewport();
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: test.info().outputPath('landscape.png') });
  }
});

test('with the largest text the email field can still be reached', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('textSize', 'largest'));
  await openWorld(page);
  await expect(page.locator('.login-invite')).toContainText('This world is full');
  await expectNoSidewaysScroll(page);
  for (const field of ['#login-email', '.login-fields .login-button']) {
    await page.locator(field).scrollIntoViewIfNeeded();
    await expect(page.locator(field)).toBeInViewport({ ratio: 1 });
  }
});

test('a friend with a link gets in, and a used link says to ask for another', async ({ page, browser }) => {
  await openWorld(page, INVITED);
  const card = page.locator('.login-invite');
  await expect(card).toContainText('Oldtimer invited you to play');
  await expect(card).toContainText('Your invite gets you in, even though this world is full.');
  await page.screenshot({ path: test.info().outputPath('invited.png') });
  await signIn(page, 'friend@full.test');
  await expect(page.locator('#screen-username')).toBeVisible();
  await page.locator('#screen-username').getByRole('textbox').fill('Newfriend');
  const [answer] = await Promise.all([
    page.waitForResponse('**/auth/username'),
    page.locator('#screen-username').getByRole('button', { name: 'Continue' }).click(),
  ]);
  expect(await answer.json()).toMatchObject({ success: true, username: 'Newfriend' });

  const { viewport, baseURL } = test.info().project.use;
  const context = await browser.newContext({ viewport, baseURL, serviceWorkers: 'block' });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
  const late = await context.newPage();
  await openWorld(late, INVITED);
  await expect(late.locator('.login-invite')).toContainText('this world is full. If you signed up with it or already have a character, just sign in.');
  await expectNoSidewaysScroll(late);
  await late.screenshot({ path: test.info().outputPath('used-link.png') });
  await context.close();
});

test('a player who was away for years is let in', async ({ page }) => {
  await openWorld(page);
  await signIn(page, VETERAN);
  await expect.poll(async () => (await page.request.get(`${origin}/auth/session`)).json()).toMatchObject({ authenticated: true, username: 'Oldtimer' });
});

test('staff see how full the world is and change the limit', async ({ page }) => {
  await openWorld(page);
  await signIn(page, ADMIN_EMAIL);
  await expect.poll(async () => (await page.request.get(`${origin}/auth/session`)).json()).toMatchObject({ authenticated: true });
  await page.goto('/admin.html#invite-list');
  const tab = page.locator('#admin-content');
  await expect(tab.getByRole('heading', { name: 'New players', exact: true })).toBeVisible();
  await expect(tab.getByRole('heading', { name: /of 1 places taken/ })).toBeVisible();
  await expectNoAxeProblems(page, 'New players', ['#admin-content']);
  await page.screenshot({ path: test.info().outputPath('staff.png') });
  await tab.getByLabel('Most players').fill('');
  await tab.getByLabel('Most players').pressSequentially('1000-');
  await tab.getByRole('button', { name: 'Save limit' }).click();
  await expect(tab.getByRole('alert')).toContainText('must be a whole number');
  await expect(tab.getByRole('heading', { name: /of 1 places taken/ })).toBeVisible();
  await tab.getByLabel('Most players').fill('5000');
  await tab.getByRole('button', { name: 'Save limit' }).click();
  await expect(tab.getByText('Saved.')).toBeVisible();
  await expect(tab.getByRole('heading', { name: /of 5,000 places taken/ })).toBeVisible();
  await expect.poll(async () => (await page.request.get(`${origin}/api/server-info`)).json()).not.toHaveProperty('worldFull');
});
