import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, GUILD_LEVELS, GUILD_XP_TODAY, heroName, patronGuild } from '../world';
import { enterGame, expect, expectModalKeyboard, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, secondPlayer, signInByApi, test } from './fixtures';

async function check(page: Page, name: string, within: string[] = []): Promise<void> {
  await expectNoAxeProblems(page, name, within);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

async function openGuild(page: Page): Promise<void> {
  await openTab(page, 'social');
  await page.locator('#screen-social').getByRole('tab', { name: /Guild/ }).click();
}

test('a leader spends points on perks, and a member only looks', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { project, retry } = test.info();
  await enterGame(page, 'patron');
  await openGuild(page);
  const social = page.locator('#screen-social');
  await expect(social.locator('.social-guild-level')).toHaveText('Guild level 3');
  await check(page, 'guild with a level');

  const manage = page.getByRole('dialog', { name: 'Manage guild' });
  const manageButton = social.getByRole('button', { name: 'Manage guild' });
  await expectModalKeyboard(page, manageButton, manage);
  await manageButton.click();
  await expect(manage.locator('[data-manage]')).toHaveCount(6);
  await check(page, 'manage guild');
  await manage.getByRole('button', { name: /Set a tag/ }).click();
  const tagForm = page.getByRole('dialog', { name: 'Set a tag' });
  await tagForm.getByLabel('Tag').fill(`P${project.name.length}${retry}`);
  await tagForm.getByRole('button', { name: 'Save' }).click();
  await expect(tagForm).toBeHidden();
  await expect(manage.getByRole('button', { name: /Change tag/ })).toBeVisible();
  await page.keyboard.press('Escape');

  const progress = page.getByRole('dialog', { name: 'Guild level and perks' });
  const opener = social.getByRole('button', { name: 'Level and perks' });
  await expectModalKeyboard(page, opener, progress);
  await opener.click();
  await expect(progress.locator('.guild-level')).toContainText('1,250 / 9,500 XP. 8,250 more for level 4.');
  await expect(progress.locator('.guild-level')).toContainText(`You earned ${GUILD_XP_TODAY.toLocaleString('en-US')} of up to 2,000 XP for your guild today.`);
  await expect(progress.locator('.guild-perk-points')).toHaveText('3 points to spend on perks');
  await expect(progress.locator('.guild-perk')).toHaveCount(GUILD_LEVELS.perks.length);
  const perk = (name: string) => progress.locator('.guild-perk').filter({ has: page.locator('.guild-achievement-name', { hasText: name }) });
  await expect(perk('Deep Cellar')).toContainText('Costs 2 points · Needs Sturdier Shelves');
  await check(page, 'guild level and perks');

  await expect(progress.getByRole('status'), 'an empty live region stays in the accessibility tree').toHaveCount(1);
  await expect(progress.getByRole('alert'), 'an empty live region stays in the accessibility tree').toHaveCount(1);
  await progress.getByRole('button', { name: 'Buy for 2 points: Sturdier Shelves' }).press('Enter');
  const confirm = page.getByRole('alertdialog', { name: 'Buy Sturdier Shelves?' });
  await expect(confirm).toContainText('It costs 2 points of your guild\'s 3 points.');
  await check(page, 'buy a perk');
  await confirm.getByRole('button', { name: 'Buy perk' }).click();
  await expect(progress.getByRole('status')).toHaveText('Your guild now has Sturdier Shelves.');
  await expect(perk('Sturdier Shelves')).toContainText('Owned');
  await expect(progress.locator('.guild-perk-points')).toHaveText('1 point to spend on perks');
  expect(await progress.evaluate(el => el.contains(document.activeElement)), 'focus stays in the window').toBe(true);
  await progress.locator('.guild-perk').last().scrollIntoViewIfNeeded();
  await check(page, 'a perk bought');
  await page.keyboard.press('Escape');
  await social.getByRole('button', { name: 'Guild bank' }).click();
  await expect(page.getByRole('dialog', { name: 'Guild bank' })).toContainText('0 of 120 places used.');

  const pupil = await secondPlayer(browser, 'pupil');
  await openGuild(pupil);
  const theirs = pupil.locator('#screen-social');
  await expect(theirs.getByRole('button', { name: 'Manage guild' })).toHaveCount(0);
  await theirs.getByRole('button', { name: 'Level and perks' }).click();
  const seen = pupil.getByRole('dialog', { name: 'Guild level and perks' });
  await expect(seen).toContainText('Your guild leader chooses the perks.');
  await expect(seen.locator('.guild-perk-buy')).toHaveCount(0);
  await check(pupil, 'perks for a member');
  await pupil.keyboard.press('Escape');
  await theirs.locator(`.social-guild-members [data-username="${heroName('patron', project.name, retry)}"] .social-user-name-clickable`).first().click();
  await pupil.getByRole('dialog', { name: 'Player menu' }).getByRole('button', { name: 'View Player' }).click();
  await expect(pupil.locator('.player-profile-modal .profile-guild')).toContainText('Guild level 3');
  await check(pupil, 'profile with a guild level', ['.profile-guild']);
  await pupil.context().close();
});

