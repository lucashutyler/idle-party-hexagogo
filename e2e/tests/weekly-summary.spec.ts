import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { weekSummaryText } from '../../shared/src/systems/WeekStats';
import { WEB_PORT } from '../ports';
import { LAST_WEEK, heroEmail, heroName } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, test } from './fixtures';

const EVENT = 'weekly_stats';
const TEXT = weekSummaryText(LAST_WEEK)!;
const GAME_LOG = path.join(import.meta.dirname, '../.run', String(WEB_PORT), 'game.log');
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /^Settings/ }).first().click();
  await page.locator('#btn-notifications').click();
  return page.getByRole('dialog', { name: 'Notifications' });
}

const box = (settings: Locator, channel: string) => settings.locator(`input[data-event="${EVENT}"][data-channel="${channel}"]`);

test('a player asks for the weekly summary, which is off until then', async ({ page }) => {
  await enterGame(page, 'penpal');
  const settings = await openSettings(page);
  await expect(box(settings, 'email')).toBeEnabled();
  await expect(settings.locator(`input[data-event="${EVENT}"]:checked`)).toHaveCount(0);
  // Before scrolling, which puts rows half under the sticky header.
  await expectNoAxeProblems(page, 'weekly summary setting');
  await box(settings, 'email').check();
  const note = settings.getByText('Sent after the week ends, on Monday at 00:00 UTC. It stops if you haven\'t opened the game for 60 days.');
  await note.scrollIntoViewIfNeeded();
  await expect(note).toBeInViewport();
  await expectNoSidewaysScroll(page);
  await shot(page, 'weekly summary setting');

  await page.reload();
  const again = await openSettings(page);
  await expect(box(again, 'email')).toBeChecked();
  await expect(box(again, 'in_app')).not.toBeChecked();
});

test('last week reaches the bell and email once, and the link in the email stops only the emails', async ({ page }) => {
  const { project, retry } = test.info();
  const email = heroEmail(heroName('diarist', project.name, retry));
  const mails = () => readFileSync(GAME_LOG, 'utf-8').split('[EmailService] DEV MODE').filter(text => text.startsWith(` — notification email for ${email}:`));
  await expect.poll(() => mails().length, { timeout: 30_000 }).toBe(1);
  const [mail] = mails();
  expect(mail).toContain(TEXT);

  await enterGame(page, 'diarist');
  await page.getByRole('button', { name: /^Notifications/ }).first().click();
  const bell = page.locator('.notif-dropdown');
  await expect(bell.getByText(TEXT)).toHaveCount(1);
  await shot(page, 'weekly summary in the bell');

  await page.goto(/Stop Weekly summary emails: (\S+)/.exec(mail)![1]);
  await expect(page.getByText('Weekly summary').first()).toBeVisible();
  await expectNoSidewaysScroll(page);
  await shot(page, 'unsubscribe page');
  await page.getByRole('button', { name: /Stop Weekly summary emails/ }).click();
  await expect(page.getByRole('button', { name: /Stop Weekly summary emails/ })).toHaveCount(0);

  await page.goto('/');
  const settings = await openSettings(page);
  await expect(box(settings, 'in_app')).toBeChecked();
  await expect(box(settings, 'email')).not.toBeChecked();
  expect(mails()).toHaveLength(1);
});
