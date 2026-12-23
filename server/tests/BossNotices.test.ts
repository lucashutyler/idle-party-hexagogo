import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { bossNoticeId } from '@idle-party-rpg/shared';
import type { BossSchedule, EncounterDefinition, MonsterDefinition, NotificationPreferences } from '@idle-party-rpg/shared';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { WORLD_EVENTS_PER_DAY } from '../src/game/social/NotificationService.js';
import { ENCOUNTERS, MONSTERS, createWs, forecastWorld, tileId } from './forecastFixture.js';
import { wrapGrids } from './testGrids.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.parse('2027-01-01T12:00:00Z');
const ROOM = tileId(2, 1);
const FAR = tileId(3, 3);

const boss = (id: string, startsAt: number, changes: Partial<BossSchedule> = {}): BossSchedule => ({
  id, name: `Boss ${id}`, description: 'Rises.', tileId: ROOM, encounterId: 'wardens',
  schedule: { kind: 'once', startsAt: new Date(startsAt).toISOString(), endsAt: new Date(startsAt + 30 * MINUTE).toISOString() }, ...changes,
});

/** Alice has found the room of the bosses and Bob has not. Both have the notification on. */
async function world(bosses: BossSchedule[]) {
  const w = await forecastWorld({ defaultEncounter: 'gnats', users: ['alice', 'bob'] });
  const warden: MonsterDefinition = { ...MONSTERS.gnat, id: 'warden', name: 'Warden', tier: 'boss' };
  const encounters: Record<string, EncounterDefinition> = { ...ENCOUNTERS, wardens: { id: 'wardens', name: 'wardens', type: 'explicit', placements: [{ monsterId: 'warden', gridPosition: 4 }] } };
  const map = w.content.getWorld();
  const state = { bosses };
  Object.assign(w.content, {
    getAllMonsters: () => ({ ...MONSTERS, warden }), getEncounter: (id: string) => encounters[id],
    getWorld: () => ({ ...map, startTile: { col: 0, row: 0 } }),
    getAllBossSchedules: () => Object.fromEntries(state.bosses.map(b => [b.id, b])),
  });
  w.contentState.contentEpoch++;
  const alice = w.session;
  const bob = await w.pm.login(createWs() as unknown as WebSocket, 'bob');
  bob.setClass('Mage');
  vi.spyOn(alice, 'isTileIdUnlocked').mockImplementation(id => id === ROOM);
  vi.spyOn(bob, 'isTileIdUnlocked').mockReturnValue(false);
  const choose = (session: PlayerSession, prefs: Partial<NotificationPreferences> = {}) =>
    session.setNotificationPreferences({ events: { boss_rising: ['in_app'], world_announcement: [] }, channelDisabled: {}, ...prefs });
  choose(alice);
  choose(bob);
  const tickAt = async (now: number) => {
    vi.setSystemTime(now);
    w.pm.tickBosses();
    await vi.advanceTimersByTimeAsync(0);
  };
  const announce = async (startsAt: number) => { await tickAt(startsAt - 10 * MINUTE - 1000); await tickAt(startsAt - 10 * MINUTE); };
  const inbox = (name = 'alice') => w.pm.notifications.getInbox(name).filter(entry => entry.eventKey === 'boss_rising');
  const deploy = (next: BossSchedule[]) => { state.bosses = next; w.contentState.contentEpoch++; };
  return { ...w, alice, bob, choose, tickAt, announce, inbox, deploy };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('timed boss notifications', () => {
  const START = NOW + HOUR;

  it('tells whoever asked for it and has found the room, and nobody else', async () => {
    const w = await world([boss('a', START)]);
    await w.announce(START);
    expect(w.inbox()).toMatchObject([{
      id: bossNoticeId({ id: 'a', startsAt: START }), title: 'Timed boss', body: 'Boss a rises at Room 2-1 in 10 minutes.', payload: { roomId: ROOM },
    }]);
    expect(w.inbox('bob')).toEqual([]);
    expect(w.bob.toSaveData().bossNotices).toBeUndefined();
  });

  it('is off until a player turns it on', async () => {
    const w = await world([boss('a', START)]);
    w.choose(w.alice, { events: {} });
    await w.announce(START);
    expect(w.inbox()).toEqual([]);
    expect(w.alice.toSaveData().bossNotices).toBeUndefined();
  });

  it('is told once per appearance, across a deploy that changes the announcement', async () => {
    const w = await world([boss('a', START)]);
    await w.announce(START);
    w.deploy([boss('a', START, { announceMinutes: 5 })]);
    await w.tickAt(START - 5 * MINUTE);
    expect(w.inbox()).toHaveLength(1);
  });

  it('is on disk before it is sent, and remembered after a restart', async () => {
    const w = await world([boss('a', START)]);
    const save = vi.spyOn(w.pm, 'saveAll').mockImplementation(async () => {
      expect(w.inbox()).toEqual([]);
      expect(w.alice.toSaveData().bossNotices).toEqual({ [bossNoticeId({ id: 'a', startsAt: START })]: START - 10 * MINUTE });
    });
    await w.announce(START);
    expect(save).toHaveBeenCalledTimes(1);
    expect(w.inbox()).toHaveLength(1);

    const saved = JSON.parse(JSON.stringify(w.alice.toSaveData()));
    const again = PlayerSession.fromSaveData(saved, wrapGrids(w.grid), w.content);
    expect(again.takeBossNotice(bossNoticeId({ id: 'a', startsAt: START }), 3)).toBe(false);
    expect(again.takeBossNotice(bossNoticeId({ id: 'a', startsAt: START + DAY }), 3)).toBe(true);
    expect(PlayerSession.fromSaveData({ ...saved, bossNotices: ['x'] }, wrapGrids(w.grid), w.content).toSaveData().bossNotices).toBeUndefined();
  });

  it('sends nothing when it can\'t be written down', async () => {
    const w = await world([boss('a', START)]);
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(w.pm, 'saveAll').mockRejectedValue(new Error('disk full'));
    await w.announce(START);
    expect(w.inbox()).toEqual([]);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it('stops at the daily limit, which bosses in rooms not found don\'t use up', async () => {
    const starts = [0, 1, 2, 3].map(i => START + i * HOUR);
    const hidden = [0, 1, 2].map(i => boss(`far${i}`, START - (3 - i) * MINUTE, { tileId: FAR, announceMinutes: 10 }));
    const later = boss('later', START + DAY + HOUR);
    const w = await world([...hidden, ...starts.map((at, i) => boss(`b${i}`, at)), later]);
    for (const at of starts) await w.announce(at);
    expect(w.inbox()).toHaveLength(WORLD_EVENTS_PER_DAY);
    expect(JSON.stringify(w.inbox())).not.toContain('far');
    await w.announce(START + DAY + HOUR);
    expect(w.inbox().map(({ body }) => body)).toContain('Boss later rises at Room 2-1 in 10 minutes.');
  });

  it('counts world event news against the limit, for players who get that', async () => {
    const w = await world([boss('a', START)]);
    w.pm.bossNotices.worldEventNews = () => WORLD_EVENTS_PER_DAY;
    vi.spyOn(w.bob, 'isTileIdUnlocked').mockReturnValue(true);
    w.choose(w.bob, { events: { boss_rising: ['in_app'], world_announcement: ['in_app'] } });
    await w.announce(START);
    expect(w.inbox()).toHaveLength(1);
    expect(w.inbox('bob')).toEqual([]);
  });

  it('keeps to channels and quiet hours, and gives a push an end', async () => {
    const w = await world([boss('a', START), boss('b', START + HOUR)]);
    const [, push] = (w.pm.notify as unknown as { drivers: { canReach: () => boolean; deliver: (ctx: unknown) => void }[] }).drivers;
    vi.spyOn(push, 'canReach').mockReturnValue(true);
    const deliver = vi.spyOn(push, 'deliver').mockReturnValue(undefined);
    w.choose(w.alice, { events: { boss_rising: ['browser_push'] } });
    await w.announce(START);
    expect(deliver.mock.calls).toMatchObject([[{ username: 'alice', expiresAt: START, entry: { eventKey: 'boss_rising' } }]]);
    expect(w.inbox()).toEqual([]);

    w.choose(w.alice, { events: { boss_rising: ['browser_push'] }, quietHours: { enabled: true, startMinute: 0, endMinute: 1439, timeZone: 'UTC' } });
    await w.announce(START + HOUR);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(w.inbox()).toHaveLength(1);
  });

  it('gives the time rather than the minutes left in a summary', async () => {
    const w = await world([boss('a', START)]);
    const [, , email] = (w.pm.notify as unknown as { drivers: { canReach: () => boolean }[] }).drivers;
    vi.spyOn(email, 'canReach').mockReturnValue(true);
    const added = vi.spyOn(w.pm.outbox, 'add');
    w.choose(w.alice, { events: { boss_rising: ['email'] }, cadence: { email: 'daily' } });
    await w.announce(START);
    expect(added.mock.calls[0]).toMatchObject(['alice', 'email', { body: 'Boss a, at Room 2-1 from 1 Jan, 13:00 UTC.' }]);
  });

  it('follows a player renamed while it is being written down', async () => {
    const w = await world([boss('a', START)]);
    await w.tickAt(START - 10 * MINUTE - 1000);
    let written = () => {};
    vi.spyOn(w.pm, 'saveAll').mockImplementationOnce(() => new Promise<void>(resolve => { written = resolve; }));
    await w.tickAt(START - 10 * MINUTE);
    expect(w.pm.renamePlayer('alice', 'zelda')).toBe('moved');
    written();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.inbox('zelda')).toHaveLength(1);
    expect(w.inbox('alice')).toEqual([]);
  });
});
