import { ADMIN_EMAIL } from '../world';
import { expect, expectNoSidewaysScroll, isPhone, signInByApi, test } from './fixtures';

test('the World Manager makes a faction in a draft and names it on a monster, a quest and a shop', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`factions ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('factions');
  const openTab = async (tab: string) => {
    if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
    await page.locator(`.admin-sidebar-btn[data-tab="${tab}"]`).click();
  };
  const look = async (name: string) => {
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  };

  await openTab('factions');
  await page.locator('#fa-add').click();
  await page.locator('#faf-name').fill('Probe Owls');
  await page.locator('#faf-description').fill('Hoot.');
  for (const [i, name] of ['Hunted', 'Stranger', 'Honored'].entries()) await page.locator('.fa-tier-name').nth(i).fill(name);
  await page.locator('.fa-tier').first().scrollIntoViewIfNeeded();
  await look('faction-form');
  await page.locator('#faf-save').click();
  await expect(page.locator('#faf-save')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'Probe Owls' })).toContainText('Honored: from 500');

  await openTab('monsters');
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await page.locator('#mf-add-reputation').click();
  await page.locator('.faction-change-id').selectOption({ label: 'Probe Owls' });
  await look('monster-form');
  await page.locator('#mf-save').click();
  await expect(page.locator('#mf-save')).toHaveCount(0);

  await openTab('quests');
  await page.locator('#quest-add-btn').click();
  await page.locator('#qf-required-reputation').selectOption({ label: 'Probe Owls: Honored or better' });
  await page.locator('.qf-add-reward[data-kind="reputation"]').click();
  await page.locator('.qf-rwd-faction').selectOption({ label: 'Probe Owls' });
  await look('quest-form');
  await expect(page.locator('#qf-required-reputation option:checked')).toHaveText('Probe Owls: Honored or better');
  await page.locator('#qf-cancel').click();

  await openTab('shops');
  await page.locator('#shop-add-btn').click();
  await page.locator('#shf-name').fill('Probe Roost');
  await page.locator('.shf-item-check').first().check();
  const itemId = await page.locator('.shf-item-check').first().inputValue();
  await page.locator('#shf-add-gate').click();
  await page.locator('.shf-gate-goods').selectOption(`item:${itemId}`);
  await page.locator('.shf-gate-tier').selectOption({ label: 'Probe Owls: Honored or better' });
  await look('shop-form');
  await page.locator('#shf-save').click();
  await expect(page.locator('#shf-save')).toHaveCount(0);
  await page.getByRole('row').filter({ hasText: 'Probe Roost' }).getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('.shf-gate-tier option:checked')).toHaveText('Probe Owls: Honored or better');
});
