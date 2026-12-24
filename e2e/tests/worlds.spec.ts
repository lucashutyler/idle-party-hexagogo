import { fork, type ChildProcess } from 'node:child_process';
import { openSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page, WebSocketRoute } from '@playwright/test';
import { WEB_PORT } from '../ports';
import { ADMIN_EMAIL, PROJECTS, heroName } from '../world';
import { boxOf, expect, expectNoAxeProblems, expectNoSidewaysScroll, openTab, scrollTo, signInByApi, splashGone, test } from './fixtures';

/** Two worlds of this file's own, one pair per project: the shared test world has no links. */
test.describe.configure({ mode: 'serial', timeout: 180_000 });

const E2E_DIR = path.resolve(import.meta.dirname, '..');
const RUN_DIR = path.join(E2E_DIR, '.run', String(WEB_PORT));
/** As long as a username may be. */
const HERO = 'Wanderer_of_the_East';
const shot = (name: string) => ({ path: test.info().outputPath(`${name}.png`) });

let worlds: ChildProcess;
let east: string;
let west: string;

test.beforeAll(async () => {
  const { project, retry } = test.info();
  const port = WEB_PORT + 100 + (PROJECTS as readonly string[]).indexOf(project.name) * 40 + retry * 2;
  [east, west] = [`http://localhost:${port}`, `http://127.0.0.1:${port + 1}`];
  const log = openSync(path.join(RUN_DIR, `worlds-${project.name}-${retry}.log`), 'a');
  worlds = fork(path.resolve(E2E_DIR, '../tools/dev-worlds.mjs'), [path.join(RUN_DIR, `worlds-${project.name}-${retry}`)], {
    env: { ...process.env, NODE_ENV: 'test', PORT: String(port), SITE_DIR: path.join(RUN_DIR, 'site') },
    stdio: ['ignore', log, log, 'ipc'],
    execArgv: [],
  });
  await new Promise<void>((resolve, reject) => {
    worlds.once('message', () => resolve());
    worlds.once('exit', code => reject(new Error(`The two worlds ended with ${code}`)));
  });
});
test.afterAll(async () => {
  if (worlds.exitCode !== null) return;
  const ended = new Promise((resolve) => { worlds.once('exit', resolve); });
  worlds.disconnect();
  await ended;
});

async function startIn(page: Page, email: string, username: string): Promise<void> {
  const { token } = await (await page.request.post(`${east}/auth/login`, { data: { email } })).json() as { token: string };
  expect((await page.request.get(`${east}/auth/verify?token=${token}`)).ok()).toBe(true);
  expect((await page.request.post(`${east}/auth/username`, { data: { username } })).ok()).toBe(true);
  await page.goto(east);
  await splashGone(page);
  await page.locator('[data-class]').first().click();
  await page.locator('.class-confirm-btn').click();
  await expect(page.locator('#bottom-nav')).toBeVisible();
}

/** Nothing around the name cuts a part of it off. */
async function expectWhole(name: Locator, text: string): Promise<void> {
  await expect(name).toHaveText(text);
  await expect.poll(() => name.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const box = range.getBoundingClientRect();
    for (let around: Element | null = el; around; around = around.parentElement) {
      if (getComputedStyle(around).overflowX === 'visible') continue;
      const { left, right } = around.getBoundingClientRect();
      if (box.left < left - 1 || box.right > right + 1) return around.className;
    }
    return '';
  }), { message: `what cuts "${text}"` }).toBe('');
}

const gateOf = (page: Page) => page.getByRole('dialog', { name: 'World gate' });

async function openGate(page: Page): Promise<void> {
  await openTab(page, 'map');
  await page.locator('.room-status').getByRole('button', { name: 'World gate' }).click();
}

async function leaveFor(page: Page): Promise<void> {
  await openGate(page);
  const visit = gateOf(page).getByRole('button', { name: 'Visit Westmarch' });
  // The two worlds may not have compared their content yet. The window asks again by itself.
  await expect(visit).toBeVisible({ timeout: 60_000 });
  expect((await boxOf(visit)).height).toBeGreaterThanOrEqual(44);
  await visit.click();
}

