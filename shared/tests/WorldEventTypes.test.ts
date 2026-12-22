import { describe, expect, it } from 'vitest';
import {
  activeWorldEvents, currentOccurrence, describeEventModifiers, fightConditions, isWorldEventNotice, nextStart, occurrenceId, worldEventNoticeId, worldEventProblems,
} from '../src/systems/WorldEventTypes';
import type { WorldEventDefinition, WorldEventSchedule } from '../src/systems/WorldEventTypes';

const at = (iso: string): number => Date.parse(iso);
/** 2027-01-01 is a Friday. */
const once: WorldEventSchedule = { kind: 'once', startsAt: '2027-01-01T18:00:00Z', endsAt: '2027-01-01T20:00:00Z' };
const weekly: WorldEventSchedule = { kind: 'weekly', days: [5, 6], time: '22:00', durationMinutes: 240 };

function event(changes: Partial<WorldEventDefinition> = {}): WorldEventDefinition {
  return { id: 'moon', name: 'Blood Moon', description: 'The moon is red.', schedule: once, modifiers: { monsterHpPercent: 50, dropPercent: 100 }, ...changes };
}

describe('schedules', () => {
  it('runs once from its first moment up to its last', () => {
    const run = { startsAt: at('2027-01-01T18:00:00Z'), endsAt: at('2027-01-01T20:00:00Z') };
    expect(currentOccurrence(once, run.startsAt - 1)).toBeNull();
    expect(currentOccurrence(once, run.startsAt)).toEqual(run);
    expect(currentOccurrence(once, run.endsAt - 1)).toEqual(run);
    expect(currentOccurrence(once, run.endsAt)).toBeNull();
    expect(nextStart(once, run.startsAt - 1)).toBe(run.startsAt);
    expect(nextStart(once, run.startsAt)).toBeNull();
  });

  it('repeats every week, past midnight and across the week\'s end', () => {
    expect(currentOccurrence(weekly, at('2027-01-01T21:59:59Z'))).toBeNull();
    expect(currentOccurrence(weekly, at('2027-01-02T01:59:00Z'))?.startsAt).toBe(at('2027-01-01T22:00:00Z'));
    expect(currentOccurrence(weekly, at('2027-01-02T02:00:00Z'))).toBeNull();
    expect(currentOccurrence(weekly, at('2027-01-03T01:00:00Z'))?.startsAt).toBe(at('2027-01-02T22:00:00Z'));
    expect(nextStart(weekly, at('2027-01-02T22:00:00Z'))).toBe(at('2027-01-08T22:00:00Z'));
  });

  it('holds a run longer than a day', () => {
    const long: WorldEventSchedule = { kind: 'weekly', days: [1], time: '00:00', durationMinutes: 7 * 1440 };
    expect(worldEventProblems(event({ schedule: long }))).toEqual([]);
    expect(currentOccurrence(long, at('2027-01-10T23:59:00Z'))?.startsAt).toBe(at('2027-01-04T00:00:00Z'));
  });
});

describe('running events', () => {
  const now = at('2027-01-01T19:00:00Z');

  it('skips one that fails its checks', () => {
    expect(activeWorldEvents([event(), event({ id: 'bad', modifiers: { xpPercent: 51 } }), event({ id: 'later', schedule: weekly })], now).map(e => e.id)).toEqual(['moon']);
  });

  it('marks one staff chose not to announce', () => {
    expect(activeWorldEvents([event({ announce: false })], now)[0].quiet).toBe(true);
    expect(activeWorldEvents([event({ announce: true })], now)[0]).not.toHaveProperty('quiet');
  });

  it('names a run the same however often it is asked, and the next run differently', () => {
    const [a] = activeWorldEvents([event()], now);
    const [b] = activeWorldEvents([event({ name: 'Renamed' })], now + 1000);
    expect(occurrenceId(a)).toBe(occurrenceId(b));
    expect(isWorldEventNotice(worldEventNoticeId(a))).toBe(true);
    const weeklyEvent = event({ schedule: weekly });
    expect(occurrenceId(activeWorldEvents([weeklyEvent], at('2027-01-01T23:00:00Z'))[0]))
      .not.toBe(occurrenceId(activeWorldEvents([weeklyEvent], at('2027-01-08T23:00:00Z'))[0]));
  });

  it('leaves the key empty while nothing changes fights', () => {
    expect(fightConditions([], now, false)).toEqual({ key: '', events: {}, utcHour: 19 });
  });

  it('keys on what events change, not on which event does, and on the hour only when a room effect has hours', () => {
    const run = activeWorldEvents([event()], now);
    const renamed = activeWorldEvents([event({ id: 'other', name: 'Other' })], now);
    expect(fightConditions(run, now, false).key).toBe(fightConditions(renamed, now + 60_000, false).key);
    expect(fightConditions(run, now, false).key).not.toBe('');
    expect(fightConditions([], now, true).key).not.toBe(fightConditions([], now + 3_600_000, true).key);
  });

  it('adds up events that overlap, within the caps', () => {
    const events = [event({ modifiers: { xpPercent: 40, monsterHpPercent: 80 } }), event({ id: 'b', modifiers: { xpPercent: 40, monsterHpPercent: 80 } })];
    expect(fightConditions(activeWorldEvents(events, now), now, false).events).toEqual({ xpPercent: 50, monsterHpPercent: 100 });
  });
});

describe('event checks', () => {
  it.each<[string, Partial<WorldEventDefinition>]>([
    ['a blank name', { name: ' ' }],
    ['a long name', { name: 'x'.repeat(61) }],
    ['no description', { description: '' }],
    ['no schedule', { schedule: undefined as unknown as WorldEventSchedule }],
    ['an end before its start', { schedule: { kind: 'once', startsAt: '2027-01-02T00:00:00Z', endsAt: '2027-01-01T00:00:00Z' } }],
    ['a broken time', { schedule: { kind: 'once', startsAt: 'soon', endsAt: '2027-01-01T00:00:00Z' } }],
    ['times that leave the time zone out', { schedule: { kind: 'once', startsAt: '2027-01-01T18:00:00', endsAt: '2027-01-01T20:00:00' } }],
    ['more than 31 days', { schedule: { kind: 'once', startsAt: '2027-01-01T00:00:00Z', endsAt: '2027-02-02T00:00:00Z' } }],
    ['no weekday', { schedule: { kind: 'weekly', days: [], time: '10:00', durationMinutes: 60 } }],
    ['a weekday twice', { schedule: { kind: 'weekly', days: [1, 1], time: '10:00', durationMinutes: 60 } }],
    ['hour 24', { schedule: { kind: 'weekly', days: [1], time: '24:00', durationMinutes: 60 } }],
    ['runs that overlap', { schedule: { kind: 'weekly', days: [1, 2], time: '10:00', durationMinutes: 1441 } }],
    ['too much XP', { modifiers: { xpPercent: 51 } }],
    ['too many drops', { modifiers: { dropPercent: 101 } }],
    ['weaker monsters', { modifiers: { monsterHpPercent: -10 } }],
    ['no modifiers', { modifiers: undefined as unknown as WorldEventDefinition['modifiers'] }],
  ])('refuses %s', (_label, changes) => expect(worldEventProblems(event(changes))).not.toEqual([]));

  it('accepts the example', () => expect(worldEventProblems(event())).toEqual([]));

  it('says what an event does', () => {
    expect(describeEventModifiers({ xpPercent: 25, dropPercent: 100, monsterHpPercent: 50 })).toBe('+25% XP, +100% item drops · Monsters +50% HP');
  });
});
