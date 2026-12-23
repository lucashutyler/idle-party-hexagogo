import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GUILD_LIST_QUERY, GUILD_BANK_SLOTS, KILL_BEAT_MS, MAX_GUILD_EVENTS, MIN_GUILD_LEVEL, combatRealStepMs } from '@idle-party-rpg/shared';
import type { GameRules, GuildLevelRules, MonsterTier, ServerGuildProgressMessage } from '@idle-party-rpg/shared';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import { ANOTHER_GUILD, NO_GUILD_LEVELS, PERK_COST_CHANGED } from '../src/game/social/GuildLevels.js';
import { GUILD_LEADER_ONLY, NOT_IN_A_GUILD } from '../src/game/social/GuildSystem.js';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { MONSTERS, forecastWorld, joinAlice } from './forecastFixture.js';
import { GUILD_LEVELS, perk } from './guildLevelsFixture.js';
import { WarWorld } from './guildWarFixture.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

const NAMES = ['Testy', 'Mira', 'Oskar', 'Quill', 'Rook'];
const DAY = 24 * 60 * 60_000;

let pm: PlayerManager;
let guildId: string;
let rules: GameRules;
const guild = (id = guildId) => pm.guilds.getGuild(id)!;
const kill = (members: string[], count = 1, tier: MonsterTier = 'trash') => pm['creditKills'](members, Array(count).fill(tier));
const clear = (...members: string[]) => pm['creditDungeonClear'](members, 'cave');
const social = (name: string) => pm.getSocialState(name);
const progress = (name = 'Testy', id = guildId) => pm.buildGuildProgress(name, id, { answering: true }) as ServerGuildProgressMessage;
const change = (parts: Partial<GuildLevelRules>) => { rules = { guildLevels: { ...GUILD_LEVELS, ...parts } }; };
const reach = (xp: number) => { guild().level = { xp }; };

function found(leader: string, name: string): string {
  const made = pm.guilds.createGuild(leader, name, MIN_GUILD_LEVEL);
  if (typeof made === 'string') throw new Error(made);
  pm.getSessionByUsername(leader)!.setGuildId(made.id);
  return made.id;
}

function join(name: string): void {
  pm.inviteToGuild('Testy', name);
  expect(pm.acceptGuildInvite(name, guildId)).toBeNull();
}

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 5, 10, 12), toFake: ['Date'] });
  rules = { guildLevels: GUILD_LEVELS };
  pm = itemRulesManager(Object.assign(itemRulesContent(), { getGameRules: () => rules }), NAMES);
  for (const name of NAMES) await enterAsKnight(pm, name);
  guildId = found('Testy', 'Lanterns');
  join('Mira');
  join('Oskar');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('earning', () => {
  it('credits each member in the fight, and each guild its own', () => {
    const other = found('Quill', 'Ravens');
    kill(['Testy', 'Mira', 'Quill', 'Rook'], 3);
    expect(guild().level!.xp).toBe(6);
    expect(guild(other).level!.xp).toBe(3);
    kill(['Mira'], 1, 'boss');
    kill(['Mira'], 5, 'elite');
    clear('Mira', 'Testy');
    expect(guild().level!.xp).toBe(6 + 20 + 100);
  });

  it('stops at the day\'s cap for each member, and starts again the next day', () => {
    kill(['Mira'], 150);
    clear('Mira', 'Testy');
    clear('Mira');
    expect(guild().level!.xp).toBe(200 + 50);
    expect(progress('Mira')).toMatchObject({ earnedToday: 200, memberDailyCap: 200 });
    expect(progress('Oskar').earnedToday).toBe(0);
    vi.setSystemTime(Date.now() + DAY);
    expect(progress('Mira').earnedToday).toBe(0);
    kill(['Mira']);
    expect(guild().level).toMatchObject({ xp: 251, today: { members: [{ username: 'Mira', xp: 1 }] } });
  });

  it('gives no second share for leaving and coming back, and takes nothing away', () => {
    kill(['Mira'], 200);
    pm.leaveGuild('Mira');
    expect(guild().level!.xp).toBe(200);
    join('Mira');
    kill(['Mira'], 5);
    expect(guild().level!.xp).toBe(200);
  });

  it('follows a rename, so a new name is no second share', () => {
    kill(['Mira'], 200);
    pm.guilds.rename('Mira', 'Zelda');
    expect(guild().level!.today!.members).toEqual([{ username: 'Zelda', xp: 200 }]);
  });

  it.each<[string, () => void]>([
    ['no rules', () => { rules = {}; }],
    ['rules turned off', () => { rules = { guildLevels: null }; }],
    ['rules that don\'t work', () => { change({ levels: [] }); }],
  ])('counts, shows and changes nothing with %s', (_what, turnOff) => {
    turnOff();
    kill(['Testy', 'Mira'], 500, 'boss');
    clear('Testy');
    guild().perks = ['bank'];
    expect(guild().level).toBeUndefined();
    expect(guild().log!.some(entry => entry.kind === 'level')).toBe(false);
    expect(social('Mira').guildLevel).toBeUndefined();
    expect(JSON.stringify(pm.buildGuildList('Quill', DEFAULT_GUILD_LIST_QUERY))).not.toContain('guildLevel');
    expect(pm.buildGuildProgress('Mira', guildId)).toBe(NO_GUILD_LEVELS);
    expect(pm.buyGuildPerk('Testy', guildId, 'bank', 1)).toEqual({ refusal: NO_GUILD_LEVELS, progress: null });
    expect(pm.buildGuildBank('Mira', guildId)).toMatchObject({ slots: GUILD_BANK_SLOTS });
  });

  it('keeps what was earned while the rules are off', () => {
    kill(['Mira'], 120);
    rules = {};
    kill(['Mira'], 50);
    rules = { guildLevels: GUILD_LEVELS };
    expect(progress()).toMatchObject({ level: 2, xp: 120 });
  });
});

