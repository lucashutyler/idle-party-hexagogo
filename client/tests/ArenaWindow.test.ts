import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArenaBracketMatchView, ArenaMatchLog, ArenaTeamView, ArenaTournamentView, ArenaView, GamePartyInfo, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { isArenaNewsDue } from '../src/ui/ArenaFeed';
import { openArenaMatch } from '../src/ui/ArenaMatchWindow';
import { DEFAULT_DUEL_RULES } from '@idle-party-rpg/shared';
import { arenaFactsText, changeText, everyText, ladderHtml, matchReasonText, nextRoundText, roundName, ruleTexts, signUpProblem, tournamentHtml, tournamentStatus } from '../src/ui/arenaText';
import { chooseArena, openArena } from '../src/ui/ArenaWindow';
import { LeaderboardModal } from '../src/ui/LeaderboardModal';
import { dismissTop } from '../src/ui/ModalStack';
import { unnamedControls } from './accessibleNames';

const NOW = Date.UTC(2027, 0, 10);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const team = (over: Partial<ArenaTeamView> = {}): ArenaTeamView => ({
  id: 't1', captain: 'ann', status: 'active', rating: 1_032, wins: 5, losses: 1, draws: 0, matches: [],
  members: [{ username: 'ann', gridPosition: 5, accepted: true }, { username: 'bob', gridPosition: 0, accepted: true }],
  ...over,
});
const proposal = (accepted: boolean, captain = 'bob'): ArenaTeamView => team({
  id: 'p1', status: 'proposed', captain, lapsesAt: NOW + 3 * HOUR,
  members: [{ username: 'ann', gridPosition: 5, accepted }, { username: 'bob', gridPosition: 0, accepted: captain === 'bob' }],
});
const cup = (over: Partial<ArenaTournamentView> = {}): ArenaTournamentView => ({ id: 'cup', name: 'Night Cup', maxTeams: 8, roundMinutes: 10, rewards: [], entrants: 0, ...over });
const arena = (over: Partial<ArenaView> = {}): ArenaView => ({
  id: 'ring', name: 'The Ring <b>', description: 'Two & two.', teamSize: 2, roundMinutes: 60, rules: DEFAULT_DUEL_RULES,
  nextRoundAt: NOW + 20 * MINUTE, proposals: [], teams: 0, ladder: [], tournaments: [], ...over,
});
const party = (...names: string[]): GamePartyInfo => ({ id: 'p', members: names.map((username, i) => ({ username, role: i === 0 ? 'owner' : 'member', gridPosition: i as 0 })) });

function fakeClient(online = true) {
  const sets = { state: new Set<(s: ServerStateMessage) => void>(), error: new Set<(m: string, c?: string) => void>(), arenas: new Set<(m: { type: 'arenas'; arenas: ArenaView[] }) => void>(), match: new Set<(m: { type: 'arena_match'; match: ArenaMatchLog; own: 'a' | 'b' }) => void>() };
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const sent = () => vi.fn((..._args: unknown[]) => online);
  const client = {
    lastState: { username: 'ann', character: { level: 5 }, social: { party: party('ann', 'bob'), allPlayers: [] } } as unknown as ServerStateMessage,
    subscribe: on(sets.state), onServerError: on(sets.error), onArenas: on(sets.arenas), onArenaMatch: on(sets.match),
    sendRequestArenas: sent(), sendArenaPropose: sent(), sendArenaAnswer: sent(), sendArenaWithdraw: sent(), sendArenaUsePositions: sent(), sendArenaEnterTournament: sent(), sendRequestArenaMatch: sent(),
    sendRequestSeason: sent(), onSeason: () => () => {}, onGuildLeaderboard: () => () => {}, onDungeonRecords: () => () => {},
  };
  return {
    client, game: client as unknown as GameClient,
    listeners: () => Object.values(sets).reduce((sum, set) => sum + set.size, 0),
    reply: (...arenas: ArenaView[]) => { for (const l of [...sets.arenas]) l({ type: 'arenas', arenas }); },
    match: (match: ArenaMatchLog, own: 'a' | 'b' = 'b') => { for (const l of [...sets.match]) l({ type: 'arena_match', match, own }); },
    refuse: (message: string, code = 'arena_refused') => { for (const l of [...sets.error]) l(message, code); },
    push: () => { for (const l of [...sets.state]) l(client.lastState); },
  };
}

