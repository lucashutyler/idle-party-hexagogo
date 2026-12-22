import { describe, expect, it } from 'vitest';
import { isQuietAt, isTimeZone, parseQuietHours } from '../src/systems/QuietHours.js';
import { parseNotificationPreferences } from '../src/systems/NotificationTypes.js';

const night = { enabled: true, startMinute: 22 * 60, endMinute: 8 * 60, timeZone: 'America/New_York' };

describe('isQuietAt', () => {
  it('runs past midnight, from the start up to but not at the end', () => {
    const at = (h: number, m = 0) => isQuietAt(night, Date.UTC(2026, 0, 15, h, m));
    expect([at(2, 59), at(3), at(5), at(12, 59), at(13)]).toEqual([false, true, true, true, false]);
  });

  it('handles a range within one day, midnight included', () => {
    const early = { ...night, startMinute: 0, endMinute: 60, timeZone: 'UTC' };
    const at = (h: number, m = 0) => isQuietAt(early, Date.UTC(2026, 0, 15, h, m));
    expect([at(23, 59), at(0), at(0, 59), at(1)]).toEqual([false, true, true, false]);
  });

  it('follows the clock on the wall through daylight saving', () => {
    const eightAmWinter = Date.UTC(2026, 2, 7, 13);
    const eightAmSummer = Date.UTC(2026, 2, 8, 12);
    expect(isQuietAt(night, eightAmWinter - 60_000)).toBe(true);
    expect(isQuietAt(night, eightAmWinter)).toBe(false);
    expect(isQuietAt(night, eightAmSummer - 60_000)).toBe(true);
    expect(isQuietAt(night, eightAmSummer)).toBe(false);
  });

  it('is all day when both ends are the same, and never when off or unset', () => {
    expect(isQuietAt({ ...night, startMinute: 60, endMinute: 60 }, 0)).toBe(true);
    expect(isQuietAt({ ...night, startMinute: 60, endMinute: 60, enabled: false }, 0)).toBe(false);
    expect(isQuietAt(undefined, 0)).toBe(false);
  });

  it('is never quiet, and never throws, in a time zone nobody knows', () => {
    for (const timeZone of ['Mars/Olympus', '', undefined as unknown as string, 7 as unknown as string]) {
      expect(isQuietAt({ ...night, startMinute: 0, endMinute: 0, timeZone }, 0)).toBe(false);
    }
  });
});

describe('parseQuietHours', () => {
  it('keeps only its own fields', () => {
    expect(parseQuietHours({ ...night, extra: 1 })).toEqual(night);
  });

  it('refuses anything malformed', () => {
    for (const bad of [null, 'night', {}, { ...night, enabled: 1 }, { ...night, startMinute: -1 }, { ...night, endMinute: 1440 },
      { ...night, startMinute: 1.5 }, { ...night, endMinute: '480' }, { ...night, timeZone: 'Mars/Olympus' }, { ...night, timeZone: 'x'.repeat(5000) }]) {
      expect(parseQuietHours(bad)).toBeUndefined();
    }
    expect(isTimeZone('Europe/Paris')).toBe(true);
  });
});

describe('parseNotificationPreferences', () => {
  it('keeps what the settings window sends', () => {
    const prefs = { events: { dm_received: ['in_app', 'email'], quest_ready: [] }, channelDisabled: { email: false, browser_push: true }, quietHours: night };
    expect(parseNotificationPreferences(JSON.parse(JSON.stringify(prefs)))).toEqual(prefs);
  });

  it('leaves out unknown events, channels and required events', () => {
    expect(parseNotificationPreferences({
      events: { dm_received: ['in_app', 'pigeon', 'in_app'], nonsense: ['email'], staff_warning: [], party_kicked: 'email' },
      channelDisabled: { pigeon: true, email: 'yes' },
      quietHours: { ...night, timeZone: 'Mars/Olympus' },
    })).toEqual({ events: { dm_received: ['in_app'] }, channelDisabled: {} });
  });

  it('takes a choice about rank changes for both promotions and demotions, until one is made for each', () => {
    expect(parseNotificationPreferences({ events: { guild_rank_changed: ['email'] } }).events).toEqual({ guild_promoted: ['email'], guild_demoted: ['email'] });
    expect(parseNotificationPreferences({ events: { guild_rank_changed: ['email'], guild_promoted: [] } }).events).toEqual({ guild_promoted: [], guild_demoted: ['email'] });
  });

  it('reads anything else, and an old save without preferences, as none', () => {
    for (const raw of [undefined, null, 'x', [], { events: null, channelDisabled: 3 }]) {
      expect(parseNotificationPreferences(raw)).toEqual({ events: {}, channelDisabled: {} });
    }
  });
});
