import { DEFAULT_MAP_ID } from '../../shared/src/hex/MapSchema';
import { ADMIN_EMAIL } from '../world';
import { expect, expectNoSidewaysScroll, isPhone, signInByApi, test } from './fixtures';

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

test('a tile type gets a map look, with a preview of it', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  const title = `Look ${test.info().project.name} ${Date.now()}`;
  const made = await page.request.post('/api/admin/versions', { data: { name: title } });
  const { version } = await made.json() as { version: { id: string } };
  page.on('dialog', dialog => void dialog.accept());
  await page.goto('/admin');
  await page.locator('#status-version-select').selectOption(version.id);
  if (isPhone()) await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.locator('[data-tab="tile-types"]').click();
  await page.getByRole('button', { name: '+ New Tile Type' }).click();
  await page.getByLabel('Name', { exact: true }).fill(title);

  /** The share of the preview that is close to a color. */
  const share = (color: [number, number, number]) => page.locator('.tile-look-stage canvas').evaluate((canvas: HTMLCanvasElement, wanted) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (wanted.every((value, c) => Math.abs(data[i + c] - value) < 40)) count++;
    return count * 4 / data.length;
  }, color);
  const upload = async (color: string) => {
    const png = await page.evaluate(fill => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, 64, 64);
      return canvas.toDataURL('image/png').split(',')[1];
    }, color);
    await page.locator('#if-art-tile-type-file').setInputFiles({ name: 'tile.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.locator('#if-art-tile-type-upload').click();
  };

  await page.getByLabel('Drawn as').selectOption('field');
  await upload('#ff0000');
  await expect.poll(() => share([255, 0, 0]), 'the picture that was uploaded').toBeGreaterThan(0.2);
  await upload('#00ff00');
  await expect.poll(() => share([0, 255, 0]), 'the picture that replaced it').toBeGreaterThan(0.2);
  await page.getByLabel('Tint, as text').fill('#0000ffff');
  await expect.poll(() => share([0, 0, 255]), 'the tint').toBeGreaterThan(0.2);
  await page.getByLabel('Shore beside').selectOption({ label: 'Water' });
  await page.locator('[data-shore-add]').click();
  await page.getByLabel('Waves').check();
  await page.getByLabel(/^More, as JSON/).fill('{ "sparkle": 1 }');
  await expect(page.locator('.tile-look-problems')).toContainText('sparkle');
  await expectNoSidewaysScroll(page);
  expect(await page.locator('.admin-modal').evaluate(window => {
    const edge = window.getBoundingClientRect().right;
    return [...window.querySelectorAll('*')].filter(el => el.checkVisibility() && el.getBoundingClientRect().right > edge).map(el => `${el.tagName} ${el.className} ${el.id}`);
  }), 'nothing sticks out of the window').toEqual([]);
  await page.locator('[data-shore-add]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('look.png') });
  if (!isPhone()) await expect(page.locator('.tile-look-preview'), 'the preview stays beside its fields').toBeInViewport();
  await page.getByLabel(/^More, as JSON/).fill('');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  const card = page.locator('.tile-type-card').filter({ hasText: title });
  await card.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByLabel('Drawn as')).toHaveValue('field');
  await expect(page.getByLabel('Tint, as text')).toHaveValue('#0000ffff');
  await expect(page.locator('[data-shore-type]')).toHaveText(/^Water/);
  await expect(page.getByLabel('Waves')).toBeChecked();
  await expect.poll(() => share([0, 0, 255]), 'the saved tint').toBeGreaterThan(0.1);
});

test('a picture in the scenery editor can be higher than it is wide', async ({ page }) => {
  await signInByApi(page, ADMIN_EMAIL);
  const made = await page.request.post('/api/admin/versions', { data: { name: `Scenery ${test.info().project.name} ${Date.now()}` } });
  const { version } = await made.json() as { version: { id: string } };
  const scenery = `/api/admin/map-scenery/${DEFAULT_MAP_ID}?versionId=${version.id}`;
  const put = await page.request.put(scenery, { data: {
    sheet: { art: 'test_sheet', columns: 1, rows: 1, sprites: [{ name: 'tower' }] },
    styles: [], features: [{ id: 'tower_1', sprite: 'tower', at: [0, 0], size: 40 }],
  } });
  expect(put.ok(), await put.text()).toBe(true);
  await page.goto('/admin');
  const loaded = page.waitForResponse(answer => answer.url().endsWith(`/versions/${version.id}/content`));
  await page.locator('#status-version-select').selectOption(version.id);
  await (await loaded).finished();
  if (isPhone()) await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.locator('[data-tab="maps"]').click();
  await page.getByRole('button', { name: 'Scenery' }).first().click();
  await page.getByLabel('Height of tower_1').fill('120');
  const marker = (await page.locator('.scenery-marker').boundingBox())!;
  expect(marker.height / marker.width).toBeGreaterThan(1.4);
  await page.locator('#sce-preset').selectOption('Bricks');
  await page.locator('#sce-style').selectOption('new');
  await page.locator('#sce-insert').click();
  await expect(page.locator('#sce-problems')).toBeEmpty();
  await expectNoSidewaysScroll(page);
  await page.locator('.scenery-features').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('scenery editor.png') });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.scenery-editor')).toHaveCount(0);
  const content = await (await page.request.get(`/api/admin/versions/${version.id}/content`)).json() as { mapScenery: Record<string, unknown> };
  expect(content.mapScenery[DEFAULT_MAP_ID]).toMatchObject({
    features: [{ id: 'tower_1', sprite: 'tower', at: [0, 0], size: 40, height: 120 }], styles: [{ paint: [{ kind: 'masonry' }] }],
  });
});
