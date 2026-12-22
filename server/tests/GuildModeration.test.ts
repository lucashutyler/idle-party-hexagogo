import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GUILD_LOG_STAFF, MIN_GUILD_LEVEL, SERVER_CHAT_CAPS } from '@idle-party-rpg/shared';
import type { ChatMessage, GuildInfo } from '@idle-party-rpg/shared';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import { ReportService } from '../src/moderation/ReportService.js';
import { GUILD_MODERATION_LIMIT_REFUSAL, GUILD_MUTE_LIMIT } from '../src/game/social/ChatRateLimiter.js';
import { GUILD_MESSAGE_NOT_FOUND, NOT_IN_A_GUILD, NOT_IN_YOUR_GUILD, OUTRANKED, REMOVED_TEXT_KEEP_MS } from '../src/game/social/GuildSystem.js';
import { enterAsKnight, fakeWs, itemRulesContent, itemRulesManager } from './itemRulesFixture.js';

const NOTICE = 'Message removed by an officer';

describe('guild chat moderation', () => {
  const people = ['Testy', 'Ofelia', 'Otto', 'Mira', 'Milo', 'Quill'];
  let pm: PlayerManager;
  let id: string;
  const session = (name: string) => pm.getSessionByUsername(name)!;
  const guild = () => pm.guilds.getGuild(id)!;
  const history = (name: string): ChatMessage[] => session(name).getChatHistory();
  const say = (name: string, text: string): string | null => {
    const sent = pm.sendPlayerChat(name, 'guild', id, text);
    return typeof sent === 'string' ? sent : null;
  };
  const lineId = (text: string) => history('Testy').find(m => m.text === text)!.id;
  const line = (name: string, messageId: string) => history(name).find(m => m.id === messageId);

  beforeEach(async () => {
    pm = itemRulesManager(itemRulesContent(), people);
    for (const name of people) await enterAsKnight(pm, name);
    id = (pm.guilds.createGuild('Testy', 'Lanterns', MIN_GUILD_LEVEL) as GuildInfo).id;
    session('Testy').setGuildId(id);
    for (const name of ['Ofelia', 'Otto', 'Mira', 'Milo']) {
      pm.inviteToGuild('Testy', name);
      pm.acceptGuildInvite(name, id);
    }
    pm.setGuildRank('Testy', 'Ofelia', 'officer');
    pm.setGuildRank('Testy', 'Otto', 'officer');
  });

  it('mutes only lower ranks, by a rank with the permission', () => {
    expect(pm.muteGuildMember('Ofelia', 'Testy', 15)).toBe(OUTRANKED);
    expect(pm.muteGuildMember('Ofelia', 'Otto', 15)).toBe(OUTRANKED);
    expect(pm.muteGuildMember('Ofelia', 'Ofelia', 15)).toBe(OUTRANKED);
    expect(pm.muteGuildMember('Mira', 'Milo', 15)).toBe('Your guild rank can\'t moderate guild chat.');
    expect(pm.muteGuildMember('Ofelia', 'Quill', 15)).toBe(NOT_IN_YOUR_GUILD);
    expect(pm.muteGuildMember('Quill', 'Mira', 15)).toBe(NOT_IN_A_GUILD);
    expect(pm.muteGuildMember('Ofelia', 'Mira', 16)).toBe('That isn\'t a mute length.');
    expect(guild().mutes).toBeUndefined();
  });

  it('stops a muted member in guild chat only, until it is lifted', () => {
    expect(pm.muteGuildMember('Ofelia', 'Mira', null)).toBeNull();
    expect(say('Mira', 'hello')).toContain('until your mute is lifted');
    expect(history('Testy').some(m => m.text === 'hello')).toBe(false);
    pm.sendPlayerChat('Mira', 'global', '', 'elsewhere');
    expect(history('Testy').some(m => m.text === 'elsewhere')).toBe(true);
    expect(pm.notifications.getInbox('Mira').some(n => n.eventKey === 'guild_muted')).toBe(true);

    expect(pm.getSocialState('Mira', false).guildMutes).toEqual([{ username: 'Mira', until: null }]);
    expect(pm.getSocialState('Otto', false).guildMutes).toHaveLength(1);
    expect(pm.getSocialState('Milo', false).guildMutes).toEqual([]);

    expect(pm.unmuteGuildMember('Mira', 'Mira')).toBe('Your guild rank can\'t moderate guild chat.');
    expect(pm.unmuteGuildMember('Otto', 'Mira')).toBeNull();
    expect(pm.unmuteGuildMember('Otto', 'Mira')).toBe('They aren\'t muted.');
    expect(say('Mira', 'back')).toBeNull();
    expect(guild().log!.slice(-2)).toMatchObject([{ kind: 'muted', actor: 'Ofelia', target: 'Mira', minutes: null }, { kind: 'unmuted', actor: 'Otto', target: 'Mira' }]);
  });

  it('ends by itself, and is not dodged by leaving or by the message of the day', () => {
    pm.guilds.setPermissions('Testy', { officer: ['moderate_chat'], member: ['edit_info'], recruit: [] }, 'member');
    pm.muteGuildMember('Ofelia', 'Mira', 60);
    expect(pm.setGuildInfo('Mira', { motd: 'Shout' })).toContain('again in');
    expect(pm.setGuildInfo('Mira', { description: 'About us' })).toBeNull();
    pm.leaveGuild('Mira');
    pm.inviteToGuild('Testy', 'Mira');
    pm.acceptGuildInvite('Mira', id);
    expect(say('Mira', 'hello')).toContain('again in');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61 * 60_000);
    expect(pm.guilds.muteRefusal(guild(), 'Mira')).toBeNull();
    pm.guilds.prune();
    expect(guild().mutes).toBeUndefined();
    vi.restoreAllMocks();
  });

  it('lets a new leader speak', () => {
    pm.muteGuildMember('Ofelia', 'Mira', null);
    pm.transferGuildLeadership('Testy', 'Mira');
    expect(say('Mira', 'hello')).toBeNull();
  });

  it('counts mutes toward a limit', () => {
    for (let i = 0; i < GUILD_MUTE_LIMIT.limit; i++) expect(pm.muteGuildMember('Ofelia', 'Mira', 15)).toBeNull();
    expect(pm.unmuteGuildMember('Ofelia', 'Mira')).toBe(GUILD_MODERATION_LIMIT_REFUSAL);
  });

  it('removes a lower rank\'s line for everyone, away or not, and says who in the log', () => {
    say('Mira', 'rude words');
    const messageId = lineId('rude words');
    expect(pm.deleteGuildMessage('Ofelia', messageId)).toBeNull();
    for (const name of ['Testy', 'Ofelia', 'Mira', 'Milo']) expect(line(name, messageId)).toMatchObject({ text: NOTICE, removed: 'officer', senderUsername: 'Mira' });
    expect(guild().log!.at(-1)).toMatchObject({ kind: 'message_removed', actor: 'Ofelia', target: 'Mira' });
    expect(JSON.stringify(guild().log)).not.toContain('rude words');
    expect(pm.syncChatForPlayer('Milo', messageId).removed).toEqual([{ id: messageId, by: 'officer' }]);
    expect(pm.deleteGuildMessage('Ofelia', messageId)).toBe(GUILD_MESSAGE_NOT_FOUND);
  });

  it('refuses higher and equal ranks, other channels, outsiders and the message of the day', () => {
    say('Testy', 'leader line');
    say('Otto', 'officer line');
    say('Mira', 'member line');
    pm.sendPlayerChat('Mira', 'global', '', 'global line');
    pm.setGuildInfo('Testy', { motd: 'Raid at 8' });
    expect(pm.deleteGuildMessage('Ofelia', lineId('leader line'))).toBe(OUTRANKED);
    expect(pm.deleteGuildMessage('Ofelia', lineId('officer line'))).toBe(OUTRANKED);
    expect(pm.deleteGuildMessage('Milo', lineId('member line'))).toBe('Your guild rank can\'t moderate guild chat.');
    expect(pm.deleteGuildMessage('Ofelia', lineId('global line'))).toBe(GUILD_MESSAGE_NOT_FOUND);
    expect(pm.deleteGuildMessage('Testy', lineId('Raid at 8'))).toBe(GUILD_MESSAGE_NOT_FOUND);
    expect(pm.deleteGuildMessage('Quill', lineId('member line'))).toBe(NOT_IN_A_GUILD);
    expect(pm.deleteGuildMessage('Testy', 'nonsense')).toBe(GUILD_MESSAGE_NOT_FOUND);
    expect(history('Milo').some(m => m.removed)).toBe(false);
    expect(pm.deleteGuildMessage('Otto', lineId('officer line'))).toBeNull();
  });

  it('covers someone who has left, and the quote in a mention', () => {
    say('Mira', '@Milo rude words');
    pm.leaveGuild('Mira');
    const quotes = () => pm.notifications.getInbox('Milo').filter(n => n.eventKey === 'chat_mention').map(n => n.body);
    expect(quotes().join()).toContain('rude words');
    expect(pm.deleteGuildMessage('Ofelia', lineId('@Milo rude words'))).toBeNull();
    expect(quotes()).toEqual([NOTICE]);
    expect(line('Mira', lineId(NOTICE))?.removed).toBe('officer');
  });

  it('covers the quote in a mention whose line the reader no longer has', () => {
    say('Mira', '@Milo rude words');
    const messageId = lineId('@Milo rude words');
    for (let i = 0; i < SERVER_CHAT_CAPS.group; i++) {
      session('Milo').addChatMessage({ id: `party-${i}`, channelType: 'party', channelId: 'p', senderUsername: 'Quill', text: 'hi', timestamp: i });
    }
    expect(line('Milo', messageId)).toBeUndefined();
    expect(pm.deleteGuildMessage('Ofelia', messageId)).toBeNull();
    expect(pm.notifications.getInbox('Milo').filter(n => n.eventKey === 'chat_mention').map(n => n.body)).toEqual([NOTICE]);
  });

  it('is applied to a history saved before the removal', async () => {
    say('Mira', 'rude words');
    const saved = session('Milo').toSaveData();
    pm.deleteGuildMessage('Ofelia', lineId('rude words'));
    const later = itemRulesManager(itemRulesContent(), people);
    later.guilds['store'].set(id, guild());
    await later.restoreFromSaveData([saved]);
    expect(later.getSessionByUsername('Milo')!.getChatHistory().map(m => m.text)).toEqual(expect.arrayContaining([NOTICE]));
    expect(JSON.stringify(later.getSessionByUsername('Milo')!.getChatHistory())).not.toContain('rude words');
  });

  it('keeps the words for a report, made before or after, until they run out', async () => {
    const reports = new ReportService({ load: async () => [], save: async () => {} });
    const report = (reporter: string) => reports.submit({ reporter, target: 'Mira', reason: 'spam', details: '', history: pm.reportableHistory(reporter) });
    say('Mira', 'rude words');
    await report('Testy');
    pm.deleteGuildMessage('Ofelia', lineId('rude words'));
    await report('Milo');
    expect(reports.list().map(r => r.messages.map(m => m.text))).toEqual([['rude words'], ['rude words']]);

    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + REMOVED_TEXT_KEEP_MS + 1);
    pm.guilds.prune();
    vi.restoreAllMocks();
    expect(JSON.stringify(guild())).not.toContain('rude words');
    expect(guild().removedMessages).toHaveLength(1);
    expect(pm.reportableHistory('Milo').at(-1)!.text).toBe(NOTICE);
  });

  it('tells open pages at once', async () => {
    say('Mira', 'rude words');
    const messageId = lineId('rude words');
    const ws = fakeWs();
    await pm.login(ws, 'Milo');
    pm.deleteGuildMessage('Ofelia', messageId);
    const sent = vi.mocked(ws.send).mock.calls.map(([payload]) => String(payload));
    expect(sent).toContainEqual(JSON.stringify({ type: 'chat_removed', lines: [{ id: messageId, by: 'officer' }] }));
  });
});

