import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GUILD_EVENT_KEEP_MS, GUILD_EVENT_MAX_AHEAD_MS, GUILD_EVENT_MIN_LEAD_MS, GUILD_EVENT_REMINDER_MS, GUILD_LOG_STAFF, MAX_GUILD_EVENTS, MAX_GUILD_EVENT_TITLE, MIN_GUILD_LEVEL, getNotificationEventDefinition,
} from '@idle-party-rpg/shared';
import type { DungeonDefinition } from '@idle-party-rpg/shared';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import { GUILD_TEXT_BLOCKED, NOT_IN_A_GUILD, OUTRANKED } from '../src/game/social/GuildSystem.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

const NAMES = ['Testy', 'Mira', 'Oskar', 'Quill', 'Rook'];
const HOUR = 60 * 60_000;
const dungeon = (id: string): DungeonDefinition => ({ id, name: id, floors: [] }) as unknown as DungeonDefinition;

let pm: PlayerManager;
let guildId: string;
let dungeons: Record<string, DungeonDefinition>;
const guild = () => pm.guilds.getGuild(guildId)!;
const inbox = (name: string, key: string) => pm.notifications.getInbox(name).filter(entry => entry.eventKey === key);
const found = (leader: string, name: string): string => {
  const made = pm.guilds.createGuild(leader, name, MIN_GUILD_LEVEL);
  if (typeof made === 'string') throw new Error(made);
  pm.getSessionByUsername(leader)!.setGuildId(made.id);
  return made.id;
};
const join = (leader: string, name: string, id: string) => {
  pm.inviteToGuild(leader, name);
  expect(pm.acceptGuildInvite(name, id)).toBeNull();
};
/** The guild check runs once a minute. */
const passTime = (ms: number) => {
  vi.setSystemTime(Date.now() + ms);
  pm.tickGuilds();
};

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 5, 10, 12), toFake: ['Date'] });
  dungeons = { cave: dungeon('cave'), keep: dungeon('keep') };
  pm = itemRulesManager(Object.assign(itemRulesContent({ dungeons }), { getDungeon: (id: string) => dungeons[id] }), NAMES);
  for (const name of NAMES) await enterAsKnight(pm, name);
  guildId = found('Testy', 'Lanterns');
  join('Testy', 'Mira', guildId);
  join('Testy', 'Oskar', guildId);
});
afterEach(() => { vi.useRealTimers(); });

