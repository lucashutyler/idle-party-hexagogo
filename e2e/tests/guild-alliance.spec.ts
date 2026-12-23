import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, allianceGuild, heroName } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, openTab, secondPlayer, signInByApi, splashGone, test } from './fixtures';

async function check(page: Page, name: string): Promise<void> {
  await page.locator('.chat-popout-input').blur();
  await expect(page.locator('body[data-chat-typing]')).toHaveCount(0);
  await expectNoAxeProblems(page, name);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

/** A phone on its side, as well as the size the project has. */
async function checkBothWays(page: Page, name: string): Promise<void> {
  await check(page, name);
  if (test.info().project.name !== 'phone') return;
  const upright = page.viewportSize()!;
  await page.setViewportSize({ width: 844, height: 390 });
  await check(page, `${name} on its side`);
  await page.setViewportSize(upright);
}

const social = (page: Page) => page.locator('#screen-social');
const allianceWindow = (page: Page) => page.getByRole('dialog', { name: 'Alliance', exact: true });
const chat = (page: Page) => page.locator('.chat-popout');
const sendTo = (page: Page) => chat(page).getByLabel('Send to');

async function openGuild(page: Page): Promise<void> {
  await openTab(page, 'social');
  await social(page).getByRole('tab', { name: /Guild/ }).click();
}

async function openGuildChat(page: Page): Promise<void> {
  if (!await chat(page).isVisible()) await page.locator('.chat-strip-open, #bottom-nav [data-screen="chat"]').filter({ visible: true }).first().click();
  await chat(page).getByRole('tab', { name: 'Guild' }).click();
}

async function closeChat(page: Page): Promise<void> {
  await chat(page).getByRole('button', { name: 'Close chat' }).click();
}

async function say(page: Page, text: string): Promise<void> {
  await chat(page).getByLabel('Message', { exact: true }).fill(text);
  await chat(page).getByRole('button', { name: 'Send' }).click();
}

const line = (page: Page, text: string) => chat(page).locator('.chat-msg', { hasText: text });

test('two guilds ally, talk in alliance chat, and part', async ({ page: envoy, browser }) => {
  test.setTimeout(180_000);
  const { project, retry } = test.info();
  const [envoys, heralds] = (['Envoys', 'Heralds'] as const).map(name => allianceGuild(name, project.name, retry));
  const manage = envoy.getByRole('dialog', { name: 'Manage guild' });
  await enterGame(envoy, 'envoy');
  const herald = await secondPlayer(browser, 'herald');
  const clerk = await secondPlayer(browser, 'clerk');
  for (const page of [envoy, herald, clerk]) await openGuild(page);
  await expect(social(clerk).locator('.guild-ally')).toHaveCount(0);

  await social(envoy).getByRole('button', { name: 'Manage guild' }).click();
  const opener = manage.getByRole('button', { name: /^Alliance/ });
  await expectModalKeyboard(envoy, opener, allianceWindow(envoy));
  await opener.click();
  const target = allianceWindow(envoy).getByLabel('Guild name or tag');
  await target.fill('Nobody At All');
  await target.press('Enter');
  await expect(allianceWindow(envoy).getByRole('alert')).toHaveText('No guild has that name or tag.');
  await target.fill(`[${heralds.tag}]`);
  await allianceWindow(envoy).getByRole('button', { name: 'Offer an alliance' }).click();
  await expect(allianceWindow(envoy).getByRole('status')).toHaveText(`Your offer went to ${heralds.name}. Their leader has 7 days to answer.`);
  await expect(allianceWindow(envoy).getByRole('button', { name: `Withdraw: ${heralds.name}` })).toBeVisible();
  await checkBothWays(envoy, 'an alliance offered');

  await expect(social(herald).getByRole('tab', { name: /Guild/ })).toContainText('1');
  await expect(social(herald).locator('.guild-ally')).toContainText(`${envoys.name} offers your guild an alliance.`);
  await check(herald, 'an alliance offer waiting');
  await social(herald).getByRole('button', { name: 'Answer' }).click();
  await checkBothWays(herald, 'answering an alliance offer');
  await allianceWindow(herald).getByRole('button', { name: `Accept: ${envoys.name}` }).press('Enter');
  await expect(allianceWindow(herald).getByRole('status')).toHaveText(`Your guild is now allied with ${envoys.name}.`);
  expect(await allianceWindow(herald).evaluate(el => el.contains(document.activeElement)), 'focus stays in the window').toBe(true);
  await herald.keyboard.press('Escape');

  await expect(allianceWindow(envoy).getByRole('status')).toHaveText(`Your guild is now allied with ${heralds.name}.`);
  await expect(allianceWindow(envoy).getByRole('button', { name: 'End alliance' })).toBeVisible();
  await checkBothWays(envoy, 'an alliance to end');
  await envoy.keyboard.press('Escape');
  await envoy.keyboard.press('Escape');

  const card = social(clerk).locator('.guild-ally');
  await expect(card).toContainText(heralds.name);
  await expect(card).toContainText('an alliance has no effect on guild rooms');
  await expect(card.getByRole('button')).toHaveCount(0);
  await card.scrollIntoViewIfNeeded();
  await check(clerk, 'an ally on the guild page');

  for (const page of [envoy, herald, clerk]) {
    await openGuildChat(page);
    await expect(sendTo(page)).toHaveValue('guild');
  }
  await sendTo(envoy).selectOption('alliance');
  await say(envoy, 'Well met, allies');
  await expect(line(clerk, 'Well met, allies')).toBeVisible();
  await expect(line(herald, 'Well met, allies')).toContainText(`[${envoys.tag}]`);
  await say(herald, 'Only for the Heralds');
  await line(herald, 'Well met, allies').getByRole('button', { name: 'Alliance' }).click();
  await expect(sendTo(herald)).toHaveValue('alliance');
  await say(herald, 'And well met to you');
  await expect(line(envoy, 'And well met to you')).toBeVisible();
  await expect(line(clerk, 'And well met to you')).toBeVisible();
  await expect(line(herald, 'Only for the Heralds')).toBeVisible();
  for (const page of [envoy, clerk]) await expect(line(page, 'Only for the Heralds')).toHaveCount(0);
  await checkBothWays(envoy, 'alliance chat');
  await chat(envoy).getByRole('button', { name: 'Filter channels' }).click();
  await expect(chat(envoy).locator('.chat-filter[data-ch="alliance"]')).toBeVisible();
  await check(envoy, 'chat filters');
  await envoy.keyboard.press('Escape');

  const clerkName = heroName('clerk', project.name, retry);
  await closeChat(envoy);
  await social(envoy).locator(`.social-user-name-clickable[data-username="${clerkName}"]`).first().click();
  await envoy.getByRole('button', { name: 'Mute in Guild Chat' }).click();
  const muting = envoy.getByRole('dialog', { name: `Mute ${clerkName} in guild and alliance chat?` });
  await expect(muting).toBeVisible();
  await expectNoSidewaysScroll(envoy);
  await envoy.screenshot({ path: test.info().outputPath('muting-an-ally-guild-member.png') });
  await muting.getByRole('button', { name: 'Mute', exact: true }).click();
  await expect(muting).toHaveCount(0);
  await sendTo(clerk).selectOption('alliance');
  await expect(chat(clerk).locator('.chat-muted-note')).toContainText('guild or alliance chat');
  await checkBothWays(clerk, 'muted in alliance chat');
  await openGuildChat(envoy);

  const staffContext = await browser.newContext({ ...project.use, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const staff = await staffContext.newPage();
  await signInByApi(staff, ADMIN_EMAIL);
  const started = await staff.request.post('/api/admin/views', { data: { username: heroName('envoy', project.name, retry) } });
  const { view } = await started.json() as { view: { id: string } };
  await staff.goto(`/index.html?view=${view.id}`);
  await splashGone(staff);
  await openGuild(staff);
  await expect(social(staff).locator('.guild-ally')).toContainText(heralds.name);
  await social(staff).getByRole('button', { name: 'Manage guild' }).click();
  await staff.getByRole('button', { name: /^Alliance/ }).click();
  await allianceWindow(staff).getByRole('button', { name: 'End alliance' }).click();
  await staff.getByRole('alertdialog').getByRole('button', { name: 'End alliance' }).click();
  await expect(allianceWindow(staff).getByRole('alert')).toContainText('only looking');
  await expect(allianceWindow(staff)).toContainText(heralds.name);
  await staffContext.close();

  await chat(envoy).getByLabel('Message', { exact: true }).fill('Half a thought');
  await closeChat(herald);
  await social(herald).getByRole('button', { name: 'Manage guild' }).click();
  await herald.getByRole('button', { name: /^Alliance/ }).click();
  await allianceWindow(herald).getByRole('button', { name: 'End alliance' }).click();
  const confirm = herald.getByRole('alertdialog', { name: `End the alliance with ${envoys.name}?` });
  await check(herald, 'ending an alliance');
  await confirm.getByRole('button', { name: 'End alliance' }).click();
  await expect(allianceWindow(herald).getByRole('status')).toHaveText(`Your guild is no longer allied with ${envoys.name}.`);

  await expect(chat(envoy).locator('.chat-unsent')).toContainText('Half a thought');
  await expect(sendTo(envoy)).toHaveValue('guild');
  await expect(sendTo(envoy)).toBeDisabled();
  await check(envoy, 'an alliance over');
  await say(envoy, 'Just us again');
  await expect(line(clerk, 'Just us again')).toBeVisible();
  await expect(social(clerk).locator('.guild-ally')).toHaveCount(0);
  for (let i = 0; i < 2; i++) await herald.keyboard.press('Escape');
  await openGuildChat(herald);
  await expect(line(herald, 'And well met to you')).toBeVisible();
  await expect(line(herald, 'Just us again')).toHaveCount(0);

  await social(clerk).getByRole('button', { name: 'Guild log' }).dispatchEvent('click');
  await expect(clerk.locator('.guild-log-body')).toContainText(`ended the alliance with ${heralds.name}.`);
  for (const page of [herald, clerk]) await page.context().close();
});
