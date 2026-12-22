import { heroEmail } from '../world';
import { enterGame, expect, expectNoAxeProblems, expectNoSidewaysScroll, openTab, splashGone, test } from './fixtures';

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
