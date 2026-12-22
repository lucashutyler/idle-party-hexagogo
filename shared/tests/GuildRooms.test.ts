import { describe, expect, it } from 'vitest';
import { cleanDefendable, defendableProblems, roomRewarding } from '../src/hex/DefendableRoom';
import type { DefendableRoom } from '../src/hex/DefendableRoom';
import type { WorldTileDefinition } from '../src/hex/MapSchema';
import { applyWorldEdit, diffRoomFields, invertWorldEdit } from '../src/hex/WorldEdits';
import {
  GUILD_WAR_DEFAULTS, GUILD_WAR_SETTING_INFO, GUILD_WAR_SETTING_KEYS, changeGuildWarSettings, guildWarProblems, resolveGuildWarSettings,
} from '../src/systems/GuildWarSettings';
import { DEFAULT_DUEL_RULES } from '../src/systems/combat/Duel';

describe('guild room rewards', () => {
  it.each<DefendableRoom>([
    { gold: 1, to: 'bank' },
    { items: [{ itemId: 'gem', quantity: 495, chance: 0.01 }], to: 'defenders' },
    { gold: 1_000_000, items: Array.from({ length: 5 }, () => ({ itemId: 'gem', quantity: 1, chance: 1 })), to: 'bank' },
  ])('accepts %j', reward => expect(defendableProblems(reward)).toEqual([]));

  it.each([
    [null, /object/], [true, /object/], [[], /object/],
    [{ gold: 5 }, /to must be/], [{ gold: 5, to: 'leader' }, /to must be/],
    [{ to: 'bank' }, /needs a reward/], [{ items: [], to: 'bank' }, /needs a reward/],
    [{ gold: 0, to: 'bank' }, /gold must be/], [{ gold: 1.5, to: 'bank' }, /gold must be/], [{ gold: 1_000_001, to: 'bank' }, /gold must be/],
    [{ items: 'gem', to: 'bank' }, /must be a list/],
    [{ items: [null], to: 'bank' }, /needs an itemId/],
    [{ items: [{ itemId: 'gem', quantity: 496 }], to: 'bank' }, /quantity must be/],
    [{ items: [{ itemId: 'gem', quantity: 1, chance: 0 }], to: 'bank' }, /chance must be/],
    [{ items: [{ itemId: 'gem', quantity: 1, chance: 1.1 }], to: 'bank' }, /chance must be/],
    [{ items: Array.from({ length: 6 }, () => ({ itemId: 'gem', quantity: 1 })), to: 'bank' }, /at most 5/],
  ])('refuses %j', (reward, problem) => expect(defendableProblems(reward).join(' ')).toMatch(problem));

  it('keeps only the known fields', () => {
    const raw = { gold: 5, items: [{ itemId: 'gem', quantity: 1, note: 'x' }], to: 'bank', extra: 1 } as DefendableRoom;
    expect(cleanDefendable(raw)).toEqual({ gold: 5, items: [{ itemId: 'gem', quantity: 1 }], to: 'bank' });
    expect(cleanDefendable({ gold: 5, items: [], to: 'bank' })).toEqual({ gold: 5, to: 'bank' });
  });

  it('finds the room that gives an item', () => {
    const tiles = [{ id: 'a' }, { id: 'b', defendable: { items: [{ itemId: 'gem', quantity: 1 }], to: 'bank' } }] as WorldTileDefinition[];
    expect(roomRewarding({ tiles }, 'gem')?.id).toBe('b');
    expect(roomRewarding({ tiles }, 'ore')).toBeUndefined();
  });

  it('survives an edit and its undo', () => {
    const room: WorldTileDefinition = { id: 'a', mapId: 'm', col: 0, row: 0, type: 'plains', zone: 'z', name: 'A', defendable: { gold: 5, to: 'bank' } };
    const world = { startTile: { col: 0, row: 0 }, defaultMapId: 'm', maps: [{ id: 'm', name: 'M', startTile: { col: 0, row: 0 } }], tiles: [room], guildWar: { lockMinutes: 5 } };
    const { defendable: _gone, ...plain } = room;
    const cleared = applyWorldEdit(world, { updates: [{ ids: ['a'], ...diffRoomFields(room, plain)! }] }, { newId: () => 'x' });
    if (!cleared.ok) throw new Error('refused');
    expect(world.tiles[0]).toEqual(plain);
    applyWorldEdit(world, invertWorldEdit(cleared.applied), { newId: () => 'x' });
    expect(world.tiles[0]).toEqual(room);
    expect(world.guildWar).toEqual({ lockMinutes: 5 });
  });
});

