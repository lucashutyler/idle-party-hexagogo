import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OtherPlayerState, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { setArrivalNotices } from '../src/ui/arrivalNotices';
import { ARRIVAL_GAP_MS, ARRIVAL_REPEAT_MS, ARRIVAL_TOAST_MS, ArrivalToasts, arrivalText } from '../src/ui/ArrivalToasts';

const player = (username: string, over: Partial<OtherPlayerState> = {}): OtherPlayerState =>
  ({ username, col: 1, row: 1, mapId: 'vale', zone: 'z', className: 'Knight', partyId: `p_${username}`, ...over });

function setup() {
  let listener: ((state: ServerStateMessage) => void) | null = null;
  const client = {
    isInitialState: true,
    lastState: null as ServerStateMessage | null,
    subscribe: (l: typeof listener) => { listener = l; return () => { listener = null; }; },
  };
  const toasts = new ArrivalToasts(client as unknown as GameClient);
  const push = (otherPlayers: OtherPlayerState[], over: Record<string, unknown> = {}) => {
    client.lastState = {
      username: 'me',
      currentMapId: 'vale',
      party: { col: 1, row: 1 },
      otherPlayers,
      social: { party: { id: 'mine' }, blockedUsers: { Troll: 'dm' }, allPlayers: [{ username: 'Bob', level: 12 }] },
      ...over,
    } as unknown as ServerStateMessage;
    listener!(client.lastState);
    client.isInitialState = false;
  };
  return { client, toasts, push, isListening: () => listener !== null };
}

const text = () => document.querySelector('.arrival-toast')?.textContent ?? null;

describe('arrivalText', () => {
  it('names one or two, and counts the rest', () => {
    const bob = { username: 'Bob', level: 12, className: 'Knight' };
    const ann = { username: 'Ann' };
    expect(arrivalText([bob])).toBe('Bob (Lv 12 Knight) arrived');
    expect(arrivalText([bob, ann])).toBe('Bob (Lv 12 Knight) and Ann arrived');
    expect(arrivalText([ann, bob, bob, bob])).toBe('Ann and 3 others arrived');
  });
});

describe('ArrivalToasts', () => {
  let t: ReturnType<typeof setup>;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    setArrivalNotices('on');
    t = setup();
    t.push([]);
  });
  afterEach(() => {
    t.toasts.destroy();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('says who walked in, with level and class', () => {
    t.push([player('Bob')]);
    expect(text()).toBe('Bob (Lv 12 Knight) arrived');
    vi.advanceTimersByTime(ARRIVAL_TOAST_MS);
    expect(text()).toBeNull();
  });

  it('is quiet about everyone already there: on connecting, on tab resume and on walking in', () => {
    t.client.isInitialState = true;
    t.push([player('Bob')]);
    expect(text()).toBeNull();
    t.push([player('Bob'), player('Ann', { col: 2 })], { party: { col: 2, row: 1 } });
    expect(text()).toBeNull();
  });

  it('is quiet about other rooms, other maps, party mates and blocked players', () => {
    t.push([player('Far', { col: 5 }), player('Below', { mapId: 'grotto' }), player('Mate', { partyId: 'mine' }), player('Troll')]);
    expect(text()).toBeNull();
    t.push([player('Mate', { partyId: 'p_new' })]);
    expect(text()).toBeNull();
  });

  it('is quiet inside a dungeon, in a hidden tab and when turned off', () => {
    t.push([player('A')], { dungeon: { name: 'Pit' } });
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    t.push([player('A'), player('B')]);
    vi.restoreAllMocks();
    setArrivalNotices('off');
    t.push([player('A'), player('B'), player('C')]);
    expect(text()).toBeNull();
    setArrivalNotices('on');
    t.push([player('A'), player('B'), player('C')]);
    expect(text()).toBeNull();
  });

  it('puts a party that walks in together on one line', () => {
    t.push(['Bob', 'Ann', 'Cid'].map(name => player(name, { partyId: 'p1' })));
    expect(document.querySelectorAll('.arrival-toast')).toHaveLength(1);
    expect(text()).toBe('Bob (Lv 12 Knight) and 2 others arrived');
  });

  it('gathers arrivals soon after a toast into the next one, without those who left again', () => {
    t.push([player('Bob')]);
    vi.advanceTimersByTime(ARRIVAL_TOAST_MS);
    t.push([player('Bob'), player('Ann')]);
    t.push([player('Bob'), player('Ann'), player('Cid')]);
    t.push([player('Bob'), player('Cid')]);
    expect(text()).toBeNull();
    vi.advanceTimersByTime(ARRIVAL_GAP_MS - ARRIVAL_TOAST_MS);
    expect(text()).toBe('Cid (Knight) arrived');
  });

  it('leaves out a waiting arrival who joined the party or was blocked meanwhile', () => {
    t.push([player('Bob')]);
    t.push([player('Bob'), player('Ann'), player('Cid')]);
    t.push([player('Bob'), player('Ann', { partyId: 'mine' }), player('Cid')],
      { social: { party: { id: 'mine' }, blockedUsers: { Cid: 'all' }, allPlayers: [] } });
    vi.advanceTimersByTime(ARRIVAL_GAP_MS);
    expect(text()).toBeNull();
  });

  it('drops waiting arrivals when the player walks on', () => {
    t.push([player('Bob')]);
    t.push([player('Bob'), player('Ann')]);
    t.push([], { party: { col: 2, row: 1 } });
    vi.advanceTimersByTime(ARRIVAL_GAP_MS);
    expect(text()).toBeNull();
  });

  it('does not repeat someone who steps out and back in until a while later', () => {
    t.push([player('Bob')]);
    vi.advanceTimersByTime(ARRIVAL_GAP_MS);
    t.push([]);
    t.push([player('Bob')]);
    expect(text()).toBeNull();
    t.push([]);
    vi.advanceTimersByTime(ARRIVAL_REPEAT_MS);
    t.push([player('Bob')]);
    expect(text()).toContain('Bob');
  });

  it('stops listening and waiting when destroyed', () => {
    t.push([player('Bob')]);
    t.push([player('Bob'), player('Ann')]);
    t.toasts.destroy();
    vi.advanceTimersByTime(ARRIVAL_GAP_MS);
    expect(text()).toBeNull();
    expect(t.isListening()).toBe(false);
  });
});
