import { mkdir, mkdtemp, readdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuildWarBattleLog } from '@idle-party-rpg/shared';
import { JsonGuildWarStore } from '../src/game/GuildWarStore.js';
import type { SavedGuildWar } from '../src/game/GuildWarStore.js';

const guild = { guildId: 'g1', name: 'Lanterns' };
const STATE: SavedGuildWar = {
  nextAt: 5, lastDay: '2026-06-10', seed: 'ab', warnedFor: 5, owners: [{ roomId: 'keep', guild, days: 2 }], standings: [{ guild, daysHeld: 2, mostRooms: 1 }],
  history: [{ id: 1, day: '2026-06-10', roomId: 'keep', to: guild, matches: [] }], nextId: 2,
};
const battle = (id: string) => ({ id, day: '2026-06-10', round: null, log: [] }) as unknown as GuildWarBattleLog;

describe('guild room files', () => {
  let dir: string;
  let store: JsonGuildWarStore;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'guild-war-'));
    store = new JsonGuildWarStore(dir);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('come back as they were saved', async () => {
    expect(await store.load()).toBeUndefined();
    await store.save(STATE);
    expect(await store.load()).toEqual(STATE);
  });

  it('lose only the entries that can\'t be read', async () => {
    await writeFile(join(dir, 'state.json'), JSON.stringify({ ...STATE, owners: [...STATE.owners, { roomId: 7 }], history: [...STATE.history, { id: 'x' }], nextId: 'x' }));
    expect(await store.load()).toEqual(STATE);
  });

  it('are set aside when damaged', async () => {
    await writeFile(join(dir, 'state.json'), '{"seed": ');
    expect(await store.load()).toBeUndefined();
    expect((await readdir(dir)).filter(name => name !== 'state.json')).toHaveLength(1);
  });

  it('hold one file for each battle, only ever inside their folder', async () => {
    await store.saveBattle(battle('2026-06-10-ab-1'));
    await store.saveBattle(battle('2026-06-10-ab-2'));
    await store.keepBattles(new Set(['2026-06-10-ab-2']));
    expect(await store.loadBattle('2026-06-10-ab-1')).toBeUndefined();
    expect(await store.loadBattle('2026-06-10-ab-2')).toMatchObject({ id: '2026-06-10-ab-2' });
    await store.save(STATE);
    expect(await store.loadBattle('../state')).toBeUndefined();
  });

  it('give no log for a damaged one', async () => {
    await mkdir(join(dir, 'battles'));
    await writeFile(join(dir, 'battles', 'x-1.json'), '{');
    expect(await store.loadBattle('x-1')).toBeUndefined();
  });
});