describe('guild war settings', () => {
  it('has defaults that pass their own checks and carry the duel rules', () => {
    expect(guildWarProblems(GUILD_WAR_DEFAULTS)).toEqual([]);
    expect(GUILD_WAR_DEFAULTS).toMatchObject(DEFAULT_DUEL_RULES);
    expect([...GUILD_WAR_SETTING_KEYS].sort()).toEqual(Object.keys(GUILD_WAR_DEFAULTS).sort());
  });

  it('checks both ends of every number', () => {
    for (const key of GUILD_WAR_SETTING_KEYS) {
      const info = GUILD_WAR_SETTING_INFO[key];
      if (info.kind !== 'number') continue;
      const about = (value: unknown) => guildWarProblems({ [key]: value }).filter(p => p.startsWith(`${key} must be a `));
      expect(about(info.min), key).toEqual([]);
      expect(about(info.max), key).toEqual([]);
      for (const bad of [info.min - 0.01, info.max + 1, NaN, '1', null]) expect(about(bad), `${key} ${bad}`).toHaveLength(1);
      expect(about(info.min + 0.5), key).toHaveLength(info.whole ? 1 : 0);
    }
  });

  it.each(['24:00', '9:00', '12:60', '', 20])('refuses %j as a battle time', battleTime =>
    expect(guildWarProblems({ battleTime })[0]).toMatch(/battleTime must be a time/));

  it('refuses unknown keys, wrong kinds and a time limit before sudden death', () => {
    expect(guildWarProblems({ constructor: 1 })[0]).toMatch(/not a guild war setting/);
    expect(guildWarProblems({ levelGap: 'yes' })[0]).toMatch(/true or false/);
    expect(guildWarProblems([])).toHaveLength(1);
    expect(guildWarProblems({ timeLimitSeconds: 45 })).toEqual(['timeLimitSeconds must be later than suddenDeathSeconds.']);
    expect(guildWarProblems({ suddenDeathSeconds: 180 })).toHaveLength(1);
    expect(guildWarProblems(undefined)).toEqual([]);
  });

  it('fills in what is absent or unusable', () => {
    expect(resolveGuildWarSettings(undefined)).toEqual(GUILD_WAR_DEFAULTS);
    expect(resolveGuildWarSettings({ lockMinutes: 5, healthScale: 0, extra: 1 } as never)).toEqual({ ...GUILD_WAR_DEFAULTS, lockMinutes: 5 });
    expect(resolveGuildWarSettings({ suddenDeathSeconds: 600 })).toEqual(GUILD_WAR_DEFAULTS);
  });

  it('changes only the keys given and clears with null', () => {
    const current = { lockMinutes: 5, battleTime: '08:00' };
    expect(changeGuildWarSettings(current, { lockMinutes: null, healthScale: 12 })).toEqual({ settings: { battleTime: '08:00', healthScale: 12 } });
    expect(current).toEqual({ lockMinutes: 5, battleTime: '08:00' });
    expect(changeGuildWarSettings({ lockMinutes: 5 }, { lockMinutes: null })).toEqual({ settings: undefined });
    expect(changeGuildWarSettings(current, { suddenDeathSeconds: 200 })).toHaveProperty('error');
    expect(changeGuildWarSettings(current, null)).toHaveProperty('error');
  });
});
