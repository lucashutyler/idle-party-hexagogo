import { ADMIN_EMAIL } from '../world';
import type { OutcomePriceRow, OutcomeReport } from '../../shared/src/systems/OutcomeTypes';
import { expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, signInByApi, test } from './fixtures';

/** A world this young has no history, so days and prices are put into the server's own report. Gold that other tests earned is taken out. */
function withHistory(report: OutcomeReport): OutcomeReport {
  const days = report.gold.daily.map(({ day }) => day);
  const vest = (i: number): number | null => (i % 7 === 3 ? null : 400 + i * 12 + (i % 3) * 40);
  const item = (id: string, over: Partial<OutcomePriceRow>): OutcomePriceRow => ({
    id, label: id, rarity: 'rare', listed: 60, unsold: 12, sales: 40, units: 44, gold: 25_000, average: 568.2, previousAverage: 402.5, value: 90, daily: days.map((_, i) => vest(i)), ...over,
  });
  return {
    ...report,
    totals: report.totals.map(t => (t.id === 'gold_fights' ? { ...t, count: 90_000, previous: 70_000 } : t.id === 'gold_spent' ? { ...t, count: 56_000, previous: 30_000 } : t.id.startsWith('gold_') ? { ...t, count: 0, previous: 0 } : t)),
    gold: { ...report.gold, daily: days.map((day, i) => ({ day, made: 3000 + i * 20, spent: 1800 + (i % 5) * 700, refunded: 0 })), held: { purses: 812_345, banks: 120_000, mail: 4_500, trades: 900, tips: 60 } },
    market: {
      daily: days.map((day, i) => ({ day, sales: i % 4, gold: (i % 4) * 700, fees: (i % 4) * 35 })),
      items: [item('Leather Vest of the Long Forgotten Marshes +2', {}), item('Mangy Pelt', { gold: 900, units: 600, average: 1.5, previousAverage: null, value: 1, daily: days.map((_, i) => (i === 4 ? 1.5 : null)) }), item('Cracked Idol', { sales: 2, units: 2, gold: 80, average: null, previousAverage: null, daily: [] })],
    },
  };
}

test('staff read where gold goes and what things sell for', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.route('**/api/admin/analytics/outcomes?*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: withHistory(await response.json() as OutcomeReport) });
  });
  await page.goto('/admin.html');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="analytics"]').click();

  await page.getByRole('button', { name: 'Gold', exact: true }).click();
  await expect(page.getByText('Costs took 62% of the gold made')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Where all the gold is now' })).toBeVisible();
  await expectNoAxeProblems(page, 'the Gold report', ['.analytics-body']);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('gold.png'), fullPage: true });

  await page.getByRole('button', { name: 'Market prices' }).click();
  for (const days of [7, 90, 30]) {
    await page.getByRole('button', { name: `Last ${days} days` }).click();
    await expect(page.locator('.analytics-point')).toHaveCount(days);
    await page.locator('.analytics-line').scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`prices-${days}.png`), fullPage: true });
  }
  await expectNoAxeProblems(page, 'the Market prices report', ['.analytics-body']);
  await expectNoSidewaysScroll(page);
  await page.locator('[data-control="priceItem"]').selectOption('Mangy Pelt');
  await expect(page.locator('.analytics-point > span')).toHaveCount(1);
  await page.getByRole('button', { name: 'Average price' }).click();
  await expect(page.locator('.admin-table tbody tr').filter({ hasText: 'Cracked Idol' }).last()).toContainText('Too few sales');
});
