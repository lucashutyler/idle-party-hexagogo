import type { Page } from '@playwright/test';
import { SET_EFFECTS } from '../../shared/src/systems/SetLooks';
import type { ClientCombatSnapshot, ClientCombatUnit } from '../../shared/src/systems/CombatEvents';
import { ADMIN_EMAIL, LOOK_SET, heroName } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, signInByApi, test } from './fixtures';

const LOOK_NAME = LOOK_SET.breakpoints[0].look!.name;

const LOOK_COLORS = ['#8fd8ff', '#ff8a3d', '#ffe08a', '#ffffff', '#c8ff9a', '#d08020', '#fff27a', '#9a7ad0', '#ff7ad0'];

/** The hero's own fight, with a wearer of each effect in the other seats and nine monsters. */
function crowd(snapshot: ClientCombatSnapshot): void {
  const seats = Array.from({ length: 9 }, (_, pos) => pos);
  const own = snapshot.units.find(unit => unit.side === 'player');
  const foe = snapshot.units.find(unit => unit.side === 'monster');
  if (!own || !foe) return;
  const extra = (from: ClientCombatUnit, statics: Partial<ClientCombatUnit>): ClientCombatUnit =>
    ({ ...from, skills: undefined, cast: undefined, ...(snapshot.full ? statics : {}) });
  const others = seats.filter(pos => pos !== own.pos).map((pos, i) => ({
    ...extra(own, { name: `Longname Wearer ${pos}`, setLook: { effect: SET_EFFECTS[i], color: LOOK_COLORS[i], color2: LOOK_COLORS[i + 1] } }), pos,
  }));
  const foes = seats.filter(pos => !snapshot.units.some(unit => unit.side === 'monster' && unit.pos === pos)).map(pos => ({ ...extra(foe, {}), pos }));
  snapshot.units.push(...others, ...foes);
}

async function crowdEveryFight(page: Page): Promise<void> {
  await page.routeWebSocket(/.*/, ws => {
    const server = ws.connectToServer();
    server.onMessage((data) => {
      const msg = JSON.parse(String(data));
      const snapshot = msg.type === 'combat' ? msg.snapshot : msg.battle?.combat;
      if (snapshot) crowd(snapshot);
      ws.send(snapshot ? JSON.stringify(msg) : data);
    });
  });
}

test('nine wearers against nine monsters fit, and only your own effect moves', async ({ page }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await crowdEveryFight(page);
  await enterGame(page, 'glower');
  await openTab(page, 'combat');
  const looks = page.locator('.combat-card .set-look');
  await expect(looks).toHaveCount(9, { timeout: 60_000 });
  await expect(page.locator('.combat-card')).toHaveCount(18);
  await expect(page.locator('.combat-card.self .set-look i')).toHaveCount(6);
  await expect(page.locator('.combat-card:not(.self) .set-look i')).toHaveCount(0);
  expect(await page.locator('.combat-card:not(.self) .set-look').evaluateAll(all => all.flatMap(el => el.getAnimations({ subtree: true })).length), 'the others are still').toBe(0);
  for (const colors of ['off', 'redgreen', 'blueyellow']) {
    await page.evaluate((id) => {
      if (id === 'off') delete document.documentElement.dataset.colorVision;
      else document.documentElement.dataset.colorVision = id;
    }, colors);
    await page.screenshot({ path: test.info().outputPath(`set-look-crowd-${colors}.png`) });
  }
  await expectNoSidewaysScroll(page);
  if (isPhone()) {
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(looks).toHaveCount(9);
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: test.info().outputPath('set-look-crowd-sideways.png') });
  }
});

