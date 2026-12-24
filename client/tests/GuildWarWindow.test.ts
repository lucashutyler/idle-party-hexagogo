import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  GuildWarBattleLog, GuildWarHistoryEntry, GuildWarRoomView, ServerGuildWarHistoryMessage, ServerGuildWarMessage, ServerStateMessage, WarGuildRef,
} from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { openGuildWar, warHistoryHtml, warStandingsHtml } from '../src/ui/GuildWarWindow';
import { openGuildWarBattle } from '../src/ui/GuildWarBattleWindow';
import { lockedDraft, sameTeam, takeOff, tapCell, tapMember } from '../src/ui/GuildWarTeamEditor';
import { battleClockText, battleInText, battleReasonText, guildRoomButtonHtml, guildRoomSummary, ownerText, rewardText } from '../src/ui/guildWarText';
import { dismissTop } from '../src/ui/ModalStack';
import { guildWarFeed } from '../src/ui/guildWarFeed';
import { setVisitingFrom } from '../src/ui/visiting';
import { unnamedControls } from './accessibleNames';

const NOW = Date.UTC(2026, 5, 10, 12);
const HOUR = 3_600_000;
const LAN: WarGuildRef = { guildId: 'g1', name: 'Lanterns', tag: 'LAN' };
const OWL: WarGuildRef = { guildId: 'g2', name: 'Owls & <b>', tag: 'OWL' };
const ITEMS = { gem: { id: 'gem', name: 'Test gem', rarity: 'common' as const, value: 1 } };

const room = (roomId: string, extra: Partial<GuildWarRoomView> = {}): GuildWarRoomView =>
  ({ roomId, mapId: 'overworld', name: `The ${roomId}`, reward: { gold: 1500, to: 'bank' }, ...extra });

const war = (over: Partial<ServerGuildWarMessage> = {}): ServerGuildWarMessage => ({
  type: 'guild_war', nextAt: NOW + 3 * HOUR, lockAt: NOW + 2 * HOUR, locked: false,
  maxRoomsPerGuild: 3, minMemberHours: 24, minFighterLevel: 10, minGuildMembers: 3,
  rooms: [room('mill', { owner: OWL, days: 1 }), room('keep', { owner: LAN, days: 4, team: [{ username: 'bob', position: 5 }] })],
  itemDefinitions: ITEMS,
  guild: {
    guildId: 'g1', ready: false, canAssign: true, roomsUsed: 1,
    members: ['ann', 'bob', 'cat', 'dan', 'eve', 'fay'].map((username, i) => ({ username, className: 'Knight', level: 10 + i })),
  },
  ...over,
});

