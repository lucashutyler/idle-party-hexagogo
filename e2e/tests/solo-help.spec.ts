import { ADMIN_EMAIL, SOLO_HELP } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, test } from './fixtures';

test('a lone Archer reads on Hero what fighting alone spares them', async ({ page }) => {
  await enterGame(page, 'hermit');
  await openTab(page, 'items');
  const hero = page.locator('#screen-items');
  await hero.getByRole('tab', { name: 'Stats' }).click();
  const row = hero.locator('.hero-stat-row').filter({ hasText: 'On your own' });
  await expect(row.locator('.hero-stat-row-value')).toHaveText(`${SOLO_HELP.archerPercent}%`);
  await row.scrollIntoViewIfNeeded();
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'solo help');
  await page.screenshot({ path: test.info().outputPath('hero.png') });
});

test('the World Manager sets solo help class by class in a draft', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`solo help ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="game-rules"]').click();
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('solo help');

  const form = page.getByRole('form', { name: 'Solo help' });
  const on = form.getByRole('checkbox', { name: 'Help lone fighters against higher levels' });
  const archer = form.getByLabel('Archer (percent)');
  await expect(on).toBeChecked();
  await expect(archer).toHaveValue(String(SOLO_HELP.archerPercent));
  await archer.fill('');
  await form.getByRole('button', { name: 'Save solo help' }).click();
  await expect(form.getByRole('alert')).toHaveText('Solo help: set at least one class above 0.');
  await form.getByLabel('Mage (percent)').fill('25');
  await form.getByRole('button', { name: 'Save solo help' }).click();
  await expect(form.getByRole('status')).toHaveText('Saved.');
  await form.scrollIntoViewIfNeeded();
  await expectNoSidewaysScroll(page);
  await expectNoAxeProblems(page, 'solo help form', ['.admin-page']);
  await page.screenshot({ path: test.info().outputPath('form.png') });
  await page.reload();
  await expect(form.getByLabel('Mage (percent)')).toHaveValue('25');
  await expect(archer).toHaveValue('');
});