describe('guild events', () => {
  const plan = (who = 'Testy', title = 'Raid night', wait = 2 * HOUR, dungeonId?: string) => pm.createGuildEvent(who, title, Date.now() + wait, dungeonId);
  const events = () => pm.guildEvents.view(guild());

  it('are shown to members, soonest first, with the planner going', () => {
    expect(plan('Testy', '  Raid\nnight ', 3 * HOUR, 'cave')).toBeNull();
    expect(plan('Testy', 'Fishing', 2 * HOUR)).toBeNull();
    expect(events()).toMatchObject([
      { title: 'Fishing' },
      { title: 'Raid night', dungeonId: 'cave', createdBy: 'Testy', replies: [{ username: 'Testy', answer: 'going' }] },
    ]);
    expect(guild().log!.at(-1)).toMatchObject({ kind: 'event_planned', actor: 'Testy', detail: 'Fishing' });
  });

  it.each([
    ['no name', () => plan('Testy', ' \u202e ')],
    ['a long name', () => plan('Testy', 'x'.repeat(MAX_GUILD_EVENT_TITLE + 1))],
    ['a time too soon', () => plan('Testy', 'Raid', GUILD_EVENT_MIN_LEAD_MS - 1)],
    ['a time too far off', () => plan('Testy', 'Raid', GUILD_EVENT_MAX_AHEAD_MS + 1)],
    ['no real time', () => pm.createGuildEvent('Testy', 'Raid', NaN)],
    ['an unknown dungeon', () => plan('Testy', 'Raid', HOUR, 'nowhere')],
    ['a rank without the right', () => plan('Mira')],
    ['someone outside the guild', () => plan('Quill')],
  ])('refuse %s', (_what, act) => {
    expect(typeof act()).toBe('string');
    expect(guild().events).toBeUndefined();
  });

  it('put the name through the filter', () => {
    expect(plan('Testy', 'n1gger night')).toBe(GUILD_TEXT_BLOCKED);
  });

  it('are limited in number, and a cancelled one makes room', () => {
    for (let i = 0; i < MAX_GUILD_EVENTS; i++) expect(plan()).toBeNull();
    expect(plan()).toContain('Cancel one first');
    expect(pm.cancelGuildEvent('Testy', events()[0].id)).toBeNull();
    expect(plan()).toBeNull();
  });

  it('keep one answer a member, and drop it when they leave', () => {
    plan();
    const { id } = events()[0];
    expect(pm.answerGuildEvent('Mira', id, 'going')).toBeNull();
    expect(pm.answerGuildEvent('Mira', id, 'no')).toBeNull();
    expect(pm.answerGuildEvent('Mira', id, 'perhaps')).not.toBeNull();
    expect(pm.answerGuildEvent('Quill', id, 'going')).toBe(NOT_IN_A_GUILD);
    pm.answerGuildEvent('Oskar', id, 'maybe');
    expect(events()[0].replies.slice(1)).toEqual([{ username: 'Mira', answer: 'no' }, { username: 'Oskar', answer: 'maybe' }]);
    pm.leaveGuild('Mira');
    pm.kickGuildMember('Testy', 'Oskar');
    expect(events()[0].replies.map(r => r.username)).toEqual(['Testy']);
  });

  it('can be cancelled by their planner, or by a higher rank', () => {
    pm.setGuildRank('Testy', 'Mira', 'officer');
    pm.setGuildRank('Testy', 'Oskar', 'officer');
    plan('Mira');
    plan('Testy');
    const [mine, leaders] = [events().find(e => e.createdBy === 'Mira')!, events().find(e => e.createdBy === 'Testy')!];
    expect(pm.cancelGuildEvent('Oskar', mine.id)).toBe(OUTRANKED);
    expect(pm.cancelGuildEvent('Mira', leaders.id)).toBe(OUTRANKED);
    expect(pm.cancelGuildEvent('Testy', mine.id)).toBeNull();
    expect(pm.cancelGuildEvent('Testy', mine.id)).toBe('That event is no longer planned.');
  });

  it('remind those who might come once, and go some time after the start', () => {
    plan();
    const { id } = events()[0];
    pm.answerGuildEvent('Mira', id, 'maybe');
    pm.answerGuildEvent('Oskar', id, 'no');
    passTime(2 * HOUR - GUILD_EVENT_REMINDER_MS - 60_000);
    expect(inbox('Mira', 'guild_event_reminder')).toEqual([]);
    passTime(60_000);
    passTime(60_000);
    expect(inbox('Mira', 'guild_event_reminder')).toMatchObject([{ body: 'Raid night starts in 15 minutes.' }]);
    expect(inbox('Testy', 'guild_event_reminder')).toHaveLength(1);
    expect(inbox('Oskar', 'guild_event_reminder')).toEqual([]);
    expect(guild().events![0].reminded).toBe(true);
    passTime(GUILD_EVENT_REMINDER_MS + GUILD_EVENT_KEEP_MS);
    expect(guild().events).toBeUndefined();
  });

  it('go into a report on their planner, for a member who can see them', () => {
    plan('Testy', 'Mean words');
    const [{ id }] = events();
    expect(pm.guilds.reportedText('Testy', 'Mira')).toEqual({ id: guildId, name: 'Lanterns', events: [{ id, title: 'Mean words' }] });
    expect(pm.guilds.reportedText('Oskar', 'Mira')).toEqual({ id: guildId, name: 'Lanterns' });
    expect(pm.guilds.reportedText('Testy', 'Quill')).toEqual({ id: guildId, name: 'Lanterns' });
  });

  it('can be removed by the staff, with every trace of the name', () => {
    plan('Testy', 'Mean words');
    plan('Testy', 'Fishing', 3 * HOUR);
    const { id } = events()[0];
    pm.answerGuildEvent('Mira', id, 'going');
    passTime(2 * HOUR - GUILD_EVENT_REMINDER_MS);
    expect(inbox('Mira', 'guild_event_reminder')).toHaveLength(1);
    expect(pm.removeGuildEvent(guild(), id)).toBe(true);
    expect(events().map(e => e.title)).toEqual(['Fishing']);
    expect(JSON.stringify(guild())).not.toContain('Mean words');
    expect(JSON.stringify(guild())).toContain('Fishing');
    expect(inbox('Mira', 'guild_event_reminder')).toEqual([]);
    expect(guild().log!.at(-1)).toMatchObject({ kind: 'cleared', actor: GUILD_LOG_STAFF, field: 'event' });
    expect(pm.removeGuildEvent(guild(), id)).toBe(false);
  });

  it('can still have a reported name taken out of the log once cancelled', () => {
    plan('Testy', 'Mean words');
    const { events: reported } = pm.guilds.reportedText('Testy', 'Mira')!;
    pm.cancelGuildEvent('Testy', reported![0].id);
    expect(pm.guildEvents.removable(guild())).toEqual([]);
    expect(pm.guildEvents.removable(guild(), reported)).toEqual(reported);
    expect(pm.removeGuildEvent(guild(), reported![0].id, reported)).toBe(true);
    expect(JSON.stringify(guild())).not.toContain('Mean words');
    expect(pm.guildEvents.removable(guild(), reported)).toEqual([]);
  });

  it('go into a report by the name left in the log, when cancelled before it', () => {
    plan('Testy', 'Mean words');
    pm.cancelGuildEvent('Testy', events()[0].id);
    plan('Testy', 'Fishing', 3 * HOUR);
    expect(pm.guilds.reportedText('Oskar', 'Mira')?.events).toBeUndefined();
    const { events: reported } = pm.guilds.reportedText('Testy', 'Mira')!;
    expect(reported!.map(e => e.title)).toEqual(['Fishing', 'Mean words']);
    expect(pm.removeGuildEvent(guild(), reported![1].id, reported)).toBe(true);
    expect(JSON.stringify(guild())).not.toContain('Mean words');
    expect(events().map(e => e.title)).toEqual(['Fishing']);
    expect(pm.guilds.reportedText('Testy', 'Mira')!.events!.map(e => e.title)).toEqual(['Fishing']);
  });

  it('send no reminder for one that began while the server was down', () => {
    plan();
    passTime(2 * HOUR + 60_000);
    expect(inbox('Testy', 'guild_event_reminder')).toEqual([]);
    expect(guild().events).toHaveLength(1);
  });

  it('wait with the reminder until players are loaded', () => {
    plan();
    const sessions = pm['sessions'];
    pm['sessions'] = new Map();
    passTime(2 * HOUR - 60_000 * 10);
    pm['sessions'] = sessions;
    passTime(60_000);
    expect(inbox('Testy', 'guild_event_reminder')).toHaveLength(1);
  });
});

