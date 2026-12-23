import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUILD_ALLIANCE_OFFER_TTL_MS, MAX_GUILD_ALLIANCE_OFFERS_IN, MAX_GUILD_ALLIANCE_OFFERS_OUT, MIN_GUILD_LEVEL, SERVER_CHAT_CAPS } from '@idle-party-rpg/shared';
import type { ChatMessage, ClientGuildAllianceMessage, GuildInfo } from '@idle-party-rpg/shared';
import { NOT_IN_THAT_ALLIANCE, OTHER_GUILDS_MESSAGE } from '../src/game/PlayerManager.js';
import type { PlayerManager } from '../src/game/PlayerManager.js';
import { GUILD_ALLIANCE_LIMIT, GUILD_ALLIANCE_LIMIT_REFUSAL, GUILD_EDIT_LIMIT_REFUSAL } from '../src/game/social/ChatRateLimiter.js';
import {
  ALLIANCE_GUILD_NOT_FOUND, ALLIANCE_NOT_FOUND, ALLIANCE_OFFER_NOT_FOUND, ALLIANCE_OWN_GUILD, ALLIANCE_REFUSED, ALLIANCE_TARGET_UNCLEAR, ALREADY_ALLIED,
  GuildAlliances, TARGET_ALREADY_ALLIED,
} from '../src/game/social/GuildAlliances.js';
import type { AllianceChange } from '../src/game/social/GuildAlliances.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import { GUILD_LEADER_ONLY, GUILD_MESSAGE_NOT_FOUND, GuildSystem, NOT_IN_A_GUILD, RANK_REFUSALS } from '../src/game/social/GuildSystem.js';
import { LANTERNS, NOON, OWLS, WarWorld } from './guildWarFixture.js';

function done(result: AllianceChange | string): AllianceChange {
  if (typeof result === 'string') throw new Error(result);
  return result;
}

