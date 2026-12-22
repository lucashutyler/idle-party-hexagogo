import { ADMIN_EMAIL } from '../world';
import { expect, signInByApi, test } from './fixtures';

/** A 2x2 red PNG. */
const RED = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8DwnwGMgRQAH+4D/dJQfRoAAAAASUVORK5CYII=';

test('the World Manager shows tile artwork on the map and in the tiles tab', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  const content = await (await page.request.get('/api/admin/content')).json() as { world: { startTile: { col: number; row: number }; defaultMapId: string; tiles: { col: number; row: number; mapId: string; type: string }[] } };
  const { startTile, defaultMapId, tiles } = content.world;
  const start = tiles.find(t => t.mapId === defaultMapId && t.col === startTile.col && t.row === startTile.row)!;
  const url = `/tile-type-artwork/${start.type}.png?v=1`;
  await page.route('**/api/admin/assets/tile-type', route => route.fulfill({ json: { assets: [{ id: start.type, url }] } }));
  await page.route(`**${url}`, route => route.fulfill({ contentType: 'image/png', body: Buffer.from(RED, 'base64') }));
  await page.goto('/admin');
  const phone = test.info().project.name !== 'desktop';
  const open = async (tab: string) => {
    if (phone) await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await page.locator(`[data-tab="${tab}"]`).click();
  };

  await open('tile-types');
  await expect(page.locator(`[data-art-type="${start.type}"] img`)).toHaveJSProperty('naturalWidth', 2);
  await page.screenshot({ path: test.info().outputPath('tiles.png') });

  await open('map');
  const reds = () => page.locator('#admin-map-canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 0) count++;
    return count;
  });
  await expect.poll(reds).toBeGreaterThan(500);
  await page.screenshot({ path: test.info().outputPath('map.png') });
  await page.getByLabel('Artwork', { exact: true }).uncheck();
  expect(await reds()).toBe(0);
});
