import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { WEB_PORT } from '../ports';
import { PROJECTS, heroName } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, scrollTo, test } from './fixtures';

const GAME_LOG = path.join(import.meta.dirname, '../.run', String(WEB_PORT), 'game.log');
const STATUS = '**/api/notifications/discord';
const LONG_NAME = 'Wolfeschlegelsteinhausenbergerdorff_the_Undefeated_of_the_Harbor';
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

const messagesTo = (id: string): string[] => readFileSync(GAME_LOG, 'utf-8').split('\n')
  .filter(line => line.startsWith('[DiscordStandIn] '))
  .map(line => JSON.parse(line.slice('[DiscordStandIn] '.length)) as { to: string; content: string })
  .filter(({ to }) => to === id).map(({ content }) => content);

/** Discord's own page, on which someone allows the link or doesn't. The browser never goes to Discord. */
async function standInForDiscord(page: Page, code: string): Promise<void> {
  await page.route('https://discord.com/**', async (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const back = (answer: Record<string, string>) => `${asked.get('redirect_uri')}?${new URLSearchParams({ state: asked.get('state')!, iss: 'https://discord.com', ...answer })}`.replaceAll('&', '&amp;');
    await route.fulfill({ contentType: 'text/html', body: `<a href="${back({ code })}">Authorize</a> <a href="${back({ error: 'access_denied' })}">Cancel</a>` });
  });
}

async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /^Settings/ }).first().click();
  await page.locator('#btn-notifications').click();
  return page.getByRole('dialog', { name: 'Notifications' });
}

const box = (settings: Locator) => settings.locator('.notif-discord');
const cell = (settings: Locator) => settings.locator('input[data-event="party_invite_received"][data-channel="discord"]');

test('a player links Discord, gets it working, picks what to send and unlinks it', async ({ page }) => {
  const { project, retry } = test.info();
  const id = `9${PROJECTS.findIndex(name => name === project.name)}${retry}`;
  await standInForDiscord(page, `${id}:${LONG_NAME}`);
  await enterGame(page, 'courier');

  await box(await openSettings(page)).getByRole('button', { name: 'Link Discord' }).click();
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Not linked' })).toBeVisible();

  await page.getByRole('link', { name: 'Go to the game' }).click();
  let settings = await openSettings(page);
  await expect(cell(settings)).toBeDisabled();
  await box(settings).getByRole('button', { name: 'Link Discord' }).click();
  await page.getByRole('link', { name: 'Authorize' }).click();
  await expect(page.getByRole('heading', { name: 'Linked, but not working yet' })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await shot(page, 'page after linking');

  await page.getByRole('link', { name: 'Go to the game' }).click();
  settings = await openSettings(page);
  await expect(box(settings)).toContainText('Discord won\'t let us message');
  await expect(box(settings).getByRole('link', { name: 'Join our server' })).toHaveAttribute('href', 'https://discord.gg/e2e-game');
  await expect(cell(settings)).toBeDisabled();
  await box(settings).getByRole('button', { name: 'Try again' }).click();
  await expect(box(settings)).toContainText('Sent. Look at your Discord messages.');
  expect(messagesTo(id)).toHaveLength(1);
  expect(messagesTo(id)[0]).toContain(`This is for ${heroName('courier', project.name, retry).replaceAll('_', '\\_')}.`);

  await expect(cell(settings)).toBeEnabled();
  await expect(settings.locator('input[data-channel="discord"]:checked')).toHaveCount(0);
  await cell(settings).check();
  await settings.locator('[data-cadence="discord"]').selectOption('daily');
  await page.reload();
  settings = await openSettings(page);
  await expect(cell(settings)).toBeChecked();
  await expect(settings.locator('[data-cadence="discord"]')).toHaveValue('daily');

  await box(settings).getByRole('button', { name: 'Unlink' }).press('Enter');
  await page.getByRole('alertdialog', { name: 'Unlink Discord?' }).getByRole('button', { name: 'Unlink' }).press('Enter');
  await expect(box(settings)).toContainText('Unlinked.');
  await expect(box(settings).getByRole('button', { name: 'Link Discord' })).toBeFocused();
  await expect(cell(settings)).toBeDisabled();
});

const LOOKS = {
  'not linked': { configured: true, link: null },
  linked: { configured: true, link: { name: LONG_NAME } },
  'switched off': { configured: false, link: { name: LONG_NAME } },
  refused: { configured: true, inviteUrl: 'https://discord.gg/e2e-game', link: { name: LONG_NAME, problem: 'no_shared_server' } },
};

test('the Discord settings fit in every state, and are gone from a server without it', async ({ page }) => {
  let status: object = { configured: false, link: null };
  await page.route(STATUS, route => route.fulfill({ json: status }));
  await enterGame(page, 'settings');
  let settings = await openSettings(page);
  await expect(settings.locator('.notif-prefs-grid')).toBeVisible();
  await expect(settings).not.toContainText('Discord', { useInnerText: true });
  await shot(page, 'without Discord');

  for (const [look, answer] of Object.entries(LOOKS)) {
    status = answer;
    await page.reload();
    settings = await openSettings(page);
    await expect(box(settings)).toBeVisible();
    await expectNoAxeProblems(page, `Discord ${look}`);
    await expectNoSidewaysScroll(page);
    expect(await settings.locator('.notif-prefs-body').evaluate(el => el.scrollWidth - el.clientWidth), look).toBeLessThanOrEqual(0);
    for (const button of await box(settings).locator('.notif-discord-btn').all()) {
      expect(await button.evaluate(el => el.scrollWidth - el.clientWidth), look).toBeLessThanOrEqual(0);
    }
    await scrollTo(box(settings));
    await shot(page, `Discord ${look}`);
    await scrollTo(settings.locator('[data-event="party_ownership_transferred"]').first());
    await shot(page, `Discord ${look} grid`);
    const cut = await settings.locator('.notif-prefs-grid th span, .notif-prefs-event-label').evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline').map(el => el.textContent));
    expect(cut.filter(text => text !== 'About'), look).toEqual([]);
  }
});
