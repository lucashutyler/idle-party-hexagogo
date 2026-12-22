import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GUILD_LIST_QUERY, GUILD_APPLICATION_TTL_MS, MAX_GUILD_APPLICATION_QUEUE, MAX_GUILD_MEMBERS, MAX_OPEN_GUILD_APPLICATIONS, MIN_GUILD_LEVEL,
} from '@idle-party-rpg/shared';
import type { GuildInfo } from '@idle-party-rpg/shared';
import { GUILD_LIST_REQUEST_BURST } from '../src/game/PlayerManager.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import { GUILD_APPLY_LIMIT, GUILD_APPLY_LIMIT_REFUSAL, GUILD_EDIT_LIMIT_REFUSAL } from '../src/game/social/ChatRateLimiter.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import {
  ALREADY_IN_A_GUILD, GUILD_APPLICATION_NOT_FOUND, GUILD_FULL, GUILD_LEADER_ONLY, GUILD_NOT_TAKING_APPLICATIONS, GuildSystem, NOT_IN_A_GUILD, OWN_GUILD_FULL,
} from '../src/game/social/GuildSystem.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

function created(result: GuildInfo | string): GuildInfo {
  if (typeof result === 'string') throw new Error(result);
  return result;
}

describe('guild applications', () => {
  let now: number;
  let guilds: GuildSystem;
  let id: string;
  const guild = () => guilds.getGuild(id)!;
  const fill = () => { for (let i = guild().members.length; i < MAX_GUILD_MEMBERS; i++) guild().members.push({ username: `m${i}`, joinedAt: 1, role: 'member' }); };
  const names = () => guilds.getApplications(guild()).map(a => a.username);

  beforeEach(() => {
    now = 1_000_000;
    guilds = new GuildSystem(new GuildStore(), () => now);
    id = created(guilds.createGuild('Lead', 'Lanterns', MIN_GUILD_LEVEL)).id;
    guild().members.push({ username: 'Ofelia', joinedAt: 2, role: 'officer' }, { username: 'Mira', joinedAt: 3, role: 'member' });
  });

  it('go only to a listed guild with room, once each', () => {
    expect(guilds.apply('Mira', id)).toBe(ALREADY_IN_A_GUILD);
    expect(guilds.apply('Quill', 'nowhere')).toBe(GUILD_NOT_TAKING_APPLICATIONS);
    expect(typeof guilds.apply('Quill', id)).not.toBe('string');
    expect(guilds.apply('Quill', id)).toContain('already applied');
    guilds.setListing('Lead', false, null);
    expect(guilds.apply('Otto', id)).toBe(GUILD_NOT_TAKING_APPLICATIONS);
    guilds.setListing('Lead', true, null);
    fill();
    expect(guilds.apply('Otto', id)).toBe(GUILD_FULL);
    expect(names()).toEqual(['Quill']);
  });

  it('are capped per player and per guild', () => {
    for (let i = 0; i < MAX_OPEN_GUILD_APPLICATIONS; i++) {
      const other = created(guilds.createGuild(`L${i}`, `Guild ${i}`, MIN_GUILD_LEVEL)).id;
      expect(typeof guilds.apply('Quill', other)).not.toBe('string');
    }
    expect(guilds.apply('Quill', id)).toContain('Withdraw one first');
    for (let i = 0; i < MAX_GUILD_APPLICATION_QUEUE; i++) guilds.apply(`p${i}`, id);
    expect(guilds.apply('Otto', id)).toContain('Try again later');
  });

  it('are answered by ranks with the permission', () => {
    guilds.apply('Quill', id);
    expect(guilds.answerApplication('Mira', 'Quill', true, false)).toBe('Your guild rank can\'t answer applications.');
    expect(guilds.answerApplication('Nobody', 'Quill', true, false)).toBe(NOT_IN_A_GUILD);
    expect(guilds.answerApplication('Ofelia', 'Quill', true, true)).toBe(GUILD_APPLICATION_NOT_FOUND);
    expect(guilds.answerApplication('Ofelia', 'Otto', true, false)).toBe(GUILD_APPLICATION_NOT_FOUND);
    guilds.setPermissions('Lead', { officer: [], member: ['applications'], recruit: [] }, 'recruit');
    expect(typeof guilds.answerApplication('Ofelia', 'Quill', true, false)).toBe('string');
    expect(typeof guilds.answerApplication('Mira', 'Quill', true, false)).not.toBe('string');
    expect(guild().members.at(-1)).toMatchObject({ username: 'Quill', role: 'recruit' });
    expect(guild().log!.at(-1)).toMatchObject({ kind: 'accepted', actor: 'Mira', target: 'Quill' });
    expect(guild().applications).toBeUndefined();
  });

  it('can be turned down, withdrawn, or run out', () => {
    guilds.apply('Quill', id);
    guilds.answerApplication('Ofelia', 'Quill', false, false);
    expect(guild().log!.at(-1)).toMatchObject({ kind: 'declined', actor: 'Ofelia', target: 'Quill' });
    expect(guild().members.some(m => m.username === 'Quill')).toBe(false);

    guilds.apply('Quill', id);
    expect(typeof guilds.withdrawApplication('Quill', id)).not.toBe('string');
    expect(guilds.withdrawApplication('Quill', id)).toBe(GUILD_APPLICATION_NOT_FOUND);

    guilds.apply('Quill', id);
    now += GUILD_APPLICATION_TTL_MS;
    expect(guilds.answerApplication('Ofelia', 'Quill', true, false)).toBe(GUILD_APPLICATION_NOT_FOUND);
    expect(guilds.getApplicationsBy('Quill')).toEqual([]);
    guilds.prune();
    expect(guild().applications).toBeUndefined();
  });

  it('stay open when the guild has filled up, and close everywhere once the player is in a guild', () => {
    const other = created(guilds.createGuild('Raven', 'Ravens', MIN_GUILD_LEVEL)).id;
    guilds.apply('Quill', id);
    guilds.apply('Quill', other);
    fill();
    expect(guilds.answerApplication('Lead', 'Quill', true, false)).toBe(OWN_GUILD_FULL);
    expect(names()).toEqual(['Quill']);
    guilds.answerApplication('Raven', 'Quill', true, false);
    expect(names()).toEqual([]);

    guilds.apply('Otto', other);
    guilds.createGuild('Otto', 'Moths', MIN_GUILD_LEVEL);
    expect(guilds.getApplicationsBy('Otto')).toEqual([]);
  });

  it('are the leader\'s to turn off, with the guild\'s focus', () => {
    expect(guilds.setListing('Ofelia', false, null)).toBe(GUILD_LEADER_ONLY);
    expect(guilds.setListing('Lead', true, 'war')).toBe('That isn\'t a guild focus.');
    const entries = guild().log!.length;
    guilds.setListing('Lead', true, null);
    expect(guild().log).toHaveLength(entries);
    guilds.setListing('Lead', false, 'dungeons');
    expect(guild().info).toMatchObject({ listed: false, focus: 'dungeons' });
    expect(guild().log!.at(-1)).toMatchObject({ kind: 'info', field: 'finder' });
    guilds.setListing('Lead', true, null);
    expect('listed' in guild().info || 'focus' in guild().info).toBe(false);
  });
});