test('a hero visits another world and comes back', async ({ page, context }) => {
  await startIn(page, 'wanderer@example.test', HERO);
  await leaveFor(page);
  const ask = page.getByRole('alertdialog', { name: 'Visit Westmarch?' });
  await expect(ask).toContainText('Stays here: party, hires, quests, friends, guild, mail');
  await page.screenshot(shot('confirm'));
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the question before a visit');
  await ask.getByRole('button', { name: 'Visit Westmarch' }).click();

  const arrival = page.locator('#screen-visit');
  await expect(arrival).toContainText(`Play in Westmarch as ${HERO}.east?`);
  expect(page.url()).toBe(`${west}/visit`);
  await page.screenshot(shot('arrival'));
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the arrival page');

  const atHome = await context.newPage();
  await atHome.goto(east);
  await expect(atHome.locator('#screen-away')).toContainText(`${HERO} is visiting Westmarch.`);
  await expectNoSidewaysScroll(atHome);
  await expectNoAxeProblems(atHome, 'the away page');

  await arrival.getByRole('button', { name: 'Enter Westmarch' }).click();
  const bar = page.getByRole('region', { name: 'Visit to another world' });
  await expect(bar).toContainText('Visiting Westmarch');
  await openTab(page, 'combat');
  await expectWhole(page.locator('.top-hud-name .guest-name'), `${HERO}.east`);
  await expectWhole(page.locator('.combat-card.self .guest-name-world'), '.east');
  await page.screenshot(shot('fight-there'));
  await openTab(page, 'social');
  const own = page.locator('.social-user-row.self .social-user-name-clickable');
  await expectWhole(own.locator('.guest-name'), `${HERO}.east`);
  await own.click();
  await expectWhole(page.locator('.user-popup-name .guest-name'), `${HERO}.east`);
  await page.screenshot(shot('popup-there'));
  await page.keyboard.press('Escape');
  await page.screenshot(shot('party-there'));
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the Party screen on a visit');
  const invite = page.getByRole('button', { name: 'Invite a friend' }).first();
  await scrollTo(invite);
  await invite.click({ force: true });
  await expect(page.locator('.map-toast')).toContainText('Send invite links from Eastmarch.');

  await openGate(page);
  await expect(gateOf(page)).toContainText('You came here from Eastmarch.');
  await page.keyboard.press('Escape');

  const back = bar.getByRole('button', { name: 'Return' });
  expect((await boxOf(back)).height).toBeGreaterThanOrEqual(44);
  await back.click();
  await page.getByRole('alertdialog', { name: 'Return to Eastmarch?' }).getByRole('button', { name: 'Return to Eastmarch' }).click();
  await page.waitForURL(url => url.origin === east, { timeout: 60_000 });
  for (const tab of [page, atHome]) {
    await expect(tab.locator('#bottom-nav')).toBeVisible({ timeout: 60_000 });
    await expect(tab.locator('.visiting-bar')).toHaveCount(0);
  }

  await page.goto(west);
  await expect(page.locator('#screen-visit')).toContainText('You were visiting from Eastmarch.');
  await page.screenshot(shot('signed-out-there'));
  await expectNoAxeProblems(page, 'the way back');
  await page.getByRole('button', { name: 'Sign in to Westmarch' }).click();
  await expect(page.locator('.login-input').first()).toBeVisible();
});

test('a hero is called back from home', async ({ page, context }) => {
  await startIn(page, 'caller@example.test', 'Caller');
  await leaveFor(page);
  await page.getByRole('alertdialog', { name: 'Visit Westmarch?' }).getByRole('button', { name: 'Visit Westmarch' }).click();
  await page.getByRole('button', { name: 'Enter Westmarch' }).click();
  await expect(page.locator('.visiting-bar')).toBeVisible();

  const atHome = await context.newPage();
  await atHome.goto(east);
  await atHome.getByRole('button', { name: 'Come back here' }).click();
  await expect(atHome.locator('#bottom-nav')).toBeVisible({ timeout: 60_000 });
  // The page there follows its hero.
  await page.waitForURL(url => url.origin === east, { timeout: 60_000 });
});

test('a page that was offline when the visit ended goes home', async ({ page, context }) => {
  let isOffline = false;
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(url => url.origin === west.replace('http', 'ws'), (socket) => {
    if (isOffline) {
      void socket.close({ code: 4999 });
      return;
    }
    socket.connectToServer();
    sockets.push(socket);
  });
  await startIn(page, 'sleeper@example.test', 'Sleeper');
  await leaveFor(page);
  await page.getByRole('alertdialog', { name: 'Visit Westmarch?' }).getByRole('button', { name: 'Visit Westmarch' }).click();
  await page.getByRole('button', { name: 'Enter Westmarch' }).click();
  await expect(page.locator('.visiting-bar')).toBeVisible();
  isOffline = true;
  for (const socket of sockets) await socket.close({ code: 4999 });

  const atHome = await context.newPage();
  await atHome.goto(east);
  await atHome.getByRole('button', { name: 'Come back here' }).click();
  await page.waitForURL(url => url.origin === east, { timeout: 60_000 });
  await expect(page.locator('#bottom-nav')).toBeVisible({ timeout: 60_000 });
});

test('staff whose own hero is away can still look at a player', async ({ page }) => {
  const { project, retry } = test.info();
  await signInByApi(page, ADMIN_EMAIL);
  const { view } = await (await page.request.post('/api/admin/views', { data: { username: heroName('gladiator', project.name, retry) } })).json() as { view: { id: string } };
  await page.route('**/auth/session', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json() as object, away: { worldName: 'Westmarch', homeName: 'Eastmarch' } } });
  });
  await page.goto(`/index.html?view=${view.id}`);
  await expect(page.locator('#bottom-nav')).toBeVisible();
  await expect(page.locator('#screen-away')).toBeHidden();
});

test('a visitor finds the way home when the other world does not answer', async ({ page }) => {
  await page.addInitScript(([homeUrl]) => {
    localStorage.setItem('visitedFrom', JSON.stringify({ homeName: 'Eastmarch', homeUrl, worldName: 'Westmarch' }));
  }, [east]);
  await page.route('**/auth/session', route => route.abort());
  await page.goto(west);
  const offline = page.locator('#screen-offline');
  await expect(offline.getByRole('button', { name: 'Go to Eastmarch' })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the offline page of a visitor');
});

test('the away page says what it costs to give up on a silent world', async ({ page }) => {
  await page.route('**/auth/session', route => route.fulfill({ json: { authenticated: true, username: HERO, away: { worldName: 'Westmarch', homeName: 'Eastmarch' } } }));
  await page.route('**/api/worlds/away', route => route.fulfill({
    json: { away: { worldName: 'Westmarch', state: 'away', canAbandon: true, silentSince: Date.now() - 11 * 60_000, copyFrom: Date.now() - 8 * 60_000 } },
  }));
  await page.goto(east);
  const away = page.locator('#screen-away');
  await expect(away).toContainText('You can come back with your character as it was 8 minutes ago.');
  await page.screenshot(shot('silent'));
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'the away page of a silent world');
  await away.getByRole('button', { name: 'Keep waiting' }).click();
  await expect(away.getByRole('status')).toContainText('This page keeps asking.');
});
