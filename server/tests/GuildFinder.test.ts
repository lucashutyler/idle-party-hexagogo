import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GUILD_LIST_QUERY, GUILD_LEADERBOARD_ROWS, GUILD_LIST_PAGE_SIZE, MAX_GUILD_MEMBERS, guildWeekStart } from '@idle-party-rpg/shared';
import type { GuildInfo, GuildListQuery } from '@idle-party-rpg/shared';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonGuildScoreStore } from '../src/game/social/GuildScoreStore.js';
import { GuildScores } from '../src/game/social/GuildScores.js';
import type { GuildData } from '../src/game/social/GuildStore.js';
import { findGuilds } from '../src/game/social/guildFinder.js';
import type { GuildMemberFacts } from '../src/game/social/guildFinder.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;

function guild(id: string, size: number, info: Partial<GuildInfo> = {}): GuildData {
  return {
    info: { id, name: id, leaderUsername: `${id}_0`, createdAt: 1, ...info },
    members: Array.from({ length: size }, (_, i) => ({ username: `${id}_${i}`, joinedAt: 1, role: i === 0 ? 'leader' as const : 'member' as const })),
  };
}

describe('findGuilds', () => {
  const facts = (known: Record<string, Partial<GuildMemberFacts>>) => (name: string): GuildMemberFacts => ({ online: false, level: undefined, lastActiveAt: 0, ...known[name] });
  const find = (guilds: GuildData[], query: Partial<GuildListQuery> = {}, known = {}) => findGuilds(guilds, facts(known), { ...DEFAULT_GUILD_LIST_QUERY, ...query }, NOW);
  const ids = (result: ReturnType<typeof findGuilds>) => result.guilds.map(g => g.id);

  it('leaves out unlisted guilds, and lists one from an old file', () => {
    expect(ids(find([guild('old', 1), guild('shy', 3, { listed: false })]))).toEqual(['old']);
  });

  it('counts who is on, who was on this week, and the average level of known members', () => {
    const known = { a_0: { online: true, level: 10 }, a_1: { lastActiveAt: NOW - 6 * DAY, level: 21 }, a_2: { lastActiveAt: NOW - 8 * DAY } };
    expect(find([guild('a', 4)], {}, known).guilds).toEqual([{ id: 'a', name: 'a', leaderUsername: 'a_0', members: 4, online: 1, activeThisWeek: 2, averageLevel: 16 }]);
  });

  it('never sends the description or message', () => {
    expect(JSON.stringify(find([guild('a', 1, { description: 'secret', motd: 'secret' })]))).not.toContain('secret');
  });

  it('filters by name or tag, size, activity and focus', () => {
    const guilds = [guild('Lanterns', 5, { tag: 'LAN', focus: 'dungeons' }), guild('Ravens', 11, { tag: 'CAW' }), guild('Moths', 26)];
    const known = { Ravens_0: { online: true }, Moths_3: { lastActiveAt: NOW - DAY } };
    expect(ids(find(guilds, { search: 'lant' }))).toEqual(['Lanterns']);
    expect(ids(find(guilds, { search: 'caw' }))).toEqual(['Ravens']);
    expect(ids(find(guilds, { size: 'small' }))).toEqual(['Lanterns']);
    expect(ids(find(guilds, { size: 'medium' }))).toEqual(['Ravens']);
    expect(ids(find(guilds, { size: 'large' }))).toEqual(['Moths']);
    expect(ids(find(guilds, { activity: 'online' }, known))).toEqual(['Ravens']);
    expect(ids(find(guilds, { activity: 'week' }, known)).sort()).toEqual(['Moths', 'Ravens']);
    expect(ids(find(guilds, { focus: 'dungeons' }))).toEqual(['Lanterns']);
  });

  it('puts full guilds last and the most active first', () => {
    const known = { full_0: { online: true }, full_1: { online: true }, busy_0: { online: true } };
    expect(ids(find([guild('full', MAX_GUILD_MEMBERS), guild('quiet', 9), guild('busy', 2)], {}, known))).toEqual(['busy', 'quiet', 'full']);
  });

  it('sends one page at a time', () => {
    const many = Array.from({ length: GUILD_LIST_PAGE_SIZE + 3 }, (_, i) => guild(`g${i}`, 1));
    expect(find(many)).toMatchObject({ total: many.length });
    expect(find(many).guilds).toHaveLength(GUILD_LIST_PAGE_SIZE);
    expect(find(many, { page: 1 }).guilds).toHaveLength(3);
    expect(find(many, { page: 9 }).guilds).toEqual([]);
  });
});

