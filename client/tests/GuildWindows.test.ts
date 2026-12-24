import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuildInfo, GuildLogEntry, GuildMemberEntry, ServerGuildLogMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { dismissTop } from '../src/ui/ModalStack';
import { guildHeaderHtml, guildMemberActions, sortGuildMembers } from '../src/ui/guildPanel';
import { guildTagHtml, guildTagOf, taggedNameHtml } from '../src/ui/guildTag';
import { guildLogRowsHtml, guildLogText, openGuildInfoForm, openGuildListingForm, openGuildLog, openGuildMemberRank, openGuildMuteForm, openGuildRankSettings, openGuildTagForm } from '../src/ui/GuildWindows';

const guild = (over: Partial<GuildInfo> = {}): GuildInfo => ({ id: 'g1', name: 'Lanterns', leaderUsername: 'alice', createdAt: 1, ...over });
const member = (username: string, role: GuildMemberEntry['role'] = 'member'): GuildMemberEntry => ({ username, role, joinedAt: 1 });
const MEMBERS = [member('alice', 'leader'), member('oz', 'officer'), member('bob'), member('rex', 'recruit')];

function fakeClient(info: GuildInfo, username = 'alice') {
  const listeners = new Set<(state: ServerStateMessage) => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const logs = new Set<(message: ServerGuildLogMessage) => void>();
  const stateWith = (g: GuildInfo | null, members = MEMBERS, social = {}) => ({ username, social: { guild: g, guildMembers: members, ...social } }) as unknown as ServerStateMessage;
  const client = {
    lastState: stateWith(info),
    subscribe: (l: (state: ServerStateMessage) => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    onServerError: (l: (message: string, code?: string) => void) => { errors.add(l); return () => { errors.delete(l); }; },
    onGuildLog: (l: (message: ServerGuildLogMessage) => void) => { logs.add(l); return () => { logs.delete(l); }; },
    sendSetGuildInfo: vi.fn(() => true),
    sendSetGuildTag: vi.fn(() => true),
    sendSetGuildRank: vi.fn(() => true),
    sendSetGuildPermissions: vi.fn(() => true),
    sendRequestGuildLog: vi.fn(() => true),
    sendSetGuildListing: vi.fn(() => true),
    sendMuteGuildMember: vi.fn(() => true),
  };
  return {
    client,
    game: client as unknown as GameClient,
    push: (g: GuildInfo | null, members = MEMBERS, social = {}) => { for (const l of [...listeners]) l(stateWith(g, members, social)); },
    refuse: (message: string) => { for (const l of [...errors]) l(message, 'guild_refused'); },
    log: (entries: GuildLogEntry[]) => { for (const l of logs) l({ type: 'guild_log', guildId: 'g1', entries }); },
    listening: () => listeners.size + errors.size + logs.size,
  };
}

const dialog = () => document.querySelector<HTMLFormElement>('.guild-form form');
const field = <T extends HTMLElement = HTMLInputElement>(selector: string) => dialog()!.querySelector<T>(selector)!;
const save = () => dialog()!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
const error = () => field('.guild-form-error');

afterEach(() => {
  expect(document.querySelector('form[role]')).toBeNull();
  while (dismissTop());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('guild forms', () => {
  it('sends only what changed and closes once the guild shows it', () => {
    const t = fakeClient(guild({ description: 'About us' }));
    openGuildInfoForm(t.game);
    field<HTMLTextAreaElement>('[name="motd"]').value = ' Raid\nat 8 ';
    save();
    expect(t.client.sendSetGuildInfo).toHaveBeenCalledWith({ motd: 'Raid at 8' });
    save();
    expect(t.client.sendSetGuildInfo).toHaveBeenCalledTimes(1);
    t.push(guild({ description: 'About us' }));
    expect(dialog()).not.toBeNull();
    t.push(guild({ description: 'About us', motd: 'Raid at 8' }));
    expect(dialog()).toBeNull();
    expect(t.listening()).toBe(0);
  });

  it('keeps the text and shows why when the server refuses it, and can send again', () => {
    const t = fakeClient(guild());
    openGuildInfoForm(t.game);
    field<HTMLTextAreaElement>('[name="motd"]').value = 'Hello';
    save();
    t.refuse('No.');
    expect(error().hidden).toBe(false);
    expect(error().textContent).toBe('No.');
    expect(field<HTMLTextAreaElement>('[name="motd"]').value).toBe('Hello');
    save();
    expect(t.client.sendSetGuildInfo).toHaveBeenCalledTimes(2);
  });

  it('says so when offline or when no answer comes', () => {
    vi.useFakeTimers();
    const t = fakeClient(guild());
    openGuildTagForm(t.game);
    field('[name="tag"]').value = 'lan';
    t.client.sendSetGuildTag.mockReturnValueOnce(false);
    save();
    expect(error().textContent).toContain('offline');
    save();
    vi.advanceTimersByTime(8000);
    expect(error().textContent).toContain('No answer');
    expect(field<HTMLButtonElement>('.confirm-ok').disabled).toBe(false);
  });

  it('checks a tag before it is sent, and clears one with an empty box', () => {
    const t = fakeClient(guild({ tag: 'LAN' }));
    openGuildTagForm(t.game);
    field('[name="tag"]').value = 'a!';
    save();
    expect(t.client.sendSetGuildTag).not.toHaveBeenCalled();
    expect(error().hidden).toBe(false);
    field('[name="tag"]').value = ' ';
    save();
    expect(t.client.sendSetGuildTag).toHaveBeenCalledWith('');
  });

  it('closes without sending when nothing changed, and when the player leaves the guild', () => {
    const t = fakeClient(guild());
    openGuildRankSettings(t.game);
    save();
    expect(dialog()).toBeNull();
    expect(t.client.sendSetGuildPermissions).not.toHaveBeenCalled();
    openGuildRankSettings(t.game);
    t.push(null);
    expect(dialog()).toBeNull();
  });

  it('sends the whole set of rank settings', () => {
    const t = fakeClient(guild());
    openGuildRankSettings(t.game);
    field('[name="member"][value="kick"]').checked = true;
    field('[name="joinRank"][value="member"]').checked = false;
    field('[name="joinRank"][value="recruit"]').checked = true;
    save();
    const sent = { officer: ['invite', 'kick', 'promote', 'edit_info', 'applications', 'moderate_chat', 'events', 'war', 'hall'], member: ['invite', 'kick'], recruit: [] };
    expect(t.client.sendSetGuildPermissions).toHaveBeenCalledWith(sent, 'recruit');
    t.push(guild({ permissions: sent as unknown as GuildInfo['permissions'], joinRank: 'recruit' }));
    expect(dialog()).toBeNull();
  });

  it('hides the permissions for guild rooms and hall floors in a world without them, and keeps them', () => {
    const t = fakeClient(guild());
    openGuildRankSettings(t.game);
    expect(document.querySelector('[value="war"]')).toBeNull();
    dismissTop();
    t.client.lastState.social!.guildWarRev = '1';
    openGuildRankSettings(t.game);
    expect(field('[name="officer"][value="war"]').checked).toBe(true);
    expect(document.querySelector('[value="hall"]')).toBeNull();
    dismissTop();
    t.client.lastState.social!.guildHallFloors = true;
    openGuildRankSettings(t.game);
    expect(field('[name="officer"][value="hall"]').checked).toBe(true);
  });

  it('offers guild rooms only in a world that has them', () => {
    const html = (has: boolean) => guildHeaderHtml(guild(), 'member', 4, 2, false, has);
    expect(html(true)).toContain('data-guild-tool="rooms"');
    expect(html(false)).not.toContain('data-guild-tool="rooms"');
  });

  it('unlists the guild and sets its focus', () => {
    const t = fakeClient(guild());
    openGuildListingForm(t.game);
    expect(field('[name="listed"]').checked).toBe(true);
    field('[name="listed"]').checked = false;
    field<HTMLSelectElement>('[name="focus"]').value = 'dungeons';
    save();
    expect(t.client.sendSetGuildListing).toHaveBeenCalledWith(false, 'dungeons');
    t.push(guild({ listed: false, focus: 'dungeons' }));
    expect(dialog()).toBeNull();
  });

  it('mutes for the chosen length and closes once the mute shows', () => {
    const t = fakeClient(guild());
    openGuildMuteForm(t.game, 'bob');
    field('[name="minutes"][value="3"]').checked = true;
    save();
    expect(t.client.sendMuteGuildMember).toHaveBeenCalledWith('bob', null);
    t.push(guild());
    expect(dialog()).not.toBeNull();
    t.push(guild(), MEMBERS, { guildMutes: [{ username: 'bob', until: null }] });
    expect(dialog()).toBeNull();
  });

  it('says a mute covers alliance chat while the guild has an alliance', () => {
    const t = fakeClient(guild());
    openGuildMuteForm(t.game, 'bob');
    expect(dialog()!.textContent).not.toContain('alliance');
    dismissTop();
    t.client.lastState = { ...t.client.lastState, social: { ...t.client.lastState.social, guildAlliance: { id: 'a1' } } } as unknown as ServerStateMessage;
    openGuildMuteForm(t.game, 'bob');
    expect(dialog()!.textContent).toContain('Mute bob in guild and alliance chat?');
    expect(dialog()!.textContent).toContain('They can still read guild and alliance chat');
  });

  it('offers an officer only the ranks below theirs, and no handover', () => {
    const t = fakeClient(guild(), 'oz');
    openGuildMemberRank(t.game, 'bob', vi.fn());
    expect([...dialog()!.querySelectorAll<HTMLInputElement>('[name="rank"]')].map(r => r.value)).toEqual(['member', 'recruit']);
    expect(dialog()!.querySelector('.guild-form-transfer')).toBeNull();
    field('[value="recruit"]').checked = true;
    save();
    expect(t.client.sendSetGuildRank).toHaveBeenCalledWith('bob', 'recruit');
  });

  it('opens nothing for a member the player can\'t act on', () => {
    const t = fakeClient(guild(), 'oz');
    openGuildMemberRank(t.game, 'alice', vi.fn());
    openGuildMemberRank(t.game, 'oz', vi.fn());
    expect(dialog()).toBeNull();
  });

  it('gives the leader the handover, which closes the form first', () => {
    const t = fakeClient(guild());
    const onTransfer = vi.fn();
    openGuildMemberRank(t.game, 'bob', onTransfer);
    field<HTMLButtonElement>('.guild-form-transfer').click();
    expect(dialog()).toBeNull();
    expect(onTransfer).toHaveBeenCalledOnce();
  });
});

describe('guild log', () => {
  const entries: GuildLogEntry[] = [
    { at: 3, kind: 'removed', actor: 'alice', target: '<b>x' },
    { at: 2, kind: 'rank', actor: 'alice', target: 'bob', rank: 'officer' },
    { at: 1, kind: 'joined', actor: 'bob' },
  ];

  it('filters by kind and escapes names', () => {
    const t = fakeClient(guild());
    openGuildLog(t.game);
    expect(t.client.sendRequestGuildLog).toHaveBeenCalledOnce();
    t.log(entries);
    const rows = () => document.querySelectorAll('.guild-log-row').length;
    expect(rows()).toBe(3);
    document.querySelector<HTMLElement>('[data-filter="left"]')!.click();
    expect(rows()).toBe(1);
    expect(document.querySelector('.guild-log-body')!.innerHTML).toContain('&lt;b&gt;x');
    document.querySelector<HTMLElement>('[data-filter="invited"]')!.click();
    expect(document.querySelector('.guild-log-body')!.textContent).toContain('Nothing like that');
    document.querySelector<HTMLElement>('.player-options-close')!.click();
    expect(t.listening()).toBe(0);
  });

  it('offers another try when the log can\'t be had', () => {
    const t = fakeClient(guild());
    openGuildLog(t.game);
    t.refuse('Wait a few seconds.');
    document.querySelector<HTMLElement>('.guild-log-retry')!.click();
    expect(t.client.sendRequestGuildLog).toHaveBeenCalledTimes(2);
  });

  it('says what happened in plain words', () => {
    expect(guildLogText(entries[1])).toBe('alice changed bob\'s rank to Officer.');
    expect(guildLogText({ at: 1, kind: 'info', actor: 'oz', field: 'motd' })).toBe('oz changed the message of the day.');
    expect(guildLogText({ at: 1, kind: 'muted', actor: 'oz', target: 'bob', minutes: 1440 })).toBe('oz muted bob in guild chat for 24 hours.');
    expect(guildLogText({ at: 1, kind: 'muted', actor: 'oz', target: 'bob', minutes: null })).toBe('oz muted bob in guild chat until someone lifts it.');
    expect((['war_won', 'war_kept', 'war_lost', 'war_failed'] as const).map(kind => guildLogText({ at: 1, kind, actor: 'Owls', detail: 'The keep' }))).toEqual([
      'Owls won The keep.', 'Owls kept The keep.', 'Owls lost The keep.', 'Owls attacked The keep and didn\'t take it.',
    ]);
    expect(guildLogText({ at: 1, kind: 'cleared', actor: 'Game staff', field: 'tag' })).toBe('Game staff cleared the guild tag.');
    expect(guildLogText({ at: 1, kind: 'cleared', actor: 'Game staff', field: 'event' })).toBe('Game staff cleared a planned event.');
    expect(guildLogText({ at: 1, kind: 'ally_joined', actor: 'oz', detail: 'Owls' })).toBe('oz made an alliance with Owls.');
    expect(guildLogText({ at: 1, kind: 'ally_ended', actor: 'oz', detail: 'Owls' })).toBe('oz ended the alliance with Owls.');
    expect(guildLogRowsHtml([], 'all')).toContain('Nothing has been recorded yet.');
  });
});

describe('guild panel', () => {
  it('gives each rank only what it can do', () => {
    const can = (own: GuildMemberEntry['role'], target: string) => guildMemberActions(guild(), own, MEMBERS.find(m => m.username === target)!);
    expect(can('leader', 'oz')).toEqual({ changeRank: true, remove: true, moderate: true });
    expect(can('officer', 'bob')).toEqual({ changeRank: true, remove: true, moderate: true });
    expect(can('officer', 'oz')).toEqual({ changeRank: false, remove: false, moderate: false });
    expect(can('officer', 'alice')).toEqual({ changeRank: false, remove: false, moderate: false });
    expect(can('member', 'rex')).toEqual({ changeRank: false, remove: false, moderate: false });
  });

  it('lists online members first, then by rank', () => {
    expect(sortGuildMembers(guild(), MEMBERS, new Set(['rex', 'bob'])).map(m => m.username)).toEqual(['bob', 'rex', 'alice', 'oz']);
  });

  it('escapes the message and description, and folds a long one', () => {
    const html = guildHeaderHtml(guild({ motd: '<img>', motdBy: 'oz', description: `<b>${'x'.repeat(300)}` }), 'member', 4, 2, false);
    expect(html).not.toContain('<img>');
    expect(html).not.toContain('<b>');
    expect(html).toContain('clamped');
    expect(html).toContain('data-username="oz"');
    expect(html).not.toContain('data-guild-tool="info"');
    expect(html).not.toContain('data-guild-tool="ranks"');
    expect(html).toContain('data-guild-tool="log"');
  });

  it('gives the leader one button for all settings, and an officer only the page', () => {
    const tools = (own: 'leader' | 'officer' | 'member') => [...guildHeaderHtml(guild(), own, 4, 2, false).matchAll(/data-guild-tool="(\w+)"/g)].map(m => m[1]);
    expect(tools('leader')).toEqual(['bank', 'achievements', 'log', 'manage']);
    expect(tools('officer')).toEqual(['bank', 'achievements', 'log', 'info']);
    expect(tools('member')).toEqual(['bank', 'achievements', 'log']);
  });

  it('shows the guild\'s level only in a world that has them', () => {
    const html = guildHeaderHtml(guild(), 'member', 4, 2, false, false, 3);
    expect(html).toContain('Guild level 3');
    expect(html).toContain('data-guild-tool="progress"');
    expect(guildHeaderHtml(guild(), 'member', 4, 2, false)).not.toMatch(/Guild level|data-guild-tool="progress"/);
  });
});

describe('guild tag', () => {
  let social: { allPlayers: { username: string; guildTag?: string }[] };
  beforeEach(() => { social = { allPlayers: [{ username: 'bob', guildTag: 'LAN' }, { username: 'alice' }] }; });

  it('comes from the player list, and follows a new list', () => {
    expect(guildTagOf(social, 'bob')).toBe('LAN');
    expect(guildTagOf(social, 'alice')).toBeUndefined();
    expect(guildTagOf(null, 'bob')).toBeUndefined();
    expect(guildTagOf({ allPlayers: [{ username: 'bob' }] }, 'bob')).toBeUndefined();
  });

  it('is escaped, and leaves an untagged name as it was', () => {
    expect(taggedNameHtml('a<b', undefined)).toBe('a&lt;b');
    expect(taggedNameHtml('bob', '<i>')).toContain('[&lt;i&gt;]');
    expect(guildTagHtml(undefined)).toBe('');
  });
});
