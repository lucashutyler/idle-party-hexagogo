import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GUILD_LOG_KIND_CAP, MAX_GUILD_DESCRIPTION, MAX_GUILD_MOTD, MIN_GUILD_LEVEL } from '@idle-party-rpg/shared';
import type { AssignableGuildRank, ChatMessage, GuildInfo } from '@idle-party-rpg/shared';
import { looksLikeStaffTag } from '../src/auth/reservedUsernames.js';
import { GUILD_LOG_REQUEST_BURST } from '../src/game/PlayerManager.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { GUILD_EDIT_LIMIT, GUILD_EDIT_LIMIT_REFUSAL, GUILD_MEMBER_RANK_LIMIT, GUILD_MEMBER_RANK_LIMIT_REFUSAL, GUILD_RANK_LIMIT } from '../src/game/social/ChatRateLimiter.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import {
  GUILD_INVITE_NOT_FOUND, GUILD_LEADER_ONLY, GUILD_TAG_SHAPE, GUILD_TAG_TAKEN, GUILD_TAG_UNAVAILABLE, GUILD_TEXT_BLOCKED, GuildSystem, NOT_IN_A_GUILD, NOT_IN_YOUR_GUILD, OUTRANKED,
} from '../src/game/social/GuildSystem.js';
import { enterAsKnight, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

function created(result: GuildInfo | string): GuildInfo {
  if (typeof result === 'string') throw new Error(result);
  return result;
}

const LEAD = 'Testy';

describe('guild ranks', () => {
  let now: number;
  let guilds: GuildSystem;
  let guildId: string;
  const guild = () => guilds.getGuild(guildId)!;
  const roles = () => Object.fromEntries(guilds.getMembers(guild()).map(m => [m.username, m.role]));
  const kinds = () => guild().log!.map(e => e.kind);

  function join(name: string, rank?: AssignableGuildRank): void {
    now += 1;
    guilds.inviteToGuild(LEAD, name, false);
    guilds.acceptInvite(name, guildId);
    if (rank && rank !== 'member') expect(typeof guilds.setRank(LEAD, name, rank)).not.toBe('string');
  }

  beforeEach(() => {
    now = 1_000_000;
    guilds = new GuildSystem(new GuildStore(), () => now);
    guildId = created(guilds.createGuild(LEAD, 'Lanterns', MIN_GUILD_LEVEL)).id;
    join('Ofelia', 'officer');
    join('Otto', 'officer');
    join('Mira');
    join('Milo');
    join('Rex', 'recruit');
  });

  describe('acting on another member', () => {
    it.each([['Ofelia', LEAD], ['Ofelia', 'Otto'], ['Ofelia', 'Ofelia']])('lets %s change nothing about %s', (actor, target) => {
      const before = roles();
      expect(guilds.setRank(actor, target, 'recruit')).toBe(OUTRANKED);
      expect(typeof guilds.kickMember(actor, target)).toBe('string');
      expect(roles()).toEqual(before);
    });

    it('holds for members who are allowed to remove people', () => {
      guilds.setPermissions(LEAD, { officer: [], member: ['kick'], recruit: [] }, 'member');
      expect(guilds.kickMember('Mira', 'Milo')).toBe(OUTRANKED);
      expect(guilds.kickMember('Mira', 'Otto')).toBe(OUTRANKED);
      expect(typeof guilds.kickMember('Mira', 'Rex')).not.toBe('string');
    });

    it('never lets anyone give their own rank or a higher one', () => {
      expect(guilds.setRank('Ofelia', 'Mira', 'officer')).toBe('You can only give ranks below your own.');
      expect(guilds.setRank('Ofelia', 'Mira', 'leader')).toBe('That isn\'t a guild rank.');
      expect(guilds.setRank(LEAD, 'Mira', 'leader')).toBe('That isn\'t a guild rank.');
      expect(guilds.setRank(LEAD, 'Mira', undefined)).toBe('That isn\'t a guild rank.');
      expect(roles().Mira).toBe('member');
    });

    it('refuses ranks without the permission, and players outside the guild', () => {
      expect(guilds.setRank('Mira', 'Rex', 'member')).toBe('Your guild rank can\'t change ranks.');
      expect(guilds.kickMember('Mira', 'Rex')).toBe('Your guild rank can\'t remove members.');
      expect(guilds.setRank(LEAD, 'Nobody', 'member')).toBe(NOT_IN_YOUR_GUILD);
      expect(guilds.setRank('Nobody', 'Mira', 'recruit')).toBe(NOT_IN_A_GUILD);
      expect(guilds.setRank(LEAD, 'Mira', 'member')).toBe('They already have that rank.');
    });

    it('lets an officer move and remove members', () => {
      guilds.setRank('Ofelia', 'Mira', 'recruit');
      guilds.setRank('Ofelia', 'Rex', 'member');
      expect(roles()).toMatchObject({ Mira: 'recruit', Rex: 'member' });
      guilds.kickMember('Ofelia', 'Rex');
      expect(roles().Rex).toBeUndefined();
    });
  });

  describe('leadership', () => {
    it('is handed over by the leader only, who becomes an officer', () => {
      expect(guilds.transferLeadership('Ofelia', 'Mira')).toBe(GUILD_LEADER_ONLY);
      expect(guilds.transferLeadership(LEAD, LEAD)).toBe(OUTRANKED);
      expect(guilds.transferLeadership(LEAD, 'Nobody')).toBe(NOT_IN_YOUR_GUILD);
      expect(typeof guilds.transferLeadership(LEAD, 'Mira')).not.toBe('string');
      expect(roles()).toMatchObject({ [LEAD]: 'officer', Mira: 'leader' });
      expect(guilds.transferLeadership(LEAD, LEAD)).toBe(GUILD_LEADER_ONLY);
    });

    it('goes to the highest rank left, then whoever joined first', () => {
      guilds.setRank(LEAD, 'Ofelia', 'recruit');
      guilds.leaveGuild(LEAD);
      expect(guild().info.leaderUsername).toBe('Otto');
      guilds.leaveGuild('Otto');
      expect(guild().info.leaderUsername).toBe('Mira');
    });
  });

  describe('rank settings', () => {
    const none = { officer: [], member: [], recruit: [] };

    it('are the leader\'s, and unreadable ones are refused', () => {
      expect(guilds.setPermissions('Ofelia', none, 'member')).toBe(GUILD_LEADER_ONLY);
      expect(guilds.setPermissions(LEAD, { officer: [] }, 'member')).toBe('Those rank settings can\'t be read.');
      expect(guilds.setPermissions(LEAD, none, 'officer')).toBe('Those rank settings can\'t be read.');
      expect(guild().info.permissions).toBeUndefined();
    });

    it('stop a rank inviting, and close the invites it had out', () => {
      guilds.inviteToGuild('Mira', 'Nell', false);
      guilds.setPermissions(LEAD, none, 'member');
      expect(guilds.inviteToGuild('Mira', 'Oskar', false)).toBe('Your guild rank can\'t invite players.');
      expect(guilds.acceptInvite('Nell', guildId)).toBe(GUILD_INVITE_NOT_FOUND);
    });

    it('choose the rank new members start at', () => {
      guilds.setPermissions(LEAD, none, 'recruit');
      join('Nell');
      expect(roles().Nell).toBe('recruit');
    });

    it('record nothing when they are saved unchanged', () => {
      const before = kinds().length;
      guilds.setPermissions(LEAD, { officer: ['invite', 'kick', 'promote', 'edit_info', 'applications', 'moderate_chat', 'events', 'war', 'hall'], member: ['invite'], recruit: [] }, 'member');
      expect(kinds()).toHaveLength(before);
    });
  });

  describe('message and description', () => {
    it('are cleaned and credited, and change one at a time', () => {
      expect(guilds.setInfo('Ofelia', { motd: ' Raid\nat \u202E8 ' })).toMatchObject({ motdChanged: true });
      now += 5;
      expect(guilds.setInfo(LEAD, { description: 'We\n\n\n\nraid' })).toMatchObject({ motdChanged: false });
      expect(guild().info).toMatchObject({ motd: 'Raid at 8', motdBy: 'Ofelia', motdAt: now - 5, description: 'We\n\nraid', descriptionBy: LEAD });
    });

    it('leave the author and time alone when nothing changed, and clear with empty text', () => {
      guilds.setInfo(LEAD, { motd: 'Hi', description: 'Us' });
      const before = guild().info;
      now += 5;
      expect(guilds.setInfo('Ofelia', { motd: ' Hi ' })).toMatchObject({ motdChanged: false });
      expect(guild().info).toEqual(before);
      expect(guilds.setInfo('Ofelia', { motd: ' ', description: '' })).toMatchObject({ motdChanged: false });
      for (const key of ['motd', 'motdBy', 'motdAt', 'description', 'descriptionBy']) expect(guild().info).not.toHaveProperty(key);
    });

    it('refuse ranks without the permission, long text and blocked words, and then save neither field', () => {
      expect(guilds.setInfo('Mira', { motd: 'Hi' })).toBe('Your guild rank can\'t edit the guild\'s message or description.');
      expect(guilds.setInfo('Nobody', { motd: 'Hi' })).toBe(NOT_IN_A_GUILD);
      expect(typeof guilds.setInfo(LEAD, { motd: 'x'.repeat(MAX_GUILD_MOTD + 1) })).toBe('string');
      expect(typeof guilds.setInfo(LEAD, { motd: 'Hi', description: 'x'.repeat(MAX_GUILD_DESCRIPTION + 1) })).toBe('string');
      expect(guilds.setInfo(LEAD, { motd: 'Hi', description: 'you f4gg0t' })).toBe(GUILD_TEXT_BLOCKED);
      expect(guild().info.motd).toBeUndefined();
    });
  });

  describe('tag', () => {
    it('is the leader\'s to set and clear, in capitals', () => {
      expect(guilds.setTag('Ofelia', 'lan')).toBe(GUILD_LEADER_ONLY);
      guilds.setTag(LEAD, 'lan');
      expect(guilds.getTag('Rex')).toBe('LAN');
      expect(guilds.tagsByMember().get('Mira')).toBe('LAN');
      guilds.setTag(LEAD, '  ');
      expect(guilds.getTag('Rex')).toBeUndefined();
      expect(guilds.tagsByMember().size).toBe(0);
    });

    it.each([['x', GUILD_TAG_SHAPE], ['toolong', GUILD_TAG_SHAPE], ['a-b', GUILD_TAG_SHAPE], ['gm', GUILD_TAG_UNAVAILABLE], ['m0d', GUILD_TAG_UNAVAILABLE], ['dev', GUILD_TAG_UNAVAILABLE], ['kkk', GUILD_TAG_UNAVAILABLE]])('refuses %j', (tag, reason) => {
      expect(guilds.setTag(LEAD, tag)).toBe(reason);
      expect(guild().info.tag).toBeUndefined();
      expect(guilds.createGuild('Quill', 'Ravens', MIN_GUILD_LEVEL, tag)).toBe(reason);
      expect(guilds.getPlayerGuild('Quill')).toBeNull();
    });

    it('belongs to one guild', () => {
      expect(created(guilds.createGuild('Quill', 'Ravens', MIN_GUILD_LEVEL, 'rav')).tag).toBe('RAV');
      expect(guilds.setTag(LEAD, 'Rav')).toBe(GUILD_TAG_TAKEN);
      expect(typeof guilds.setTag('Quill', 'RAV')).not.toBe('string');
    });

    it('leaves ordinary tags alone', () => {
      for (const tag of ['IPR', 'MODE', 'LAN', 'GEMS']) expect(looksLikeStaffTag(tag)).toBe(false);
    });
  });

  describe('log', () => {
    it('is for members, newest first', () => {
      guilds.kickMember('Ofelia', 'Rex');
      guilds.leaveGuild('Milo');
      const log = guilds.getLog('Mira');
      if (typeof log === 'string') throw new Error(log);
      expect(log.entries.slice(0, 2)).toEqual([
        { at: now, kind: 'left', actor: 'Milo' },
        { at: now, kind: 'removed', actor: 'Ofelia', target: 'Rex' },
      ]);
      expect(log.entries.at(-1)).toMatchObject({ kind: 'created', actor: LEAD });
      expect(guilds.getLog('Rex')).toBe(NOT_IN_A_GUILD);
    });

    it('records nothing for a refused action', () => {
      const before = kinds().length;
      guilds.kickMember('Mira', LEAD);
      guilds.setRank('Ofelia', LEAD, 'recruit');
      guilds.setTag(LEAD, 'gm');
      guilds.setInfo('Mira', { motd: 'x' });
      expect(kinds()).toHaveLength(before);
    });

    it('keeps a removal however often something else happens', () => {
      guilds.kickMember('Ofelia', 'Rex');
      for (let i = 0; i < GUILD_LOG_KIND_CAP * 2; i++) guilds.setInfo('Ofelia', { motd: `Message ${i}` });
      expect(kinds().filter(k => k === 'info')).toHaveLength(GUILD_LOG_KIND_CAP);
      expect(kinds().filter(k => k === 'removed')).toHaveLength(1);
    });
  });

  it('puts only the target\'s own text in a report, and only for someone who could read it', () => {
    guilds.setTag(LEAD, 'lan');
    guilds.setInfo(LEAD, { motd: 'Mean words', description: 'About us' });
    guilds.setInfo('Ofelia', { description: 'Mine now' });
    expect(guilds.reportedText(LEAD, 'Mira')).toEqual({ id: guildId, name: 'Lanterns', tag: 'LAN', motd: 'Mean words' });
    expect(guilds.reportedText(LEAD, 'Quill')).toEqual({ id: guildId, name: 'Lanterns', tag: 'LAN' });
    expect(guilds.reportedText('Quill', 'Mira')).toBeUndefined();
  });

  it('still puts text in a report after its author has left', () => {
    guilds.setInfo('Ofelia', { description: 'Mean words' });
    guilds.leaveGuild('Ofelia');
    expect(guilds.reportedText('Ofelia', 'Mira')).toEqual({ id: guildId, name: 'Lanterns', description: 'Mean words' });
    expect(guilds.reportedText('Ofelia', 'Quill')).toBeUndefined();
    guilds.createGuild('Ofelia', 'Ravens', MIN_GUILD_LEVEL);
    expect(guilds.reportedText('Ofelia', 'Mira')).toEqual({ id: guildId, name: 'Lanterns', description: 'Mean words' });
    expect(guilds.reportedText('Ofelia', 'Quill')).toEqual({ id: expect.any(String), name: 'Ravens' });
  });

  it('gives a guild from an old file every ability it had', () => {
    const store = new GuildStore();
    const old = {
      info: { id: 'g_old', name: 'Old Hall', leaderUsername: LEAD, createdAt: 1 },
      members: [{ username: LEAD, joinedAt: 1, role: 'leader' as const }, { username: 'Mira', joinedAt: 2, role: 'member' as const }],
    };
    store.set('g_old', structuredClone(old));
    const system = new GuildSystem(store, () => now);
    expect(system.getMembers(store.get('g_old')!)).toEqual(old.members);
    expect(typeof system.inviteToGuild('Mira', 'Oskar', false)).not.toBe('string');
    expect(typeof system.acceptInvite('Oskar', 'g_old')).not.toBe('string');
    expect(typeof system.kickMember(LEAD, 'Oskar')).not.toBe('string');
  });
});

describe('guild ranks through PlayerManager', () => {
  const names = [LEAD, 'Mira', 'Oskar', 'Quill'];
  let pm: PlayerManager;
  let guildId: string;
  const session = (name: string) => pm.getSessionByUsername(name)!;
  const motds = (name: string): ChatMessage[] => session(name).getChatHistory().filter(m => m.kind === 'motd');
  const inbox = (name: string, eventKey: string) => pm.notifications.getInbox(name).filter(entry => entry.eventKey === eventKey);
  const join = (name: string) => {
    pm.inviteToGuild(LEAD, name);
    expect(pm.acceptGuildInvite(name, guildId)).toBeNull();
  };

  beforeEach(async () => {
    pm = itemRulesManager(itemRulesContent(), names);
    for (const name of names) await enterAsKnight(pm, name);
    guildId = created(pm.guilds.createGuild(LEAD, 'Lanterns', MIN_GUILD_LEVEL)).id;
    session(LEAD).setGuildId(guildId);
    join('Mira');
  });

  it('shows the message of the day once per wording, to members only', () => {
    expect(pm.setGuildInfo(LEAD, { motd: 'Raid at 8' })).toBeNull();
    expect(motds('Mira')).toMatchObject([{ senderUsername: LEAD, channelType: 'guild', channelId: guildId, text: 'Raid at 8' }]);
    expect(motds('Quill')).toEqual([]);
    pm.showGuildMotd('Mira');
    pm.setGuildInfo(LEAD, { description: 'About us' });
    expect(motds('Mira')).toHaveLength(1);
  });

  it('shows it to someone who joins, and keeps that across a save', () => {
    pm.setGuildInfo(LEAD, { motd: 'Raid at 8' });
    join('Oskar');
    expect(motds('Oskar')).toHaveLength(1);
    expect(session('Oskar').toSaveData().guildMotdSeen).toMatch(new RegExp(`^${guildId}:\\d+$`));
    expect(session('Quill').toSaveData().guildMotdSeen).toBeUndefined();
  });

  it('waits for a member who is away', () => {
    vi.spyOn(pm['playerConnections'], 'has').mockImplementation(name => name !== 'Mira');
    pm.setGuildInfo(LEAD, { motd: 'Raid at 8' });
    expect(motds('Mira')).toEqual([]);
    pm.showGuildMotd('Mira');
    expect(motds('Mira')).toHaveLength(1);
  });

  it('keeps a blocked author\'s message out of chat', () => {
    session('Mira').blockUser(LEAD, 'all');
    pm.setGuildInfo(LEAD, { motd: 'Raid at 8' });
    expect(motds('Mira')).toEqual([]);
  });

  it('tells a player their new rank, and who leads now', () => {
    expect(pm.setGuildRank(LEAD, 'Mira', 'officer')).toBeNull();
    expect(inbox('Mira', 'guild_promoted')).toMatchObject([{ body: 'Your rank in Lanterns is now Officer.' }]);
    expect(pm.setGuildRank('Mira', LEAD, 'recruit')).toBe(OUTRANKED);
    expect(inbox(LEAD, 'guild_promoted')).toEqual([]);
    expect(pm.transferGuildLeadership('Mira', LEAD)).toBe(GUILD_LEADER_ONLY);
    expect(pm.transferGuildLeadership(LEAD, 'Mira')).toBeNull();
    expect(inbox('Mira', 'guild_became_leader')).toMatchObject([{ body: 'Testy made you the leader of Lanterns.' }]);
    expect(pm.getSocialState(LEAD, false).guildMembers).toMatchObject([{ username: LEAD, role: 'officer' }, { username: 'Mira', role: 'leader' }]);
  });

  it('puts the tag on the player list and on chat lines', () => {
    expect(pm.setGuildTag(LEAD, 'lan')).toBeNull();
    const listed = pm['listedPlayers']();
    expect(listed.find(p => p.username === 'Mira')?.guildTag).toBe('LAN');
    expect(listed.find(p => p.username === 'Quill')?.guildTag).toBeUndefined();
    pm.sendPlayerChat('Mira', 'global', '', 'hello');
    expect(session('Quill').getChatHistory().at(-1)).toMatchObject({ text: 'hello', senderTag: 'LAN' });
  });

  it('limits edits and rank changes, counting only the ones that went through', () => {
    for (let i = 0; i < GUILD_EDIT_LIMIT.limit; i++) {
      expect(pm.setGuildTag(LEAD, 'gm')).toBe(GUILD_TAG_UNAVAILABLE);
      expect(pm.setGuildInfo(LEAD, { motd: `Message ${i}` })).toBeNull();
    }
    expect(pm.setGuildInfo(LEAD, { motd: 'One more' })).toBe(GUILD_EDIT_LIMIT_REFUSAL);
    expect(pm.setGuildTag(LEAD, 'lan')).toBe(GUILD_EDIT_LIMIT_REFUSAL);

    for (let i = 1; i < GUILD_RANK_LIMIT.limit; i++) pm['guildRankLimits'].take(LEAD);
    expect(pm.setGuildRank(LEAD, 'Mira', 'member')).toBe('They already have that rank.');
    expect(pm.setGuildRank(LEAD, 'Mira', 'officer')).toBeNull();
    expect(pm.setGuildRank(LEAD, 'Mira', 'member')).toBe(GUILD_EDIT_LIMIT_REFUSAL);
  });

  it('ends on a notice with the rank the member really has', () => {
    for (const rank of ['officer', 'recruit', 'officer']) pm.setGuildRank(LEAD, 'Mira', rank);
    expect(inbox('Mira', 'guild_promoted').map(entry => entry.body)).toEqual(Array(2).fill('Your rank in Lanterns is now Officer.'));
    expect(inbox('Mira', 'guild_demoted').map(entry => entry.body)).toEqual(['Your rank in Lanterns is now Recruit.']);
  });

  it('limits how often one member\'s rank can change, whoever changes it', () => {
    join('Oskar');
    pm.setGuildRank(LEAD, 'Oskar', 'officer');
    for (let i = 0; i < GUILD_MEMBER_RANK_LIMIT.limit; i++) {
      expect(pm.setGuildRank(i % 2 ? 'Oskar' : LEAD, 'Mira', i % 2 ? 'member' : 'recruit')).toBeNull();
    }
    expect(pm.setGuildRank('Oskar', 'Mira', 'recruit')).toBe(GUILD_MEMBER_RANK_LIMIT_REFUSAL);
    expect([...inbox('Mira', 'guild_promoted'), ...inbox('Mira', 'guild_demoted')]).toHaveLength(GUILD_MEMBER_RANK_LIMIT.limit);
    expect(pm.setGuildRank('Quill', 'Mira', 'recruit')).toBe(NOT_IN_A_GUILD);
  });

  it('answers a member\'s request for the log, up to a point, and no one else\'s', () => {
    expect(pm.buildGuildLog('Quill', 0)).toBe(NOT_IN_A_GUILD);
    expect(pm.buildGuildLog('Mira', 0)).toMatchObject({ type: 'guild_log', guildId });
    for (let i = 1; i < GUILD_LOG_REQUEST_BURST; i++) pm.buildGuildLog('Mira', 0);
    expect(typeof pm.buildGuildLog('Mira', 0)).toBe('string');
  });
});

describe('guildMotdSeen', () => {
  it('is remembered per wording', () => {
    const mark = PlayerSession.prototype.markGuildMotdSeen;
    const session = {} as PlayerSession;
    expect(mark.call(session, 'g1:5')).toBe(true);
    expect(mark.call(session, 'g1:5')).toBe(false);
    expect(mark.call(session, 'g1:6')).toBe(true);
  });
});
