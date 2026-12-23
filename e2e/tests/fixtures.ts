import { AxeBuilder } from '@axe-core/playwright';
import { expect, test as base, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { lowContrast } from '../contrast';
import { heroEmail, heroName, type HeroRole } from '../world';

export { expect };

const RULE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

export const test = base.extend<{ quiet: void }>({
  quiet: [async ({ context }, use) => {
    await quieten(context);
    await use();
  }, { auto: true }],
});

/** No outside requests, and nothing that comes and goes and covers what is under it: the "Form a party?" card, and "While you were away", a toast once a run is five minutes old and a window after thirty. */
async function quieten(context: BrowserContext): Promise<void> {
  await context.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
  await context.addInitScript(() => {
    localStorage.setItem('partySuggestions', 'off');
    new MutationObserver(() => document.querySelector<HTMLElement>('.recap-continue')?.click()).observe(document, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => {
      document.head.appendChild(document.createElement('style')).textContent = '.recap-toast { display: none !important; }';
    });
  });
}

export async function signInByApi(page: Page, email: string): Promise<void> {
  const login = await page.request.post('/auth/login', { data: { email } });
  const { token } = await login.json() as { token: string };
  expect((await page.request.get(`/auth/verify?token=${token}`)).ok()).toBe(true);
}

export async function enterGame(page: Page, role: HeroRole): Promise<void> {
  await signInByApi(page, heroEmail(heroName(role, test.info().project.name, test.info().retry)));
  await page.goto('/');
  await splashGone(page);
  await expect(page.locator('#bottom-nav')).toBeVisible();
}

export async function splashGone(page: Page): Promise<void> {
  await expect(page.locator('#splash')).toHaveCount(0);
}

/** The "Form a party?" card, which other tests keep off. */
export async function allowPartyCard(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('partySuggestions', 'on'));
}

export async function secondPlayer(browser: Browser, role: HeroRole): Promise<Page> {
  const { viewport, hasTouch, isMobile, baseURL } = test.info().project.use;
  const context = await browser.newContext({ baseURL, viewport, hasTouch, isMobile, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await quieten(context);
  const page = await context.newPage();
  await enterGame(page, role);
  return page;
}

export async function openTab(page: Page, id: string): Promise<void> {
  await page.locator(`#bottom-nav [data-screen="${id}"]`).click();
  await expect(page.locator(`#screen-${id}`)).toBeVisible();
}

/** A push can repaint a list and replace the element under a step that waits for it to hold still, so these find it again. */
export async function scrollTo(target: Locator): Promise<void> {
  await expect(() => target.scrollIntoViewIfNeeded({ timeout: 2_000 })).toPass({ timeout: 20_000 });
}

export async function boxOf(target: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  let box: Awaited<ReturnType<Locator['boundingBox']>> = null;
  await expect.poll(async () => { box = await target.boundingBox(); return box !== null; }, 'the element is on screen').toBe(true);
  return box!;
}

export function isPhone(): boolean {
  return test.info().project.name !== 'desktop';
}

/** Every axe rule for WCAG 2.2 AA plus its best practices, and the contrast of the text axe leaves undecided. */
export async function expectNoAxeProblems(page: Page, where: string, within: string[] = []): Promise<void> {
  // A toast covers what is under it for a few seconds, by design, and one can arrive while axe is looking.
  const noToasts = await page.addStyleTag({ content: '.toast-stack { display: none !important; }' });
  const axe = new AxeBuilder({ page }).withTags(RULE_TAGS);
  for (const part of within) axe.include(part);
  const { violations, incomplete } = await axe.analyze();
  const report = violations.map(({ id, help, nodes }) => ({
    rule: id,
    help,
    nodes: nodes.map(node => `${node.target.join(' ')} | ${node.any.concat(node.all, node.none).map(check => check.message).join('; ')}`),
  }));
  expect.soft(report, `axe on ${where}`).toEqual([]);
  expect.soft(await lowContrast(page, incomplete), `contrast on ${where}`).toEqual([]);
  await noToasts.evaluate(style => (style as Element).remove());
}

export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'sideways scroll').toBeLessThanOrEqual(0);
}

async function focusIsInside(window: Locator): Promise<boolean> {
  return window.evaluate(el => el.contains(document.activeElement));
}

async function focusStop(window: Locator, index: number): Promise<void> {
  expect(await window.evaluate((el, at) => {
    const stops = [...el.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
      .filter(stop => stop.tabIndex >= 0 && !stop.matches(':disabled') && stop.checkVisibility());
    const stop = stops.at(at);
    stop?.focus();
    return !stop || stop === document.activeElement;
  }, index), 'the control at the edge takes focus').toBe(true);
}

/** Focus goes in, Tab and Shift+Tab both go round inside, Escape closes it and focus returns to what opened it. */
export async function expectModalKeyboard(page: Page, opener: Locator, window: Locator, open?: () => Promise<void>): Promise<void> {
  await opener.focus();
  await (open ? open() : page.keyboard.press('Enter'));
  await expect(window).toBeVisible();
  await expect.poll(() => focusIsInside(window), 'focus enters the window').toBe(true);
  for (const [key, edge] of [['Tab', -1], ['Shift+Tab', 0]] as const) {
    await page.keyboard.press(key);
    expect(await focusIsInside(window), `${key} stays in the window`).toBe(true);
    await focusStop(window, edge);
    await page.keyboard.press(key);
    expect(await focusIsInside(window), `${key} goes round from the edge of the window`).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(window).toBeHidden();
  await expect(opener).toBeFocused();
}
