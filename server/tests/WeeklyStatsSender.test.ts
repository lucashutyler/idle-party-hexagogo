import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import type { DigestCadences, NotificationChannel, NotificationPreferences, QuietHours } from '@idle-party-rpg/shared';
import * as mail from '../src/auth/EmailService.js';
import type { Account } from '../src/auth/AccountStore.js';
import type { GameStateStore } from '../src/game/GameStateStore.js';
import { PlayerSession } from '../src/game/PlayerSession.js';
import { WEEKLY_PER_PASS } from '../src/game/WeeklyStatsSender.js';
import { createWs, forecastWorld } from './forecastFixture.js';
import { wrapGrids } from './testGrids.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONDAY = Date.UTC(2026, 11, 21);
const TEXT = '14 to 20 December: you gained 50 XP.';
const ALL_DAY_BUT_A_MINUTE: QuietHours = { enabled: true, startMinute: 1, endMinute: 0, timeZone: 'UTC' };

const crowd = (count: number) => Array.from({ length: count }, (_, i) => `p${String(i).padStart(2, '0')}`);

/** Everyone earned 50 XP last week, from the week's first day on, and it is Monday now. */
async function world(users = ['alice']) {
  vi.setSystemTime(MONDAY - 6 * DAY);
  const w = await forecastWorld({ defaultEncounter: 'ogres', users: [...new Set(['alice', ...users])] });
  const accounts = w.pm['accountStore'] as unknown as { findByUsername: (name: string) => Account | null; mailIdFor: () => Promise<string> };
  accounts.mailIdFor = async () => 'mail-id';
  for (const name of users) {
    if (name === 'alice') continue;
    (await w.pm.login(createWs() as unknown as WebSocket, name)).setClass('Mage');
  }
  const session = (name = 'alice') => w.pm.getSessionByUsername(name)!;
  const want = (channels: NotificationChannel[], more: Partial<NotificationPreferences> = {}, names = users) => {
    for (const name of names) session(name).setNotificationPreferences({ events: { weekly_stats: channels }, channelDisabled: {}, ...more });
  };
  for (const name of users) session(name).grantXp(50);
  const tickAt = async (now: number) => {
    vi.setSystemTime(now);
    await w.pm.tickWeeklyStats();
  };
  const inbox = (name = 'alice') => w.pm.notifications.getInbox(name).filter(entry => entry.eventKey === 'weekly_stats').map(({ title, body }) => `${title}: ${body}`);
  const ready = (name = 'alice') => session(name).toSaveData().weekStats?.ready;
  return { ...w, accounts, session, want, tickAt, inbox, ready };
}

