import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { ContentHashes, differingSections, hashContent } from '../src/worlds/contentHashes.js';
import type { SectionHashes } from '../src/worlds/contentHashes.js';

const originalCwd = process.cwd();
let dir: string;
let seed: ContentSnapshot;
let seedHashes: SectionHashes;
let content: ContentSnapshot;

beforeAll(async () => {
  for (const level of ['log', 'warn'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  dir = await mkdtemp(join(tmpdir(), 'content-hashes-'));
  // Before the import: the content files are resolved against the working folder.
  process.chdir(dir);
  const { ContentStore } = await import('../src/game/ContentStore.js');
  const store = new ContentStore();
  await store.load();
  seed = structuredClone(store.toSnapshot());
  const [a, b, c] = seed.world.tiles;
  a.transitions = [{ mapId: b.mapId, tileId: b.id }];
  seed.bossSchedules = [{ id: 'giant', tileId: c.id } as never];
  seed.quests = [...seed.quests, { id: 'walk', name: 'Walk', objectives: [{ kind: 'visit', tileId: b.id }], rewards: [] } as never];
  seedHashes = await hashContent(seed);
});
afterAll(async () => {
  process.chdir(originalCwd);
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => { content = structuredClone(seed); });

const differing = async () => differingSections(seedHashes, await hashContent(content));

describe('comparing the content of two worlds', () => {
  it('has something to compare', () => {
    expect(seed.world.tiles.length).toBeGreaterThan(10);
    expect(seed.items.length).toBeGreaterThan(0);
    expect(seed.tileTypes!.length).toBeGreaterThan(0);
  });

  it('matches with other room ids, entry order and key order', async () => {
    const ids = new Map(content.world.tiles.map((tile, i) => [tile.id, `other-${i}`]));
    const text = JSON.stringify(content).replace(/"((?:[^"\\]|\\.)*)"/g, (all, value: string) => (ids.has(value) ? `"${ids.get(value)}"` : all));
    content = JSON.parse(text);
    content.world.tiles.reverse();
    content.items.reverse();
    content.items = content.items.map(item => Object.fromEntries(Object.entries(item).reverse()) as never);
    expect(await differing()).toEqual([]);
  });

  it('matches when an empty field is left out', async () => {
    Object.assign(content.items[0], { setId: null, notes: '', bonuses: {} });
    Object.assign(content.world.tiles[1], { transitions: [] });
    expect(await differing()).toEqual([]);
  });

  it('matches when only one side still holds fields the game no longer has', async () => {
    Object.assign(content.items[0], { retired: 5 });
    Object.assign(content.world.tiles[1], { retired: { deep: true } });
    Object.assign(content.monsters[0], { retired: 1 });
    expect(await differing()).toEqual([]);
    expect(content.items[0]).toHaveProperty('retired');
  });

  it('tells a boss, a door or a quest that moved to another room', async () => {
    const elsewhere = content.world.tiles[5];
    content.bossSchedules![0].tileId = elsewhere.id;
    expect(await differing()).toEqual(['bossSchedules']);
    content.world.tiles[0].transitions![0].tileId = elsewhere.id;
    expect(await differing()).toEqual(['rooms', 'bossSchedules']);
  });

  it('tells one changed price', async () => {
    content.items[0].value = (content.items[0].value ?? 0) + 1;
    expect(await differing()).toEqual(['items']);
  });

  it('ignores looks, artwork, stories and notes', async () => {
    content.tileTypes![0] = { ...content.tileTypes![0], color: '#123456', icon: 'x' };
    content.items[0] = { ...content.items[0], artworkUrl: '/x.webp' } as never;
    content.designNotes = [{ id: 'note' } as never];
    content.lore = [{ id: 'tale' } as never];
    content.themes = [{ id: 'dark' } as never];
    content.emotes = [{ id: 'wave' } as never];
    expect(await differing()).toEqual([]);
  });

  it('leaves the content it reads as it was', async () => {
    await hashContent(content);
    expect(content).toEqual(seed);
  });

  it('counts a section only one side knows as different', () => {
    const { items: _items, ...older } = seedHashes;
    expect(differingSections(seedHashes, older)).toEqual(['items']);
    expect(differingSections(older, older)).toEqual(['items']);
  });
});

describe('the hashes of the live content', () => {
  it('are worked out once per change', async () => {
    const live = { contentEpoch: 1, toSnapshot: vi.fn(() => content) };
    const hashes = new ContentHashes(live as never);
    expect(hashes.current).toBeNull();
    await hashes.refresh();
    expect(hashes.current).toEqual(seedHashes);
    expect(live.toSnapshot).toHaveBeenCalledTimes(1);
    live.contentEpoch = 2;
    expect(hashes.current).toBeNull();
    await hashes.refresh();
    expect(live.toSnapshot).toHaveBeenCalledTimes(2);
  });

  it('are worked out again when the content changes meanwhile', async () => {
    const live = { contentEpoch: 1, toSnapshot: vi.fn(() => content) };
    const hashes = new ContentHashes(live as never);
    const working = hashes.refresh();
    live.contentEpoch = 2;
    content = { ...content, items: content.items.slice(1) };
    await working;
    expect(differingSections(hashes.current!, seedHashes)).toEqual(['items']);
  });
});