describe('guild achievements', () => {
  const kill = (members: string[], count: number, tier: 'trash' | 'elite' | 'boss' | 'raid' = 'trash') => pm['creditKills'](members, Array(count).fill(tier));
  const view = (id: string) => pm.guildAchievements.view(guild()).find(a => a.id === id)!;

  it('count a kill once for each guild in the party', () => {
    const other = found('Quill', 'Ravens');
    kill(['Testy', 'Mira', 'Quill', 'Rook'], 3);
    expect(guild().progress).toMatchObject({ kills: 3, bosses: 0 });
    expect(pm.guilds.getGuild(other)!.progress).toMatchObject({ kills: 3 });
    kill(['Rook'], 5);
    expect(guild().progress!.kills).toBe(3);
  });

  it('count bosses and raid bosses, and not elites', () => {
    kill(['Mira'], 1, 'boss');
    kill(['Mira'], 1, 'raid');
    kill(['Mira'], 1, 'elite');
    expect(guild().progress).toMatchObject({ kills: 3, bosses: 2 });
  });

  it('are earned once, and told to every member', () => {
    kill(['Mira'], 999);
    expect(guild().achievements).toBeUndefined();
    kill(['Mira'], 1);
    kill(['Mira'], 1);
    expect(guild().achievements).toEqual([{ id: 'kills_1000', at: Date.now() }]);
    for (const name of ['Testy', 'Mira', 'Oskar']) {
      expect(inbox(name, 'guild_achievement')).toHaveLength(1);
      expect(pm.getSessionByUsername(name)!.getChatHistory().filter(m => m.text.includes('First Thousand'))).toMatchObject([{ channelType: 'guild', senderUsername: 'Server' }]);
    }
    expect(inbox('Quill', 'guild_achievement')).toEqual([]);
    expect(guild().log!.at(-1)).toMatchObject({ kind: 'achievement', detail: 'kills_1000' });
  });

  it('need every dungeon there is now, and stay earned when one is added', () => {
    pm['creditDungeonClear'](['Testy', 'Mira'], 'cave');
    pm['creditDungeonClear'](['Testy'], 'cave');
    expect(guild().progress).toMatchObject({ clears: 2, dungeons: ['cave'] });
    expect(view('dungeons_all')).toMatchObject({ progress: 1, goal: 2 });
    delete dungeons.keep;
    passTime(60_000);
    expect(view('dungeons_all').earnedAt).toBe(Date.now());
    dungeons.keep = dungeon('keep');
    expect(view('dungeons_all')).toMatchObject({ progress: 1, goal: 2, earnedAt: Date.now() });
  });

  it('are not handed out in a world without dungeons', () => {
    delete dungeons.keep;
    delete dungeons.cave;
    kill(['Mira'], 1);
    passTime(60_000);
    expect(guild().achievements).toBeUndefined();
  });

  it('are sent to members only', () => {
    expect(pm.buildGuildAchievements('Mira')).toMatchObject({ type: 'guild_achievements', guildId });
    expect(pm.buildGuildAchievements('Quill')).toBe(NOT_IN_A_GUILD);
  });
});

describe('guild notices', () => {
  it('tell a promotion from a demotion', () => {
    pm.setGuildRank('Testy', 'Mira', 'officer');
    pm.setGuildRank('Testy', 'Mira', 'recruit');
    expect(inbox('Mira', 'guild_promoted')).toMatchObject([{ body: 'Your rank in Lanterns is now Officer.' }]);
    expect(inbox('Mira', 'guild_demoted')).toMatchObject([{ body: 'Your rank in Lanterns is now Recruit.' }]);
  });

  it('stay inside the game until a player asks for more', () => {
    for (const key of ['guild_promoted', 'guild_demoted', 'guild_achievement', 'guild_event_reminder']) {
      expect(getNotificationEventDefinition(key)?.defaultChannels).toEqual(['in_app']);
    }
  });
});
