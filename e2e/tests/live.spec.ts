import { heroName } from '../world';
import { enterGame, expect, isPhone, openTab, secondPlayer, test } from './fixtures';

test('live regions announce what arrives', async ({ page, browser }) => {
  await enterGame(page, 'live');
  await openTab(page, 'social');
  await page.evaluate(() => {
    const heard: string[] = [];
    (window as unknown as { heard: string[] }).heard = heard;
    new MutationObserver(records => {
      for (const { target } of records) {
        const el = target instanceof Element ? target : target.parentElement;
        const region = el?.closest('[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"], [role="log"]');
        if (region) heard.push(region.textContent ?? '');
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const heard = () => page.evaluate(() => (window as unknown as { heard: string[] }).heard.join('\n'));

  const other = await secondPlayer(browser, 'zoom');
  await openTab(other, 'social');
  await other.locator('#screen-social').getByRole('tab', { name: /People/ }).click();
  const me = heroName('live', test.info().project.name);
  await other.locator('#screen-social').getByRole('button', { name: new RegExp(`\\b${me}`) }).first().click();
  await other.getByRole('dialog').getByRole('button', { name: /Invite.*party/i }).click();
  await expect.poll(heard, 'the invitation is announced').toContain(heroName('zoom', test.info().project.name));

  if (isPhone()) await other.keyboard.press('Escape');
  await other.context().close();
});
