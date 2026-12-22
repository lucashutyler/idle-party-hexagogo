import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mapSceneryProblems } from '@idle-party-rpg/shared';
import type { MapSceneryDefinition } from '@idle-party-rpg/shared';
import type { ContentBundle } from '../src/game/ContentBundle.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { withTestMap } from './sceneryFixture.js';

const MAPS = 500;
/** One block over all the entries took over half a minute. A busy build machine needs room above the 15 ms slices. */
const LONGEST_PAUSE_MS = 1000;

const mapId = (i: number) => `map_${i}`;

/** Within every limit, and as slow to check as those allow. */
const heavyScenery = (id: string): MapSceneryDefinition => ({
  id,
  sheet: { art: 'test_sheet', columns: 1, rows: 1, sprites: [{ name: 'tower', pad: { color: '#0004', dy: 2, rx: 2, ry: 2, tilt: 0 } }] },
  shadow: { color: '#0004', dx: 100, dy: 0, rx: 0, ry: 0, tilt: 0 },
  styles: [{ where: { types: ['test_road'] } }],
  features: Array.from({ length: 200 }, (_, i) => ({ id: `t${i}`, sprite: 'tower', at: [(i % 15) * 36, Math.floor(i / 15) * 38], size: 256 })),
  placed: [{ kind: 'river', lines: [[[0, 0], [390, 0]]], bands: [[60, '#fff']], banks: { glint: '#fff', reeds: ['#fff', '#eee'] } }],
});

async function longestPause(work: () => Promise<unknown>): Promise<number> {
  let longest = 0;
  let last = performance.now();
  const tick = () => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  };
  const timer = setInterval(tick, 1);
  await work();
  tick();
  clearInterval(timer);
  return longest;
}

describe('a version full of heavy scenery', () => {
  const originalCwd = process.cwd();
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'scenery-load-'));
    process.chdir(tmpDir);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    process.chdir(originalCwd);
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('is imported and checked without holding up the server', async () => {
    const [{ ContentStore }, { VersionStore }, { AssetStore }, { ContentTransfer }, { BUNDLE_FORMAT, BUNDLE_FORMAT_VERSION, packBundle }, { currentNeeds }, { loadForChecks }, { findContentIssues }, { findContentAdvice }] = await Promise.all([
      import('../src/game/ContentStore.js'), import('../src/game/VersionStore.js'), import('../src/game/AssetStore.js'), import('../src/game/ContentTransfer.js'),
      import('../src/game/ContentBundle.js'), import('../src/game/ContentNeeds.js'), import('../src/game/VersionChecks.js'), import('../src/game/ContentValidation.js'), import('../src/game/ContentLint.js'),
    ]);
    const [content, versions, assets] = [new ContentStore(), new VersionStore(), new AssetStore()];
    await content.load();
    await versions.load();
    const seeded = withTestMap(content.toSnapshot() as ContentSnapshot);
    const [room] = seeded.world.tiles;
    const own = MAPS - seeded.world.maps.length;
    const heavy: ContentSnapshot = {
      ...seeded,
      world: {
        ...seeded.world,
        maps: [...seeded.world.maps, ...Array.from({ length: own }, (_, i) => ({ id: mapId(i), name: `Map ${i}`, startTile: { col: 0, row: 0 } }))],
        tiles: [...seeded.world.tiles, ...Array.from({ length: own }, (_, i) => ({ id: `start_${i}`, mapId: mapId(i), col: 0, row: 0, type: 'test_road', zone: room.zone, name: 'Start' }))],
      },
      mapScenery: Array.from({ length: own }, (_, i) => heavyScenery(mapId(i))),
    };
    expect(mapSceneryProblems(heavy.mapScenery![0])).toEqual([]);
    const bundle: ContentBundle = { format: BUNDLE_FORMAT, formatVersion: BUNDLE_FORMAT_VERSION, name: 'Heavy', exportedAt: '', versionId: 'v', ...currentNeeds(), content: heavy, artwork: [] };
    const packed = await packBundle(bundle);

    const transfer = new ContentTransfer({ versionStore: () => versions, contentStore: () => content, assetStore: assets });
    let draftId = '';
    expect(await longestPause(async () => { draftId = (await transfer.importFile(packed)).draft.id; })).toBeLessThan(LONGEST_PAUSE_MS);

    let snapshot!: ContentSnapshot;
    expect(await longestPause(async () => {
      snapshot = await loadForChecks(versions, draftId, content);
      findContentIssues(snapshot);
    })).toBeLessThan(LONGEST_PAUSE_MS);
    let advice: Awaited<ReturnType<typeof findContentAdvice>> = [];
    expect(await longestPause(async () => { advice = await findContentAdvice(snapshot); })).toBeLessThan(LONGEST_PAUSE_MS);
    expect(advice.filter(({ rule }) => rule === 'scenery-feature-lost')).toHaveLength(own);
  }, 120_000);
});
