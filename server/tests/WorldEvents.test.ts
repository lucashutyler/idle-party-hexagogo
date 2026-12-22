import { describe, expect, it, vi } from 'vitest';
import type { WorldEventDefinition } from '@idle-party-rpg/shared';
import { WorldEvents } from '../src/game/WorldEvents.js';

const NOW = Date.parse('2027-01-01T12:00:00Z');
const MINUTE = 60_000;

const event = (changes: Partial<WorldEventDefinition> = {}): WorldEventDefinition => ({
  id: 'moon', name: 'Blood Moon', description: 'Red.', modifiers: { xpPercent: 25 },
  schedule: { kind: 'once', startsAt: new Date(NOW).toISOString(), endsAt: new Date(NOW + 10 * MINUTE).toISOString() }, ...changes,
});

function setUp(events: WorldEventDefinition[], timed = false) {
  const state = { now: NOW - MINUTE, epoch: 0, events, timed };
  const content = {
    get contentEpoch() { return state.epoch; },
    getAllWorldEvents: vi.fn(() => Object.fromEntries(state.events.map(e => [e.id, e]))),
    hasTimedRoomEffects: () => state.timed,
  };
  const world = new WorldEvents(content, () => state.now);
  const onRunning = vi.fn();
  world.onRunning = onRunning;
  return { state, content, world, onRunning };
}

describe('world events on the server', () => {
  it('stays silent in a world without any', () => {
    const { world, state, onRunning } = setUp([]);
    for (let i = 0; i < 5; i++) {
      state.now += 3_600_000;
      expect(world.tick()).toBe(false);
    }
    expect(world.conditions().key).toBe('');
    expect(onRunning).not.toHaveBeenCalled();
  });

  it('turns on at the start and off at the end, telling players once each', () => {
    const { world, state } = setUp([event()]);
    expect(world.tick()).toBe(false);
    state.now = NOW;
    expect([world.tick(), world.tick()]).toEqual([true, false]);
    expect(world.active().map(e => e.id)).toEqual(['moon']);
    expect(world.conditions().events).toEqual({ xpPercent: 25 });
    state.now = NOW + 10 * MINUTE;
    expect([world.tick(), world.tick()]).toEqual([true, false]);
    expect(world.active()).toEqual([]);
    expect(world.conditions().key).toBe('');
  });

  it('is on at once after a restart in the middle of one', () => {
    const { world, state } = setUp([event()]);
    state.now = NOW + 5 * MINUTE;
    expect(world.active()).toHaveLength(1);
  });

  it('follows a deploy within the same second', () => {
    const { world, state } = setUp([]);
    state.now = NOW;
    expect(world.active()).toEqual([]);
    state.events = [event()];
    state.epoch++;
    expect(world.active()).toHaveLength(1);
  });

  it('works out the moment once a second, however many fights ask', () => {
    const { world, content } = setUp([event()]);
    for (let i = 0; i < 100; i++) world.conditions();
    expect(content.getAllWorldEvents).toHaveBeenCalledTimes(1);
  });

  it('tells players at the turn of an hour only when a room effect has hours', () => {
    for (const timed of [true, false]) {
      const { world, state } = setUp([], timed);
      world.tick();
      state.now += 3_600_000;
      expect(world.tick()).toBe(timed);
    }
  });

  it('asks for no notice when the event says so', () => {
    const { world, state, onRunning } = setUp([event({ announce: false }), event({ id: 'loud' })]);
    state.now = NOW;
    world.tick();
    expect(onRunning.mock.calls.map(([events]) => (events as { id: string }[]).map(e => e.id))).toEqual([['loud']]);
  });
});
