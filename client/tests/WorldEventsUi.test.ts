import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveWorldEvent, RoomEffect, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { WorldBar } from '../src/ui/WorldBar';
import { WorldEventToasts } from '../src/ui/WorldEventToasts';
import { roomEffectLines, timeLeftText, worldStatus } from '../src/ui/worldEffects';

const NOW = Date.parse('2027-01-01T12:00:00Z');
const MINUTE = 60_000;
const MOON: ActiveWorldEvent = {
  id: 'moon', name: 'Blood <Moon>', icon: '🌕', description: 'The moon is red.', modifiers: { monsterHpPercent: 50, dropPercent: 100 },
  startsAt: NOW - MINUTE, endsAt: NOW + 65 * MINUTE,
};
const MIST: RoomEffect = { name: 'Mist', target: { kind: 'party' }, speedPercent: -5 };
const NIGHT: RoomEffect = { target: { kind: 'monsters' }, damagePercent: 10, window: { fromHour: 20, toHour: 4 } };

function cache(effects?: RoomEffect[] | 'none', typeEffects?: RoomEffect[]) {
  return {
    getTileOn: () => ({ id: 'r', type: 'swamp', effects }) as never,
    getTileTypeDef: () => ({ effects: typeEffects }) as never,
  };
}

const state = (changes: Partial<ServerStateMessage> = {}): ServerStateMessage =>
  ({ party: { col: 0, row: 0 }, currentMapId: 'm', ...changes }) as ServerStateMessage;