describe('guild applications through PlayerManager', () => {
  const people = ['Testy', 'Ofelia', 'Mira', 'Quill'];
  let pm: PlayerManager;
  let id: string;
  const session = (name: string) => pm.getSessionByUsername(name)!;
  const social = (name: string) => pm.getSocialState(name, false);
  const inbox = (name: string, eventKey: string) => pm.notifications.getInbox(name).filter(entry => entry.eventKey === eventKey);

  beforeEach(async () => {
    pm = itemRulesManager(itemRulesContent(), people);
    for (const name of people) await enterAsKnight(pm, name);
    id = created(pm.guilds.createGuild('Testy', 'Lanterns', MIN_GUILD_LEVEL)).id;
    session('Testy').setGuildId(id);
    for (const name of ['Ofelia', 'Mira']) {
      pm.inviteToGuild('Testy', name);
      pm.acceptGuildInvite(name, id);
    }
    pm.setGuildRank('Testy', 'Ofelia', 'officer');
  });

  it('reach the ranks that answer them, and the answer reaches the applicant', () => {
    pm.setGuildInfo('Testy', { motd: 'Raid at 8' });
    expect(pm.applyToGuild('Quill', id)).toBeNull();
    expect(social('Quill').ownGuildApplications).toEqual([{ guildId: id, guildName: 'Lanterns' }]);
    expect(social('Ofelia').guildApplications).toMatchObject([{ username: 'Quill' }]);
    expect(social('Mira').guildApplications).toEqual([]);
    expect(inbox('Ofelia', 'guild_application_received')).toHaveLength(1);
    expect(inbox('Mira', 'guild_application_received')).toEqual([]);

    expect(pm.answerGuildApplication('Ofelia', 'Quill', true)).toBeNull();
    expect(session('Quill').getGuildId()).toBe(id);
    expect(session('Quill').getChatHistory().at(-1)).toMatchObject({ kind: 'motd', text: 'Raid at 8' });
    expect(inbox('Quill', 'guild_application_answered')).toMatchObject([{ body: 'Lanterns accepted your application.' }]);
    expect(social('Ofelia').guildApplications).toEqual([]);
  });

  it('give no sign of a block to either side', () => {
    session('Testy').blockUser('Quill', 'dm');
    expect(pm.applyToGuild('Quill', id)).toBeNull();
    expect(social('Quill').ownGuildApplications).toHaveLength(1);
    expect(social('Testy').guildApplications).toEqual([]);
    expect(inbox('Testy', 'guild_application_received')).toEqual([]);
    expect(social('Ofelia').guildApplications).toHaveLength(1);
    expect(pm.answerGuildApplication('Testy', 'Quill', true)).toBe(GUILD_APPLICATION_NOT_FOUND);
    expect(pm.answerGuildApplication('Testy', 'Nobody', true)).toBe(GUILD_APPLICATION_NOT_FOUND);

    session('Quill').blockUser('Ofelia', 'all');
    expect(social('Ofelia').guildApplications).toEqual([]);
    expect(pm.answerGuildApplication('Ofelia', 'Quill', false)).toBe(GUILD_APPLICATION_NOT_FOUND);
  });

  it('notify once when someone applies again and again, up to a limit', () => {
    for (let i = 0; i < GUILD_APPLY_LIMIT.limit; i++) {
      expect(pm.applyToGuild('Quill', id)).toBeNull();
      pm.withdrawGuildApplication('Quill', id);
    }
    expect(inbox('Testy', 'guild_application_received')).toHaveLength(1);
    expect(pm.applyToGuild('Quill', id)).toBe(GUILD_APPLY_LIMIT_REFUSAL);
  });

  it('are offered on a profile only to a guildless viewer of a listed guild', () => {
    const lanterns = pm.guilds.getGuild(id)!;
    expect(pm.guildApplyView('Quill', lanterns)).toEqual({ guildId: id });
    expect(pm.guildApplyView('Mira', lanterns)).toBeUndefined();
    expect(pm.guildApplyView('Quill', undefined)).toBeUndefined();
    expect(pm.setGuildListing('Testy', false, null)).toBeNull();
    expect(pm.guildApplyView('Quill', lanterns)).toBeUndefined();
    vi.spyOn(pm['guildEditLimits'], 'allows').mockReturnValue(false);
    expect(pm.setGuildListing('Testy', true, null)).toBe(GUILD_EDIT_LIMIT_REFUSAL);
  });

  it('answers a search, up to a point', () => {
    const list = pm.buildGuildList('Quill', { search: 'lan' }, 0);
    expect(list).toMatchObject({ type: 'guild_list', query: { ...DEFAULT_GUILD_LIST_QUERY, search: 'lan' }, total: 1, guilds: [{ id, members: 3, online: 3 }] });
    for (let i = 1; i < GUILD_LIST_REQUEST_BURST; i++) pm.buildGuildList('Quill', {}, 0);
    expect(typeof pm.buildGuildList('Quill', {}, 0)).toBe('string');
  });

  it('credits a member\'s XP and each guild once per dungeon', () => {
    session('Mira').onXpGained!(40);
    session('Quill').onXpGained!(99);
    pm['creditDungeonClear'](['Mira', 'Ofelia', 'Quill']);
    expect(pm.buildGuildLeaderboard('Mira', 0)).toMatchObject({ current: { rows: [{ guildId: id, xp: 40, clears: 1, xpRank: 1 }] }, last: null });
    pm.kickGuildMember('Testy', 'Mira');
    session('Mira').onXpGained!(5);
    expect(pm.guildScores.snapshot().scores).toEqual([{ guildId: id, xp: 40, clears: 1 }]);
  });
});