describe('a new level', () => {
  const inbox = (name: string) => pm.notifications.getInbox(name).filter(entry => entry.eventKey === 'guild_level');

  it('is told once to every member, naming the highest of several', () => {
    change({ memberDailyCap: 5_000 });
    kill(['Mira'], 99);
    expect(social('Oskar').guildLevel).toBe(1);
    expect(inbox('Oskar')).toEqual([]);
    kill(['Mira'], 250);
    kill(['Mira']);
    for (const name of ['Testy', 'Mira', 'Oskar']) {
      expect(inbox(name)).toMatchObject([{ body: `Lanterns is now level 3.${name === 'Testy' ? ' You have 2 points to spend on perks.' : ''}` }]);
      expect(pm.getSessionByUsername(name)!.getChatHistory().filter(m => m.text.includes('reached level'))).toMatchObject([{ channelType: 'guild', senderUsername: 'Server' }]);
      expect(social(name).guildLevel).toBe(3);
    }
    expect(inbox('Quill')).toEqual([]);
    expect(guild().log!.filter(e => e.kind === 'level')).toMatchObject([{ actor: 'Lanterns', detail: '3' }]);
    expect(pm.buildGuildList('Quill', DEFAULT_GUILD_LIST_QUERY)).toMatchObject({ guilds: [{ guildLevel: 3 }] });
    expect(social('Quill').guildLevel).toBeUndefined();
  });

  it.each<[string, Partial<GuildLevelRules>, string[], string]>([
    ['one point', {}, [], ' You have 1 point to spend on perks.'],
    ['every perk bought', { levels: [{ xp: 100, points: 5 }], perks: [perk('bank')] }, ['bank'], ''],
    ['nothing in reach', { perks: [perk('vault', { cost: 3 })] }, [], ''],
    ['no points, though a perk is free', { levels: [{ xp: 100, points: 0 }], perks: [perk('gift', { cost: 0 })] }, [], ''],
  ])('tells the leader about points only when they can be spent: %s', (_what, parts, owned, added) => {
    change(parts);
    guild().perks = owned;
    kill(['Mira'], 100);
    expect(inbox('Testy')).toMatchObject([{ body: `Lanterns is now level 2.${added}` }]);
    expect(inbox('Mira')).toMatchObject([{ body: 'Lanterns is now level 2.' }]);
  });

  it('follows a changed curve without news', () => {
    reach(120);
    change({ levels: [{ xp: 10 }, { xp: 20 }, { xp: 500 }] });
    kill(['Mira']);
    expect(social('Mira').guildLevel).toBe(3);
    expect(inbox('Mira')).toEqual([]);
  });

  it('shows how far the next one is, and that there is none', () => {
    expect(progress()).toMatchObject({ level: 1, xp: 0, from: 0, next: 100 });
    reach(350);
    expect(progress()).toMatchObject({ level: 3, xp: 350, from: 300, next: 1_000 });
    reach(5_000);
    expect(progress()).toMatchObject({ level: 4, from: 1_000, next: null });
  });
});