function fakeClient() {
  const sets = { state: new Set<(s: ServerStateMessage) => void>(), error: new Set<(m: string, c?: string) => void>(), war: new Set<(m: ServerGuildWarMessage) => void>(), history: new Set<(m: ServerGuildWarHistoryMessage) => void>() };
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const stateWith = (social: object = {}) => ({
    username: 'ann', guildWarRooms: [],
    social: { guild: { id: 'g1', name: 'Lanterns' }, guildWarRev: '1', guildMembers: ['ann', 'bob', 'cat'].map(username => ({ username, role: 'member', joinedAt: 1 })), ...social },
  }) as unknown as ServerStateMessage;
  const client = {
    lastState: stateWith(),
    subscribe: on(sets.state), onServerError: on(sets.error), onGuildWar: on(sets.war), onGuildWarHistory: on(sets.history),
    sendRequestGuildWar: vi.fn(() => true),
    sendSetGuildWarReady: vi.fn((_ready: boolean) => true),
    sendSetGuildWarTeam: vi.fn((_roomId: string, _fighters: unknown) => true),
    sendRequestGuildWarHistory: vi.fn((_roomId?: string, _before?: number) => true),
  };
  return {
    client, game: client as unknown as GameClient,
    push: (social: object) => { client.lastState = stateWith(social); for (const l of [...sets.state]) l(client.lastState); },
    refuse: (message: string, code = 'guild_refused') => { for (const l of [...sets.error]) l(message, code); },
    war: (over: Partial<ServerGuildWarMessage> = {}) => { for (const l of [...sets.war]) l(war(over)); },
    history: (over: Partial<ServerGuildWarHistoryMessage> = {}) => { for (const l of [...sets.history]) l({ type: 'guild_war_history', entries: [], more: false, leaderboard: [], ...over }); },
  };
}

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const text = () => document.body.textContent!.replace(/\s+/g, ' ');

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => {
  while (dismissTop());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function opened(over: Partial<ServerGuildWarMessage> = {}, options = {}) {
  const t = fakeClient();
  openGuildWar(t.game, options);
  vi.advanceTimersByTime(0);
  t.war(over);
  return t;
}

describe('guild rooms window', () => {
  it('asks for nothing on a visit to another world and says why', () => {
    setVisitingFrom('Eastmarch');
    try {
      const { client, game, push } = fakeClient();
      const feed = guildWarFeed(game);
      for (let i = 0; i < 60; i++) {
        feed.ensure();
        push({});
        vi.advanceTimersByTime(1_000);
      }
      openGuildWar(game, { roomId: 'mill' });
      vi.advanceTimersByTime(60_000);
      expect(client.sendRequestGuildWar).not.toHaveBeenCalled();
      expect(client.sendRequestGuildWarHistory).not.toHaveBeenCalled();
      expect(text()).toContain('Guild business waits for you in Eastmarch.');
    } finally {
      setVisitingFrom(undefined);
    }
  });

  it('lists own rooms first, says when the next battle is and counts down', () => {
    const t = opened();
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(1);
    expect(all('.war-room-name').map(el => el.textContent)).toEqual(['The keep', 'The mill']);
    expect(text()).toContain('Held by your guild for 4 days');
    expect(text()).toContain('Defending with 1 fighter');
    expect(text()).toContain('Held by Owls & <b> [OWL] for 1 day');
    expect(text()).toContain('in 3 h');
    expect(text()).toContain('Teams lock 1 h before, in 2 h.');
    expect(unnamedControls()).toEqual([]);
    vi.advanceTimersByTime(HOUR);
    expect(text()).toContain('in 2 h');
  });

  it('asks again when the revision or who is ready changes, but not on every push', () => {
    const t = opened();
    vi.advanceTimersByTime(5000);
    t.push({});
    vi.advanceTimersByTime(5000);
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(1);
    t.push({ guildWarRev: '2' });
    vi.advanceTimersByTime(0);
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(2);
    t.war();
    t.push({ guildWarRev: '2', guildMembers: [{ username: 'bob', role: 'member', joinedAt: 1, warReady: true }] });
    vi.advanceTimersByTime(1000);
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(3);
  });

  it('asks once more when it opens again, and now and then while it is open', () => {
    const t = opened();
    dismissTop();
    vi.advanceTimersByTime(HOUR);
    openGuildWar(t.game);
    expect(all('.war-room')).toHaveLength(2);
    vi.advanceTimersByTime(0);
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(2);
    t.war();
    vi.advanceTimersByTime(30_000);
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(30_000);
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(3);
  });

  it('tries again when a newer answer is refused or lost', () => {
    const t = opened();
    vi.advanceTimersByTime(5000);
    t.push({ guildWarRev: '2' });
    vi.advanceTimersByTime(0);
    t.refuse('Slow down.', 'rate_limited');
    vi.advanceTimersByTime(8000);
    t.push({ guildWarRev: '2' });
    vi.advanceTimersByTime(0);
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(3);
    expect(all('.war-room')).toHaveLength(2);
  });

  it('keeps keyboard focus on the switch, and moves it into a room and back to its row', () => {
    const t = opened();
    one('.war-ready').focus();
    one('.war-ready').click();
    expect(document.activeElement).toBe(one('.war-ready'));
    one('.war-ready').click();
    expect(t.client.sendSetGuildWarReady).toHaveBeenCalledTimes(1);
    t.war({ guild: { ...war().guild!, ready: true } });
    expect(document.activeElement).toBe(one('.war-ready'));
    one('[data-room-id="mill"]').click();
    expect(document.activeElement).toBe(one('.war-back'));
    dismissTop();
    expect(document.activeElement).toBe(one('[data-room-id="mill"]'));
  });

  it('starts headings with a capital in rooms without a name', () => {
    opened({ rooms: [room('x', { name: 'a room in The Fens' })] });
    expect(one('.war-room-name').textContent).toBe('A room in The Fens');
    one('.war-room').click();
    expect(one('.war-detail-name').textContent).toBe('A room in The Fens');
    one('.war-pick').click();
    expect(one('.war-team-modal .player-options-title').textContent).toBe('A room in The Fens');
  });

  it('shows a refusal with a way to try again', () => {
    const t = fakeClient();
    openGuildWar(t.game);
    vi.advanceTimersByTime(0);
    t.refuse('Slow down.', 'rate_limited');
    expect(text()).toContain('Slow down.');
    one('.guild-log-retry').click();
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(2);
    t.war();
    expect(all('.war-room')).toHaveLength(2);
  });

  it('turns Fight for my guild on and waits for the answer', () => {
    const t = opened();
    expect(one('.war-ready').getAttribute('aria-checked')).toBe('false');
    one('.war-ready').click();
    expect(t.client.sendSetGuildWarReady).toHaveBeenCalledWith(true);
    expect(one('.war-ready').getAttribute('aria-disabled')).toBe('true');
    t.war({ guild: { ...war().guild!, ready: true } });
    expect(one('.war-ready').getAttribute('aria-checked')).toBe('true');
    expect(one('.war-ready').hasAttribute('aria-disabled')).toBe(false);
  });

  it('offers no switch and no team without a guild', () => {
    opened({ guild: undefined });
    expect(one('.war-ready')).toBeNull();
    expect(text()).toContain('Join a guild to fight for these rooms.');
    one('.war-room').click();
    expect(one('.war-pick')).toBeNull();
  });

  it('opens on a room, asks for its history, and Back returns to the list', () => {
    const showRoom = vi.fn();
    const t = opened({}, { roomId: 'mill', showRoom });
    expect(t.client.sendRequestGuildWarHistory).toHaveBeenCalledWith('mill', undefined);
    t.history({ roomId: 'mill', entries: [{ id: 3, day: '2026-06-09', room: { roomId: 'mill', name: 'The mill' }, from: LAN, to: OWL } as GuildWarHistoryEntry] });
    expect(one('.war-entry-result').textContent).toBe('Owls & <b> [OWL] took it from Lanterns [LAN]');
    expect(text()).toContain('Teams show here once they lock.');
    dismissTop();
    expect(all('.war-room')).toHaveLength(2);
    all('.war-room')[1].click();
    one('.war-show').click();
    expect(showRoom).toHaveBeenCalledWith('mill');
    expect(one('.war-modal')).toBeNull();
  });

  it('shows the locked line-ups, own guild once', () => {
    const fighter = (username: string) => ({ username, position: 4 as const, className: 'Mage' as const, level: 12 });
    opened({ locked: true, rooms: [room('mill', { owner: OWL, days: 1, team: [{ username: 'bob', position: 4 }], defenders: { guild: OWL, fighters: [fighter('dee')] }, attackers: [{ guild: LAN, fighters: [fighter('bob')] }] })] }, { roomId: 'mill' });
    expect(text()).toContain('DefendingOwls & <b> [OWL]');
    expect(text()).toContain('No other guild attacks it today.');
    expect(all('.war-fighter').filter(el => el.textContent!.includes('bob'))).toHaveLength(1);
  });

  it('leaves your own guild out of the attackers a room in the list counts', () => {
    const lineup = (guild: WarGuildRef) => ({ guild, fighters: [{ username: 'x', position: 4 as const, className: 'Mage' as const, level: 12 }] });
    const RAT: WarGuildRef = { guildId: 'g3', name: 'Rats', tag: 'RAT' };
    const team = [{ username: 'bob', position: 4 as const }];
    const mill = (extra: Partial<GuildWarRoomView>) => ({ locked: true, rooms: [room('mill', { owner: OWL, days: 1, ...extra })] });
    const stakes = () => all('.war-room-stake').map(el => el.textContent);
    const t = opened(mill({ team, attackers: [lineup(LAN)] }));
    expect(stakes()).toEqual(['Attacking with 1 fighter']);
    t.war(mill({ team, attackers: [lineup(LAN), lineup(RAT)] }));
    vi.advanceTimersByTime(0);
    expect(stakes()).toEqual(['Attacking with 1 fighter', '⚔ 1 other guild attacks']);
    t.war(mill({ team, attackers: [lineup(LAN), lineup(RAT), lineup({ guildId: 'g4', name: 'Bats' })] }));
    vi.advanceTimersByTime(0);
    expect(stakes()).toEqual(['Attacking with 1 fighter', '⚔ 2 other guilds attack']);
    t.war(mill({ attackers: [lineup(RAT)] }));
    vi.advanceTimersByTime(0);
    expect(stakes()).toEqual(['⚔ 1 guild attacks']);
  });

  it('refuses a new attack over the limit', () => {
    opened({ maxRoomsPerGuild: 1 }, { roomId: 'mill' });
    expect(one('.war-pick')).toBeNull();
    expect(text()).toContain('already holds and attacks 1 room,');
  });

  it('pages through the history and asks again after a battle', () => {
    const t = opened();
    all('.war-tabs button')[1].click();
    expect(t.client.sendRequestGuildWarHistory).toHaveBeenLastCalledWith(undefined, undefined);
    const entry = (id: number): GuildWarHistoryEntry => ({ id, day: '2026-06-09', to: LAN });
    t.history({ entries: [entry(9), entry(8)], more: true });
    one('.war-older').click();
    expect(t.client.sendRequestGuildWarHistory).toHaveBeenLastCalledWith(undefined, 8);
    t.history({ entries: [entry(7)], before: 8 });
    expect(all('.war-entry')).toHaveLength(3);
    expect(one('.war-older')).toBeNull();
    t.war({ nextAt: NOW + 27 * HOUR });
    expect(t.client.sendRequestGuildWarHistory).toHaveBeenLastCalledWith(undefined, undefined);
  });
});

describe('guild rooms history and ranks', () => {
  it('groups fights by round and links only logs that are still kept', () => {
    document.body.innerHTML = warHistoryHtml([{
      id: 1, day: '2026-06-09', to: OWL,
      matches: [{ round: 1, a: LAN, b: OWL, winnerId: 'g2', battleId: 'b-1' }, { round: 1, a: LAN, b: OWL, winnerId: 'g1' }, { round: null, a: OWL, b: LAN, winnerId: 'g2' }],
    }], false, false);
    expect(all('.war-round').map(el => el.textContent)).toEqual(['Round 1', 'Against the holder']);
    expect(all('.war-read').map(el => el.dataset.battleId)).toEqual(['b-1']);
    expect(text()).toContain('A room you haven\'t found');
    expect(text()).toContain('Owls & <b> [OWL] beat Lanterns [LAN]');
  });

  it('ranks by the chosen number, shares ranks and leaves out zeros', () => {
    const quiet: WarGuildRef = { guildId: 'g3', name: 'Quiet' };
    const standings = [{ guild: OWL, rooms: 0, mostRooms: 2, daysHeld: 5 }, { guild: LAN, rooms: 1, mostRooms: 1, daysHeld: 5 }, { guild: quiet, rooms: 1, mostRooms: 1, daysHeld: 1 }];
    document.body.innerHTML = warStandingsHtml(standings, 'daysHeld', 'g1');
    expect(all('.social-rank-num').map(el => el.textContent)).toEqual(['1', '1', '3']);
    expect(one('.self .social-user-name').textContent).toBe('Lanterns [LAN]');
    document.body.innerHTML = warStandingsHtml(standings, 'rooms', 'g1');
    expect(all('.guild-score').map(el => el.textContent)).toEqual(['1 room', '1 room']);
    expect(warStandingsHtml([], 'rooms', undefined)).toContain('No guild has held a room yet.');
  });
});

describe('team editor', () => {
  const at = (username: string, position: number) => ({ username, position: position as 0 });

  it('places, moves, swaps and replaces', () => {
    let draft = tapMember({ fighters: [], selected: null }, 'ann');
    draft = tapCell(draft, 2);
    expect(draft).toEqual({ fighters: [at('ann', 2)], selected: null });
    draft = tapMember(tapCell(draft, 4), 'bob');
    expect(draft.fighters).toEqual([at('ann', 2), at('bob', 4)]);
    draft = tapCell(tapCell(draft, 2), 4);
    expect(sameTeam(draft.fighters, [at('ann', 4), at('bob', 2)])).toBe(true);
    draft = tapCell(tapMember(draft, 'cat'), 4);
    expect(sameTeam(draft.fighters, [at('cat', 4), at('bob', 2)])).toBe(true);
    expect(takeOff(draft, 'cat').fighters).toEqual([at('bob', 2)]);
    expect(tapCell(tapCell(draft, 4), 4)).toEqual({ fighters: draft.fighters, selected: null });
  });

  it('holds five at most, though a sixth may take a place', () => {
    const fighters = ['ann', 'bob', 'cat', 'dan', 'eve'].map(at);
    const full = tapCell(tapMember({ fighters, selected: null }, 'fay'), 8);
    expect(full.fighters).toBe(fighters);
    expect(full.note).toContain('at most 5');
    expect(tapCell(full, 0).fighters).toHaveLength(5);
  });

  it('only picks someone to take off once locked', () => {
    const draft = tapCell({ fighters: [at('ann', 0)], selected: { username: 'ann' } }, 5, true);
    expect(draft).toEqual({ fighters: [at('ann', 0)], selected: null });
  });

  function editing(over: Partial<ServerGuildWarMessage> = {}) {
    const t = opened({ rooms: [room('mill', { cannotFight: [{ username: 'cat', reason: 'cat hasn\'t found that room.' }] }), room('keep', { owner: LAN, team: [{ username: 'bob', position: 5 }] })], ...over }, { roomId: 'mill' });
    one('.war-pick').click();
    return t;
  }
  const save = () => one<HTMLButtonElement>('.war-team-save');

  it('sends the whole team and closes once the server shows it', () => {
    const t = editing();
    expect(save().disabled).toBe(true);
    expect(unnamedControls()).toEqual([]);
    expect(one<HTMLButtonElement>('[data-member="cat"]').disabled).toBe(true);
    expect(one('[data-member="bob"]').textContent).toContain('On the team for The keep.');
    one('[data-member="ann"]').click();
    one('.war-team-grid [data-pos="2"]').click();
    save().click();
    expect(t.client.sendSetGuildWarTeam).toHaveBeenCalledWith('mill', [{ username: 'ann', position: 2 }]);
    t.war({ rooms: [room('mill', { team: [{ username: 'ann', position: 2 }] })] });
    expect(one('.war-team-modal')).toBeNull();
    expect(text()).toContain('Attacking with 1 fighter');
  });

  it('keeps the draft when refused, unanswered, or tapped outside', () => {
    const t = editing();
    one('[data-member="ann"]').click();
    one('.war-team-grid [data-pos="2"]').click();
    all('.player-options-overlay').at(-1)!.click();
    save().click();
    t.refuse('ann has just left.');
    expect(one('.war-team-error').textContent).toBe('ann has just left.');
    save().click();
    vi.advanceTimersByTime(8000);
    expect(one('.war-team-error').textContent).toContain('No answer');
    t.war({ rooms: [room('mill', { team: [{ username: 'dan', position: 1 }] })] });
    expect(one('.war-team-error').textContent).toContain('changed by someone else');
    expect(one('.war-team-grid [data-pos="2"]').textContent).toContain('ann');
  });

  it('asks for the members as they are now when it opens', () => {
    const t = opened();
    vi.advanceTimersByTime(2000);
    one('[data-room-id="mill"]').click();
    one('.war-pick').click();
    vi.advanceTimersByTime(0);
    expect(t.client.sendRequestGuildWar).toHaveBeenCalledTimes(2);
  });

  it('keeps only who was taken off when teams lock during an edit, and says so', () => {
    const team = [at('ann', 0), at('bob', 1), at('dan', 2)];
    const locked = { locked: true, rooms: [room('mill', { team })] };
    const t = editing({ rooms: [room('mill', { team })] });
    const pos = (n: number) => one(`.war-team-grid [data-pos="${n}"]`);
    pos(0).click();
    pos(8).click();
    one('[data-member="cat"]').click();
    pos(4).click();
    pos(2).click();
    one('.war-team-off').click();
    t.war(locked);
    expect(one('.war-team-error').textContent).toContain('Teams have just locked.');
    save().click();
    expect(t.client.sendSetGuildWarTeam).toHaveBeenCalledWith('mill', [at('ann', 0), at('bob', 1)]);
    expect(lockedDraft(team, [at('cat', 0)])).toEqual([]);
  });

  it('drops the changes only once the answer to a save is known', () => {
    const t = editing({ rooms: [room('mill')] });
    one('[data-member="ann"]').click();
    one('.war-team-grid [data-pos="2"]').click();
    save().click();
    t.war({ locked: true, rooms: [room('mill')] });
    expect(one('.war-team-grid [data-pos="2"]').textContent).toContain('ann');
    t.refuse('Teams are locked.');
    expect(one('.war-team-grid [data-pos="2"]').textContent).toBe('');
    expect(one('.war-team-error').textContent).toContain('Teams have just locked.');
  });

  it('marks someone in the draft who isn\'t ready any more', () => {
    const t = editing({ rooms: [room('mill')] });
    one('[data-member="cat"]').click();
    one('.war-team-grid [data-pos="2"]').click();
    const guild = war().guild!;
    t.war({ rooms: [room('mill')], guild: { ...guild, members: guild.members.filter(m => m.username !== 'cat') } });
    const cell = one('.war-team-grid [data-pos="2"]');
    expect(cell.classList.contains('war-unfit')).toBe(true);
    expect(cell.getAttribute('aria-label')).toContain('can\'t fight');
    expect(one('.war-team-hint').textContent).toContain('cat isn\'t ready to fight for your guild any more.');
  });

  it('brings the grid back into view for a member picked from the list, and the list for a place', () => {
    editing({ rooms: [room('mill')] });
    const body = one('.war-team-modal .guild-log-body');
    body.scrollTop = 300;
    one('[data-member="ann"]').click();
    expect(body.scrollTop).toBe(0);
    one('.war-team-grid [data-pos="2"]').click();
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    one('.war-team-grid [data-pos="4"]').click();
    expect(scrolled.mock.contexts).toEqual([one('.war-members')]);
    scrolled.mockRestore();
  });

  it('closes when the right to pick teams is taken away', () => {
    const t = editing();
    t.war({ guild: { ...war().guild!, canAssign: false } });
    expect(one('.war-team-modal')).toBeNull();
  });
});

describe('battle log', () => {
  const battle = (lines: number): GuildWarBattleLog => ({
    id: 'b-1', day: '2026-06-09', round: null, reason: 'time', durationMs: 90_000, winnerId: 'g2',
    a: { guild: LAN, fighters: [{ username: 'ann', position: 2, className: 'Knight', level: 10 }] },
    b: { guild: OWL, fighters: [{ username: 'dee', position: 0, className: 'Mage', level: 12 }] },
    log: Array.from({ length: lines }, (_, i) => ({ text: `ann hits dee for ${i}`, kind: i % 2 ? 'heal' : 'damage' }) as GuildWarBattleLog['log'][number]),
  });
  const answer = (status: number, body?: unknown) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status === 200, status, json: async () => body })));

  it('shows both teams, the reason and the lines a page at a time', async () => {
    answer(200, battle(250));
    openGuildWarBattle(fakeClient().game, 'b-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(text()).toContain('Time ran out after 90 seconds.');
    expect(one('.war-lineup[data-won="1"]').textContent).toContain('dee');
    expect(all('.war-log .log-entry')).toHaveLength(200);
    one('.war-log-more').click();
    expect(all('.war-log .log-entry')).toHaveLength(250);
    one('[data-log-filter="heal"]').click();
    expect(all('.war-log .log-entry')).toHaveLength(125);
  });

  it('reads the log as the viewed player in a super admin\'s view', async () => {
    answer(200, battle(1));
    window.history.replaceState(null, '', '/?view=look-1');
    openGuildWarBattle(fakeClient().game, 'b-1');
    await vi.advanceTimersByTimeAsync(0);
    window.history.replaceState(null, '', '/');
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/guild-war/battles/b-1?watch=look-1');
  });

  it('says so when the log is gone, and offers another try when it can\'t be reached', async () => {
    answer(404);
    openGuildWarBattle(fakeClient().game, 'b-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(text()).toContain('isn\'t available');
    expect(one('.guild-log-retry')).toBeNull();
    dismissTop();
    answer(500);
    openGuildWarBattle(fakeClient().game, 'b-1');
    await vi.advanceTimersByTimeAsync(0);
    answer(200, battle(1));
    one('.guild-log-retry').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(all('.war-log .log-entry')).toHaveLength(1);
  });
});