describe('guild alliances', () => {
  let now: number;
  let blocks: string[];
  let away: string[];
  let guilds: GuildSystem;
  let alliances: GuildAlliances;
  const found = (leader: string, name: string, tag = ''): string => (guilds.createGuild(leader, name, MIN_GUILD_LEVEL, tag) as GuildInfo).id;
  const guild = (id: string) => guilds.getGuild(id)!;
  const kinds = (id: string) => guild(id).log!.map(entry => entry.kind);
  let lanterns: string;
  let owls: string;

  beforeEach(() => {
    now = 1_000_000_000_000;
    blocks = [];
    away = [];
    guilds = new GuildSystem(new GuildStore(), () => now);
    alliances = new GuildAlliances(guilds, {
      blocked: (a, b) => blocks.includes(`${a}>${b}`) || blocks.includes(`${b}>${a}`),
      isInGame: name => !away.includes(name),
    }, () => now);
    lanterns = found('Lead', 'Lanterns', 'LAN');
    owls = found('Olga', 'Owls', 'OWL');
    guild(lanterns).members.push({ username: 'Mira', joinedAt: 2, role: 'officer' });
  });

  it('are offered, and accepted into both records at once', () => {
    expect(done(alliances.offer('Lead', ' owls ')).allied).toBe(false);
    expect(alliances.offersBy(guild(lanterns))).toEqual([{ guildId: owls, name: 'Owls', tag: 'OWL', leaderUsername: 'Olga', memberCount: 1, createdAt: now }]);
    expect(alliances.offersTo(guild(owls))).toEqual([{ guildId: lanterns, name: 'Lanterns', tag: 'LAN', leaderUsername: 'Lead', memberCount: 2, createdAt: now }]);
    expect(done(alliances.answer('Olga', lanterns, true)).allied).toBe(true);
    const [a, b] = [guild(lanterns).alliance!, guild(owls).alliance!];
    expect(a).toEqual({ id: b.id, guildId: owls, since: now });
    expect(b.guildId).toBe(lanterns);
    expect(alliances.view(guild(lanterns))).toEqual({ id: a.id, since: now, guildId: owls, name: 'Owls', tag: 'OWL', leaderUsername: 'Olga', memberCount: 1 });
    expect(guild(lanterns).log!.at(-1)).toMatchObject({ kind: 'ally_joined', actor: 'Lead', detail: 'Owls' });
    expect(guild(owls).log!.at(-1)).toMatchObject({ kind: 'ally_joined', actor: 'Olga', detail: 'Lanterns' });
  });

  it('are the leader\'s alone to make and end', () => {
    expect(alliances.offer('Mira', 'Owls')).toBe(GUILD_LEADER_ONLY);
    expect(alliances.offer('Nobody', 'Owls')).toBe(NOT_IN_A_GUILD);
    done(alliances.offer('Olga', 'Lanterns'));
    expect(alliances.answer('Mira', owls, true)).toBe(GUILD_LEADER_ONLY);
    done(alliances.answer('Lead', owls, true));
    expect(alliances.end('Mira', guild(lanterns).alliance!.id)).toBe(GUILD_LEADER_ONLY);
  });

  it('find the other guild by its whole name or tag, and never guess', () => {
    expect(alliances.offer('Lead', 'Ow')).toBe(ALLIANCE_GUILD_NOT_FOUND);
    expect(alliances.offer('Lead', '')).toBe(ALLIANCE_GUILD_NOT_FOUND);
    expect(alliances.offer('Lead', 'lan')).toBe(ALLIANCE_OWN_GUILD);
    const poser = found('Pia', 'OWL');
    expect(alliances.offer('Lead', 'owl')).toBe(ALLIANCE_TARGET_UNCLEAR);
    expect(done(alliances.offer('Lead', '[owl]')).other.info.id).toBe(owls);
    expect(done(alliances.offer('Pia', 'LAN')).guild.info.id).toBe(poser);
    expect(done(alliances.offer('Olga', 'owl')).other.info.id).toBe(poser);
  });

  it('are one to a guild: accepting closes every other offer of both', () => {
    const third = found('Tess', 'Thorns');
    const fourth = found('Finn', 'Ferns');
    done(alliances.offer('Lead', 'Owls'));
    done(alliances.offer('Tess', 'Owls'));
    done(alliances.offer('Lead', 'Ferns'));
    done(alliances.offer('Tess', 'Lanterns'));
    done(alliances.offer('Olga', 'Ferns'));
    done(alliances.answer('Olga', lanterns, true));
    expect(alliances.answer('Olga', third, true)).toBe(ALLIANCE_OFFER_NOT_FOUND);
    expect(alliances.answer('Finn', lanterns, true)).toBe(ALLIANCE_OFFER_NOT_FOUND);
    for (const id of [lanterns, owls, third, fourth]) expect(guild(id).allianceOffers).toBeUndefined();
    expect(alliances.offer('Lead', 'Thorns')).toBe(ALREADY_ALLIED);
    expect(alliances.offer('Tess', 'Owls')).toBe(TARGET_ALREADY_ALLIED);
  });

  it('begin when both have offered', () => {
    done(alliances.offer('Lead', 'Owls'));
    expect(alliances.offer('Lead', 'OWL')).toBe('You\'ve already sent that guild an offer.');
    expect(done(alliances.offer('Olga', 'Lanterns')).allied).toBe(true);
    expect(guild(lanterns).alliance?.guildId).toBe(owls);
  });

  it('can be declined, withdrawn, or run out after a week', () => {
    done(alliances.offer('Lead', 'Owls'));
    done(alliances.answer('Olga', lanterns, false));
    expect(guild(owls).allianceOffers).toBeUndefined();
    done(alliances.offer('Lead', 'Owls'));
    done(alliances.withdraw('Lead', owls));
    expect(alliances.withdraw('Lead', owls)).toBe(ALLIANCE_OFFER_NOT_FOUND);
    done(alliances.offer('Lead', 'Owls'));
    now += GUILD_ALLIANCE_OFFER_TTL_MS;
    expect(alliances.answer('Olga', lanterns, true)).toBe(ALLIANCE_OFFER_NOT_FOUND);
    expect(alliances.offersBy(guild(lanterns))).toEqual([]);
    alliances.prune();
    expect(guild(owls).allianceOffers).toBeUndefined();
    expect(guild(lanterns).alliance ?? guild(owls).alliance).toBeUndefined();
  });

  it('have a limit on offers out and in', () => {
    for (let i = 0; i < MAX_GUILD_ALLIANCE_OFFERS_OUT; i++) {
      found(`T${i}`, `Target ${i}`);
      done(alliances.offer('Lead', `Target ${i}`));
    }
    expect(alliances.offer('Lead', 'Owls')).toContain('Withdraw one first');
    for (let i = 0; i < MAX_GUILD_ALLIANCE_OFFERS_IN; i++) {
      found(`A${i}`, `Asker ${i}`);
      done(alliances.offer(`A${i}`, 'Owls'));
    }
    found('Late', 'Latecomers');
    expect(alliances.offer('Late', 'Owls')).toBe(ALLIANCE_REFUSED);
  });

  it('count only the offers the leader can see towards the ones waiting', () => {
    for (let i = 0; i < MAX_GUILD_ALLIANCE_OFFERS_IN; i++) {
      found(`A${i}`, `Asker ${i}`);
      done(alliances.offer(`A${i}`, 'Owls'));
    }
    expect(alliances.offer('Lead', 'Owls')).toBe(ALLIANCE_REFUSED);
    blocks = ['Olga>A0'];
    done(alliances.offer('Lead', 'Owls'));
    expect(alliances.offersTo(guild(owls))).toHaveLength(MAX_GUILD_ALLIANCE_OFFERS_IN);
    expect(alliances.offersBy(guilds.getPlayerGuild('A0')!)).toHaveLength(1);
    found('Late', 'Latecomers');
    expect(alliances.offer('Late', 'Owls')).toBe(ALLIANCE_REFUSED);
  });

  it('don\'t show an asked guild\'s leader and size while it is unlisted, until it accepts', () => {
    guilds.setListing('Olga', false, null);
    done(alliances.offer('Lead', 'Owls'));
    expect(alliances.offersBy(guild(lanterns))).toEqual([{ guildId: owls, name: 'Owls', tag: 'OWL', createdAt: now }]);
    expect(alliances.offersTo(guild(owls))).toMatchObject([{ leaderUsername: 'Lead', memberCount: 2 }]);
    done(alliances.answer('Olga', lanterns, true));
    expect(alliances.view(guild(lanterns))).toMatchObject({ leaderUsername: 'Olga', memberCount: 1 });
  });

  it('give the same answer for a block and for a leader who is away', () => {
    blocks = ['Olga>Lead'];
    expect(alliances.offer('Lead', 'Owls')).toBe(ALLIANCE_REFUSED);
    expect(alliances.offer('Olga', 'Lanterns')).toBe(ALLIANCE_REFUSED);
    blocks = [];
    away = ['Olga'];
    expect(alliances.offer('Lead', 'Owls')).toBe(ALLIANCE_REFUSED);
  });

  it('hide an offer once either leader blocks the other, until someone else leads', () => {
    done(alliances.offer('Lead', 'Owls'));
    blocks = ['Lead>Olga'];
    expect(alliances.offersTo(guild(owls))).toEqual([]);
    expect(alliances.answer('Olga', lanterns, true)).toBe(ALLIANCE_OFFER_NOT_FOUND);
    expect(alliances.offersBy(guild(lanterns))).toHaveLength(1);
    guilds.transferLeadership('Lead', 'Mira');
    expect(alliances.offersTo(guild(owls))).toMatchObject([{ leaderUsername: 'Mira' }]);
    expect(done(alliances.answer('Olga', lanterns, true)).allied).toBe(true);
    expect(guild(lanterns).log!.at(-1)).toMatchObject({ kind: 'ally_joined', actor: 'Lead' });
  });

  it('end for both at once, and an old window can\'t end a newer one', () => {
    done(alliances.offer('Lead', 'Owls'));
    done(alliances.answer('Olga', lanterns, true));
    const first = guild(owls).alliance!.id;
    done(alliances.end('Olga', first));
    expect(guild(lanterns).alliance ?? guild(owls).alliance).toBeUndefined();
    for (const id of [lanterns, owls]) expect(guild(id).log!.at(-1)).toMatchObject({ kind: 'ally_ended', actor: 'Olga' });
    done(alliances.offer('Lead', 'Owls'));
    done(alliances.answer('Olga', lanterns, true));
    expect(alliances.end('Lead', first)).toBe(ALLIANCE_NOT_FOUND);
    expect(guild(lanterns).alliance?.guildId).toBe(owls);
  });

  it('end, with every offer, when a guild closes', () => {
    found('Tess', 'Thorns');
    done(alliances.offer('Olga', 'Thorns'));
    done(alliances.offer('Olga', 'Lanterns'));
    guilds.leaveGuild('Olga');
    expect(guilds.getAll().flatMap(g => g.allianceOffers ?? [])).toEqual([]);

    const nests = found('Olga', 'Nests');
    done(alliances.offer('Lead', 'Nests'));
    done(alliances.answer('Olga', lanterns, true));
    guilds.leaveGuild('Mira');
    expect(guild(lanterns).alliance?.guildId).toBe(nests);
    guilds.leaveGuild('Olga');
    expect(guild(lanterns).alliance).toBeUndefined();
    expect(kinds(lanterns).at(-1)).toBe('ally_ended');
  });
});

