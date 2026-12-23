import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncDirectory } from '../src/game/JsonFiles.js';
import { JsonVisitStore } from '../src/worlds/VisitStore.js';
import type { AwayVisit, GuestVisit, WorldVisits } from '../src/worlds/VisitStore.js';

vi.mock('../src/game/JsonFiles.js', async (original) => {
  const files = await original<typeof import('../src/game/JsonFiles.js')>();
  return { ...files, syncDirectory: vi.fn(files.syncDirectory) };
});

const ID = '3f2b8c1e-0d4a-4c6b-9e7f-1a2b3c4d5e6f';
const away: AwayVisit = {
  id: ID, name: 'Ann', worldId: 'west', gate: { mapId: 'overworld', col: 3, row: 4 }, state: 'landing', ending: 'abandoned', closing: true,
  payload: 'checkpoint', callBack: true, startedAt: 1, endedAt: 2, lastHeardAt: 3,
};
const guest: GuestVisit = { id: ID, name: 'Bob.west', worldId: 'west', state: 'returning', reason: 'idle', over: true, lastConnectedAt: 4, startedAt: 5 };
const visits: WorldVisits = { away: [away], guests: [guest], refused: ['Cy.west'], differsSince: { west: 6 } };

let dir: string;
let store: JsonVisitStore;
const records = () => join(dir, 'visits.json');

beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), 'visits-')), 'world-visits');
  store = new JsonVisitStore(dir);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(join(dir, '..'), { recursive: true, force: true });
});

describe('the records of visits', () => {
  it('start empty and read back as they were saved', async () => {
    expect(await store.load()).toEqual({ away: [], guests: [], refused: [], differsSince: {} });
    await store.save(visits);
    expect(await new JsonVisitStore(dir).load()).toEqual(visits);
  });

  it('are written in the order they were asked for, as they were then', async () => {
    const changing = structuredClone(visits);
    const first = store.save(changing);
    changing.away[0].state = 'home';
    const second = store.save(changing);
    changing.away[0].state = 'leaving';
    await first;
    await second;
    expect((await store.load()).away[0].state).toBe('home');
  });

  it('keep what a newer server wrote', async () => {
    await store.save({ ...visits, away: [{ ...away, later: 'x' }], alsoLater: 1 } as WorldVisits);
    await store.save(await store.load());
    expect(JSON.parse(await readFile(records(), 'utf8'))).toMatchObject({ alsoLater: 1, away: [{ later: 'x' }] });
  });

  it.each([
    ['cut off', '{"away":['],
    ['not records', '[]'],
    ['without its guests', JSON.stringify({ ...visits, guests: undefined })],
    ['with an unknown state', JSON.stringify({ ...visits, away: [{ ...away, state: 'lost' }] })],
    ['with a path for an id', JSON.stringify({ ...visits, away: [{ ...away, id: '../ann' }] })],
  ])('refuse to load when the file is %s, and leave it alone', async (_what, text) => {
    await mkdir(dir, { recursive: true });
    await writeFile(records(), text);
    await expect(store.load()).rejects.toMatchObject({ file: records() });
    expect(await readFile(records(), 'utf8')).toBe(text);
  });

  it('report a write that failed, and go on with the next', async () => {
    await writeFile(dir, 'a file where the folder belongs');
    await expect(store.save(visits)).rejects.toThrow();
    await rm(dir);
    await store.save(visits);
    expect(await store.load()).toEqual(visits);
  });
});

describe('stored travellers', () => {
  it('are kept by visit and kind', async () => {
    await store.saveTraveller(ID, 'return', { gold: 1 });
    await store.saveTraveller(ID, 'checkpoint', { gold: 2 });
    expect(await store.loadTraveller(ID, 'return')).toEqual({ gold: 1 });
    expect(await store.loadTraveller(ID, 'checkpoint')).toEqual({ gold: 2 });
    await store.deleteTraveller(ID, 'return');
    await store.deleteTraveller(ID, 'return');
    expect(await store.loadTraveller(ID, 'return')).toBeUndefined();
    expect(await store.loadTraveller(ID, 'checkpoint')).toEqual({ gold: 2 });
    expect(await store.loadTraveller(randomUUID(), 'return')).toBeUndefined();
  });

  it('sync the folder above too until that worked once, or a power cut could lose the new folder', async () => {
    const synced = () => vi.mocked(syncDirectory).mock.calls.splice(0).map(([folder]) => folder);
    synced();
    vi.mocked(syncDirectory).mockResolvedValueOnce().mockRejectedValueOnce(new Error('disk full'));
    await expect(store.save(visits)).rejects.toThrow('disk full');
    await store.save(visits);
    await store.save(visits);
    expect(synced()).toEqual([dir, join(dir, '..'), dir, join(dir, '..'), dir]);
  });

  it('are moved aside when damaged, and listed', async () => {
    expect(await store.damagedTravellers()).toEqual([]);
    await store.saveTraveller(ID, 'return', { gold: 1 });
    await writeFile(join(dir, `${ID}.json`), '{"gold":');
    expect(await store.loadTraveller(ID, 'return')).toBeUndefined();
    const [aside, ...others] = await store.damagedTravellers();
    expect(others).toEqual([]);
    expect(aside.startsWith(`${ID}.json`)).toBe(true);
    expect(await readFile(join(dir, aside), 'utf8')).toBe('{"gold":');
    await store.saveTraveller(ID, 'return', { gold: 3 });
    expect(await store.loadTraveller(ID, 'return')).toEqual({ gold: 3 });
  });

  it('never use an id that is not a visit id in a path', async () => {
    for (const id of ['../players/ann', 'visits', '', `${ID}/..`, ID.toUpperCase()]) {
      await expect(store.saveTraveller(id, 'return', {}), id).rejects.toThrow('Not a visit id');
      await expect(store.loadTraveller(id, 'return'), id).rejects.toThrow('Not a visit id');
      await expect(store.deleteTraveller(id, 'return'), id).rejects.toThrow('Not a visit id');
    }
    await expect(readdir(dir)).rejects.toThrow();
  });
});
