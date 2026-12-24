import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeasonLadderView, SeasonRow, ServerSeasonMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { LeaderboardModal } from '../src/ui/LeaderboardModal';
import { SeasonPanel, boardAbout, runningSeasonHtml, seasonTimeText } from '../src/ui/SeasonPanel';

const NOW = Date.UTC(2027, 0, 10);
const HOUR = 3_600_000;
const row = (rank: number, name: string | null, score = 100, own?: true): SeasonRow => ({ rank, name, score, ...(own ? { own } : {}) });

const heroes: SeasonLadderView = {
  id: 'heroes', name: 'Heroes <b>', board: { kind: 'player_xp', minLevel: 1, maxLevel: 20 }, entrants: 80, counts: true,
  rewards: [
    { toRank: 1, prizes: [{ id: 'first', kind: 'title', name: 'the First' }] },
    { toRank: 10, prizes: [{ id: 'lamp', kind: 'badge', name: 'Lamp', emoji: '🏮' }] },
    { toRank: 20, prizes: [] },
  ],
  rows: [row(1, 'Ann', 9_000), row(2, 'Bo <i>')],
  own: row(60, 'Cy', 5, true),
};
const elders: SeasonLadderView = { ...heroes, id: 'elders', name: 'Elders', board: { kind: 'player_xp', minLevel: 21, maxLevel: 999 }, counts: undefined, own: undefined, rewards: [], entrants: 1, rows: [row(1, 'Old')] };
const guilds: SeasonLadderView = {
  id: 'guilds', name: 'Guilds', board: { kind: 'guild_clears' }, entrants: 1, counts: true, rewards: heroes.rewards, rows: [{ ...row(1, 'Owls', 1, true), tag: 'OWL' }], own: { ...row(1, 'Owls', 1, true), tag: 'OWL' },
};

function message(over: Partial<ServerSeasonMessage> = {}): ServerSeasonMessage {
  return {
    type: 'season',
    current: { name: 'Frost', description: 'Climb.', icon: '❄️', startsAt: NOW - HOUR, endsAt: NOW + 27 * HOUR, ladders: [elders, heroes, guilds] },
    past: [
      { occurrence: 'thaw@1', name: 'Thaw', startsAt: 1, endsAt: NOW - HOUR, ladders: [{ id: 'heroes', name: 'Heroes', board: heroes.board, rows: [row(1, 'Cy', 7, true), row(2, null)] }] },
      { occurrence: 'reeds@0', name: 'Reeds', startsAt: 0, endsAt: 1, ladders: [{ id: 'guilds', name: 'Guilds', board: guilds.board, rows: [] }] },
    ],
    ...over,
  };
}

function fakeClient(online = true) {
  let onSeason: (m: ServerSeasonMessage) => void = () => {};
  const errors = new Set<(text: string, code?: string) => void>();
  const stop = vi.fn();
  const client = {
    lastState: { username: 'Cy', social: { allPlayers: [] } },
    subscribe: () => stop,
    sendRequestSeason: vi.fn(() => online), onSeason: (l: typeof onSeason) => { onSeason = l; return stop; },
    onServerError: (l: (text: string, code?: string) => void) => { errors.add(l); return stop; },
    onGuildLeaderboard: () => stop, onDungeonRecords: () => stop,
    sendRequestDungeonRecords: vi.fn(() => true), sendRequestGuildLeaderboard: vi.fn(() => true),
  };
  return { client, stop, reply: (m: ServerSeasonMessage) => onSeason(m), fail: (text: string, code: string) => { for (const l of errors) l(text, code); } };
}

function setup(online = true) {
  const fake = fakeClient(online);
  const root = document.createElement('div');
  document.body.appendChild(root);
  const [onUserClick, onKnown] = [vi.fn(), vi.fn()];
  const panel = new SeasonPanel(root, fake.client as unknown as GameClient, onUserClick, onKnown);
  return { ...fake, root, panel, onUserClick, onKnown };
}

const pick = (root: HTMLElement, selector: string, value: string): void => {
  const select = root.querySelector<HTMLSelectElement>(selector)!;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  document.body.innerHTML = '';
});
afterEach(() => { vi.useRealTimers(); });

