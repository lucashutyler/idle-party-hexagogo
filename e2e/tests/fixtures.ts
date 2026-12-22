import { AxeBuilder } from '@axe-core/playwright';
import { expect, test as base, type Browser, type Locator, type Page } from '@playwright/test';
import { heroEmail, heroName, type HeroRole } from '../world';

export { expect };

const RULE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

export const test = base.extend<{ quiet: void }>({
  quiet: [async ({ context }, use) => {
    await context.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
    await use();
  }, { auto: true }],
});

export async function signInByApi(page: Page, email: string): Promise<void> {
  const login = await page.request.post('/auth/login', { data: { email } });
  const { token } = await login.json() as { token: string };
  expect((await page.request.get(`/auth/verify?token=${token}`)).ok()).toBe(true);
}

export async function enterGame(page: Page, role: HeroRole): Promise<void> {
  await signInByApi(page, heroEmail(heroName(role, test.info().project.name)));
  await page.goto('/');
  await splashGone(page);
  await expect(page.locator('#bottom-nav')).toBeVisible();
}

export async function splashGone(page: Page): Promise<void> {
  await expect(page.locator('#splash')).toHaveCount(0);
}

export async function secondPlayer(browser: Browser, role: HeroRole): Promise<Page> {
  const { viewport, hasTouch, isMobile, baseURL } = test.info().project.use;
  const context = await browser.newContext({ baseURL, viewport, hasTouch, isMobile, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = await context.newPage();
  await enterGame(page, role);
  return page;
}

export async function openTab(page: Page, id: string): Promise<void> {
  await page.locator(`#bottom-nav [data-screen="${id}"]`).click();
  await expect(page.locator(`#screen-${id}`)).toBeVisible();
}

export function isPhone(): boolean {
  return test.info().project.name !== 'desktop';
}

/** Every axe rule for WCAG 2.2 AA plus its best practices. `except` is for the narrowest element that has to be left out, with its reason. */
export async function expectNoAxeProblems(page: Page, where: string, except: readonly string[] = []): Promise<void> {
  const builder = new AxeBuilder({ page }).withTags(RULE_TAGS);
  for (const selector of except) builder.exclude(selector);
  const { violations } = await builder.analyze();
  const report = violations.map(({ id, help, nodes }) => ({
    rule: id,
    help,
    nodes: nodes.map(node => `${node.target.join(' ')} | ${node.any.concat(node.all, node.none).map(check => check.message).join('; ')}`),
  }));
  expect.soft(report, `axe on ${where}`).toEqual([]);
}

export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'sideways scroll').toBeLessThanOrEqual(0);
}

async function focusIsInside(window: Locator): Promise<boolean> {
  return window.evaluate(el => el.contains(document.activeElement));
}

/** Focus goes in, Tab and Shift+Tab both go round inside, Escape closes it and focus returns to what opened it. */
export async function expectModalKeyboard(page: Page, opener: Locator, window: Locator, open?: () => Promise<void>): Promise<void> {
  await opener.focus();
  await (open ? open() : page.keyboard.press('Enter'));
  await expect(window).toBeVisible();
  await expect.poll(() => focusIsInside(window), 'focus enters the window').toBe(true);
  const stops = await window.evaluate(el => el.querySelectorAll('a[href], button, input, select, textarea, [tabindex="0"]').length);
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < Math.min(stops + 2, 40); i++) {
      await page.keyboard.press(key);
      expect(await focusIsInside(window), `${key} stays in the window`).toBe(true);
    }
  }
  await page.keyboard.press('Escape');
  await expect(window).toBeHidden();
  await expect(opener).toBeFocused();
}
