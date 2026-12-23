import { ADMIN_EMAIL } from '../world';
import { expect, expectNoSidewaysScroll, isPhone, signInByApi, test } from './fixtures';

test('the World Manager makes a season in a draft and shows the one on this server', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`seasons ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('seasons');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="seasons"]').click();
  await expect(page.locator('#se-status')).toContainText('No season is running.');

  await page.locator('#se-add').click();
  await page.locator('#sef-name').fill('Probe Frost');
  await page.locator('#sef-description').fill('Climb.');
  await expect(page.locator('#sef-once')).toBeHidden();
  await page.locator('#sef-add-ladder').click();
  await page.locator('.se-ladder-name').fill('Everyone');
  await page.locator('.se-add-reward').click();
  const prize = page.locator('.se-prize').first();
  await prize.selectOption({ index: 1 });
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('season-form.png') });
  await page.locator('.se-board').selectOption('guild_xp');
  await expect(page.locator('.se-min')).toBeHidden();
  await page.locator('#sef-save').click();
  await expect(page.locator('#sef-save')).toHaveCount(0);
  const made = page.getByRole('row').filter({ hasText: 'Probe Frost' });
  await expect(made).toContainText('Everyone (Guild XP)');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('seasons-tab.png') });
});