describe('staff clearing guild text', () => {
  let pm: PlayerManager;
  let id: string;
  const guild = () => pm.guilds.getGuild(id)!;

  beforeEach(async () => {
    pm = itemRulesManager(itemRulesContent(), ['Testy', 'Mira']);
    for (const name of ['Testy', 'Mira']) await enterAsKnight(pm, name);
    id = (pm.guilds.createGuild('Testy', 'Lanterns', MIN_GUILD_LEVEL) as GuildInfo).id;
    pm.getSessionByUsername('Testy')!.setGuildId(id);
    pm.setGuildTag('Testy', 'LAN');
    pm.setGuildInfo('Testy', { motd: 'Mean words', description: 'Mean page' });
  });

  it('clears one field, with a log entry, and takes the message out of chat', () => {
    expect(pm.clearGuildText(guild(), 'motd', 'Mean words')).toBe(true);
    expect(guild().info).toMatchObject({ tag: 'LAN', description: 'Mean page' });
    expect(Object.keys(guild().info).filter(key => key.startsWith('motd'))).toEqual([]);
    expect(guild().log!.at(-1)).toMatchObject({ kind: 'cleared', actor: GUILD_LOG_STAFF, field: 'motd' });
    expect(pm.getSessionByUsername('Testy')!.getChatHistory().at(-1)).toMatchObject({ removed: 'staff', text: 'Message removed by the game staff' });
    expect(pm.clearGuildText(guild(), 'description', 'Mean page')).toBe(true);
    expect(pm.clearGuildText(guild(), 'tag', 'LAN')).toBe(true);
    expect(Object.keys(guild().info).sort()).toEqual(['createdAt', 'id', 'leaderUsername', 'name']);
  });

  it('leaves text that was changed since, and text that isn\'t there', () => {
    pm.setGuildInfo('Testy', { motd: 'Nicer words' });
    expect(pm.clearGuildText(guild(), 'motd', 'Mean words')).toBe(false);
    pm.setGuildTag('Testy', '');
    expect(pm.clearGuildText(guild(), 'tag', '')).toBe(false);
    expect(guild().info.motd).toBe('Nicer words');
  });

  it('finds the guild a report is about by id, or by name on an older report', () => {
    expect(pm.guilds.guildOfReport({ id, name: 'Other' })).toBe(guild());
    expect(pm.guilds.guildOfReport({ name: 'Lanterns' })).toBe(guild());
    expect(pm.guilds.guildOfReport({ id: 'gone', name: 'Lanterns' })).toBeUndefined();
    expect(pm.guilds.currentText(guild())).toEqual({ name: 'Lanterns', tag: 'LAN', motd: 'Mean words', description: 'Mean page' });
  });
});
