import { ADMIN_EMAIL } from '../world';
import { expect, expectNoSidewaysScroll, isPhone, signInByApi, test } from './fixtures';

test('an author schedules a timed boss in a draft', async ({ page }) => {
  const { project, retry } = test.info();
  const name = `Warden of ${project.name} ${retry}`;
  await signInByApi(page, ADMIN_EMAIL);
  const { version } = await (await page.request.post('/api/admin/versions', { data: { name } })).json() as { version: { id: string } };
  const query = `?versionId=${version.id}`;
  const monster = { id: 'e2e_king', name: 'Test King', hp: 50, damage: 1, damageType: 'physical', xp: 5, goldMin: 1, goldMax: 1, level: 3, tier: 'boss' };
  const encounter = { id: 'e2e_court', name: 'Test Court', type: 'explicit', placements: [{ monsterId: monster.id, gridPosition: 4 }] };
  expect((await page.request.put(`/api/admin/monsters/${monster.id}${query}`, { data: monster })).status()).toBe(200);
  expect((await page.request.put(`/api/admin/encounters/${encounter.id}${query}`, { data: encounter })).status()).toBe(200);

  await page.goto('/admin');
  await page.locator('#status-version-select').selectOption(version.id);
  if (isPhone()) await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.locator('[data-tab="boss-schedules"]').click();
  await page.getByRole('button', { name: '+ Add Timed Boss' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('What players read').fill('Rises from the pond.');
  await page.locator('#bsf-encounter').selectOption({ label: encounter.name });
  await page.locator('#bsf-room').selectOption({ index: 3 });
  await page.locator('#wef-kind').selectOption('weekly');
  await page.locator('.wef-day[value="6"]').check();
  await page.getByRole('button', { name: '+ Add item' }).click();
  await page.locator('.hn-loot-row select').first().selectOption({ index: 1 });
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('boss form.png') });
  await page.getByRole('button', { name: 'Add', exact: true }).click();

  const row = page.getByRole('row', { name: new RegExp(name) });
  await expect(row).toContainText('Sat at 18:00 UTC for 60 min');
  await expect(row).toContainText('1 item');
  await page.screenshot({ path: test.info().outputPath('boss tab.png') });
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#wef-kind')).toHaveValue('weekly');
  await expect(page.locator('.wef-day[value="6"]')).toBeChecked();
});