describe('guild alliances in the game', () => {
  let w: WarWorld;
  let pm: PlayerManager;
  const act = (name: string, msg: ClientGuildAllianceMessage): string | null => pm.handleGuildAlliance(name, msg);
  const ally = (): string => {
    expect(act('Ada', { type: 'offer_guild_alliance', target: 'Owls' })).toBeNull();
    expect(act('Dee', { type: 'answer_guild_alliance', guildId: w.lanterns, accept: true })).toBeNull();
    return w.guild(w.owls).alliance!.id;
  };
  const say = (name: string, id: string, text: string): string | null => pm.sendPlayerChat(name, 'alliance', id, text);
  const history = (name: string): ChatMessage[] => w.session(name).getChatHistory();
  const heard = (text: string): string[] => [...LANTERNS, ...OWLS, 'Gil'].filter(name => history(name).some(m => m.text === text));
  const social = (name: string) => pm.getSocialState(name, false);
  const inbox = (name: string, eventKey: string) => pm.notifications.getInbox(name).filter(entry => entry.eventKey === eventKey);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOON);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    w = new WarWorld();
    await w.start();
    pm = w.pm;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('show offers to the leaders only, and tell everyone when one is accepted', () => {
    expect(act('Ada', { type: 'offer_guild_alliance', target: 'Owls' })).toBeNull();
    expect(social('Dee').guildAllianceOffers).toMatchObject([{ guildId: w.lanterns, name: 'Lanterns' }]);
    expect(social('Ada').ownGuildAllianceOffers).toMatchObject([{ guildId: w.owls, name: 'Owls' }]);
    for (const name of ['Bo', 'Eve', 'Gil']) expect(social(name)).toMatchObject({ guildAllianceOffers: undefined, ownGuildAllianceOffers: undefined });
    expect(inbox('Dee', 'guild_alliance_offered')).toHaveLength(1);
    expect(inbox('Eve', 'guild_alliance_offered')).toEqual([]);

    expect(act('Dee', { type: 'answer_guild_alliance', guildId: w.lanterns, accept: true })).toBeNull();
    for (const name of LANTERNS) expect(social(name).guildAlliance).toMatchObject({ guildId: w.owls, name: 'Owls', memberCount: 3 });
    for (const name of OWLS) expect(social(name).guildAlliance).toMatchObject({ guildId: w.lanterns });
    expect(social('Gil').guildAlliance).toBeUndefined();
    expect(inbox('Eve', 'guild_alliance_changed')).toMatchObject([{ title: 'New alliance' }]);
    expect(inbox('Dee', 'guild_alliance_changed')).toEqual([]);
  });

  it('carry chat to both guilds and nobody else, until they end', () => {
    expect(say('Ada', 'nothing', 'too early')).toBe(NOT_IN_THAT_ALLIANCE);
    const id = ally();
    expect(say('Bo', id, 'hello owls')).toBeNull();
    expect(heard('hello owls')).toEqual([...LANTERNS, ...OWLS]);
    expect(history('Eve').at(-1)).toMatchObject({ channelType: 'alliance', channelId: id, senderUsername: 'Bo' });
    expect(say('Gil', id, 'let me in')).toBe(NOT_IN_THAT_ALLIANCE);
    expect(pm.sendPlayerChat('Bo', 'guild', w.guild(w.lanterns).info.id, 'just us')).toBeNull();
    expect(heard('just us')).toEqual(LANTERNS);

    expect(act('Dee', { type: 'end_guild_alliance', allianceId: id })).toBeNull();
    expect(say('Bo', id, 'still there?')).toBe(NOT_IN_THAT_ALLIANCE);
    expect(heard('still there?')).toEqual([]);
    expect(social('Bo').guildAlliance).toBeUndefined();
    expect(inbox('Bo', 'guild_alliance_changed').map(n => n.title)).toEqual(expect.arrayContaining(['New alliance', 'Alliance ended']));

    const next = ally();
    expect(say('Bo', id, 'old window')).toBe(NOT_IN_THAT_ALLIANCE);
    expect(say('Bo', next, 'new window')).toBeNull();
  });

  it('let a member who leaves neither post nor read', () => {
    const id = ally();
    expect(pm.leaveGuild('Eve')).toBeNull();
    expect(say('Eve', id, 'one more thing')).toBe(NOT_IN_THAT_ALLIANCE);
    say('Ada', id, 'after Eve');
    expect(heard('after Eve')).not.toContain('Eve');
  });

  it('keep lines from whoever blocked the sender', () => {
    const id = ally();
    pm.blockPlayer('Eve', 'Ada', 'all');
    expect(say('Ada', id, 'good evening')).toBeNull();
    expect(heard('good evening')).not.toContain('Eve');
    const line = history('Fay').find(m => m.text === 'good evening')!.id;
    expect(pm.reactToChat('Fay', line, '👍', true)).toBeNull();
    expect(history('Ada').find(m => m.id === line)!.reactions).toHaveLength(1);
  });

  it('count a mute in guild chat, for lines and reactions', () => {
    const id = ally();
    say('Dee', id, 'react to me');
    const line = history('Bo').find(m => m.text === 'react to me')!.id;
    expect(pm.muteGuildMember('Ada', 'Bo', 15)).toBeNull();
    expect(say('Bo', id, 'hm')).toContain('You can post in guild or alliance chat again');
    expect(pm.reactToChat('Bo', line, '👍', true)).toContain('You can post in guild or alliance chat again');
    expect(inbox('Bo', 'guild_muted')[0]!.body).toContain('guild or alliance chat');
    expect(pm.muteGuildMember('Dee', 'Bo', 15)).toBe('They aren\'t in your guild.');
  });

  it('leave a newest notice that is right after a quick end and a new start', () => {
    const newest = (name: string) => inbox(name, 'guild_alliance_changed').reduce((a, b) => (b.createdAt >= a.createdAt ? b : a)).title;
    act('Dee', { type: 'end_guild_alliance', allianceId: ally() });
    vi.setSystemTime(Date.now() + 1000);
    expect(newest('Bo')).toBe('Alliance ended');
    ally();
    expect(newest('Bo')).toBe('New alliance');
    expect(inbox('Bo', 'guild_alliance_changed')).toHaveLength(3);
  });

  it('let a guild take down lines of someone who has left it, and the other guild still not', () => {
    const id = ally();
    say('Bo', id, 'spam and goodbye');
    const line = history('Ada').find(m => m.text === 'spam and goodbye')!.id;
    expect(pm.kickGuildMember('Ada', 'Bo')).toBeNull();
    expect(pm.deleteGuildMessage('Dee', line)).toBe(OTHER_GUILDS_MESSAGE);
    expect(pm.deleteGuildMessage('Ada', line)).toBeNull();
    for (const name of ['Ada', 'Bo', 'Dee', 'Eve']) expect(history(name).find(m => m.id === line)).toMatchObject({ removed: 'officer' });
  });

  it('let a guild take down only its own members\' lines, for everyone', () => {
    const id = ally();
    say('Bo', id, 'something rude');
    const line = history('Bo').find(m => m.text === 'something rude')!.id;
    expect(pm.deleteGuildMessage('Dee', line)).toBe(OTHER_GUILDS_MESSAGE);
    expect(pm.deleteGuildMessage('Cy', line)).toBe(RANK_REFUSALS.moderate_chat);
    expect(pm.deleteGuildMessage('Ada', line)).toBeNull();
    for (const name of [...LANTERNS, ...OWLS]) expect(history(name).find(m => m.id === line)).toMatchObject({ removed: 'officer' });
    expect(pm.reportableHistory('Eve').find(m => m.id === line)?.text).toBe('something rude');

    say('Bo', id, 'and again');
    const second = history('Ada').find(m => m.text === 'and again')!.id;
    act('Ada', { type: 'end_guild_alliance', allianceId: id });
    expect(pm.deleteGuildMessage('Ada', second)).toBe(GUILD_MESSAGE_NOT_FOUND);
  });

  it('limit offers and other changes, but never ending one', () => {
    for (let i = 0; i < GUILD_ALLIANCE_LIMIT.limit; i++) {
      expect(act('Ada', { type: 'offer_guild_alliance', target: 'Owls' })).toBeNull();
      expect(act('Ada', { type: 'withdraw_guild_alliance', guildId: w.owls })).toBeNull();
    }
    expect(inbox('Dee', 'guild_alliance_offered')).toHaveLength(1);
    expect(act('Ada', { type: 'offer_guild_alliance', target: 'Owls' })).toBe(GUILD_ALLIANCE_LIMIT_REFUSAL);
    act('Dee', { type: 'offer_guild_alliance', target: 'Lanterns' });
    vi.spyOn(pm['guildEditLimits'], 'allows').mockReturnValue(false);
    expect(act('Ada', { type: 'answer_guild_alliance', guildId: w.owls, accept: true })).toBe(GUILD_EDIT_LIMIT_REFUSAL);
    vi.mocked(pm['guildEditLimits'].allows).mockRestore();
    act('Ada', { type: 'answer_guild_alliance', guildId: w.owls, accept: true });
    vi.spyOn(pm['guildEditLimits'], 'allows').mockReturnValue(false);
    expect(act('Ada', { type: 'end_guild_alliance', allianceId: w.guild(w.owls).alliance!.id })).toBeNull();
  });

  it('refuse a leader who blocked the other, without saying why', () => {
    pm.blockPlayer('Dee', 'Ada', 'dm');
    expect(act('Ada', { type: 'offer_guild_alliance', target: 'Owls' })).toBe(ALLIANCE_REFUSED);
    expect(inbox('Dee', 'guild_alliance_offered')).toEqual([]);
  });

  it('tell the other guild when one closes', () => {
    ally();
    for (const name of ['Bo', 'Cy', 'Ada']) expect(pm.leaveGuild(name)).toBeNull();
    expect(w.guild(w.lanterns)).toBeUndefined();
    expect(social('Fay').guildAlliance).toBeUndefined();
    expect(inbox('Fay', 'guild_alliance_changed').map(n => n.title)).toContain('Alliance ended');
  });

  it('survive a restart', async () => {
    const id = ally();
    await w.save();
    await w.boot();
    pm = w.pm;
    expect(social('Ada').guildAlliance?.id).toBe(id);
    expect(say('Ada', id, 'back again')).toBeNull();
    expect(heard('back again')).toEqual([...LANTERNS, ...OWLS]);
  });

  it('change nothing about guild rooms, and show no ally a team', () => {
    const room = (name: string) => pm.buildGuildWar(name, { answering: true });
    expect(w.assign('Ada', 'keep', 'Bo')).toBeNull();
    const before = [room('Ada'), room('Dee')];
    const id = ally();
    expect([room('Ada'), room('Dee')]).toEqual(before);
    expect(Object.keys(social('Dee').guildAlliance!).sort()).toEqual(['guildId', 'id', 'leaderUsername', 'memberCount', 'name', 'since']);
    expect(w.assign('Dee', 'keep', 'Eve')).toBeNull();
    expect(inbox('Dee', 'guild_war_assigned')).toEqual([]);
    expect(id).toBeTruthy();
  });

  it('share the space party and guild lines have in the history', () => {
    const id = ally();
    for (let i = 0; i <= SERVER_CHAT_CAPS.group; i++) {
      w.session('Bo').addChatMessage({ id: `l${i}`, channelType: 'alliance', channelId: id, senderUsername: 'Dee', text: 'x', timestamp: i });
    }
    expect(history('Bo').filter(m => m.channelType === 'alliance')).toHaveLength(SERVER_CHAT_CAPS.group);
  });
});