test('the guild finder shows guild levels', async ({ page }) => {
  await enterGame(page, 'alone');
  await openGuild(page);
  await page.locator('#screen-social .social-guild-find-btn').click();
  const finder = page.getByRole('dialog', { name: 'Find a guild' });
  const { name } = patronGuild(test.info().project.name, 0);
  await finder.getByLabel('Search guilds').fill(name);
  await expect(finder.locator('.guild-finder-row').first()).toContainText('Guild level 3 · Average member level');
  await check(page, 'finder with guild levels');
});

test('the World Manager writes guild levels in a draft', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`guild levels ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="game-rules"]').click();
  const form = page.locator('#gr-guild-levels');
  await expect(form.getByLabel('Guild levels are on')).toBeDisabled();
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('guild levels');
  await expect(form.getByLabel('Guild levels are on')).toBeEnabled();

  const save = form.getByRole('button', { name: 'Save guild levels' });
  await form.getByRole('button', { name: '+ Add level' }).click();
  await form.getByLabel('Level 5: XP needed').fill('100');
  await form.getByRole('button', { name: '+ Add perk' }).click();
  const perk = form.locator('.gl-perk').last();
  await perk.getByLabel('Name').fill('Wall Map');
  await perk.getByLabel('Description').fill('Pins and string.');
  await perk.getByLabel('Guild level needed').fill('5');
  await perk.getByLabel('Cost in points').fill('1');
  await perk.getByLabel('What it does').selectOption('event_slots');
  await perk.getByLabel('How many more').fill('2');
  await perk.getByLabel('Iron Vault').check();
  await save.click();
  await expect(form.getByRole('alert')).toHaveText('Level 5: "XP needed" must be more than the level before needs.');
  await page.screenshot({ path: test.info().outputPath('guild-levels-form.png'), fullPage: true });
  await expectNoAxeProblems(page, 'guild levels form', ['.admin-page']);
  await expectNoSidewaysScroll(page);
  await form.getByLabel('Level 5: XP needed').fill('40000');
  await save.click();
  await expect(form.getByRole('alert')).toHaveText('');
  await expect(perk).not.toHaveAttribute('open');
  await page.reload();
  await expect(form.getByLabel('Level 5: XP needed')).toHaveValue('40000');
  await perk.locator('summary').click();
  await expect(perk.getByLabel('Name')).toHaveValue('Wall Map');
  await expect(perk.getByLabel('Iron Vault')).toBeChecked();

  await form.getByLabel('Guild levels are on').uncheck();
  await save.click();
  await expect(form.getByLabel('Guild levels are on')).not.toBeChecked();
  await page.reload();
  await expect(form.getByLabel('Guild levels are on')).not.toBeChecked();
  await expect(page.getByLabel('Mentor from level')).toBeVisible();
});
