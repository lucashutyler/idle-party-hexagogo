import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WorldData } from '@idle-party-rpg/shared';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import type { WorldVisits } from '../src/worlds/VisitStore.js';
import { Browser, WorldServer, freePort, until } from './worldServers.js';

const EMAIL = 'ann@example.test';
const VEST = 'leather_vest~u1';
const BAG = { mangy_pelt: 7, leather_vest: 2, [VEST]: 1 };
/** Accounts, players and everything else that isn't content stays behind. */
const CONTENT_FILES = ['monsters', 'items', 'zones', 'world', 'encounters', 'sets', 'shops', 'henchmen', 'tile-types', 'recipes', 'npcs', 'quests', 'dungeons', 'skills', 'skill-slots', 'design-notes', 'world-events'].map(name => `${name}.json`);

let root: string;
let east: WorldServer;
let west: WorldServer;
let start: { col: number; row: number };

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'two-worlds-'));
  east = new WorldServer('east', 'Eastwatch', 'localhost', await freePort(), path.join(root, 'east'));
  west = new WorldServer('west', 'Westmarch', '127.0.0.1', await freePort(), path.join(root, 'west'));

  await east.start();
  await until('the content', () => east.read('world-events.json').then(() => true, () => false));
  await east.kill();
  const world = await east.read<WorldData>('world.json');
  start = world.startTile;
  for (const tile of world.tiles) if (tile.mapId === world.defaultMapId && tile.col === start.col && tile.row === start.row) tile.worldGate = true;
  await east.write('world.json', world);
  await fs.mkdir(west.data, { recursive: true });
  for (const file of await fs.readdir(east.data)) {
    if (CONTENT_FILES.includes(file)) await fs.copyFile(path.join(east.data, file), path.join(west.data, file));
    else if (file.startsWith('bot_') || file === 'accounts.json') await fs.rm(path.join(east.data, file));
  }
  await east.write('accounts.json', { [EMAIL]: { email: EMAIL, username: 'Ann', verified: true, createdAt: new Date().toISOString(), lastActiveAt: null } });
  await east.write('Ann.json', {
    username: 'Ann', battleCount: 0, combatLog: [], unlockedKeys: [], position: start, target: null, movementQueue: [],
    character: { className: 'Knight', level: 5, xp: 0, gold: 500, equipment: { head: 'janky_helmet' }, inventory: BAG },
  });
  await Promise.all([east.start(west), west.start(east)]);
}, 180_000);

afterAll(async () => {
  await Promise.all([east?.kill(), west?.kill()]);
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const bagOf = (save: PlayerSaveData): Record<string, number> => Object.fromEntries(Object.keys(BAG).map(id => [id, save.character?.inventory?.[id] ?? 0]));
const visitsOf = (server: WorldServer) => server.read<WorldVisits>('world-visits/visits.json');

/** The bag only grows, by what fights drop. */
function expectWhole(save: PlayerSaveData): void {
  for (const [id, count] of Object.entries(bagOf(save))) expect(count, id).toBeGreaterThanOrEqual(BAG[id as keyof typeof BAG]);
  expect(save.character?.inventory?.[VEST]).toBe(1);
  expect(save.character?.equipment?.head).toBe('janky_helmet');
}

/** Asks until the worlds have compared their content. */
async function visit(browser: Browser): Promise<string> {
  await until('the gate to open', async () => {
    browser.messages.length = 0;
    browser.send({ type: 'request_worlds' });
    const [world] = (await browser.next('worlds')).worlds;
    expect(world).toMatchObject({ id: 'west', name: 'Westmarch' });
    if (world.closed) await new Promise((resolve) => { setTimeout(resolve, 1_000); });
    return !world.closed;
  });
  browser.send({ type: 'visit_world', worldId: 'west' });
  return (await browser.next('world_travel')).url;
}

describe('two servers', () => {
  it('take a player there and back, through a power cut on either side', async () => {
    const browser = new Browser();
    await browser.signIn(east, EMAIL);
    await browser.open(east);
    await browser.next('state');
    const url = await visit(browser);
    expect(url).toMatch(new RegExp(`^${west.url}/visit#`));
    await until('the old socket to close', () => browser.closedWith !== undefined);
    expect(browser.closedWith).toBe(4011);
    expect((await browser.fetch(east, '/auth/session')).body).toMatchObject({ username: 'Ann', away: { worldName: 'Westmarch', homeName: 'Eastwatch' } });
    await browser.open(east);
    await until('home to turn the socket away', () => browser.closedWith === 4011);

    const pass = url.split('#')[1];
    expect(await browser.fetch(west, '/auth/visit', { pass, enter: false })).toMatchObject({ status: 200, body: { username: 'Ann.east', homeName: 'Eastwatch', worldName: 'Westmarch' } });
    expect((await browser.fetch(west, '/auth/visit', { pass, enter: true })).status).toBe(200);
    expect((await new Browser().fetch(west, '/auth/visit', { pass, enter: true })).status).toBe(410);
    expect((await browser.fetch(west, '/auth/session')).body).toEqual({ authenticated: true, username: 'Ann.east', visiting: { homeName: 'Eastwatch', homeUrl: east.url, worldName: 'Westmarch' } });

    await browser.open(west);
    const state = await browser.next('state');
    expect(state).toMatchObject({ visiting: { homeName: 'Eastwatch' } });
    browser.send({ type: 'create_guild', name: 'Strangers' });
    expect(await browser.next('error')).toMatchObject({ code: 'world_refused' });

    await west.kill();
    await west.start(east);
    await east.kill();
    await east.start(west);
    expect((await visitsOf(east)).away).toMatchObject([{ name: 'Ann', state: 'away' }]);
    expect((await browser.fetch(east, '/api/worlds/away')).body).toMatchObject({ away: { worldName: 'Westmarch', state: 'away' } });
    const again = (await browser.fetch(east, '/api/worlds/continue', {})).body.url as string;
    expect((await browser.fetch(west, '/auth/visit', { pass: again.split('#')[1], enter: true })).status).toBe(200);

    await browser.open(west);
    await browser.next('state');
    browser.send({ type: 'leave_visit' });
    expect((await browser.next('world_travel')).url).toBe(east.url);
    await until('the landing', async () => (await visitsOf(east)).away[0].state === 'home');
    await until('the end of the visit', async () => (await visitsOf(west)).guests[0].state === 'ended');
    expectWhole(await east.read('Ann.json'));
    expect((await browser.fetch(west, '/auth/session')).body).toEqual({ authenticated: false });

    await browser.open(east);
    expect(await browser.next('state')).toMatchObject({ username: 'Ann' });
    browser.close();
    await east.kill();
    await west.kill();
    expectWhole(await east.read('Ann.json'));
    west.log = '';
    await west.start(east);
    expect(west.log).toContain('"Ann.east" is not in this world now');
  }, 180_000);
});
