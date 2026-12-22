import { heroEmail } from '../world';
import { AxeBuilder } from '@axe-core/playwright';
import { lowContrast } from '../contrast';
import { allowPartyCard, enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, isPhone, openTab, secondPlayer, splashGone, test } from './fixtures';

const SCREENS = [
  ['combat', 'Battle'],
  ['map', 'Map'],
  ['items', 'Hero'],
  ['craft', 'Craft'],
  ['social', 'Party'],
] as const;

test('a new player signs in, picks a name and a class', async ({ page }) => {
  await page.goto('/');
  await splashGone(page);
  const email = page.getByLabel('Email');
  await expect(email).toBeVisible();
  await expectNoAxeProblems(page, 'sign-in');
  await expectNoSidewaysScroll(page);
  await expect(page.locator('#screen-login')).toMatchAriaSnapshot({ name: 'sign-in.yml' });
  const project = test.info().project.name;
  await email.fill(heroEmail(`new_${project}_${Date.now()}_${test.info().retry}`));
  await page.keyboard.press('Enter');

  const name = page.locator('#screen-username input');
  await expect(name).toBeVisible();
  await expectNoAxeProblems(page, 'username');
  await name.fill(`n${Date.now().toString(36)}${project.length}`);
  await page.keyboard.press('Enter');

  await expect(page.locator('#screen-class-select')).toBeVisible();
  await expectNoAxeProblems(page, 'class select');
  await expectNoSidewaysScroll(page);
  await expect(page.locator('#screen-class-select')).toMatchAriaSnapshot({ name: 'class-select.yml' });
  const knight = page.locator('#screen-class-select').getByRole('radio', { name: /Knight/ });
  await knight.focus();
  await page.keyboard.press('Space');
  await expect(knight).toBeChecked();
});

for (const [id, title] of SCREENS) {
  test(`${title} screen`, async ({ page }) => {
    await enterGame(page, 'screens');
    await openTab(page, id);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeAttached();
    await expectNoAxeProblems(page, title);
    await expectNoSidewaysScroll(page);
  });
}

test('Hero, Craft and Party sub-views', async ({ page }) => {
  await enterGame(page, 'view');
  for (const id of ['items', 'craft', 'social']) {
    await openTab(page, id);
    const tabs = page.locator(`#screen-${id}`).getByRole('tab');
    await expect(tabs.first()).toBeVisible();
    for (let i = 0; i < await tabs.count(); i++) {
      const label = await tabs.nth(i).innerText();
      await tabs.nth(i).click();
      await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true');
      await expectNoAxeProblems(page, `${id} / ${label}`);
      await expectNoSidewaysScroll(page);
    }
  }
});

test('the tab bar and header read as they look', async ({ page }) => {
  await enterGame(page, 'screens');
  await expect(page.locator('#bottom-nav')).toMatchAriaSnapshot({ name: `nav-${test.info().project.name === 'desktop' ? 'desktop' : 'phone'}.yml` });
  await expect(page.getByRole('banner').getByRole('button', { name: 'Settings, level 12' })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('button', { name: /^[\d,]+ gold$/ })).toBeVisible();
});

test('counts of two digits can be read on their badges', async ({ page }) => {
  await enterGame(page, 'screens');
  await openTab(page, 'craft');
  const shown = await page.evaluate(() => {
    const badges = [...document.querySelectorAll<HTMLElement>('.nav-badge, .notif-bell-badge, .utility-quests-badge, .chat-strip-open-count, #screen-craft .ui-segment-badge')];
    for (const badge of badges) {
      badge.classList.remove('nav-badge-new', 'utility-quests-new');
      badge.classList.add('visible');
      if (badge.matches('.nav-badge')) badge.classList.add('nav-badge-count');
      if (badge.matches('.ui-segment-badge')) badge.classList.add('ui-segment-badge-count');
      badge.textContent = '12';
    }
    return badges.filter(badge => badge.checkVisibility()).length;
  });
  expect(shown).toBeGreaterThan(2);
  const { violations, incomplete } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  expect(violations.flatMap(({ nodes }) => nodes.map(({ target }) => target.join(' ')))).toEqual([]);
  expect(await lowContrast(page, incomplete)).toEqual([]);
});

test('dark text on a dark gradient fails the check', async ({ page }) => {
  await enterGame(page, 'screens');
  await openTab(page, 'craft');
  await page.addStyleTag({ content: '.craft-recipe-name { color: #3a3550 !important; }' });
  const { incomplete } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  expect((await lowContrast(page, incomplete)).filter(line => line.includes('craft-recipe-name')).length).toBeGreaterThan(0);
});

test('the "Form a party?" card can be read, and never keeps a control from being reached', async ({ page, browser }) => {
  const other = await secondPlayer(browser, 'sheet');
  await allowPartyCard(page);
  await enterGame(page, 'alone');
  await openTab(page, 'items');
  const card = page.locator('.party-suggestion').filter({ hasText: 'Form a party?' });
  await expect(card).toBeVisible();
  await expectNoAxeProblems(page, 'party card');
  await expectNoSidewaysScroll(page);
  await page.locator('#screen-items').getByRole('tab', { name: 'Stats' }).click();
  const last = page.locator('#screen-items .hero-pane-stats > :last-child');
  // The stats go on changing height as the hero fights.
  await expect(async () => {
    await page.locator('#screen-items .charitems-content').evaluate(el => el.scrollTo(0, el.scrollHeight));
    if (!isPhone()) return;
    const [content, notice] = [await last.boundingBox(), await card.boundingBox()];
    expect(content!.y + content!.height).toBeLessThanOrEqual(notice!.y);
  }).toPass({ timeout: 10_000 });
  await other.context().close();
});
