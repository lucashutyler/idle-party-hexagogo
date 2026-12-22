import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationPreferences } from '@idle-party-rpg/shared';
import { deviceTimeZone, minuteToTime, renderQuietHours, timeToMinute } from '../src/ui/QuietHoursSettings';
import { resolvePreferences } from '../src/ui/NotificationPreferences';

describe('resolvePreferences', () => {
  it('starts an event the player has never seen on its default channels', () => {
    expect(resolvePreferences(undefined).events.chat_mention).toEqual(['in_app']);
  });

  it('leaves a new event off on a channel the player turned off', () => {
    const saved = { events: { dm_received: [] }, channelDisabled: { in_app: true } };
    expect(resolvePreferences(saved).events.chat_mention).toEqual([]);
  });
});

describe('quiet hours settings', () => {
  const quietHours = { enabled: true, startMinute: 1320, endMinute: 480, timeZone: deviceTimeZone() };
  let container: HTMLElement;
  let send: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    send = vi.fn();
  });
  afterEach(() => { document.body.innerHTML = ''; });

  const input = (name: string) => container.querySelector<HTMLInputElement>(`[data-quiet="${name}"]`)!;
  const set = (name: string, value: string) => {
    input(name).value = value;
    input(name).dispatchEvent(new Event('change'));
  };
  const open = (prefs: NotificationPreferences) => renderQuietHours(container, prefs, send as () => void);
  const times = () => container.querySelector<HTMLElement>('.notif-quiet-on')!;

  it('keeps saved quiet hours when the channel grid is filled in', () => {
    expect(resolvePreferences({ events: {}, channelDisabled: {}, quietHours }).quietHours).toEqual(quietHours);
    expect(resolvePreferences(undefined)).not.toHaveProperty('quietHours');
  });

  it('starts off, and turns on overnight in the device\'s time zone', () => {
    const prefs: NotificationPreferences = { events: {}, channelDisabled: {} };
    open(prefs);
    expect(times().hidden).toBe(true);
    input('enabled').click();
    expect(prefs.quietHours).toEqual(quietHours);
    expect(send).toHaveBeenCalledTimes(1);
    expect(times().hidden).toBe(false);
  });

  it('saves a new time, and ignores a half-filled one', () => {
    const prefs: NotificationPreferences = { events: {}, channelDisabled: {}, quietHours };
    open(prefs);
    set('start', '23:30');
    expect(prefs.quietHours).toEqual({ ...quietHours, startMinute: 1410 });
    set('end', '');
    expect(prefs.quietHours!.endMinute).toBe(480);
    expect(send).toHaveBeenCalledTimes(1);
    set('end', '23:30');
    expect(container.querySelector('.notif-quiet-note')!.textContent).toContain('Quiet all day.');
  });

  it('offers this device\'s time zone when the saved one differs', () => {
    const elsewhere = deviceTimeZone() === 'Asia/Tokyo' ? 'America/New_York' : 'Asia/Tokyo';
    const prefs: NotificationPreferences = { events: {}, channelDisabled: {}, quietHours: { ...quietHours, timeZone: elsewhere } };
    open(prefs);
    const button = container.querySelector<HTMLButtonElement>('.notif-quiet-zone-btn')!;
    expect(button.hidden).toBe(false);
    button.click();
    expect(prefs.quietHours).toEqual(quietHours);
    expect(button.hidden).toBe(true);
  });

  it('reads and writes the time fields', () => {
    expect(minuteToTime(65)).toBe('01:05');
    expect(timeToMinute('23:59')).toBe(1439);
    expect(timeToMinute('24:00')).toBeNull();
  });
});