describe('perks', () => {
  const buy = (perkId: string, who = 'Testy', cost = 1) => pm.buyGuildPerk(who, guildId, perkId, cost).refusal;
  const view = (id: string) => progress().perks.find(p => p.id === id)!;

  it('are bought once, by the leader, when level, points and earlier perks allow', () => {
    expect(buy('bank')).toBe('You can\'t buy that perk yet. Needs guild level 2. Needs 1 point.');
    reach(300);
    expect(view('dates').needs).toEqual(['Needs Perk bank']);
    expect(buy('dates')).toContain('Needs Perk bank');
    expect(buy('bank', 'Mira')).toBe(GUILD_LEADER_ONLY);
    expect(buy('bank', 'Quill')).toBe(NOT_IN_A_GUILD);
    expect(pm.buyGuildPerk('Testy', 'elsewhere', 'bank', 1)).toEqual({ refusal: ANOTHER_GUILD, progress: null });
    expect(buy('nothing')).toBe('That perk is gone.');
    expect(guild().perks).toBeUndefined();
    expect(progress().points).toBe(2);

    expect(buy('bank')).toBeNull();
    expect(buy('bank')).toBe('Your guild already has that perk.');
    expect(guild().perks).toEqual(['bank']);
    expect(progress().points).toBe(1);
    expect(view('bank')).toMatchObject({ owned: true });
    expect(view('bank')).not.toHaveProperty('needs');
    expect(view('dates')).not.toHaveProperty('needs');
    expect(guild().log!.at(-1)).toMatchObject({ kind: 'perk', actor: 'Testy', detail: 'Perk bank' });
  });

  it('are never bought at a cost the leader did not agree to', () => {
    reach(5_000);
    change({ perks: [perk('bank', { cost: 4 })] });
    expect(pm.buyGuildPerk('Testy', guildId, 'bank', 1)).toMatchObject({ refusal: PERK_COST_CHANGED, progress: { points: 4, perks: [{ id: 'bank', cost: 4 }] } });
    expect(guild().perks).toBeUndefined();
    expect(buy('bank', 'Testy', 4)).toBeNull();
    expect(progress().points).toBe(0);
  });

  it('answer a refusal within the limit of a request, and a purchase always', () => {
    const answers = Array.from({ length: 80 }, () => pm.buyGuildPerk('Mira', guildId, 'bank', 1));
    expect(answers.every(({ refusal }) => refusal === GUILD_LEADER_ONLY)).toBe(true);
    expect(answers.filter(({ progress }) => progress)).toHaveLength(5);
    for (let i = 0; i < 6; i++) pm.buyGuildPerk('Testy', guildId, 'bank', 1);
    reach(100);
    expect(pm.buyGuildPerk('Testy', guildId, 'bank', 1)).toMatchObject({ refusal: null, progress: { perks: [{ id: 'bank', owned: true }, {}, {}] } });
  });

  it('stay bought when they are gone or dearer, and work again when they are back', () => {
    reach(300);
    buy('bank');
    const slots = () => pm.guilds.limitsOf(guild()).bankSlots;
    expect(slots()).toBe(GUILD_BANK_SLOTS + 10);
    change({ perks: [] });
    expect(slots()).toBe(GUILD_BANK_SLOTS);
    expect(progress()).toMatchObject({ points: 2, perks: [] });
    change({ perks: [perk('bank', { cost: 9 }), perk('other')] });
    expect(slots()).toBe(GUILD_BANK_SLOTS + 10);
    expect(progress().points).toBe(0);
    expect(buy('other')).toContain('Needs 1 point');
  });

  it('make room in the bank, and leave things in it when the room goes', () => {
    const fill = (kinds: number) => { guild().bank = { rev: 1, gold: 0, items: Array.from({ length: kinds }, (_, i) => ({ itemId: `i${i}`, quantity: 1 })), log: [] }; };
    const refusal = () => pm.guildBanks.depositRefusal(guild(), { itemId: 'new', amount: 1 });
    fill(GUILD_BANK_SLOTS);
    expect(refusal()).toBe('The guild bank is full (100 kinds of item).');
    guild().perks = ['bank'];
    expect(refusal()).toBeNull();
    expect(pm.buildGuildBank('Mira', guildId)).toMatchObject({ slots: 110 });
    fill(110);
    expect(refusal()).toBe('The guild bank is full (110 kinds of item).');
    pm.guildBanks.receive(guild(), 'Rewards', [{ itemId: 'new', amount: 2 }]);
    expect(guild().warRewards).toEqual([{ itemId: 'new', amount: 2 }]);
    rules = {};
    expect(refusal()).toContain('full (100');
    expect(guild().bank!.items).toHaveLength(110);
  });

  it('make room for more events, and a report copies them all', () => {
    guild().perks = ['dates'];
    const plan = (i: number) => pm.createGuildEvent('Testy', `Night ${i}`, Date.now() + DAY);
    for (let i = 0; i < MAX_GUILD_EVENTS + 2; i++) expect(plan(i)).toBeNull();
    expect(plan(99)).toBe('A guild can have 12 events planned. Cancel one first.');
    for (const { id } of [...guild().events!]) pm.guilds.getGuild(guildId)!.events = guild().events!.filter(e => e.id !== id);
    expect(pm.guilds.reportedText('Testy', 'Mira')!.events).toHaveLength(12);
  });
});

