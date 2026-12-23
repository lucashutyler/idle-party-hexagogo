import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUILD_WAR_SENDER, MAX_GOLD, MAX_STACK } from '@idle-party-rpg/shared';
import { nextBattleAt } from '../src/game/GuildWarClock.js';
import { NOT_A_GUILD_ROOM, TEAMS_LOCKED } from '../src/game/GuildWar.js';
import { GUILD_BANK_NOT_EMPTY, RANK_REFUSALS } from '../src/game/social/GuildSystem.js';
import type { CutsceneTrigger, QuestDefinition } from '@idle-party-rpg/shared';
import type WebSocket from 'ws';
import { scene } from './cutsceneFixture.js';
import { fakeWs } from './itemRulesFixture.js';
import type { GameOutcomeSink } from '../src/game/GameOutcomes.js';
import { BATTLE, DAY, HOUR, NOON, WarWorld } from './guildWarFixture.js';

let w: WarWorld;
const messages = (name: string) => w.session(name).getChatHistory().map(m => m.text);

beforeEach(async () => {
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  w = new WarWorld();
  await w.start();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('picking a team', () => {
  it('puts ready members on the grid and tells those who were picked', () => {
    const notify = vi.spyOn(w.pm.notify, 'notify');
    expect(w.assign('Ada', 'keep', 'Ada', 'Bo')).toBeNull();
    expect(w.guild(w.lanterns).warTeams).toEqual({ keep: [{ username: 'Ada', position: 0 }, { username: 'Bo', position: 1 }] });
    expect(notify.mock.calls.map(([who, key]) => [who, key])).toEqual([['Bo', 'guild_war_assigned']]);
    expect(w.assign('Ada', 'keep')).toBeNull();
    expect(w.guild(w.lanterns).warTeams).toBeUndefined();
  });

  it.each<[string, () => string | null, string]>([
    ['a rank without the right', () => w.assign('Bo', 'keep', 'Bo'), RANK_REFUSALS.war],
    ['an ordinary room', () => w.assign('Ada', 'tile-start', 'Ada'), NOT_A_GUILD_ROOM],
    ['someone from another guild', () => w.assign('Ada', 'keep', 'Dee'), 'Dee isn\'t in your guild.'],
    ['a place off the grid', () => w.pm.setGuildWarTeam('Ada', 'keep', [{ username: 'Ada', position: 9 as 8 }]), 'That isn\'t a place on the grid.'],
    ['one place for two', () => w.pm.setGuildWarTeam('Ada', 'keep', [{ username: 'Ada', position: 1 }, { username: 'Bo', position: 1 }]), 'Two fighters can\'t stand in the same place.'],
    ['a member twice', () => w.assign('Ada', 'keep', 'Ada', 'Ada'), 'A member can only be on the team once.'],
  ])('refuses %s', (_what, act, refusal) => {
    expect(act()).toBe(refusal);
    expect(w.guild(w.lanterns).warTeams).toBeUndefined();
  });

  it('refuses members who aren\'t ready, haven\'t found the room, are too new or too low, or fight elsewhere', () => {
    w.pm.setGuildWarReady('Bo', false);
    expect(w.assign('Ada', 'keep', 'Bo')).toContain('hasn\'t turned on');
    w.session('Cy')['unlockSystem']['unlockedKeys'].delete('keep');
    expect(w.assign('Ada', 'keep', 'Cy')).toBe('Cy hasn\'t found that room.');
    w.change({ minMemberHours: 24 });
    expect(w.assign('Ada', 'keep', 'Ada')).toContain('24 hours');
    w.change({ minMemberHours: 0, minFighterLevel: 50 });
    expect(w.assign('Ada', 'keep', 'Ada')).toContain('level 50');
    w.change({ minFighterLevel: 1, minGuildMembers: 4 });
    expect(w.assign('Ada', 'keep', 'Ada')).toContain('needs 4 members');
    w.change({ minGuildMembers: 1 });
    expect(w.assign('Ada', 'keep', 'Ada')).toBeNull();
    expect(w.assign('Ada', 'mill', 'Ada')).toBe('Ada is already on the team for another room.');
  });

  it('gives an unfound room the answer of one that doesn\'t exist', () => {
    w.session('Ada')['unlockSystem']['unlockedKeys'].delete('keep');
    expect(w.assign('Ada', 'keep', 'Ada')).toBe(w.assign('Ada', 'nowhere', 'Ada'));
  });

  it('counts rooms held and attacked together against the cap, and lets a full guild change its teams', async () => {
    w.change({ maxRoomsPerGuild: 1 });
    w.assign('Ada', 'keep', 'Ada');
    expect(w.assign('Ada', 'mill', 'Bo')).toContain('1 room at most');
    await w.battle();
    w.assign('Ada', 'keep');
    expect(w.assign('Ada', 'mill', 'Bo')).toContain('1 room at most');
    expect(w.assign('Ada', 'keep', 'Bo')).toBeNull();
  });

  it.each<[string, () => unknown]>([
    ['opting out', () => w.pm.setGuildWarReady('Bo', false)],
    ['leaving', () => w.pm.leaveGuild('Bo')],
    ['being removed', () => w.pm.kickGuildMember('Ada', 'Bo')],
    ['being suspended', () => w.pm.banPlayer('Bo')],
  ])('%s takes a member off the team, even once teams are locked', async (_what, act) => {
    w.assign('Ada', 'keep', 'Ada', 'Bo');
    vi.setSystemTime(BATTLE - 5 * 60_000);
    await act();
    expect(w.guild(w.lanterns).warTeams).toEqual({ keep: [{ username: 'Ada', position: 0 }] });
    expect(w.guild(w.lanterns).members.find(m => m.username === 'Bo')?.warReady).toBeUndefined();
  });

  it('only allows taking fighters off once teams are locked', () => {
    w.assign('Ada', 'keep', 'Ada', 'Bo');
    vi.setSystemTime(BATTLE - 30 * 60_000);
    expect(w.assign('Ada', 'keep', 'Ada', 'Cy')).toBe(TEAMS_LOCKED);
    expect(w.assign('Ada', 'keep', 'Bo', 'Ada')).toBe(TEAMS_LOCKED);
    expect(w.assign('Dee', 'keep', 'Dee')).toBe(TEAMS_LOCKED);
    expect(w.assign('Ada', 'keep', 'Ada')).toBeNull();
    expect(w.assign('Ada', 'keep')).toBeNull();
  });
});

describe('the daily battle', () => {
  it('gives an empty room to a lone attacker, without a fight, and pays them', async () => {
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    expect(w.owner('keep')).toBe('Lanterns');
    expect(w.gold(w.lanterns)).toBe(100);
    expect(w.guild(w.lanterns).bank!.log).toMatchObject([{ kind: 'deposit', actor: GUILD_WAR_SENDER, amount: 100 }]);
    expect(w.war.data.history).toMatchObject([{ day: '2026-06-10', roomId: 'keep', to: { name: 'Lanterns' }, matches: [] }]);
    expect(w.owner('mill')).toBeUndefined();
  });

  it('fights an attack out and keeps the log for those who fought', async () => {
    w.assign('Ada', 'keep', 'Ada', 'Bo', 'Cy');
    await w.battle();
    w.assign('Dee', 'keep', 'Dee');
    await w.battle();
    expect(w.owner('keep')).toBe('Lanterns');
    const [match] = w.war.data.history.at(-1)!.matches;
    expect(match).toMatchObject({ round: null, a: { name: 'Owls' }, b: { name: 'Lanterns' }, winnerId: w.lanterns });
    const log = (await w.pm.readGuildWarBattle('Eve', match.battleId!))!;
    expect(log.a.fighters).toMatchObject([{ username: 'Dee', className: 'Knight' }]);
    expect(log.log.length).toBeGreaterThan(0);
    expect(await w.pm.readGuildWarBattle('Gil', match.battleId!)).toBeUndefined();
    expect(w.gold(w.lanterns)).toBe(200);
  });

  it('takes the room from a holder with no team, and leaves it, unpaid, when nobody comes', async () => {
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    w.assign('Ada', 'keep');
    await w.battle();
    expect(w.owner('keep')).toBe('Lanterns');
    expect(w.gold(w.lanterns)).toBe(100);
    w.assign('Dee', 'keep', 'Dee');
    await w.battle();
    expect(w.owner('keep')).toBe('Owls');
    expect(w.war.data.standings).toMatchObject([{ guild: { name: 'Lanterns' }, daysHeld: 2, mostRooms: 1 }, { guild: { name: 'Owls' }, daysHeld: 1 }]);
  });

  it('keeps the holder of a room whose battle can\'t be set up, and settles the others', async () => {
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    w.assign('Dee', 'keep', 'Dee');
    w.assign('Dee', 'mill', 'Eve');
    const { getDuelInfo } = w.session('Dee');
    vi.spyOn(w.session('Dee'), 'getDuelInfo').mockImplementation(function (this: never, place) {
      return { ...getDuelInfo.call(w.session('Dee'), place), equippedSkills: undefined as never };
    });
    await w.battle();
    expect(w.war.data.lastDay).toBe('2026-06-11');
    expect([w.owner('keep'), w.owner('mill')]).toEqual(['Lanterns', 'Owls']);
    expect(w.gold(w.lanterns)).toBe(100);
    expect(w.war.isLocked()).toBe(false);
  });

  it('writes a room won, kept, lost and not taken into the guild log as four different things', async () => {
    const kinds = (name: string) => {
      const log = w.pm.buildGuildLog(name);
      return typeof log === 'string' ? log : log.entries.filter(e => e.kind.startsWith('war_') && e.kind !== 'war_team').map(e => e.kind).sort();
    };
    w.assign('Ada', 'keep', 'Ada', 'Bo', 'Cy');
    await w.battle();
    w.assign('Dee', 'keep', 'Dee');
    await w.battle();
    expect(kinds('Dee')).toEqual(['war_failed']);
    w.assign('Ada', 'keep');
    await w.battle();
    expect(kinds('Ada')).toEqual(['war_kept', 'war_lost', 'war_won']);
    expect(kinds('Dee')).toEqual(['war_failed', 'war_won']);
  });

  it('checks every fighter again when it starts', async () => {
    w.assign('Ada', 'keep', 'Ada');
    w.change({ minMemberHours: 24 });
    await w.battle();
    expect(w.owner('keep')).toBeUndefined();
    await w.battle();
    expect(w.owner('keep')).toBe('Lanterns');
  });

  it('lets someone left on two teams fight only for the first', async () => {
    w.setReward('keep', undefined);
    w.pm.guilds.setWarTeam(w.guild(w.lanterns), 'keep', w.team('Ada'));
    expect(w.assign('Ada', 'mill', 'Ada')).toBeNull();
    w.setReward('keep', { gold: 1, to: 'bank' });
    await w.battle();
    expect([w.owner('keep'), w.owner('mill')]).toEqual(['Lanterns', undefined]);
  });

  it('changes nothing about the fighters', async () => {
    w.assign('Ada', 'keep', 'Ada');
    w.assign('Dee', 'keep', 'Dee');
    vi.setSystemTime(BATTLE);
    const before = JSON.stringify(['Ada', 'Dee'].map(name => w.session(name).toSaveData()));
    await w.war.tick();
    expect(w.war.data.lastDay).toBe('2026-06-10');
    expect(JSON.stringify(['Ada', 'Dee'].map(name => w.session(name).toSaveData()))).toBe(before);
  });

  it('is no fight with monsters: no cutscene, quest progress or kill, even for a monster called like a fighter', async () => {
    const moments: CutsceneTrigger[] = [
      ...['Ada', 'Dee'].flatMap((monsterId): CutsceneTrigger[] => [{ kind: 'meet_monster', monsterId }, { kind: 'kill_monster', monsterId }]),
      { kind: 'enter_room', roomId: 'keep' }, { kind: 'enter_map', mapId: 'overworld' }, { kind: 'quest_ready', questId: 'hunt' },
    ];
    const hunt: QuestDefinition = {
      id: 'hunt', name: 'Hunt', description: '', scope: 'party_shared', rewards: [],
      objectives: ['Ada', 'Dee'].map(monsterId => ({ kind: 'kill' as const, monsterId, count: 1 })),
    };
    w.quests[hunt.id] = hunt;
    const sessions = ['Ada', 'Dee'].map(name => w.session(name));
    for (const session of sessions) expect(session.quests.accept(hunt, { playerLevel: 99, partySize: 1 })).toBeNull();
    w.assign('Ada', 'keep', 'Ada');
    w.assign('Dee', 'keep', 'Dee');
    w.setScenes(...moments.map((trigger, i) => scene(`s${i}`, [trigger])));
    const moment = sessions.map(session => vi.spyOn(session, 'cutsceneMoment'));
    const before = JSON.stringify(sessions.map(session => session.toSaveData()));
    vi.setSystemTime(BATTLE);
    await w.war.tick();
    expect(w.owner('keep')).toBeDefined();
    expect([...w.disk.battles.values()]).toHaveLength(1);
    for (const spy of moment) expect(spy).not.toHaveBeenCalled();
    expect(JSON.stringify(sessions.map(session => session.toSaveData()))).toBe(before);
    for (const session of sessions) {
      expect(session.quests.isStatus('hunt', 'ready')).toBe(false);
      expect(Object.keys(session.toSaveData().monsterKills ?? {})).toEqual([]);
    }
  });

  describe('when something changes while it is fought', () => {
    async function during(change: () => unknown): Promise<void> {
      w.assign('Ada', 'keep', 'Ada');
      w.assign('Dee', 'keep', 'Dee', 'Eve', 'Fay');
      vi.setSystemTime(BATTLE);
      const ticking = w.war.tick();
      change();
      await ticking;
      await w.save();
    }

    it('leaves the room empty if the winning guild closed', async () => {
      await during(() => { for (const name of ['Dee', 'Eve', 'Fay']) w.pm.leaveGuild(name); });
      expect(w.owner('keep')).toBeUndefined();
      expect(w.war.data.lastDay).toBe('2026-06-10');
    });

    it('skips a room that is no longer one', async () => {
      await during(() => w.setReward('keep', undefined));
      expect(w.war.data.owners).toEqual([]);
      expect(w.gold(w.owls)).toBe(0);
    });

    it('settles nothing from before a master reset', async () => {
      await during(() => w.pm.masterReset());
      expect(w.war.data).toMatchObject({ lastDay: null, owners: [] });
      expect(w.guild(w.owls).warTeams).toBeUndefined();
    });

    it('pays only fighters who are still there', async () => {
      w.setReward('keep', { gold: 100, to: 'defenders' });
      await during(() => w.pm.leaveGuild('Eve'));
      expect(['Dee', 'Eve', 'Fay'].map(name => w.mail(name)[0]?.gold)).toEqual([50, undefined, 50]);
    });

    it('stops for a shutdown and starts over', async () => {
      w.assign('Ada', 'keep', 'Ada');
      w.assign('Dee', 'keep', 'Dee');
      vi.setSystemTime(BATTLE);
      const ticking = w.war.tick();
      await w.war.stop();
      expect(await ticking).toBe(false);
      await w.save();
      await w.boot();
      await w.battle(BATTLE + 60_000);
      expect(w.war.data.lastDay).toBe('2026-06-10');
      expect(w.owner('keep')).toBeDefined();
    });
  });
});

describe('the reward', () => {
  it('is split evenly by mail, in stacks a bag can hold, and a different fighter gets the odd one each day', async () => {
    w.setReward('keep', { gold: 101, items: [{ itemId: 'gem', quantity: 250 }], to: 'defenders' });
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    expect(w.mail('Ada').map(e => [e.gold, e.quantity])).toEqual([[101, undefined], [undefined, MAX_STACK], [undefined, MAX_STACK], [undefined, 52]]);
    w.setReward('keep', { gold: 101, to: 'defenders' });
    w.assign('Ada', 'keep', 'Ada', 'Bo');
    await w.battle();
    await w.battle();
    const last = (name: string) => w.mail(name).slice(-2).map(e => e.gold);
    expect(last('Ada').map((gold, i) => gold! + last('Bo')[i]!)).toEqual([101, 101]);
    expect(new Set(last('Ada'))).toEqual(new Set([50, 51]));
  });

  it('by mail never expires and can\'t be sent back, only taken or thrown away', async () => {
    w.setReward('keep', { gold: 7, items: [{ itemId: 'gem', quantity: 1 }], to: 'defenders' });
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    expect(w.pm.mailboxes.expired(BATTLE + 900 * DAY, 1)).toEqual([]);
    const [gold, gem] = w.mail('Ada');
    const before = w.session('Ada').getGold();
    expect(w.pm.acceptGift('Ada', gold.id)).toBeNull();
    expect(w.session('Ada').getGold()).toBe(before + 7);
    expect(w.pm.denyGift('Ada', gem.id)).toBeNull();
    expect(w.mail('Ada')).toEqual([]);
  });

  it('counts as gold made once, whether the bank has room or not', async () => {
    const [event, guildEvent] = [vi.fn(), vi.fn()];
    w.pm.setOutcomeSink({ event, guildEvent } as unknown as GameOutcomeSink);
    w.pm.guildBanks.deposit(w.guild(w.lanterns), 'Ada', { itemId: null, amount: MAX_GOLD - 30 });
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    w.pm.guildBanks.emptyAll();
    w.pm.tickGuilds(Date.now() + HOUR);
    expect(w.gold(w.lanterns)).toBe(70);
    expect(event.mock.calls.filter(([, id]) => String(id).startsWith('gold_'))).toEqual([]);
    expect(guildEvent.mock.calls).toEqual([[w.guild(w.lanterns).members.map(m => m.username), 'gold_guild_room_banks', 100]]);
  });

  it('waits outside a full bank, keeps the guild open, and goes in once there is room', async () => {
    w.pm.guildBanks.deposit(w.guild(w.lanterns), 'Ada', { itemId: null, amount: MAX_GOLD - 30 });
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    expect(w.gold(w.lanterns)).toBe(MAX_GOLD);
    expect(w.guild(w.lanterns).warRewards).toEqual([{ itemId: null, amount: 70 }]);
    w.pm.leaveGuild('Bo');
    w.pm.leaveGuild('Cy');
    w.pm.guildBanks.emptyAll();
    expect(w.pm.leaveGuild('Ada')).toBe(GUILD_BANK_NOT_EMPTY);
    w.pm.tickGuilds(Date.now() + HOUR);
    expect(w.gold(w.lanterns)).toBe(70);
    expect(w.guild(w.lanterns).warRewards).toBeUndefined();
  });

  it('that fails the content checks pays nothing, and an item that is gone is left out', async () => {
    w.setReward('keep', { gold: -5, to: 'bank' });
    w.setReward('mill', { gold: 10, items: [{ itemId: 'gone', quantity: 1 }], to: 'bank' });
    w.assign('Ada', 'keep', 'Ada');
    w.assign('Ada', 'mill', 'Bo');
    await w.battle();
    expect(w.owner('keep')).toBe('Lanterns');
    expect(w.guild(w.lanterns).bank).toMatchObject({ gold: 10, items: [] });
  });
});

describe('the clock', () => {
  it('starts with the next battle time and never settles the past', () => {
    expect(w.war.data).toMatchObject({ nextAt: BATTLE, lastDay: null });
    expect(nextBattleAt('20:00', BATTLE, null)).toBe(BATTLE + DAY);
  });

  it('settles one battle after three days down, for the last day missed, and still has the next one', async () => {
    w.assign('Ada', 'keep', 'Ada');
    await w.battle(BATTLE + 3 * DAY - 10 * HOUR);
    expect(w.war.data).toMatchObject({ lastDay: '2026-06-12', nextAt: BATTLE + 3 * DAY });
    expect(w.gold(w.lanterns)).toBe(100);
    await w.battle();
    expect(w.war.data.lastDay).toBe('2026-06-13');
    expect(w.gold(w.lanterns)).toBe(200);
  });

  it('settles a day once, even if its time is moved later', async () => {
    w.assign('Ada', 'keep', 'Ada');
    w.change({ battleTime: '22:00' });
    await w.battle();
    expect(w.war.data).toMatchObject({ lastDay: '2026-06-10', nextAt: BATTLE + DAY + 2 * HOUR });
    expect(await w.war.tick()).toBe(false);
    expect(w.gold(w.lanterns)).toBe(100);
  });

  it('stands still in a world with no guild rooms', async () => {
    w.setReward('keep', undefined);
    w.setReward('mill', undefined);
    await w.war.tick();
    expect(w.war.data.nextAt).toBeNull();
    expect(w.pm.buildWholeState('Ada')).not.toHaveProperty('guildWarRooms');
    expect(w.pm.setGuildWarReady('Ada', true)).toContain('no guild rooms');
  });

  it('warns a holder without a team once, before teams lock', async () => {
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    w.assign('Ada', 'keep');
    vi.setSystemTime(BATTLE + DAY - HOUR);
    await w.war.tick();
    await w.war.tick();
    await w.war.tick();
    expect(messages('Bo').filter(text => text.includes('no team'))).toEqual(['One of your guild rooms has no team. Teams lock in 30 min.']);
    expect(messages('Dee').filter(text => text.includes('no team'))).toEqual([]);
  });
});

describe('a crash', () => {
  const PAID = { gold: 100, items: [{ itemId: 'gem', quantity: 3 }] };

  it.each(['bank', 'defenders'] as const)('at any write pays a reward to the %s exactly once', async (to) => {
    w.setReward('keep', { ...PAID, to });
    w.assign('Ada', 'keep', 'Ada');
    await w.save();
    const files = structuredClone({ guilds: w.disk.guilds, players: w.disk.players, mailboxes: w.disk.mailboxes, war: w.disk.war });
    const paid = () => ({
      gold: w.gold(w.lanterns) + w.mail('Ada').reduce((sum, e) => sum + (e.gold ?? 0), 0),
      gems: w.pm.guildBanks.held(w.guild(w.lanterns), 'gem') + w.mail('Ada').reduce((sum, e) => sum + (e.quantity ?? 0), 0),
    });
    for (let cut = 1; cut < 20; cut++) {
      Object.assign(w.disk, structuredClone(files), { journal: undefined, writes: [] });
      vi.setSystemTime(NOON);
      await w.boot();
      vi.setSystemTime(BATTLE);
      await w.war.tick();
      w.disk.writes = [];
      w.disk.failAt = (_name, count) => count >= cut;
      await w.save().catch(() => {});
      w.disk.failAt = () => false;
      await w.boot();
      await w.battle(BATTLE + 60_000);
      expect(paid(), `cut at write ${cut}`).toEqual({ gold: 100, gems: 3 });
      expect(w.owner('keep')).toBe('Lanterns');
    }
  });

  it('writes no part of a settled day while the journal can\'t be written, and tells nobody', async () => {
    w.setReward('keep', { ...PAID, to: 'defenders' });
    w.assign('Ada', 'keep', 'Ada');
    await w.save();
    vi.setSystemTime(BATTLE);
    await w.war.tick();
    expect(w.pm.acceptGift('Ada', w.mail('Ada')[0].id)).toBeNull();
    w.disk.writes = [];
    w.disk.failAt = name => name === 'journal';
    await expect(w.save()).rejects.toThrow('journal');
    expect(w.disk.writes.filter(name => !name.startsWith('player'))).toEqual(['journal']);
    expect(w.disk.writes).toContain('player Dee');
    expect(w.disk.writes).not.toContain('player Ada');
    expect(messages('Ada').filter(text => text.includes('guild rooms'))).toEqual([]);

    w.disk.failAt = () => false;
    await w.save();
    expect(w.disk.war).toMatchObject({ lastDay: '2026-06-10' });
    expect(messages('Ada').filter(text => text.includes('guild rooms'))).toEqual(['The battles for guild rooms are over: won 1.']);
    await w.save();
    expect(messages('Ada').filter(text => text.includes('guild rooms'))).toHaveLength(1);
  });

  it.each(['Ada', 'Dee'])('or a journal that can\'t be written doesn\'t keep %s in the game when they are suspended, or lose their save', async (name) => {
    w.setReward('keep', { gold: 100, to: 'defenders' });
    w.assign('Ada', 'keep', 'Ada');
    await w.save();
    vi.setSystemTime(BATTLE);
    await w.war.tick();
    expect(w.pm.acceptGift('Ada', w.mail('Ada')[0].id)).toBeNull();
    w.session(name).grantGold(5, 'gold_gifts');
    const gold = w.session(name).getGold();
    w.disk.failAt = write => write === 'journal';
    await w.pm.banPlayer(name);
    expect(w.pm.getSessionByUsername(name)).toBeUndefined();
    expect((await w.pm.readSaveData(name))!.data.character!.gold).toBe(gold);

    w.disk.failAt = () => false;
    await w.save();
    expect(w.disk.players.get(name)!.character!.gold).toBe(gold);
    w.disk.players.get(name)!.character!.gold = 1;
    await w.save();
    expect(w.disk.players.get(name)!.character!.gold).toBe(1);
  });

  it('while a suspended player\'s save is still waiting gives them that save back when they return', async () => {
    w.session('Dee').grantGold(5, 'gold_gifts');
    const gold = w.session('Dee').getGold();
    w.disk.failAt = () => true;
    await w.pm.banPlayer('Dee');
    w.disk.failAt = () => false;
    await w.pm.login(fakeWs() as WebSocket, 'Dee');
    expect(w.session('Dee').getGold()).toBe(gold);
    await w.save();
    expect(w.disk.players.get('Dee')!.character!.gold).toBe(gold);
  });

  it('after a failed save never loses a share that was taken before it', async () => {
    w.setReward('keep', { gold: 100, to: 'defenders' });
    w.assign('Ada', 'keep', 'Ada');
    await w.save();
    const before = w.session('Ada').getGold();
    vi.setSystemTime(BATTLE);
    await w.war.tick();
    expect(w.pm.acceptGift('Ada', w.mail('Ada')[0].id)).toBeNull();
    w.disk.failAt = name => name === 'journal';
    await w.save().catch(() => {});
    w.disk.failAt = name => name !== 'journal';
    await w.save().catch(() => {});
    w.disk.failAt = () => false;
    await w.boot();
    expect(w.session('Ada').getGold() + w.mail('Ada').reduce((sum, e) => sum + (e.gold ?? 0), 0)).toBe(before + 100);
  });

  it('is covered by a save that was already waiting when the day was settled', async () => {
    w.assign('Ada', 'keep', 'Ada');
    vi.setSystemTime(BATTLE);
    const first = w.save();
    const waiting = w.save();
    await w.war.tick();
    await Promise.all([first, waiting]);
    await w.save();
    const journal = w.disk.writes.indexOf('journal');
    expect(journal).toBeGreaterThanOrEqual(0);
    expect(w.disk.writes.lastIndexOf('war')).toBeGreaterThan(journal);
  });

  it('keeps the journal when the mailbox file fails, and announces the day it holds', async () => {
    w.setReward('keep', { ...PAID, to: 'defenders' });
    w.assign('Ada', 'keep', 'Ada');
    vi.setSystemTime(BATTLE);
    await w.war.tick();
    w.disk.failAt = name => name === 'mailboxes';
    await w.save().catch(() => {});
    expect(w.disk.journal?.guildWar).toMatchObject({ lastDay: '2026-06-10' });
    w.disk.failAt = () => false;
    await w.boot();
    expect(w.mail('Ada')).toHaveLength(2);
    expect(w.war.data.lastDay).toBe('2026-06-10');
  });
});

describe('what players see', () => {
  const view = (name: string) => {
    const message = w.pm.buildGuildWar(name, { answering: true });
    if (typeof message === 'string') throw new Error(message);
    return message;
  };
  const history = (name: string, roomId?: string) => {
    const message = w.pm.buildGuildWarHistory(name, roomId);
    if (typeof message === 'string') throw new Error(message);
    return message;
  };

  it('is only the rooms they have found', async () => {
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    expect(view('Gil').rooms).toEqual([]);
    expect(w.pm.buildWholeState('Gil')!.guildWarRooms).toEqual([]);
    expect(w.pm.buildWholeState('Dee')!.guildWarRooms).toEqual([{ roomId: 'keep', owner: { guildId: w.lanterns, name: 'Lanterns' } }, { roomId: 'mill' }]);
    expect(w.pm.buildGuildWarHistory('Gil', 'keep')).toBe(NOT_A_GUILD_ROOM);
    expect(history('Dee', 'keep').entries).toMatchObject([{ room: { name: 'The keep' }, to: { name: 'Lanterns' } }]);
  });

  it('leaves the name of an unfound room out of the history, the log and notices', async () => {
    w.session('Bo')['unlockSystem']['unlockedKeys'].delete('keep');
    const notify = vi.spyOn(w.pm.notify, 'notify');
    w.assign('Ada', 'keep', 'Ada');
    w.assign('Dee', 'keep', 'Dee');
    await w.battle();
    const told = notify.mock.calls.filter(([who]) => who === 'Bo').map(([, , notice]) => notice);
    expect(told).toHaveLength(1);
    const seen = JSON.stringify([history('Bo'), w.pm.buildGuildLog('Bo'), told, messages('Bo'), view('Bo'), w.pm.buildWholeState('Bo')!.guildWarRooms]);
    expect(seen).not.toContain('keep');
    expect(JSON.stringify(w.pm.buildGuildLog('Ada'))).toContain('The keep');
  });

  it('shows another guild\'s team, and that there is one, only once teams lock', async () => {
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    w.assign('Dee', 'keep', 'Dee');
    const [before] = view('Bo').rooms;
    expect(before).toMatchObject({ team: [{ username: 'Ada', position: 0 }], days: 1 });
    expect(JSON.stringify([view('Bo'), w.pm.buildWholeState('Bo')!.guildWarRooms])).not.toMatch(/Dee|Owls|contested|attackers/);

    vi.setSystemTime(BATTLE + DAY - 30 * 60_000);
    await w.war.tick();
    expect(view('Eve').rooms[0]).toMatchObject({ defenders: { fighters: [{ username: 'Ada', level: 1 }] }, attackers: [{ guild: { name: 'Owls' }, fighters: [{ username: 'Dee' }] }] });
    expect(w.pm.buildWholeState('Bo')!.guildWarRooms![0].contested).toBe(true);
  });

  it('works out each line-up once for many readers while teams are locked, and again when one changes', async () => {
    w.assign('Ada', 'keep', 'Ada');
    w.assign('Dee', 'keep', 'Dee', 'Eve');
    vi.setSystemTime(BATTLE - 10 * 60_000);
    await w.war.tick();
    vi.setSystemTime(BATTLE - 9 * 60_000);
    const lineup = vi.spyOn(w.war, 'lineup');
    const contested = () => w.pm.buildWholeState('Bo')!.guildWarRooms!.find(r => r.roomId === 'keep')!.contested;
    for (let i = 0; i < 50; i++) expect(contested()).toBe(true);
    for (const name of ['Bo', 'Eve']) expect(view(name).rooms[0].attackers).toHaveLength(2);
    expect(lineup).toHaveBeenCalledTimes(2);
    w.pm.setGuildWarReady('Eve', false);
    expect(view('Bo').rooms[0].attackers![1].fighters).toMatchObject([{ username: 'Dee' }]);
    expect(lineup).toHaveBeenCalledTimes(4);
    w.assign('Ada', 'keep');
    w.assign('Dee', 'keep');
    expect(contested()).toBeUndefined();
  });

  it('shows guilds under today\'s tag, so one that staff removed is gone from the past too', async () => {
    const guild = w.guild(w.lanterns);
    guild.info = { ...guild.info, tag: 'BAD' };
    w.assign('Ada', 'keep', 'Ada');
    await w.battle();
    w.assign('Ada', 'keep', 'Ada');
    w.assign('Dee', 'keep', 'Dee', 'Eve', 'Fay');
    await w.battle();
    const seen = async () => JSON.stringify([history('Dee'), history('Dee', 'keep'), await w.pm.readGuildWarBattle('Dee', w.war.data.history.at(-1)!.matches[0].battleId!)]);
    expect(await seen()).toContain('BAD');
    const { tag: _tag, ...info } = guild.info;
    guild.info = info;
    expect(await seen()).not.toContain('BAD');
    expect(await seen()).toContain('Lanterns');
    guild.info = { ...info, tag: 'BAD' };
    w.pm.guildBanks.emptyAll();
    for (const name of ['Cy', 'Bo', 'Ada']) w.pm.leaveGuild(name);
    expect(w.guild(w.lanterns)).toBeUndefined();
    expect(await seen()).not.toContain('BAD');
  });

  it('never holds the seed of the next battle', () => {
    const { seed } = w.war.data;
    expect(seed).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify([view('Ada'), history('Ada'), w.pm.buildWholeState('Ada')])).not.toContain(seed);
  });

  it('changes its marker for the lock, the owners and the guild\'s own teams, and not for another guild\'s', async () => {
    const rev = () => w.pm.getSocialState('Bo').guildWarRev;
    const first = rev();
    w.assign('Dee', 'keep', 'Dee');
    expect(rev()).toBe(first);
    w.assign('Ada', 'keep', 'Ada');
    const second = rev();
    expect(second).not.toBe(first);
    await w.battle();
    expect(rev()).not.toBe(second);
  });

  it('changes its marker when another guild loses a fighter after the lock', () => {
    w.assign('Dee', 'keep', 'Dee', 'Eve');
    vi.setSystemTime(BATTLE - 5 * 60_000);
    const before = w.pm.getSocialState('Bo').guildWarRev;
    w.assign('Dee', 'keep', 'Dee');
    expect(w.pm.getSocialState('Bo').guildWarRev).not.toBe(before);
  });

  it('tells those who pick teams why a ready member can\'t fight', () => {
    w.session('Bo')['unlockSystem']['unlockedKeys'].delete('keep');
    expect(view('Ada').rooms[0].cannotFight).toEqual([{ username: 'Bo', reason: 'Bo hasn\'t found that room.' }]);
    expect(view('Cy').rooms[0].cannotFight).toBeUndefined();
  });

  it('drops battle logs after two weeks and keeps the result', async () => {
    w.assign('Ada', 'keep', 'Ada');
    w.assign('Dee', 'keep', 'Dee');
    await w.battle();
    expect(w.disk.battles.size).toBe(1);
    w.assign('Ada', 'keep');
    w.assign('Dee', 'keep');
    vi.setSystemTime(BATTLE + 14 * DAY);
    await w.war.tick();
    expect(w.disk.battles.size).toBe(1);
    vi.setSystemTime(BATTLE + 15 * DAY);
    await w.war.tick();
    await w.war.tick();
    expect(w.disk.battles.size).toBe(0);
    expect(w.war.data.history[0].matches).toHaveLength(1);
  });
});

it('fights with the same character whether or not an elixir is running', () => {
  const session = w.session('Ada');
  const plain = session.getDuelInfo(4);
  Object.assign(w.items, { brew: { id: 'brew', name: 'Brew', rarity: 'common', elixir: { minutes: 60, bonuses: { flatHp: 500, percentDamage: 50 } } } });
  w.contentChanged();
  session['activeElixir'] = { itemId: 'brew', expiresAtMs: Date.now() + HOUR };
  expect(session.getCombatInfo(4).maxHp).toBeGreaterThan(plain.maxHp);
  expect(session.getDuelInfo(4)).toEqual(plain);
});
