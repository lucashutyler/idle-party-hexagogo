import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InnBoardRow, ServerInnBoardMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { InnWindow } from '../src/ui/InnWindow';
import { dismissTop } from '../src/ui/ModalStack';
import { noticeLeftText, ownNoticeText } from '../src/ui/innNoticeText';

const DAY = 24 * 60 * 60_000;
const NOW = new Date(2026, 11, 23, 12).getTime();
const row = (username: string, over: Partial<InnBoardRow> = {}): InnBoardRow => ({ username, className: 'Mage', level: 24, aims: ['level', 'quests'], expiresAt: NOW + 2 * DAY, ...over });
const group = (over: Partial<InnBoardRow> = {}): InnBoardRow => row('Gil', { party: { size: 3, seats: 2, members: [{ className: 'Knight', level: 30 }, { className: 'Bard', level: 4 }, { level: 1 }] }, ...over });

function stateWith(social: Record<string, unknown> = {}, over: Record<string, unknown> = {}): ServerStateMessage {
  return {
    username: 'me', currentMapId: 'm', party: { col: 1, row: 2 },
    social: { party: { id: 'p', members: [{ username: 'me', role: 'owner', gridPosition: 4 }] }, partyAutoAccept: { invites: { friends: true }, requests: {} }, ...social },
    ...over,
  } as unknown as ServerStateMessage;
}

const people = (...roles: string[]) => ({ party: { id: 'p', members: roles.map((role, i) => ({ username: i === 0 ? 'me' : `m${i}`, role, gridPosition: i })) } });

function open(state = stateWith()) {
  const states = new Set<(s: ServerStateMessage) => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const boards = new Set<(m: ServerInnBoardMessage) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const client = {
    lastState: state,
    subscribe: (l: (s: ServerStateMessage) => void) => { l(client.lastState); return on(states)(l); },
    onServerError: on(errors),
    onInnBoard: on(boards),
    sendRequestInnBoard: vi.fn(() => true),
    sendPostInnNotice: vi.fn(() => true),
    sendRemoveInnNotice: vi.fn(() => true),
    sendInviteParty: vi.fn(() => true),
    sendRequestPartyJoin: vi.fn(),
    sendSetPartyAutoAccept: vi.fn(() => true),
  };
  const rooms = { getTileOn: (_map: string, col: number) => (col === 1 ? { name: 'Square', inn: { open: true, name: 'The <Lantern>' } } : { name: 'Road' }) };
  const onPlayer = vi.fn();
  const inn = new InnWindow(client as unknown as GameClient, rooms as never, onPlayer);
  inn.open();
  return {
    client, inn, onPlayer,
    answer: (notices: InnBoardRow[], more = 0) => { for (const l of [...boards]) l({ type: 'inn_board', notices, more }); },
    push: (next: ServerStateMessage) => { client.lastState = next; for (const l of [...states]) l(next); },
    refuse: (message: string, code = 'party_refused') => { for (const l of [...errors]) l(message, code); },
    listening: () => states.size + errors.size + boards.size,
  };
}