describe('asking for progress', () => {
  it('is for members of that guild, a few times at once', () => {
    expect(pm.buildGuildProgress('Quill', guildId)).toBe(NOT_IN_A_GUILD);
    expect(pm.buildGuildProgress('Mira', 'elsewhere')).toBe(ANOTHER_GUILD);
    for (let i = 0; i < 5; i++) expect(pm.buildGuildProgress('Mira', guildId)).toMatchObject({ type: 'guild_progress' });
    expect(typeof pm.buildGuildProgress('Mira', guildId)).toBe('string');
    expect(pm.buildGuildProgress('Mira', guildId, { answering: true })).toMatchObject({ type: 'guild_progress' });
  });

  it('has messages the server reads', () => {
    expect(clientMessageProblem({ type: 'request_guild_progress', guildId })).toBeFalsy();
    expect(clientMessageProblem({ type: 'buy_guild_perk', guildId, perkId: 'bank', cost: 1 })).toBeFalsy();
    expect(clientMessageProblem({ type: 'buy_guild_perk', guildId, perkId: 'bank' })).toBeTruthy();
  });
});

describe('in real fights', () => {
  it('a won fight pays the guilds of the members it paid', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    const w = await forecastWorld({ defaultEncounter: 'gnats' });
    Object.assign(w.content, { getMonster: (id: string) => ({ ...MONSTERS[id], hp: 40 }), getGameRules: () => ({ guildLevels: GUILD_LEVELS }) });
    w.contentState.contentEpoch++;
    await joinAlice(w, 'bob', 'Mage');
    const made = w.pm.guilds.createGuild('alice', 'Lanterns', MIN_GUILD_LEVEL);
    if (typeof made === 'string') throw new Error(made);
    w.pm.guilds.getGuild(made.id)!.members.push({ username: 'bob', joinedAt: 1, role: 'member' });
    for (const name of ['alice', 'bob']) w.pm.getSessionByUsername(name)!.setGuildId(made.id);
    const credited = vi.spyOn(w.pm.guildLevels, 'addKills');
    const win = (midFight = () => {}) => {
      const timer = w.entry().battleTimer;
      timer.restartBattle();
      for (let i = 0; i < 1000 && !timer.isLive; i++) vi.advanceTimersByTime(10);
      const combat = timer.currentCombat!;
      expect(combat.players).toHaveLength(2);
      midFight();
      for (let i = 0; i < 5000 && !combat.finished; i++) vi.advanceTimersByTime(combatRealStepMs(combat));
      expect(combat.result).toBe('victory');
      vi.advanceTimersByTime(KILL_BEAT_MS);
    };
    win();
    expect(credited).toHaveBeenLastCalledWith(expect.anything(), ['alice', 'bob'], ['trash']);
    const both = w.pm.guilds.getGuild(made.id)!.level!.xp;
    expect(both).toBeGreaterThanOrEqual(2);
    credited.mockClear();
    const sessionOf = w.pm.partyBattles['getSession'];
    win(() => { w.pm.partyBattles['getSession'] = (name: string) => (name === 'bob' ? undefined : sessionOf(name)); });
    expect(credited).toHaveBeenLastCalledWith(expect.anything(), ['alice'], ['trash']);
  });

  it('battles for guild rooms pay nothing', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const w = new WarWorld();
    Object.assign(w['content'], { getGameRules: () => ({ guildLevels: GUILD_LEVELS }) });
    await w.start();
    expect(w.assign('Ada', 'keep', 'Ada', 'Bo')).toBeNull();
    expect(w.assign('Dee', 'keep', 'Dee')).toBeNull();
    await w.battle();
    expect(w.guild(w.lanterns).log!.concat(w.guild(w.owls).log!).some(e => e.kind.startsWith('war_') && e.kind !== 'war_team')).toBe(true);
    expect([w.guild(w.lanterns).level, w.guild(w.owls).level]).toEqual([undefined, undefined]);
  });
});