describe('GuildScores', () => {
  const setup = () => {
    const infos = new Map<string, GuildInfo>(['a', 'b', 'c'].map(id => [id, { id, name: id.toUpperCase(), leaderUsername: 'x', createdAt: 1 }]));
    const clock = { now: guildWeekStart(NOW) + DAY };
    return { infos, clock, scores: new GuildScores(id => infos.get(id), () => clock.now) };
  };

  it('ranks each order on its own, with ties sharing a rank', () => {
    const { scores } = setup();
    scores.addXp('a', 10);
    scores.addXp('b', 10);
    scores.addXp('c', 3);
    scores.addXp('c', -5);
    scores.addClear('c');
    const { current, last } = scores.tables(null);
    expect(last).toBeNull();
    expect(current.rows.map(r => [r.guildId, r.xp, r.xpRank, r.clears, r.clearsRank])).toEqual([['a', 10, 1, 0, null], ['b', 10, 1, 0, null], ['c', 3, 3, 1, 1]]);
  });

  it('starts again each week, keeping the last one\'s names after a guild closes', () => {
    const { scores, infos, clock } = setup();
    scores.addXp('a', 5);
    scores.addXp('b', 9);
    infos.delete('b');
    clock.now += 7 * DAY;
    scores.addXp('a', 1);
    infos.delete('a');
    const { current, last } = scores.tables(null);
    expect(current.rows).toEqual([]);
    expect(last!.rows).toMatchObject([{ guildId: 'a', name: 'A', xp: 5, xpRank: 1 }]);
  });

  it('keeps the week when the clock goes back', () => {
    const { scores, clock } = setup();
    scores.addXp('a', 5);
    clock.now -= 14 * DAY;
    expect(scores.rollOver()).toBe(false);
    expect(scores.tables(null).current.rows).toHaveLength(1);
  });

  it('closes a week that ended while the server was off, and comes back from a save', () => {
    const { scores, clock, infos } = setup();
    scores.addXp('a', 5);
    const saved = JSON.parse(JSON.stringify(scores.snapshot()));
    clock.now += 7 * DAY;
    const later = new GuildScores(id => infos.get(id), () => clock.now);
    later.restore(saved);
    expect(later.rollOver()).toBe(true);
    expect(later.tables(null)).toMatchObject({ current: { rows: [] }, last: { rows: [{ guildId: 'a', xp: 5 }] } });
  });

  it('sends the top guilds, and the player\'s own wherever it is', () => {
    const scores = new GuildScores(id => ({ id, name: id, leaderUsername: 'x', createdAt: 1 }), () => NOW);
    for (let i = 0; i < GUILD_LEADERBOARD_ROWS + 5; i++) scores.addXp(`g${i}`, 1000 - i);
    const own = `g${GUILD_LEADERBOARD_ROWS + 4}`;
    expect(scores.tables(null).current.rows).toHaveLength(GUILD_LEADERBOARD_ROWS);
    expect(scores.tables(own).current.rows.at(-1)).toMatchObject({ guildId: own, xpRank: GUILD_LEADERBOARD_ROWS + 5 });
  });
});

describe('JsonGuildScoreStore', () => {
  it('saves and loads, drops unreadable rows, and moves a damaged file aside', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'guild-scores-'));
    try {
      const file = join(dir, 'scores.json');
      const store = new JsonGuildScoreStore(file);
      expect(await store.load()).toBeUndefined();
      const saved = { weekStart: 5, scores: [{ guildId: 'a', xp: 1, clears: 2 }], last: { weekStart: 1, scores: [{ guildId: 'b', name: 'B', xp: 3, clears: 0 }] } };
      await store.save(saved);
      expect(await store.load()).toEqual(saved);
      await writeFile(file, JSON.stringify({ weekStart: 5, scores: [{ guildId: 'a' }, 'x'], last: 3 }));
      expect(await store.load()).toEqual({ weekStart: 5, scores: [] });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await writeFile(file, '{');
      expect(await store.load()).toBeUndefined();
      const [aside] = await readdir(dir);
      expect(aside).toContain('unreadable');
      expect(await readFile(join(dir, aside), 'utf8')).toBe('{');
    } finally {
      vi.restoreAllMocks();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