const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const text = () => document.body.textContent!.replace(/\s+/g, ' ');
const tab = (id: string) => one(`.arena-tabs [data-seg="${id}"]`).click();

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  document.body.innerHTML = '';
});
afterEach(() => {
  while (dismissTop());
  vi.useRealTimers();
});

describe('the arena window', () => {
  it('signs the party up and shows the refusal until the next try', () => {
    const { client, game, reply, refuse } = fakeClient();
    openArena(game, vi.fn());
    expect(text()).toContain('Loading');
    reply(arena());
    expect(text()).toContain('The Ring <b>');
    expect(document.querySelector('b')).toBeNull();
    expect(text()).toContain('Next matches in 20 min');
    expect(all('.arena-cell-taken').map(el => el.textContent)).toEqual(['ann, Back', 'bob, Mid']);
    expect(all('.arena-tabs [data-seg]').map(el => el.dataset.seg)).toEqual(['team', 'ladder']);
    one('[data-act="propose"]').click();
    one('[data-act="propose"]').click();
    expect(client.sendArenaPropose.mock.calls).toEqual([['ring']]);
    expect(one('[data-act="propose"]').getAttribute('aria-disabled')).toBe('true');
    refuse('bob is level 3.');
    reply(arena());
    expect(one('[role="alert"]').textContent).toBe('bob is level 3.');
    one('[data-act="propose"]').click();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    reply(arena({ proposals: [proposal(true, 'ann')] }));
    expect(text()).toContain('You asked your party to sign up');
    expect(document.querySelector('[data-act="propose"]')).toBeNull();
    expect(one('[data-act="decline"]').textContent).toBe('Take it back');
    expect(unnamedControls(document.body)).toEqual([]);
  });

  it('says so when no answer comes, or when there is no connection', () => {
    const first = fakeClient();
    openArena(first.game, vi.fn());
    first.reply(arena());
    one('[data-act="propose"]').click();
    vi.advanceTimersByTime(8_000);
    expect(one('[role="alert"]').textContent).toContain('No answer');
    expect(document.querySelector('[aria-disabled]')).toBeNull();
    dismissTop();
    const offline = fakeClient(false);
    openArena(offline.game, vi.fn());
    expect(text()).toContain('offline');
    one('.guild-log-retry').click();
    expect(offline.client.sendRequestArenas).toHaveBeenCalledTimes(2);
  });

  it('asks a team mate, and stays on that arena after the answer', () => {
    const { client, game, reply, push } = fakeClient();
    openArena(game, vi.fn());
    const other = arena({ id: 'pit', name: 'Pit', myTeam: team() });
    reply(other, arena({ proposals: [proposal(false)] }));
    expect(one<HTMLSelectElement>('.arena-pick').value).toBe('ring');
    expect(text()).toContain('bob asks you to sign up together');
    expect(text()).toContain('waiting for another 3 h');
    expect(document.querySelector('[data-act="propose"]'), 'the reader leads the same party').toBeNull();
    expect(text()).not.toContain('Sign up once');
    client.lastState.social!.party = party('ann', 'cid');
    push();
    expect(document.querySelector('[data-act="propose"]'), 'another party').not.toBeNull();
    client.lastState.social!.party = party('ann', 'bob');
    push();
    one('[data-act="accept"]').click();
    expect(client.sendArenaAnswer).toHaveBeenCalledWith('p1', true);
    reply(other, arena({ myTeam: team({ captain: 'bob' }) }));
    expect(one<HTMLSelectElement>('.arena-pick').value).toBe('ring');
    expect(text()).toContain('No matches yet');
    expect(document.querySelector('[data-act="places"]'), 'only the captain').toBeNull();
  });

  it('offers only a no while the arena is closed', () => {
    const { game, reply } = fakeClient();
    openArena(game, vi.fn());
    reply(arena({ closed: true, nextRoundAt: undefined, proposals: [proposal(false)] }));
    expect(all('.arena-actions [data-act]').map(el => el.dataset.act)).toEqual(['decline']);
    expect(text()).toContain('nobody can join the team until it opens again');
  });

  it('shows the team, why it sits out and its matches, and withdraws only after asking', async () => {
    const { client, game, reply } = fakeClient();
    openArena(game, vi.fn());
    const matches: ArenaTeamView['matches'] = [
      { id: 'm1', at: NOW - HOUR, foe: ['cid', null], outcome: 'lost', ratingChange: -9, hasLog: true },
      { id: 'm2', at: NOW - 2 * HOUR, foe: ['dan'], outcome: 'won', ratingChange: 0, tournament: { name: 'Night Cup', round: 2 } },
    ];
    reply(arena({ myTeam: team({ sitsOut: ['bob hasn\'t played for 7 days.'], matches }), own: { rank: 4, names: [], rating: 1_032, wins: 5, losses: 1, draws: 0 } }));
    expect(one('.arena-own').textContent).toMatch(/Rating 1,032 · place 4\s+5 wins, 1 loss/);
    expect(one('.arena-problem').textContent).toContain('bob hasn\'t played for 7 days.');
    expect(all('.arena-match').map(el => el.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      expect.stringMatching(/^Lost · Rating −9 against cid, A former player .+ Read log$/), expect.stringMatching(/^Won · Night Cup, round 2 against dan/),
    ]);
    one('[data-act="places"]').click();
    expect(client.sendArenaUsePositions).toHaveBeenCalledWith('t1');
    reply(arena({ myTeam: team() }));
    one('[data-act="withdraw"]').click();
    expect(client.sendArenaWithdraw).not.toHaveBeenCalled();
    one('.confirm-ok').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.sendArenaWithdraw).toHaveBeenCalledWith('t1');
  });

  it('enters a tournament, and says what is missing first', () => {
    const { client, game, reply } = fakeClient();
    openArena(game, vi.fn());
    const tournaments = [cup({ closesAt: NOW + HOUR })];
    reply(arena({ tournaments }));
    tab('tournaments');
    expect(text()).toContain('Sign up a team for this arena first.');
    reply(arena({ tournaments, myTeam: team({ sitsOut: ['x'] }) }));
    expect(document.querySelector('[data-act="enter"]')).toBeNull();
    reply(arena({ tournaments, myTeam: team() }));
    one('[data-act="enter"]').click();
    expect(client.sendArenaEnterTournament).toHaveBeenCalledWith('ring', 'cup', 't1');
    reply(arena({ tournaments: [cup({ closesAt: NOW + HOUR, entrants: 1, entered: true })], myTeam: team() }));
    expect(text()).toContain('1 team has entered. Yours is in. It needs 4 to go ahead.');
    expect(document.querySelector('[data-act="enter"]')).toBeNull();
    reply(arena({ myTeam: team() }));
    expect(one('.ui-segment.active').dataset.seg, 'its tab has gone').toBe('team');
  });

  it('asks again when a time has passed and once more after it, not before', () => {
    const { client, game, reply, listeners } = fakeClient();
    openArena(game, vi.fn());
    reply(arena());
    vi.advanceTimersByTime(19 * MINUTE);
    expect(client.sendRequestArenas).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Next matches in 1 min');
    vi.advanceTimersByTime(MINUTE);
    expect(client.sendRequestArenas).toHaveBeenCalledTimes(2);
    reply(arena({ nextRoundAt: NOW + 80 * MINUTE }));
    vi.advanceTimersByTime(5 * MINUTE);
    expect(client.sendRequestArenas).toHaveBeenCalledTimes(3);
    dismissTop();
    expect(vi.getTimerCount()).toBe(0);
    expect(listeners()).toBe(0);
  });

  it('is one window, which another opening turns to its arena', () => {
    const { game, reply } = fakeClient();
    openArena(game, vi.fn());
    reply(arena(), arena({ id: 'pit', name: 'Pit' }));
    tab('ladder');
    openArena(game, vi.fn(), 'pit');
    expect(all('.arena-window')).toHaveLength(1);
    expect(one<HTMLSelectElement>('.arena-pick').value).toBe('pit');
    expect(one('.ui-segment.active').dataset.seg).toBe('team');
    reply();
    expect(text()).toContain('There is no arena at the moment.');
  });
});