describe('SeasonPanel', () => {
  it('opens on the ladder the player is on, with their place, its prize and the time left', () => {
    const { root, panel, reply } = setup();
    panel.show();
    expect(root.textContent).toContain('Loading');
    reply(message());
    expect(root.querySelector<HTMLSelectElement>('.season-ladder-pick')!.value).toBe('heroes');
    expect(root.querySelector('.season-time')!.textContent).toMatch(/^Ends in 1 d 3 h \(/);
    expect(root.querySelector('.season-own')!.textContent).toContain('You: #60 of 80 · 5 XP');
    expect(root.querySelector('.season-own')!.textContent).not.toContain('Prize');
    expect([...root.querySelectorAll('.season-places')].map(el => el.textContent)).toEqual(['Place 1', 'Places 2 to 10']);
    expect([...root.querySelectorAll('.social-rank-row')].map(el => el.querySelector('.social-rank-num')!.textContent)).toEqual(['1', '2', '60']);
    expect(root.textContent).toContain('Showing the first 50 of 80');
    expect(root.textContent).toContain('Your character keeps everything');
    expect(root.querySelector('b, i')).toBeNull();
  });

  it('says what a ladder needs from someone who isn\'t on it, and what a guild\'s place wins', () => {
    const { root, panel, reply } = setup();
    panel.show();
    reply(message());
    pick(root, '.season-ladder-pick', 'elders');
    expect(root.querySelector('.season-own')!.textContent).toContain('doesn\'t count on this ladder');
    pick(root, '.season-ladder-pick', 'guilds');
    expect(root.querySelector('.season-own')!.textContent).toMatch(/Your guild: #1 of 1 · 1 dungeon\s*Prize for this place: the First/);
    expect(root.textContent).toContain('joined at least 14 days before the end');
    expect(root.querySelector('.season-who.social-user-name-clickable'), 'a guild is not a player').toBeNull();
  });

  it('keeps focus on a picker when its choice changes the page', () => {
    const { root, panel, reply } = setup();
    panel.show();
    reply(message());
    const select = root.querySelector<HTMLSelectElement>('.season-ladder-pick')!;
    select.focus();
    pick(root, '.season-ladder-pick', 'guilds');
    expect(document.activeElement).toBe(select);
    expect(select.isConnected).toBe(true);
  });

  it('shows the past seasons, newest first, without a name for players who are gone', () => {
    const { root, panel, reply } = setup();
    panel.show('past');
    reply(message());
    expect(root.querySelector('.season-title')!.textContent).toBe('Thaw');
    expect(root.textContent).toContain('A former player');
    expect(root.textContent).toContain('If you won a title or badge, it is under Hero');
    expect(root.querySelectorAll('button.season-who')).toHaveLength(1);
    pick(root, '.season-past-pick', 'reeds@0');
    expect(root.querySelector('.season-title')!.textContent).toBe('Reeds');
    expect(root.textContent).toContain('Nobody got a place');
    root.querySelector<HTMLElement>('[data-part="now"]')!.click();
    expect(root.querySelector('.season-title')!.textContent).toContain('Frost');
  });

  it('shows the next season while none runs, and the last one when none is planned', () => {
    const { root, panel, reply } = setup();
    panel.show();
    reply(message({ current: undefined, next: { name: 'Bloom', startsAt: NOW + HOUR } }));
    expect(root.querySelector('.season-title')!.textContent).toBe('Bloom');
    expect(root.querySelector('.season-time')!.textContent).toMatch(/^Starts in 1 h/);
    expect(root.querySelector('[data-part="now"]')!.textContent).toBe('Next season');
    expect(root.textContent).toContain('Its ladders start afresh');
    reply(message({ current: undefined }));
    expect(root.querySelector('.season-title')!.textContent).toBe('Thaw');
    reply({ type: 'season', past: [] });
    expect(root.textContent).toContain('There is no season now');
  });

  it('counts down without touching the rest, and asks again once the end has passed', () => {
    const { client, root, panel, reply, stop } = setup();
    panel.show();
    reply(message());
    const list = root.querySelector('.social-rank-list');
    vi.advanceTimersByTime(HOUR);
    expect(root.querySelector('.season-time')!.textContent).toMatch(/^Ends in 1 d 2 h/);
    expect(root.querySelector('.social-rank-list')).toBe(list);
    expect(client.sendRequestSeason).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(26 * HOUR);
    expect(root.querySelector('.season-time')!.textContent).toBe('Ending now');
    expect(client.sendRequestSeason).toHaveBeenCalledTimes(2);
    root.hidden = true;
    vi.advanceTimersByTime(HOUR);
    expect(client.sendRequestSeason).toHaveBeenCalledTimes(2);
    panel.destroy();
    expect(vi.getTimerCount()).toBe(0);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('opens a player from their name, and lets a refusal be retried', () => {
    const { client, root, panel, reply, fail, onUserClick } = setup();
    panel.show();
    fail('Not about this', 'guild_refused');
    expect(root.textContent).toContain('Loading');
    fail('Wait a few seconds', 'season_refused');
    expect(root.textContent).toContain('Wait a few seconds');
    root.querySelector<HTMLElement>('.season-retry')!.click();
    expect(client.sendRequestSeason).toHaveBeenCalledTimes(2);
    reply(message());
    root.querySelector<HTMLElement>('button.season-who')!.click();
    expect(onUserClick).toHaveBeenCalledWith('Ann', expect.any(HTMLElement));
  });

  it('puts what a ladder counts and the time in words', () => {
    expect(boardAbout({ kind: 'player_xp', minLevel: 1, maxLevel: 999 })).toBe('XP that each player earns this season.');
    expect(boardAbout({ kind: 'player_xp', minLevel: 21, maxLevel: 999 })).toContain('at level 21 or above');
    expect(boardAbout({ kind: 'player_xp', minLevel: 5, maxLevel: 9 })).toContain('at level 5 to 9');
    expect(seasonTimeText({})).toBe('');
  });
});

describe('the Season tab of the leaderboard', () => {
  const open = (use: (modal: LeaderboardModal) => void) => {
    const fake = fakeClient();
    const modal = new LeaderboardModal(fake.client as unknown as GameClient, { hasArenas: () => false } as WorldCache, vi.fn());
    use(modal);
    return { ...fake, modal, tabs: () => [...document.querySelectorAll('.leaderboard-tabs .ui-segment')].map(el => el.textContent) };
  };

  it('is there only when the world has a season to show', () => {
    const { reply, tabs, modal } = open(m => m.open());
    expect(tabs()).toEqual(['Players', 'Guilds', 'Dungeons']);
    reply({ type: 'season', past: [] });
    expect(tabs()).toHaveLength(3);
    reply(message());
    expect(tabs()).toEqual(['Players', 'Guilds', 'Dungeons', 'Season']);
    document.querySelector<HTMLElement>('[data-seg="season"]')!.click();
    expect(document.querySelector<HTMLElement>('.leaderboard-season')!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('.leaderboard-body')!.hidden).toBe(true);
    modal.close();
  });

  it('opens on the season an older notification is about, even after a newer one was read', () => {
    const { reply, modal } = open(m => m.openSeason('past', 'reeds@0'));
    reply(message());
    expect(document.querySelector('.season-title')!.textContent).toBe('Reeds');
    modal.openSeason('past', 'thaw@1');
    expect(document.querySelector('.season-title')!.textContent).toBe('Thaw');
    modal.openSeason('past', 'reeds@0');
    modal.openSeason('past');
    expect(document.querySelector('.season-title')!.textContent).toBe('Thaw');
    modal.close();
  });

  it('opens on the last season from a notification', () => {
    const { reply, modal } = open(m => m.openSeason('past'));
    expect(document.querySelector('.ui-segment.active')!.textContent).toBe('Season');
    reply(message());
    expect(document.querySelector('.season-title')!.textContent).toBe('Thaw');
    modal.close();
  });
});

describe('a ladder of an arena', () => {
  const teams: SeasonLadderView = {
    id: 'teams', name: 'Teams', board: { kind: 'arena', arenaId: 'pit' }, entrants: 2, counts: true, rewards: heroes.rewards,
    rows: [row(1, 'Ann, Bo', 1_240), row(2, 'Cy, a former player', 1_010, true)], own: row(2, 'Cy, a former player', 1_010, true),
  };
  const text = (over: Partial<SeasonLadderView> = {}): string => {
    const el = document.createElement('div');
    el.innerHTML = runningSeasonHtml(message().current!, { ...teams, ...over });
    expect(el.querySelector('[data-username]')).toBeNull();
    return el.textContent!.replace(/\s+/g, ' ');
  };

  it('speaks of teams and ratings, and opens no player for a team', () => {
    for (const words of ['Your team: #2 of 2', 'Rating 1,240', 'every player in the team', 'start again with the season']) expect(text()).toContain(words);
    expect(text()).not.toContain('XP');
    expect(text({ own: undefined, counts: undefined })).toContain('Sign up for this arena');
    expect(text({ own: undefined })).toContain('Your team has no place here yet');
  });
});
