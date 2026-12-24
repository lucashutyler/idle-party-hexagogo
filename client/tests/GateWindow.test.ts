import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerStateMessage, ServerWorldsMessage, WorldRow } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { GateWindow, REFRESH_MS } from '../src/ui/GateWindow';
import { dismissTop } from '../src/ui/ModalStack';
import { setVisitingFrom } from '../src/ui/visiting';

const WEST: WorldRow = { id: 'west', name: 'West <b>', playersOnline: 1 };
const at = (col: number, over: object = {}): ServerStateMessage => ({ username: 'me', currentMapId: 'm', party: { col, row: 0 }, ...over }) as unknown as ServerStateMessage;

function open(state = at(1), isOnline = true) {
  const states = new Set<(s: ServerStateMessage) => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const lists = new Set<(m: ServerWorldsMessage) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const client = {
    lastState: state,
    subscribe: (l: (s: ServerStateMessage) => void) => { l(client.lastState); return on(states)(l); },
    onServerError: on(errors), onWorlds: on(lists),
    sendRequestWorlds: vi.fn(() => isOnline), sendVisitWorld: vi.fn(() => isOnline), sendLeaveVisit: vi.fn(() => isOnline),
  };
  const gate = new GateWindow(client as unknown as GameClient, { getTileOn: (_map: string, col: number) => (col === 1 ? { worldGate: true } : {}) } as never);
  gate.open();
  return {
    client, gate,
    answer: (worlds: WorldRow[], hasDeals?: true) => { for (const l of [...lists]) l({ type: 'worlds', worlds, ...(hasDeals ? { hasDeals } : {}) }); },
    push: (next: ServerStateMessage) => { client.lastState = next; for (const l of [...states]) l(next); },
    refuse: (message: string, code = 'world_refused') => { for (const l of [...errors]) l(message, code); },
    listening: () => states.size + errors.size + lists.size,
  };
}

const $ = <T extends HTMLElement>(selector: string): T | null => document.querySelector<T>(selector);
const note = () => $('.gate-note')!.textContent;
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  while (dismissTop());
  document.body.innerHTML = '';
  setVisitingFrom(undefined);
  vi.useRealTimers();
});

describe('the World gate window', () => {
  it('lists the worlds, with a button only for the open ones', () => {
    const { answer } = open();
    expect(note()).toBe('Looking for other worlds…');
    answer([WEST, { id: 'north', name: 'North', playersOnline: null, closed: 'North isn\'t answering.' }]);
    expect([...document.querySelectorAll('.gate-row')].map(row => row.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['West <b> 1 player online Visit West <b>', 'North North isn\'t answering.']);
    answer([]);
    expect(note()).toBe('No other world can be visited from here now.');
  });

  it('asks first, and leaves only on a yes', async () => {
    const { answer, client, refuse } = open();
    answer([WEST], true);
    $('.gate-visit')!.click();
    expect($('.confirm-facts')!.textContent).toContain('Comes with you: level, gear, gold, crafting');
    expect($('.confirm-dialog, .confirm-overlay')!.textContent).toContain('Your open trades and Market items come back to you first.');
    $('.confirm-cancel')!.click();
    await settle();
    expect(client.sendVisitWorld).not.toHaveBeenCalled();

    $('.gate-visit')!.click();
    $('.confirm-ok')!.click();
    await settle();
    expect(client.sendVisitWorld).toHaveBeenCalledExactlyOnceWith('west');
    expect(note()).toBe('On your way to West <b>…');
    expect($('.gate-visit')!.getAttribute('aria-disabled')).toBe('true');
    refuse('West <b> is full.');
    expect(note()).toBe('West <b> is full.');
    expect($('.gate-visit')!.hasAttribute('aria-disabled')).toBe(false);
  });

  it('asks again now and then, and says when no answer comes', async () => {
    const { client, answer } = open();
    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    expect(client.sendRequestWorlds).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(REFRESH_MS * 2);
    answer([WEST]);
    expect(note()).toBe('Visit another world and play with the people there.');
    open(at(1), false);
  });

  it('offers to try again without a connection', () => {
    const { client } = open(at(1), false);
    expect(note()).toContain('No answer from the server');
    client.sendRequestWorlds.mockReturnValue(true);
    $('.gate-retry')!.click();
    expect(note()).toBe('Looking for other worlds…');
  });

  it('closes when the party walks off, and listens to nothing after', () => {
    const { push, listening } = open();
    push(at(1));
    expect($('.gate-modal')).not.toBeNull();
    push(at(2));
    expect($('.gate-modal')).toBeNull();
    expect(listening()).toBe(0);
  });

  it('opens nowhere else, and not in a dungeon', () => {
    open(at(2));
    open(at(1, { dungeon: {} }));
    expect($('.gate-modal')).toBeNull();
  });

  it('gives a guest the way home', async () => {
    setVisitingFrom('Eastmarch');
    const { client } = open(at(1, { visiting: { homeName: 'Eastmarch' } }));
    expect(client.sendRequestWorlds).not.toHaveBeenCalled();
    expect(note()).toContain('You came here from Eastmarch.');
    $('.gate-return')!.click();
    $('.confirm-ok')!.click();
    await settle();
    expect(client.sendLeaveVisit).toHaveBeenCalledOnce();
  });
});
