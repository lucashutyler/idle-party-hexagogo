import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, MENTORING, NOVICE_LEVEL, heroName } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, secondPlayer, signInByApi, test } from './fixtures';

const BONUS = `Mentor bonus: +${MENTORING.xpPercent}% XP against monsters up to level ${NOVICE_LEVEL + 5}.`;

async function check(page: Page, name: string, within: string[] = []): Promise<void> {
  await expectNoAxeProblems(page, name, within);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

test('a mentor offers help, and a new player finds them', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { project, retry } = test.info();
  const mentorName = heroName('mentor', project.name, retry);
  await enterGame(page, 'mentor');
  await openTab(page, 'social');
  const social = page.locator('#screen-social');
  const offer = social.getByRole('button', { name: 'Mentor', exact: true });
  await expect(offer).toHaveAttribute('aria-pressed', 'false');
  await expect(social.locator('.party-hero-bonus')).toHaveCount(0);
  await offer.press('Enter');
  await expect(offer).toHaveAttribute('aria-pressed', 'true');
  await expect(offer).toBeFocused();
  await expect(social.locator('.party-hero-bonus')).toHaveText(BONUS);
  await expect(social.locator('.social-party-roster .mentor-tag')).toHaveCount(1);
  await social.locator('.party-hero-bonus').scrollIntoViewIfNeeded();
  await check(page, 'mentor party');
  await offer.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('mentor-offer.png') });

  const novice = await secondPlayer(browser, 'novice');
  await openTab(novice, 'social');
  const theirs = novice.locator('#screen-social');
  await expect(theirs.locator('.party-hero-bonus')).toHaveText(BONUS);
  const theirOffer = theirs.getByRole('button', { name: 'Mentor', exact: true });
  await expect(theirOffer).toBeDisabled();
  await expect(theirs.locator('#party-mentor-note')).toContainText(`You can mentor from level ${MENTORING.mentorMinLevel}.`);
  await theirOffer.scrollIntoViewIfNeeded();
  await check(novice, 'new player party');

  await theirs.getByRole('tab', { name: /People/ }).click();
  await expect(theirs.locator('.social-people-filter').nth(1)).toHaveText('Mentors');
  await theirs.getByRole('button', { name: 'Mentors' }).click();
  const row = theirs.locator(`.social-people-list .social-user-row[data-username="${mentorName}"]`);
  const badge = row.locator('.mentor-tag');
  await expect(badge).toBeVisible();
  expect(await badge.evaluate((el) => {
    const line = el.parentElement!.getBoundingClientRect();
    const { right, bottom } = el.getBoundingClientRect();
    return right <= line.right + 1 && bottom <= line.bottom + 1;
  }), 'the badge is shown whole').toBe(true);
  await check(novice, 'mentors');
  await row.locator('.social-user-name-clickable').click();
  const menu = novice.getByRole('dialog', { name: 'Player menu' });
  await expect(menu.locator('.mentor-tag')).toBeVisible();
  await check(novice, 'mentor menu');
  await menu.getByRole('button', { name: 'View Player' }).click();
  await expect(novice.locator('.player-profile-modal .mentor-tag')).toBeVisible();
  await check(novice, 'mentor profile', ['.profile-class']);
  await novice.keyboard.press('Escape');

  await openTab(novice, 'map');
  await novice.locator('#game-container').focus();
  await novice.keyboard.press('Home');
  await novice.keyboard.press('Enter');
  const inRoom = novice.locator(`#screen-map [data-username="${mentorName}"]`).first();
  await expect(inRoom.locator('.mentor-tag')).toBeVisible();
  await inRoom.scrollIntoViewIfNeeded();
  await check(novice, 'mentor in the room');
  await novice.context().close();

  await offer.click();
  await expect(offer).toHaveAttribute('aria-pressed', 'false');
  await expect(social.locator('.mentor-tag')).toHaveCount(0);
});

test('the World Manager changes the mentoring numbers in a draft and turns them off', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`mentoring ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  const openRules = async (): Promise<void> => {
    if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
    await page.locator('.admin-sidebar-btn[data-tab="game-rules"]').click();
  };
  await openRules();
  const on = page.getByRole('checkbox', { name: 'Mentoring is on' });
  await expect(on).toBeChecked();
  await expect(on).toBeDisabled();
  await expect(page.getByLabel('Mentor from level')).toHaveValue(String(MENTORING.mentorMinLevel));

  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('mentoring');
  await expect(on).toBeEnabled();
  const save = page.getByRole('button', { name: 'Save mentoring' });
  const alert = page.getByRole('form', { name: 'Mentoring' }).getByRole('alert');
  await page.getByLabel('Mentor from level').fill('9');
  await save.click();
  await expect(alert).toHaveText('Mentoring: "Mentor from level" must be at least 5 above "New player up to level".');
  await page.screenshot({ path: test.info().outputPath('game-rules.png') });
  await expectNoAxeProblems(page, 'game rules', ['.admin-page']);
  await expectNoSidewaysScroll(page);
  await page.getByLabel('Mentor from level').fill('40');
  await save.click();
  await expect(alert).toHaveText('');
  await page.reload();
  await expect(page.getByLabel('Mentor from level')).toHaveValue('40');

  await on.uncheck();
  await expect(page.getByLabel('Mentor from level')).toBeHidden();
  await save.click();
  await expect(alert).toHaveText('');
  await page.reload();
  await expect(on).not.toBeChecked();
});