test('a set look shows in battle, on the profile and in words, and can be turned off', async ({ page }) => {
  test.setTimeout(120_000);
  await enterGame(page, 'glower');
  await openTab(page, 'combat');
  const layer = page.locator('.combat-card.self .set-look');
  await expect(layer).toHaveAttribute('data-effect', 'frost', { timeout: 60_000 });
  await expect(page.locator('.combat-stage:not(.no-combat) .combat-card.self:not(.dead) .set-look')).toBeVisible({ timeout: 60_000 });
  await expect(layer).toHaveAttribute('aria-hidden', 'true');
  expect(await layer.evaluate(el => el.getAnimations({ subtree: true }).length), 'nothing moves when motion is reduced').toBe(0);
  const over = await page.locator('.combat-card.self').evaluate(card => {
    const name = card.querySelector('.combat-card-info')!.getBoundingClientRect();
    return card.contains(document.elementFromPoint(name.x + name.width / 2, name.y + 4));
  });
  expect(over, 'the effect takes no taps').toBe(true);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('set-look-combat.png') });

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  await openTab(page, 'combat');
  await expect(layer.locator('i')).toHaveCount(6, { timeout: 60_000 });
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('set-look-moving.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });

  await openTab(page, 'items');
  await expect(page.locator('.hero-portrait > .set-look')).toHaveAttribute('data-effect', 'frost');
  await page.screenshot({ path: test.info().outputPath('set-look-hero.png') });
  await page.locator('.hero-segments').getByText('Gear', { exact: true }).click();
  await page.getByRole('button', { name: /Test Rime Helm/ }).first().click();
  await expect(page.locator('.item-popup-set-bp').first()).toContainText(`Look: ${LOOK_NAME}`);
  await expect(page.locator('.item-popup-set-bp.active'), 'the full set keeps the look').toContainText(`Look: ${LOOK_NAME}`);
  await expectNoAxeProblems(page, 'item popup with a look', ['.item-popup-overlay']);
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('set-look-popup.png') });

  await page.evaluate(() => { document.documentElement.dataset.gearEffects = 'off'; });
  await page.keyboard.press('Escape');
  await openTab(page, 'combat');
  await expect(layer).toBeAttached({ timeout: 60_000 });
  await expect(layer).toBeHidden();
});

test('another player sees the look on a profile', async ({ page }) => {
  await enterGame(page, 'onlooker');
  await openTab(page, 'map');
  await page.locator('#game-container').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  const glower = heroName('glower', test.info().project.name, test.info().retry);
  await page.getByRole('dialog', { name: /Peddler's Bend/ }).locator(`[data-username="${glower}"]`).click();
  await page.locator('.user-popup-menu').filter({ hasText: glower }).getByRole('button', { name: 'View Player' }).click();
  const profile = page.locator('.player-profile-modal');
  await expect(profile.locator('.profile-portrait > .set-look')).toHaveAttribute('data-effect', 'frost');
  await expect(profile.locator('.look-worn').filter({ hasText: 'Set look' })).toHaveText(`Set look: ${LOOK_NAME}`);
  await expectNoAxeProblems(page, 'profile with a set look');
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: test.info().outputPath('set-look-profile.png') });
});

test('the World Manager shows a look while it is picked', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin.html');
  page.on('dialog', dialog => dialog.accept(`set looks ${test.info().project.name} ${test.info().retry}`));
  const version = page.getByRole('combobox', { name: 'Version' });
  await version.selectOption({ label: '⚡ Live (deployed)' });
  await page.locator('#status-new-draft-btn').click();
  await expect(version.locator('option:checked')).toContainText('set looks');
  if (isPhone()) await page.locator('#admin-sidebar-toggle').click();
  await page.locator('.admin-sidebar-btn[data-tab="sets"]').click();
  await page.getByRole('row').filter({ hasText: LOOK_SET.name }).getByRole('button', { name: 'Edit' }).click();
  const tier = page.locator('.sf-breakpoint-row').first();
  await expect(tier.locator('.set-look')).toHaveAttribute('data-effect', 'frost');
  for (const effect of await tier.locator('.sf-look-effect option').evaluateAll(els => els.map(el => (el as HTMLOptionElement).value).filter(Boolean))) {
    await tier.locator('.sf-look-effect').selectOption(effect);
    await expect(tier.locator('.set-look')).toHaveAttribute('data-effect', effect);
    await tier.locator('.set-look-preview').scrollIntoViewIfNeeded();
    await tier.locator('.sf-bp-look').screenshot({ path: test.info().outputPath(`set-look-form-${effect}.png`) });
  }
  await expect(tier.locator('.sf-look-still')).toBeVisible();
  await expect(tier.locator('.sf-look-replay')).toBeHidden();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await tier.locator('.sf-look-effect').selectOption('embers');
  const moving = () => tier.locator('.set-look').evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length);
  await tier.locator('.set-look').evaluate(el => el.getAnimations({ subtree: true }).forEach(a => a.finish()));
  expect(await moving()).toBe(0);
  await tier.locator('.sf-look-replay').click();
  await expect.poll(moving).toBeGreaterThan(0);
  await tier.locator('.sf-bp-look').screenshot({ path: test.info().outputPath('set-look-form-replay.png') });
  await expectNoSidewaysScroll(page);
  await page.locator('#sf-save').click();
  await expect(page.locator('#sf-save')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: LOOK_SET.name })).toContainText(`Look: ${LOOK_NAME}`);
});
