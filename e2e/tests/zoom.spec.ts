import type { CDPSession, Page } from '@playwright/test';
import { enterGame, expect, expectNoSidewaysScroll, isPhone, openTab, splashGone, test } from './fixtures';

const pageScale = (page: Page): Promise<number> => page.evaluate(() => window.visualViewport!.scale);
const mapZoom = (page: Page): Promise<string> => page.evaluate(() => {
  const holder = [...document.querySelectorAll<HTMLElement>('#game-container, #game-container *')].find(el => el.style.getPropertyValue('--map-zoom'));
  return holder!.style.getPropertyValue('--map-zoom');
});

/** Two fingers moving from one distance apart to another, around a point. */
async function pinch(session: CDPSession, x: number, y: number, from: number, to: number): Promise<void> {
  const fingers = (apart: number) => [{ x: x - apart / 2, y, id: 0 }, { x: x + apart / 2, y, id: 1 }];
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(from) });
  for (let step = 1; step <= 10; step++) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(from + (to - from) * step / 10) });
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test.beforeEach(() => test.skip(!isPhone(), 'pinching needs a touch screen'));

test('the page pinches larger and keeps its layout', async ({ page, context }) => {
  await enterGame(page, 'zoom');
  await openTab(page, 'items');
  const size = () => page.locator('#app').evaluate(el => [el.clientWidth, el.clientHeight]);
  const before = await size();
  const session = await context.newCDPSession(page);
  await pinch(session, 160, 300, 80, 180);
  await expect.poll(() => pageScale(page)).toBeGreaterThan(1.3);
  const [width, height] = await size();
  expect(width).toBe(before[0]);
  expect(Math.abs(height - before[1])).toBeLessThanOrEqual(2);
});

test('two fingers on the map zoom the map, not the page, until the page itself is zoomed', async ({ page, context }) => {
  await enterGame(page, 'zoom');
  await openTab(page, 'map');
  await expect(page.locator('.three-world-map')).toBeVisible();
  const session = await context.newCDPSession(page);
  const before = await mapZoom(page);
  await pinch(session, 160, 300, 80, 180);
  await expect.poll(() => mapZoom(page)).not.toBe(before);
  expect(await pageScale(page)).toBeCloseTo(1, 2);

  await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await expect.poll(() => pageScale(page)).toBeGreaterThan(1.9);
  await expect(page.locator('html')).toHaveAttribute('data-page-zoomed', '');
  const held = await mapZoom(page);
  await pinch(session, 160, 300, 240, 80);
  await expect.poll(() => pageScale(page)).toBeLessThan(1.5);
  expect(await mapZoom(page)).toBe(held);
});

test('no text field is small enough for iOS to zoom into', async ({ page }) => {
  const small = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('input, select, textarea')]
    .filter(el => !/^(checkbox|radio|range|hidden)$/.test(el.getAttribute('type') ?? '') && parseFloat(getComputedStyle(el).fontSize) < 16)
    .map(el => el.outerHTML.slice(0, 90)));
  await page.goto('/');
  await splashGone(page);
  await expect(page.locator('#login-email')).toBeVisible();
  expect(await small()).toEqual([]);
  await enterGame(page, 'zoom');
  for (const id of ['items', 'craft', 'social']) {
    await openTab(page, id);
    const tabs = page.locator(`#screen-${id}`).getByRole('tab');
    for (let i = 0; i < await tabs.count(); i++) {
      await tabs.nth(i).click();
      expect(await small()).toEqual([]);
    }
  }
});

test('fields grow with the Text size setting and still fit', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('textSize', 'largest'));
  await enterGame(page, 'zoom');
  await openTab(page, 'items');
  const size = (selector: string) => page.locator(selector).filter({ visible: true }).first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  expect(await size('.items-search-input')).toBeGreaterThan(20);
  await expectNoSidewaysScroll(page);
  await page.getByRole('button', { name: /Open chat/ }).first().click();
  const message = page.getByRole('textbox', { name: 'Message' });
  await expect(message).toBeVisible();
  expect(await size('.chat-popout-input')).toBeGreaterThan(20);
  const channel = page.locator('.chat-popout-channel');
  expect(await channel.evaluate((el: HTMLSelectElement) => {
    const style = getComputedStyle(el);
    const brush = document.createElement('canvas').getContext('2d')!;
    brush.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const widest = Math.max(...[...el.options].map(option => brush.measureText(option.text).width));
    return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - widest;
  }), 'the channel name fits').toBeGreaterThanOrEqual(0);
  expect((await message.boundingBox())!.width).toBeGreaterThan(90);
  await expectNoSidewaysScroll(page);
});