describe('guild room text', () => {
  it('writes rewards, holders and times', () => {
    expect(rewardText({ gold: 1500, items: [{ itemId: 'gem', quantity: 2, chance: 0.25 }, { itemId: 'gone', quantity: 1, chance: 0.001 }], to: 'bank' }, ITEMS)).toBe('1,500 gold, 2 Test gem (25% chance), 1 Unknown item (under 1% chance)');
    expect(ownerText({}, 'g1')).toBe('No guild holds it');
    expect(ownerText({ owner: LAN, days: 1 }, 'g1')).toBe('Held by your guild for 1 day');
    expect(battleInText(null)).toBeNull();
    expect(battleInText(NOW - 1, NOW)).toBe('Battle starting now');
    expect(battleClockText({ nextAt: null, lockAt: null, locked: false }, NOW).teams).toBe('');
    expect(battleClockText({ nextAt: NOW + HOUR, lockAt: NOW - 1, locked: true }, NOW).teams).toContain('locked');
    const side = (...levels: number[]) => ({ guild: LAN, fighters: levels.map(level => ({ username: 'x', position: 0 as const, className: 'Mage' as const, level })) });
    const reason = (over: object) => battleReasonText({ reason: 'draw', undecided: true, round: 1, durationMs: 1000, a: side(10, 10), b: side(20), ...over });
    expect(reason({ round: null })).toContain('after 1 second, so the room\'s holder won');
    expect(reason({})).toContain('drawn at random');
    expect(reason({ b: side(21) })).toContain('the team with the lower levels went through');
    expect(reason({ reason: 'time' })).toContain('equal health');
    expect(reason({ reason: 'time', undecided: undefined })).toContain('more health left won');
  });

  it('sums up a room from its mark, with the details once they are known', () => {
    const mark = { roomId: 'mill', owner: OWL, contested: true as const };
    expect(guildRoomSummary(mark, null, 'g1', NOW)).toEqual({ roomId: 'mill', owner: 'Held by Owls & <b> [OWL]', detail: '', contested: 'Under attack', own: false });
    const known = guildRoomSummary(mark, war(), 'g1', NOW);
    expect(known.detail).toBe('1,500 gold · Battle in 3 h');
    expect(known.owner).toBe('Held by Owls & <b> [OWL] for 1 day');
    expect(guildRoomButtonHtml(known)).not.toContain('<b>');
    expect(guildRoomSummary({ ...mark, owner: LAN }, war(), 'g1', NOW).owner).toBe('Held by your guild');
  });
});
