import type { Page } from '@playwright/test';
import { ADMIN_EMAIL, FACTIONS, FACTION_ROOM_NAME, FAVOUR, LAMP_SHOP, heroName } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, splashGone, test } from './fixtures';

const { lamps, wreckers } = FACTIONS;

async function check(page: Page, name: string): Promise<void> {
  await expectNoAxeProblems(page, name);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath(`${name.replaceAll(' ', '-')}.png`) });
}

/** On the phone project, the same thing with the phone on its side. */
async function checkSideways(page: Page, name: string): Promise<void> {
  if (test.info().project.name !== 'phone') return;
  const upright = page.viewportSize()!;
  await page.setViewportSize({ width: 844, height: 390 });
  await check(page, `${name} sideways`);
  await page.setViewportSize(upright);
}

async function openRoom(page: Page) {
  await openTab(page, 'map');
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  const room = page.getByRole('dialog', { name: new RegExp(FACTION_ROOM_NAME) });
  await expect(room).toBeVisible();
  return room;
}

async function openShop(page: Page) {
  await (await openRoom(page)).getByRole('button', { name: new RegExp(LAMP_SHOP) }).click();
  const shop = page.getByRole('dialog', { name: LAMP_SHOP });
  await expect(shop).toBeVisible();
  return shop;
}

async function openFactions(page: Page) {
  await openTab(page, 'items');
  await page.locator('.hero-segments').getByRole('tab', { name: 'Factions' }).click();
  return page.locator('.hero-pane-factions');
}

async function closeAll(page: Page): Promise<void> {
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]:visible')).toHaveCount(0, { timeout: 300 });
  }).toPass();
}

test('standing is shown, holds goods and quests back, and a favour opens them', async ({ page, browser }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(20_000);
  await enterGame(page, 'lamplighter');
  const pane = await openFactions(page);
  const card = pane.getByRole('region', { name: lamps.name });
  await expect(card.locator('.faction-tier')).toHaveText('Stranger');
  await expect(card.locator('.faction-numbers')).toContainText(/Standing [23],\d{3}[\d,]+ more for Friend of the Lamps/);
  await expect(pane.getByRole('region', { name: wreckers.name })).toContainText('Standing -120, below zero');
  const segments = page.locator('.hero-segments button');
  await expect(segments).toHaveText(['Gear', 'Skills', 'Stats', 'Factions']);
  expect(await segments.evaluateAll(all => all.filter(el => el.scrollWidth > el.clientWidth).length), 'no tab name is cut off').toBe(0);
  await check(page, 'factions');
  await checkSideways(page, 'factions');
  await card.getByText('All ranks').click();
  await expect(card.locator('[aria-current]')).toContainText('You are here');
  // A win moves the numbers under the open list, which stays open.
  const before = await card.locator('.faction-standing').textContent();
  await expect(card.locator('.faction-standing')).not.toHaveText(before!, { timeout: 60_000 });
  await expect(card.locator('details')).toHaveAttribute('open', '');
  await card.locator('details').scrollIntoViewIfNeeded();
  await check(page, 'faction ranks');

  const shop = await openShop(page);
  const vest = shop.getByRole('button', { name: /Leather Vest/ });
  await expect(vest).toContainText(`Needs Friend of the Lamps with ${lamps.name}.`);
  await expect(shop.getByRole('button', { name: /Waterskin/ })).not.toContainText('Needs');
  await check(page, 'locked shop');
  await checkSideways(page, 'locked shop');
  await vest.click();
  await expect(shop.locator('.shop-lock-note')).toContainText(/Your standing is [\d,]+ and it takes 5,000\./);
  await expect(shop.getByRole('button', { name: 'Locked', exact: true })).toBeDisabled();
  await check(page, 'locked item');
  await page.keyboard.press('Escape');
  await shop.getByRole('button', { name: 'Looks', exact: true }).click();
  await expect(shop.getByRole('button', { name: 'Moss, 12g' })).toBeDisabled();
  await check(page, 'locked look');
  await shop.getByRole('button', { name: 'Dice', exact: true }).click();
  await expect(shop.locator('.dice-left')).toContainText('Needs Honored');
  await check(page, 'locked dice');
  await closeAll(page);

  await (await openRoom(page)).getByRole('button', { name: /Test Keeper/ }).click();
  const talk = page.locator('.npc-talk-modal');
  await expect(talk).toContainText('Needs higher standing');
  await expect(talk.locator('.quest-card', { hasText: 'The Far Lamp' })).toContainText('Needs Friend of the Lamps');
  await expect(talk.locator('.quest-card', { hasText: FAVOUR.name })).toContainText(`+${FAVOUR.reward.toLocaleString('en-US')} standing with ${lamps.name}, -1,500 standing with ${wreckers.name}`);
  await check(page, 'keeper');
  await talk.locator(`[data-action="accept"][data-quest-id="${FAVOUR.id}"]`).click();
  await talk.locator(`[data-action="turnin"][data-quest-id="${FAVOUR.id}"]`).click();
  await expect(talk.locator('[data-action="accept"][data-quest-id="e2e_trusted"]')).toBeEnabled();
  await closeAll(page);

  await openFactions(page);
  await expect(card.locator('.faction-tier')).toHaveText('Friend of the Lamps');
  await expect(card).toContainText('At Honored');
  await expect(card).toContainText(`At ${LAMP_SHOP}: Magma Boots`);
  await expect(pane.getByRole('region', { name: wreckers.name })).toContainText('Standing -1,620');
  await card.scrollIntoViewIfNeeded();
  await check(page, 'factions after the favour');
  await openShop(page);
  await expect(vest).not.toContainText('Needs');
  await closeAll(page);

  await page.getByRole('button', { name: /^Settings/ }).first().click();
  await page.locator('#btn-codex').click();
  const codex = page.locator('.codex-overlay');
  const sections = codex.getByRole('navigation', { name: 'Codex sections' });
  await sections.getByRole('button', { name: /^Monsters/ }).click();
  await codex.getByRole('button', { name: /Wrecker with a Shuttered Lantern/ }).click();
  await expect(codex).toContainText(`+1 with ${lamps.name} (you lose 50% of it with ${wreckers.name})`);
  await check(page, 'Codex monster');

  const { project, retry } = test.info();
  const { viewport, hasTouch, isMobile, baseURL } = project.use;
  const staffContext = await browser.newContext({ baseURL, viewport, hasTouch, isMobile, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const staff = await staffContext.newPage();
  await signInByApi(staff, ADMIN_EMAIL);
  const { view } = await (await staff.request.post('/api/admin/views', { data: { username: heroName('lamplighter', project.name, retry) } })).json() as { view: { id: string } };
  await staff.goto(`/index.html?view=${view.id}`);
  await splashGone(staff);
  const seen = (await openFactions(staff)).getByRole('region', { name: lamps.name });
  await expect(seen.locator('.faction-tier')).toHaveText('Friend of the Lamps');
  await expect(seen).toContainText(`At ${LAMP_SHOP}: Magma Boots`);
  await staffContext.close();
});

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