let sent: { to: string; title: string; lines: readonly string[]; category?: string }[];
let sentTo: () => string[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.stubEnv('NOTIFICATION_EMAILS_PER_DAY', '1000');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  sent = [];
  sentTo = () => sent.map(({ to }) => to);
  vi.spyOn(mail, 'sendNotificationEmail').mockImplementation(async (to, { title, lines, category }) => { sent.push({ to, title, lines, category }); });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('the weekly summary', () => {
  it('is off until a player asks for it, and then starts with the week they are in', async () => {
    const w = await world();
    const save = vi.spyOn(w.pm, 'saveAll');
    await w.tickAt(MONDAY);
    await settle();
    expect(sent).toEqual([]);
    expect(w.inbox()).toEqual([]);
    expect(w.ready()).toBeUndefined();
    expect(save).not.toHaveBeenCalled();

    w.want(['email']);
    await w.tickAt(MONDAY + DAY);
    w.session().grantXp(50);
    await w.tickAt(MONDAY + 7 * DAY);
    await settle();
    expect(sent.map(({ lines }) => lines)).toEqual([['21 to 27 December: you gained 50 XP.']]);
  });

  it('goes out once, by email in its own category', async () => {
    const w = await world();
    w.want(['email']);
    await w.tickAt(MONDAY - 1);
    await settle();
    expect(sent).toEqual([]);
    for (let i = 0; i < 4; i++) await w.tickAt(MONDAY + i * MINUTE);
    await settle();
    expect(sent).toEqual([{ to: 'alice@x.com', title: 'Your week', lines: [TEXT], category: 'weekly' }]);
    expect(w.inbox()).toEqual([]);
  });

  it('sends nothing for a week with nothing in it', async () => {
    const w = await world();
    w.want(['email', 'in_app']);
    await w.tickAt(MONDAY);
    await w.tickAt(MONDAY + 7 * DAY);
    await settle();
    expect(sent).toHaveLength(1);
    expect(w.inbox()).toHaveLength(1);
  });

  it('is off the disk before it is sent, so a crash never repeats it', async () => {
    const w = await world();
    w.want(['email']);
    let onDisk: unknown;
    vi.spyOn(w.pm, 'saveAll').mockImplementation(async () => {
      await settle();
      expect(sent).toEqual([]);
      onDisk = JSON.parse(JSON.stringify(w.session().toSaveData()));
    });
    await w.tickAt(MONDAY);
    await settle();
    expect(sent).toHaveLength(1);
    const again = PlayerSession.fromSaveData(onDisk as never, wrapGrids(w.grid), w.content);
    expect(again.weekStats.readyWeek).toBeUndefined();
  });

  it('is sent after a start later in the week, from the save', async () => {
    const w = await world();
    const saved = JSON.parse(JSON.stringify(w.session().toSaveData()));
    vi.setSystemTime(MONDAY + 2 * DAY);
    const again = PlayerSession.fromSaveData(saved, wrapGrids(w.grid), w.content);
    expect(again.weekStats.readyWeek).toMatchObject({ xp: 50 });
  });

  it('waits for a save that works', async () => {
    const w = await world();
    w.want(['email']);
    const save = vi.spyOn(w.pm, 'saveAll').mockRejectedValue(new Error('disk full'));
    vi.setSystemTime(MONDAY);
    await expect(w.pm.tickWeeklyStats()).rejects.toThrow('disk full');
    expect(w.ready()).toMatchObject({ xp: 50 });
    save.mockResolvedValue(undefined);
    await w.tickAt(MONDAY + MINUTE);
    await settle();
    expect(sent).toHaveLength(1);
  });

  it('is in the last save when the server stops during a pass', async () => {
    const w = await world();
    w.want(['in_app']);
    vi.setSystemTime(MONDAY);
    void w.pm.tickWeeklyStats();
    await w.pm.stopWeeklyStats();
    let last: { username: string; notifications?: unknown }[] = [];
    await w.pm.saveAll({ saveAll: async (all: typeof last) => { last = JSON.parse(JSON.stringify(all)); } } as unknown as GameStateStore);
    expect(JSON.stringify(last)).toContain(TEXT);
  });

  it('is put back for the next start when the save fails as the server stops, and no new pass starts', async () => {
    const w = await world();
    w.want(['in_app']);
    vi.spyOn(w.pm, 'saveAll').mockRejectedValue(new Error('disk full'));
    vi.setSystemTime(MONDAY);
    const pass = w.pm.tickWeeklyStats();
    await Promise.all([expect(pass).rejects.toThrow('disk full'), w.pm.stopWeeklyStats()]);
    expect(w.ready()).toMatchObject({ xp: 50 });
    await w.tickAt(MONDAY + HOUR);
    expect(w.ready()).toMatchObject({ xp: 50 });
    expect(w.inbox()).toEqual([]);
  });

  it('looks once a minute, and never twice at a time', async () => {
    const w = await world();
    w.want(['in_app']);
    let written = () => {};
    const save = vi.spyOn(w.pm, 'saveAll').mockImplementation(() => new Promise<void>(resolve => { written = resolve; }));
    vi.setSystemTime(MONDAY);
    const first = w.pm.tickWeeklyStats();
    vi.setSystemTime(MONDAY + 5 * MINUTE);
    const second = w.pm.tickWeeklyStats();
    written();
    await Promise.all([first, second]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(w.inbox()).toHaveLength(1);
  });

  it('takes two passes for more players than fit in one', async () => {
    const names = crowd(WEEKLY_PER_PASS + 5);
    const w = await world(names);
    w.want(['email']);
    await w.tickAt(MONDAY);
    await settle();
    expect(sent).toHaveLength(WEEKLY_PER_PASS);
    await w.tickAt(MONDAY + 1000);
    expect(sent).toHaveLength(WEEKLY_PER_PASS);
    await w.tickAt(MONDAY + MINUTE);
    await settle();
    expect(new Set(sentTo()).size).toBe(names.length);
    expect(sent).toHaveLength(names.length);
  });
});

describe('quiet hours', () => {
  const NIGHT: QuietHours = { enabled: true, startMinute: 22 * 60, endMinute: 8 * 60, timeZone: 'UTC' };

  it('hold it until they end', async () => {
    const w = await world();
    w.want(['email'], { quietHours: NIGHT });
    await w.tickAt(MONDAY);
    await w.tickAt(MONDAY + 8 * HOUR - 1);
    expect(sent).toEqual([]);
    expect(w.inbox()).toEqual([]);
    await w.tickAt(MONDAY + 8 * HOUR + MINUTE);
    await settle();
    expect(sent).toHaveLength(1);
  });

  it('of many don\'t hold up the one behind them', async () => {
    const names = [...crowd(WEEKLY_PER_PASS + 5), 'zoe'];
    const w = await world(names);
    w.want(['email'], { quietHours: NIGHT }, names.slice(0, -1));
    w.want(['email'], {}, ['zoe']);
    await w.tickAt(MONDAY);
    await settle();
    expect(sentTo()).toEqual(['zoe@x.com']);
  });

  it('that never end leave it in the bell after three days', async () => {
    const w = await world();
    w.want(['email'], { quietHours: ALL_DAY_BUT_A_MINUTE });
    await w.tickAt(MONDAY + 3 * DAY - HOUR);
    expect(w.inbox()).toEqual([]);
    await w.tickAt(MONDAY + 3 * DAY + HOUR);
    await settle();
    expect(w.inbox()).toEqual([`Your week: ${TEXT}`]);
    expect(sent).toEqual([]);
  });
});

describe('the email limits', () => {
  it('leave half of the day for everything else', async () => {
    vi.stubEnv('NOTIFICATION_EMAILS_PER_DAY', '10');
    const names = crowd(8);
    const w = await world(names);
    w.want(['email']);
    vi.setSystemTime(MONDAY);
    w.pm.outbox.takeSend('email', 'someone');
    await w.tickAt(MONDAY);
    await settle();
    expect(sent).toHaveLength(4);
    await w.tickAt(MONDAY + HOUR);
    expect(sent).toHaveLength(4);
    expect(w.pm.outbox.takeSend('email', 'friend')).toBe(true);
    await w.tickAt(MONDAY + DAY + 2 * HOUR);
    await settle();
    expect(new Set(sentTo()).size).toBe(8);
  });

  it('still hold after three days, when only the other channels get it', async () => {
    vi.stubEnv('NOTIFICATION_EMAILS_PER_DAY', '1');
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const w = await world(['alice', 'bob']);
    w.want(['email', 'in_app']);
    const late = MONDAY + 3 * DAY + HOUR;
    vi.setSystemTime(late);
    w.pm.outbox.takeSend('email', 'someone');
    await w.tickAt(late);
    await settle();
    expect(sent).toEqual([]);
    expect([w.inbox(), w.inbox('bob')]).toEqual([[`Your week: ${TEXT}`], [`Your week: ${TEXT}`]]);
    expect(warned).toHaveBeenCalledTimes(1);
  });

  it('don\'t matter to a daily summary, which has it as a line', async () => {
    const w = await world();
    const cadence: DigestCadences = { email: 'daily' };
    w.want(['email'], { cadence, events: { weekly_stats: ['email'], friend_request_received: ['email'] } });
    await w.tickAt(MONDAY);
    w.pm.notify.notify('alice', 'friend_request_received', { title: 'Friend request', body: 'bob asked.' });
    await settle();
    expect(sent).toEqual([]);
    vi.setSystemTime(MONDAY + DAY);
    await w.pm.notify.flushDigests();
    expect(sent).toMatchObject([{ title: '2 new notifications', lines: [`Your week: ${TEXT}`, 'Friend request: bob asked.'] }]);
  });
});

describe('who gets no weekly summary', () => {
  it('anyone away for more than 60 days, whose mail nobody reads', async () => {
    const w = await world(['alice', 'bob', 'cat']);
    w.want(['email', 'in_app']);
    const seen: Record<string, Partial<Account>> = {
      bob: { lastActiveAt: new Date(MONDAY - 61 * DAY).toISOString() },
      cat: { lastActiveAt: null, createdAt: new Date(MONDAY - 59 * DAY).toISOString() },
    };
    const { findByUsername } = w.accounts;
    w.accounts.findByUsername = name => { const account = findByUsername(name); return account && { ...account, ...seen[name] }; };
    for (const name of ['bob', 'cat']) w.pm['playerConnections'].delete(name);
    await w.tickAt(MONDAY);
    await settle();
    expect(sentTo().sort()).toEqual(['alice@x.com', 'cat@x.com']);
    expect(w.inbox('bob')).toEqual([]);
    expect(w.ready('bob')).toBeUndefined();
  });

  it('anyone suspended while it was being written down', async () => {
    const w = await world(['alice', 'bob']);
    w.want(['email', 'in_app']);
    let written = () => {};
    vi.spyOn(w.pm, 'saveAll').mockImplementationOnce(() => new Promise<void>(resolve => { written = resolve; }));
    vi.setSystemTime(MONDAY);
    const pass = w.pm.tickWeeklyStats();
    await w.pm.banPlayer('bob');
    written();
    await pass;
    await settle();
    expect(sentTo()).toEqual(['alice@x.com']);
  });

  it('anyone suspended, and an old week is gone when they are back', async () => {
    const w = await world(['alice', 'bob']);
    w.want(['email']);
    const saved: unknown[] = [];
    await w.pm.banPlayer('bob', { save: async () => {}, saveAll: async (all: unknown[]) => { saved.push(...JSON.parse(JSON.stringify(all))); } } as unknown as GameStateStore);
    const bob = saved.find(data => (data as { username: string }).username === 'bob') as never;
    await w.tickAt(MONDAY);
    await settle();
    expect(sentTo()).toEqual(['alice@x.com']);
    vi.setSystemTime(MONDAY + 14 * DAY);
    expect(PlayerSession.fromSaveData(bob, wrapGrids(w.grid), w.content).toSaveData().weekStats).toBeUndefined();
  });

  it('anyone after a master reset, also one while it was being written down', async () => {
    const w = await world();
    w.want(['email', 'in_app']);
    vi.setSystemTime(MONDAY);
    let written = () => {};
    vi.spyOn(w.pm, 'saveAll').mockImplementationOnce(() => new Promise<void>(resolve => { written = resolve; }));
    const pass = w.pm.tickWeeklyStats();
    w.session().grantXp(5);
    w.session().resetForMasterReset(w.tileAt(1, 1));
    written();
    await pass;
    await settle();
    expect(sent).toEqual([]);
    expect(w.session().toSaveData().weekStats).toBeUndefined();
  });
});

it('follows a player who is renamed while it is being written down', async () => {
  const w = await world(['alice', 'bob']);
  w.want(['in_app']);
  let written = () => {};
  vi.spyOn(w.pm, 'saveAll').mockImplementationOnce(() => new Promise<void>(resolve => { written = resolve; }));
  vi.setSystemTime(MONDAY);
  const pass = w.pm.tickWeeklyStats();
  expect(w.pm.renamePlayer('bob', 'robert')).toBe('moved');
  written();
  await pass;
  expect(w.inbox('robert')).toEqual([`Your week: ${TEXT}`]);
  expect(w.inbox('bob')).toEqual([]);
});