const $ = <T extends HTMLElement>(selector: string): T | null => document.querySelector<T>(selector);
const action = (name: string): HTMLButtonElement | null => $(`[data-inn="${name}"]`);
const isOff = (button: HTMLElement | null): boolean => button!.getAttribute('aria-disabled') === 'true';
const board = () => $('.inn-board')!;
function tick(...values: string[]): void {
  for (const value of values) {
    const box = $<HTMLInputElement>(`[name="aim"][value="${value}"]`)!;
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
const submit = () => $('.inn-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => {
  while (dismissTop());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('the inn window', () => {
  it('goes by the inn\'s name and asks for the board once', () => {
    const t = open();
    expect($('.inn-modal')!.getAttribute('aria-label')).toBe('The <Lantern>');
    expect(t.client.sendRequestInnBoard).toHaveBeenCalledTimes(1);
    expect(board().textContent).toContain('Loading');
    t.answer([]);
    expect(board().textContent).toContain('No notices yet');
    action('refresh')!.click();
    expect(t.client.sendRequestInnBoard).toHaveBeenCalledTimes(2);
  });

  it('says so when no answer comes, and when it is refused', () => {
    const t = open();
    vi.advanceTimersByTime(8000);
    expect(board().textContent).toContain('didn\'t answer');
    action('refresh')!.click();
    t.refuse('Too fast', 'rate_limited');
    expect(board().textContent).toContain('Too fast');
    action('refresh')!.click();
    t.refuse('Look only', 'view_only');
    expect(board().textContent).toContain('Look only');
  });

  it('lists players and parties, escaped, with how long and what for', () => {
    const t = open();
    t.answer([row('<i>Ivy', { atOnce: true, guildTag: 'LAN' }), group({ atOnce: true }), row('Old', { expiresAt: NOW })], 2);
    const [ivy, gil] = [...document.querySelectorAll('.inn-row')].map(el => el.textContent!.replace(/\s+/g, ' '));
    expect(board().querySelector('i')).toBeNull();
    expect(ivy).toMatch(/<i>Ivy \[LAN\] 2 days left Mage Lv 24 .*Leveling.*Quests.*Joins at once.*Invite/);
    expect(gil).toMatch(/Party of 3, 2 places free Knight Lv 30, Bard Lv 4, Lv 1.*Says yes at once.*Ask to join/);
    expect(document.querySelectorAll('.inn-row')).toHaveLength(2);
    expect(board().textContent).toContain('2 more notices don\'t fit');
  });

  it('invites once, then shows it is out', () => {
    const t = open();
    t.answer([row('Ivy')]);
    action('invite')!.click();
    expect(t.client.sendInviteParty).toHaveBeenCalledWith('Ivy');
    expect(isOff(action('invite'))).toBe(true);
    action('invite')!.click();
    expect(t.client.sendInviteParty).toHaveBeenCalledTimes(1);
    t.refuse('No');
    expect(isOff(action('invite'))).toBe(false);
    action('invite')!.focus();
    action('invite')!.click();
    t.push(stateWith({ partyOutgoingInvites: [{ targetUsername: 'Ivy', inviterUsername: 'me' }] }));
    expect($('.inn-row-action')!.textContent).toBe('Invited');
    expect(document.activeElement).toBe($('.inn-row-action'));
    expect($('.inn-status')!.textContent).toBe('Invited Ivy');
    action('invite')!.click();
    expect(t.client.sendInviteParty).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a plain member', people('member', 'owner'), /owner or leaders can invite/],
    ['a full party', people('owner', 'member', 'member', 'member', 'member'), /party is full/],
    ['no invite left', { partyOutgoingInvites: [{ targetUsername: 'Zed', inviterUsername: 'me' }] }, /one invite out/],
  ])('turns Invite off with the reason in sight for %s, and still lets them ask', (_who, social, reason) => {
    const t = open(stateWith(social));
    t.answer([row('Ivy'), group()]);
    const invite = $<HTMLButtonElement>('.inn-row-action')!;
    expect(isOff(invite)).toBe(true);
    expect(document.getElementById(invite.getAttribute('aria-describedby')!)!.textContent).toMatch(reason);
    expect(isOff(action('ask'))).toBe(false);
  });

  it('knows a party they asked, one that invited them, and their own', () => {
    const t = open(stateWith({ outgoingJoinRequest: { targetUsername: 'Gil' } }));
    t.answer([group()]);
    expect($('.inn-row-action')!.textContent).toBe('Asked');
    t.push(stateWith({ pendingInvites: [{ inviterUsername: 'Gil', partyId: 'q' }] }));
    expect(board().textContent).toContain('They invited you');
    t.push(stateWith({ party: { id: 'q', members: [{ username: 'Gil', role: 'owner' }, { username: 'me', role: 'member' }] } }));
    expect($('.inn-row-action')!.textContent).toBe('In your party');
  });

  it('puts up a notice with 1 to 3 aims, then closes the form and asks again', () => {
    const t = open();
    action('write')!.click();
    const send = $<HTMLButtonElement>('.inn-form [type="submit"]')!;
    expect(send.disabled).toBe(true);
    tick('level', 'dungeons', 'regular');
    expect($<HTMLInputElement>('[value="quests"]')!.disabled).toBe(true);
    submit();
    expect(t.client.sendPostInnNotice).toHaveBeenCalledWith(['level', 'dungeons', 'regular']);
    expect(send.disabled).toBe(true);
    t.push(stateWith({}, { innNotice: { aims: ['level', 'dungeons', 'regular'], postedAt: NOW, expiresAt: NOW + 3 * DAY } }));
    expect($('.inn-form')!.hidden).toBe(true);
    expect($('.inn-own')!.textContent).toMatch(/on the inn board until Saturday.*Leveling, Dungeons, A regular party/s);
    expect(t.client.sendRequestInnBoard).toHaveBeenCalledTimes(2);

    action('write')!.click();
    expect([...document.querySelectorAll<HTMLInputElement>('[name="aim"]:checked')].map(b => b.value)).toEqual(['level', 'dungeons', 'regular']);
    t.push(t.client.lastState);
    expect($('.inn-form')!.hidden).toBe(false);
    action('cancel')!.click();
    action('remove')!.focus();
    action('remove')!.click();
    expect(t.client.sendRemoveInnNotice).toHaveBeenCalled();
    t.push(stateWith());
    expect(document.activeElement).toBe(action('write'));
  });

  it('saves the auto-accept rule with the notice and keeps its other parts, only for someone alone', () => {
    const t = open();
    action('write')!.click();
    const box = $<HTMLInputElement>('[name="everyone"]')!;
    expect(box.checked).toBe(false);
    box.click();
    tick('level');
    t.push(stateWith());
    expect(box.checked).toBe(true);
    submit();
    expect(t.client.sendSetPartyAutoAccept).not.toHaveBeenCalled();
    t.push(stateWith({}, { innNotice: { aims: ['level'], postedAt: NOW, expiresAt: NOW + 3 * DAY } }));
    expect(t.client.sendSetPartyAutoAccept).toHaveBeenCalledExactlyOnceWith({ invites: { friends: true, everyone: true }, requests: {} });
    action('write')!.click();
    t.push(stateWith(people('owner', 'member')));
    expect($('.inn-everyone')!.hidden).toBe(true);
  });

  it('leaves the auto-accept rule alone on Cancel, on a refused notice, and when it already holds', () => {
    const t = open();
    const box = $<HTMLInputElement>('[name="everyone"]')!;
    action('write')!.click();
    box.click();
    tick('level');
    submit();
    t.refuse('Too fast', 'rate_limited');
    t.push(stateWith());
    action('cancel')!.click();
    t.push(stateWith());
    action('write')!.click();
    expect(box.checked).toBe(false);
    tick('level');
    submit();
    t.push(stateWith({}, { innNotice: { aims: ['level'], postedAt: NOW, expiresAt: NOW + 3 * DAY } }));
    expect(t.client.sendSetPartyAutoAccept).not.toHaveBeenCalled();
  });

  it('words an empty board for who reads it', () => {
    const t = open();
    t.answer([]);
    expect(board().textContent).toContain('Put one up');
    t.push(stateWith({}, { innNotice: { aims: ['level'], postedAt: NOW, expiresAt: NOW + 3 * DAY } }));
    expect(board().textContent).toBe('No other notices yet. Others will find yours here, even while you are away.');
    t.push(stateWith(people('member', 'owner')));
    expect(board().textContent).toBe('No notices yet.');
  });

  it('shows that it is refreshing, and says what came without reading out the board', () => {
    const t = open();
    t.answer([row('Ivy'), row('Old')]);
    expect($('.inn-status')!.textContent).toBe('2 notices');
    expect(document.querySelectorAll('.inn-board[aria-live], .inn-board [aria-live]')).toHaveLength(0);
    action('refresh')!.click();
    action('refresh')!.click();
    expect(t.client.sendRequestInnBoard).toHaveBeenCalledTimes(2);
    expect(action('refresh')!.textContent).toBe('Refreshing…');
    expect(isOff(action('refresh'))).toBe(true);
    t.answer([row('Ivy')]);
    expect(action('refresh')!.textContent).toBe('Refresh');
    expect($('.inn-status')!.textContent).toBe('1 notice');
  });

  it('does not take a refused invite for the board\'s answer', () => {
    const t = open();
    t.answer([row('Ivy')]);
    action('refresh')!.click();
    action('invite')!.click();
    t.refuse('They blocked invites');
    expect(board().textContent).not.toContain('They blocked invites');
  });

  it('lets a plain member read but not post', () => {
    open(stateWith(people('member', 'owner')));
    expect(action('write')).toBeNull();
    expect($('.inn-own')!.textContent).toMatch(/owner or leaders/);
  });

  it('opens a player from their name, and closes when the party leaves or goes into a dungeon', () => {
    const t = open();
    t.answer([row('Ivy')]);
    $('[data-player]')!.click();
    expect(t.onPlayer).toHaveBeenCalledWith('Ivy', $('[data-player]'));
    t.push(stateWith({}, { party: { col: 5, row: 2 } }));
    expect($('.inn-modal')).toBeNull();
    expect(t.listening()).toBe(0);
    t.inn.open();
    expect($('.inn-modal')).toBeNull();
    t.push(stateWith());
    t.inn.open();
    t.push(stateWith({}, { dungeon: {} }));
    expect($('.inn-modal')).toBeNull();
  });
});

describe('notice words', () => {
  it.each([[3 * DAY, '3 days left'], [DAY + 1, '2 days left'], [DAY, '24 hours left'], [60 * 60_000, '1 hour left'], [1, 'Under an hour left']])('%d ms: %s', (ms, text) => {
    expect(noticeLeftText(ms)).toBe(text);
  });

  it('say when a notice ends or why it is hidden', () => {
    const innNotice = { aims: ['level'], postedAt: NOW, expiresAt: NOW + 2 * DAY };
    const words = (social = {}, over = {}) => ownNoticeText(stateWith(social, { innNotice, ...over }), NOW);
    expect(words()).toEqual({ title: 'Your notice is on the inn board until Friday', sub: 'Leveling', isHidden: false });
    expect(words({}, { innNotice: { ...innNotice, expiresAt: NOW + 60_000 } })!.title).toContain('until later today');
    expect(words(people('member', 'owner'))!.sub).toMatch(/^Leveling\. It shows again when you play alone/);
    expect(words(people('owner', 'member'), { dungeon: {} })!.sub).toMatch(/leaves the dungeon/);
    expect(words(people('owner', 'member', 'member', 'member', 'member'))!.sub).toMatch(/free place/);
    const group = (...names: string[]) => ({ dungeonFinder: { step: 'gathering', groupId: 'g', members: names.map(username => ({ username })) } });
    expect(words(people('owner', 'member'), group('me', 'm1', 'x', 'y', 'z'))!.sub).toMatch(/free place/);
    expect(words(people('owner', 'member'), group('me', 'm1', 'x', 'y'))!.isHidden).toBe(false);
    expect(words({ ...people('owner', 'member'), pendingInvites: [{ finder: true }] }, group('me', 'm1', 'x', 'y', 'z'))!.isHidden).toBe(false);
    expect(words({}, group('me', 'x'))!.sub).toMatch(/no dungeon group/);
    expect(words({}, { dungeonFinder: { step: 'queued', dungeonIds: ['d'], since: NOW } })!.isHidden).toBe(false);
    expect(words({}, { innNotice: { ...innNotice, expiresAt: NOW } })).toBeNull();
    expect(words({}, { innNotice: undefined })).toBeNull();
  });
});