describe('a match', () => {
  const fought: ArenaMatchLog = {
    id: 'm1', arenaId: 'ring', at: NOW, winner: 'a', reason: 'wipe', durationMs: 42_000, cut: true,
    a: [{ username: 'cid', className: 'Mage', level: 9, gridPosition: 0 }], b: [{ username: 'ann', className: 'Knight', level: 8, gridPosition: 2 }],
    log: [{ text: 'cid hits ann for 4', kind: 'damage' }, { text: 'ann heals ann for 2 HP', kind: 'heal' }],
  };

  it('puts the reader\'s team first and filters the log', () => {
    const { client, game, match, listeners } = fakeClient();
    openArenaMatch(game, 'm1');
    expect(client.sendRequestArenaMatch).toHaveBeenCalledWith('m1');
    match({ ...fought, id: 'other' });
    expect(text()).toContain('Loading');
    match(fought);
    expect(all('.arena-lineup-head').map(el => el.textContent)).toEqual(['Your teamLost', 'Their teamWon']);
    expect(all('.arena-lineup')[0].textContent).toContain('ann');
    expect(text()).toContain('Over in 42 seconds.');
    expect(text()).toContain('only the end of its log is kept');
    one('[data-log-filter="heal"]').click();
    expect(all('.log-entry')).toHaveLength(1);
    dismissTop();
    expect(listeners()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('puts the team of a reader who had another name first', () => {
    const { game, match } = fakeClient();
    openArenaMatch(game, 'm1');
    match({ ...fought, b: [{ ...fought.b[0], username: 'oldann' }] });
    expect(all('.arena-lineup-head').map(el => el.textContent)).toEqual(['Your teamLost', 'Their teamWon']);
    expect(all('.arena-lineup')[0].textContent).toContain('oldann');
  });

  it('can be asked for again after a refusal', () => {
    const { client, game, refuse } = fakeClient();
    openArenaMatch(game, 'm1');
    refuse('That match can\'t be read any more.');
    expect(text()).toContain('can\'t be read any more');
    one('.guild-log-retry').click();
    expect(client.sendRequestArenaMatch).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(8_000);
    expect(text()).toContain('couldn\'t be loaded');
  });
});

describe('arena texts', () => {
  it('tell the rules of an arena', () => {
    expect(arenaFactsText({ teamSize: 3, maxSameClass: 1, minLevel: 10, maxLevel: 20, roundMinutes: 90 })).toBe('Teams of 3 · at most 1 of each class · levels 10 to 20 · a match every 90 minutes');
    expect(arenaFactsText({ teamSize: 2, maxSameClass: 2, maxLevel: 9, roundMinutes: 120 })).toBe('Teams of 2 · levels up to 9 · a match every 2 hours');
    expect([everyText(60), everyText(1440)]).toEqual(['every hour', 'every day']);
    expect(nextRoundText({})).toContain('closed');
    expect(nextRoundText({ nextRoundAt: NOW }, NOW)).toBe('Matches are being fought now.');
    expect([changeText(-3), changeText(0)]).toEqual(['−3', '+0']);
  });

  it('tell how a match goes, without what is as always', () => {
    expect(ruleTexts(arena())).toEqual([
      'Everyone has 10 times their usual health.', 'Heals, shields and revives are worth 50% of the usual.', expect.stringContaining('only the strongest counts.'),
      'After a stun, nobody can be stunned again for 3.6 seconds.', 'From 45 seconds on, all damage keeps growing.', expect.stringMatching(/^After 180 seconds time is up/),
    ]);
    expect(ruleTexts({ rules: { healthScale: 1, damageScale: 1.5, healingScale: 0, buffCopyShare: 1, levelGap: true, stunGuardSeconds: 0, suddenDeathSeconds: 60, timeLimitSeconds: 90 } })).toEqual([
      'All damage is 150% of the usual.', 'Heals, shields and revives do nothing.', expect.stringContaining('Higher levels'), expect.stringContaining('60'), expect.stringContaining('90'),
    ]);
  });

  it('say what keeps a party from signing up', () => {
    const size = { teamSize: 2 };
    expect(signUpProblem(size, null, 'ann')).toContain('You are on your own.');
    expect(signUpProblem(size, { ...party('ann', 'bob', 'cid'), henchmen: [{}] as never }, 'ann')).toBe('You need a party of exactly 2 players. Yours has 3. Hired helpers don\'t count.');
    expect(signUpProblem(size, party('bob', 'ann'), 'ann')).toContain('owner or a leader');
    expect(signUpProblem(size, party('ann', 'bob'), 'ann')).toBeNull();
  });

  it('put the reader\'s own team at the end of a ladder it isn\'t on', () => {
    const row = (rank: number, names: (string | null)[]) => ({ rank, names, rating: 1_000, wins: 0, losses: 0, draws: 0 });
    const el = document.createElement('div');
    el.innerHTML = ladderHtml({ ladder: [row(1, ['cid', null])], own: { ...row(70, ['ann']), own: true }, teams: 80 });
    expect([...el.querySelectorAll('.arena-row')].map(r => r.className)).toEqual(['arena-row', 'arena-row self']);
    expect(el.querySelectorAll('.arena-who')).toHaveLength(2);
    expect(el.textContent).toContain('A former player');
  });

  it('tell how a tournament stands', () => {
    expect(tournamentStatus(cup(), NOW)).toEqual(['No date is planned.']);
    expect(tournamentStatus(cup({ calledOff: true, opensAt: NOW + HOUR }), NOW)).toEqual([expect.stringContaining('called off'), expect.stringMatching(/^Teams can enter in 1 h/)]);
    expect(tournamentStatus(cup({ champion: ['ann', null] }), NOW)).toEqual(['Won by ann, A former player.']);
    expect(tournamentStatus(cup({ closesAt: NOW + HOUR, entriesClosed: true, opensAt: NOW + 2 * HOUR, entrants: 4, entered: true }), NOW)).toEqual([
      expect.stringMatching(/^No more teams can enter. The first round is fought in 1 h/), '4 teams have entered. Yours is in.', expect.stringMatching(/^Teams can enter the next one in 2 h/),
    ]);
    expect(tournamentHtml(cup({ closesAt: NOW + HOUR, entriesClosed: true }), { myTeam: team() }, false, NOW)).not.toContain('data-act="enter"');
    expect(tournamentStatus(cup({ noChampion: true }), NOW)).toEqual(['Nobody won, because no team in the final could fight.']);
    expect([0, 1, 2].map(i => roundName(i, 3))).toEqual(['Round 1', 'Semi-finals', 'Final']);
  });

  it('draw a bracket with byes, walkovers and rounds to come', () => {
    const rounds: ArenaBracketMatchView[][] = [
      [{ a: ['ann'], winner: 'a', own: true }, { a: ['bob'], b: ['cid'], winner: 'b', walkover: true }],
      [{ a: null, b: null }],
    ];
    const el = document.createElement('div');
    el.innerHTML = tournamentHtml(cup({ rounds, rewards: [{ toPlace: 1, prizes: [{ id: 'x', kind: 'title', name: 'Champ' }] }, { toPlace: 4, prizes: [{ id: 'y', kind: 'title', name: 'Near' }] }] }), {}, false, NOW);
    const words = el.textContent!.replace(/\s+/g, ' ');
    expect(words).toContain('Your teamannWon');
    expect(words).toContain('No opponent in this round.');
    expect(words).toContain('The other team couldn\'t fight.');
    expect(words).toContain('Not known yet');
    expect([...el.querySelectorAll('.season-places')].map(p => p.textContent)).toEqual(['Winner', 'Rest of the last 4']);
  });

  it('draw matches that nobody came through', () => {
    const el = document.createElement('div');
    el.innerHTML = tournamentHtml(cup({ rounds: [[{ a: ['ann'], b: ['bob'], neither: true }, { a: ['cid'], neither: true }], [{ a: null, neither: true }]] }), {}, false, NOW);
    expect([...el.querySelectorAll('.arena-bracket-match')].map(match => match.textContent!.trim())).toEqual([
      expect.stringMatching(/^ann\s*bob\s*Neither team could fight\.$/), expect.stringMatching(/^cid\s*The team couldn't fight\.$/), expect.stringMatching(/^Nobody\s*No team came this far\.$/),
    ]);
    expect(el.textContent).not.toContain('Won');
  });

  it('say how a match ended', () => {
    expect(matchReasonText({ reason: 'time', winner: 'a', durationMs: 180_000 })).toContain('more health left won');
    expect(matchReasonText({ reason: 'time', winner: null, durationMs: 180_000 })).toContain('equal health');
    expect(matchReasonText({ reason: 'draw', winner: null, durationMs: 1_000 })).toBe('Both teams fell together after 1 second.');
  });

  it('choose the arena that waits for an answer, then the reader\'s own', () => {
    const [plain, mine, waiting] = [arena({ id: 'a' }), arena({ id: 'b', myTeam: team() }), arena({ id: 'c', proposals: [proposal(false)] })];
    expect(chooseArena([plain, mine, waiting], undefined)?.id).toBe('c');
    expect(chooseArena([plain, mine], undefined)?.id).toBe('b');
    expect(chooseArena([plain, mine], 'a')?.id).toBe('a');
    expect(isArenaNewsDue([waiting], NOW)).toBe(true);
    expect(isArenaNewsDue([arena({ tournaments: [cup({ opensAt: NOW - 1 })] })], NOW)).toBe(true);
    expect(isArenaNewsDue([plain], NOW)).toBe(false);
  });
});

describe('the ways in', () => {
  it('are on the leaderboard only when the world has an arena', () => {
    const { client, game, reply } = fakeClient();
    const onUser = vi.fn();
    let exists = false;
    const modal = new LeaderboardModal(game, { hasArenas: () => exists } as WorldCache, onUser);
    modal.open();
    expect(document.querySelector('.leaderboard-tabs [data-seg="arena"]')).toBeNull();
    modal.close();
    exists = true;
    modal.open();
    expect(client.sendRequestArenas, 'only once its tab is shown').not.toHaveBeenCalled();
    one('.leaderboard-tabs [data-seg="arena"]').click();
    reply(arena({ ladder: [{ rank: 1, names: ['cid'], rating: 1_100, wins: 1, losses: 0, draws: 0 }], teams: 1 }));
    one('.leaderboard-arena .arena-who').click();
    expect(onUser).toHaveBeenCalledWith('cid', expect.any(HTMLElement));
    one('.leaderboard-tabs [data-seg="players"]').click();
    vi.advanceTimersByTime(HOUR);
    expect(client.sendRequestArenas).toHaveBeenCalledTimes(1);
    one('.leaderboard-tabs [data-seg="arena"]').click();
    one('.arena-open').click();
    expect(all('.arena-window')).toHaveLength(1);
    modal.close();
  });

  it('are in Settings only when the world has an arena', () => {
    document.body.innerHTML = '<div id="screen-settings"></div>';
    const settings = new SettingsScreen('screen-settings', fakeClient().game);
    settings.onActivate();
    expect(one('#btn-arena').hidden).toBe(true);
    const open = vi.fn();
    settings.setArena({ exists: () => true, open });
    settings.onActivate();
    expect(one('#btn-arena').hidden).toBe(false);
    one('#btn-arena').click();
    expect(open).toHaveBeenCalledTimes(1);
  });
});
