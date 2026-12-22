import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerStateMessage } from '@idle-party-rpg/shared';
import { PartySuggestion, SUGGESTION_SETTLE_MS, partySuggestionPlayers } from '../src/ui/PartySuggestion';
import { SUGGESTION_HIDE_MS, setPartySuggestions } from '../src/ui/partySuggestions';
import type { GameClient } from '../src/network/GameClient';

type Over = Record<string, unknown>;

const other = (username: string, over: Over = {}) => ({ username, col: 1, row: 1, mapId: 'map1', partyId: `p_${username}`, className: 'Mage', ...over });

function state(others: Over[], social: Over = {}, top: Over = {}): ServerStateMessage {
  return {
    username: 'me',
    currentMapId: 'map1',
    party: { col: 1, row: 1, path: [] },
    otherPlayers: others,
    social: {
      party: { id: 'p_me', members: [{ username: 'me', role: 'owner', gridPosition: 4 }], henchmen: [] },
      onlinePlayers: ['me', ...others.map(o => o.username)],
      allPlayers: others.map(o => ({ username: o.username, wantsParty: o.wants })),
      blockedUsers: {},
      ...social,
    },
    ...top,
  } as unknown as ServerStateMessage;
}

const names = (s: ServerStateMessage) => partySuggestionPlayers(s).map(p => p.username);

describe('partySuggestionPlayers', () => {
  it('lists lone players in the room, those who want a party first', () => {
    expect(names(state([other('ann'), other('bob', { wants: true }), other('far', { col: 2 }), other('isle', { mapId: 'map2' })]))).toEqual(['bob', 'ann']);
  });

  it('leaves out anyone in a party, a dungeon or offline, or whom the player blocked', () => {
    expect(names(state([other('ann', { partyId: 'p1' }), other('bob', { partyId: 'p1' }), other('cara', { inDungeon: true }), other('dan')]))).toEqual(['dan']);
    expect(names(state([other('dan')], { onlinePlayers: ['me'] }))).toEqual([]);
    expect(names(state([other('dan')], { blockedUsers: { dan: 'all' } }))).toEqual([]);
  });

  it('is empty while the player is in a party, in a dungeon or on the move', () => {
    const party = { id: 'p_me', members: [{ username: 'me' }, { username: 'ann' }], henchmen: [] };
    expect(names(state([other('dan')], { party }))).toEqual([]);
    expect(names(state([other('dan')], {}, { dungeon: { id: 'd' } }))).toEqual([]);
    expect(names(state([other('dan')], {}, { party: { col: 1, row: 1, path: [{ col: 2, row: 1 }] } }))).toEqual([]);
  });
});

describe('PartySuggestion banner', () => {
  let push: (s: ServerStateMessage) => void;
  let sendInviteParty: ReturnType<typeof vi.fn>;
  let openPeople: ReturnType<typeof vi.fn>;
  let banner: PartySuggestion;
  const card = () => banner.root.querySelector('.party-suggestion-card');

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    let listener: () => void = () => {};
    const client = { lastState: null as ServerStateMessage | null, subscribe: (l: () => void) => { listener = l; return () => {}; }, sendInviteParty: (sendInviteParty = vi.fn()) };
    banner = new PartySuggestion(client as unknown as GameClient, openPeople = vi.fn());
    document.body.appendChild(banner.root);
    push = (s) => { client.lastState = s; listener(); };
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('waits until the party has settled, then invites in one tap', () => {
    push(state([other('ann')]));
    expect(card()).toBeNull();
    vi.advanceTimersByTime(SUGGESTION_SETTLE_MS);
    (banner.root.querySelector('[data-invite="ann"]') as HTMLButtonElement).click();
    expect(sendInviteParty).toHaveBeenCalledWith('ann');
    push(state([other('ann')], { partyOutgoingInvites: [{ targetUsername: 'ann' }] }));
    expect((banner.root.querySelector('[data-invite="ann"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends the rest of a crowd to the People list', () => {
    push(state(['a1', 'a2', 'a3', 'a4'].map(name => other(name))));
    vi.advanceTimersByTime(SUGGESTION_SETTLE_MS);
    expect(banner.root.querySelectorAll('.party-suggestion-row')).toHaveLength(2);
    (banner.root.querySelector('.party-suggestion-more') as HTMLElement).click();
    expect(openPeople).toHaveBeenCalled();
  });

  it('stays away for a day once closed, and for good once turned off', () => {
    push(state([other('ann')]));
    vi.advanceTimersByTime(SUGGESTION_SETTLE_MS);
    (banner.root.querySelector('.party-suggestion-close') as HTMLElement).click();
    push(state([other('ann'), other('bob')]));
    expect(card()).toBeNull();
    vi.advanceTimersByTime(SUGGESTION_HIDE_MS);
    push(state([other('ann')]));
    expect(card()).not.toBeNull();
    setPartySuggestions('off');
    push(state([other('ann'), other('bob')]));
    expect(card()).toBeNull();
  });
});