function fakeClient(first: ServerStateMessage | null) {
  let listener: (s: ServerStateMessage) => void = () => {};
  const client = {
    lastState: first,
    subscribe(cb: typeof listener, opts?: { replay?: boolean }) {
      listener = cb;
      if (opts?.replay && client.lastState) cb(client.lastState);
      return () => { listener = () => {}; };
    },
    push(next: ServerStateMessage) {
      client.lastState = next;
      listener(next);
    },
  };
  return client;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('room effect lines', () => {
  it('reads the room\'s own effects before its type\'s, and none when it opts out', () => {
    const lines = (effects?: RoomEffect[] | 'none') => roomEffectLines({ type: 'swamp', effects }, cache(undefined, [NIGHT]), NOW).map(l => l.short);
    expect(lines([MIST])).toEqual(['Mist']);
    expect(lines()).toEqual(['Monsters +10% damage']);
    expect(lines('none')).toEqual([]);
    expect(roomEffectLines(undefined, cache(), NOW)).toEqual([]);
  });

  it('says when an effect outside its hours works', () => {
    const [closed] = roomEffectLines({ type: 'swamp', effects: [NIGHT] }, cache(), NOW);
    expect(closed.open).toBe(false);
    expect(closed.text).toMatch(/^Monsters \+10% damage \(.+ to .+\)$/);
    expect(roomEffectLines({ type: 'swamp', effects: [NIGHT] }, cache(), NOW + 9 * 60 * MINUTE)[0].open).toBe(true);
  });
});

it('words the time left', () => {
  expect([1, 5 * MINUTE, 60 * MINUTE, 125 * MINUTE, 1440 * MINUTE, 1560 * MINUTE].map(timeLeftText)).toEqual(['1 min', '5 min', '1 h', '2 h 5 min', '1 d', '1 d 2 h']);
});

describe('what changes fights now', () => {
  it('is nothing in a world without any', () => {
    expect(worldStatus(null, cache(), NOW)).toBeNull();
    expect(worldStatus(state(), cache(), NOW)).toBeNull();
    expect(worldStatus(state(), cache([NIGHT]), NOW)).toBeNull();
  });

  it('names the event, its end and what it does', () => {
    expect(worldStatus(state({ worldEvents: [MOON] }), cache([MIST]), NOW)).toMatchObject({
      title: '🌕 Blood <Moon> · ends in 1 h 5 min', detail: '+100% item drops · Monsters +50% HP · ✨ Mist',
    });
    expect(worldStatus(state({ worldEvents: [MOON] }), cache(), NOW + 65 * MINUTE)).toBeNull();
  });

  it('adds up events that overlap, never past their shared limit', () => {
    const xp = (id: string): ActiveWorldEvent => ({ ...MOON, id, modifiers: { xpPercent: 50 } });
    const status = worldStatus(state({ worldEvents: [xp('a'), xp('b')] }), cache(), NOW)!;
    expect(status.detail).toBe('+50% XP');
    expect(status.rows.at(-1)).toEqual({ title: 'All events together', text: '+50% XP' });
    expect(worldStatus(state({ worldEvents: [xp('a')] }), cache(), NOW)!.rows).toHaveLength(1);
  });

  it('leaves room effects out inside a dungeon', () => {
    expect(worldStatus(state(), cache([MIST]), NOW)?.title).toBe('✨ Mist');
    expect(worldStatus(state({ dungeon: {} as never }), cache([MIST]), NOW)).toBeNull();
  });
});

describe('WorldBar', () => {
  it('shows only while something is at work, escapes names, and explains on a tap', () => {
    const root = document.body.appendChild(document.createElement('div'));
    const client = fakeClient(state());
    new WorldBar(root, client as unknown as GameClient, cache());
    expect(root.hidden).toBe(true);
    client.push(state({ worldEvents: [MOON] }));
    expect(root.hidden).toBe(false);
    expect(root.querySelector('.world-bar-title')!.textContent).toContain('Blood <Moon>');
    root.querySelector<HTMLElement>('.world-bar')!.click();
    const dialog = document.querySelector('.confirm-dialog')!;
    expect(dialog.textContent).toContain('The moon is red.');
    dialog.querySelector<HTMLElement>('.confirm-ok')!.click();
    expect(document.querySelector('.confirm-dialog')).toBeNull();
    client.push(state());
    expect(root.hidden).toBe(true);
  });
});

describe('WorldEventToasts', () => {
  const toasts = () => [...document.querySelectorAll('.event-toast .toast-title')].map(el => el.textContent);

  it('keeps quiet about what the first state holds, then says each start and end once', () => {
    const client = fakeClient(state({ worldEvents: [MOON] }));
    const watcher = new WorldEventToasts(client as unknown as GameClient);
    expect(toasts()).toEqual([]);
    const second = { ...MOON, id: 'rain', name: 'Gold Rain', icon: undefined };
    client.push(state({ worldEvents: [MOON, second] }));
    client.push(state({ worldEvents: [MOON, second] }));
    expect(toasts()).toEqual(['🌍 Gold Rain has started!']);
    client.push(state({ worldEvents: [second] }));
    expect(toasts()).toContain('🌕 Blood <Moon> is over');
    const text = () => document.body.textContent;
    expect(text()).not.toContain('back to normal');
    client.push(state());
    expect(text()).toContain('back to normal');
    watcher.destroy();
  });

  it.each([
    ['turned that news off', { events: { world_announcement: ['email'] }, channelDisabled: {} }],
    ['turned everything in-app off', { events: {}, channelDisabled: { in_app: true } }],
  ])('says nothing to a player who %s, until they turn it on', (_why, notificationPreferences) => {
    const social = { notificationPreferences } as unknown as ServerStateMessage['social'];
    const client = fakeClient(state({ social }));
    const watcher = new WorldEventToasts(client as unknown as GameClient);
    client.push(state({ social, worldEvents: [MOON] }));
    client.push(state({ social }));
    expect(toasts()).toEqual([]);
    client.push(state({ worldEvents: [MOON] }));
    expect(toasts()).toEqual(['🌕 Blood <Moon> has started!']);
    watcher.destroy();
  });

  it('says nothing about an event staff chose not to announce, which the bar still shows', () => {
    const quiet = { ...MOON, quiet: true as const };
    const client = fakeClient(state());
    const watcher = new WorldEventToasts(client as unknown as GameClient);
    client.push(state({ worldEvents: [quiet] }));
    client.push(state());
    expect(toasts()).toEqual([]);
    expect(worldStatus(state({ worldEvents: [quiet] }), cache(), NOW)?.title).toContain('Blood <Moon>');
    watcher.destroy();
  });
});
