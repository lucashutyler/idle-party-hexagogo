import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationPreferences } from '@idle-party-rpg/shared';
import { deviceTimeZone, minuteToTime, renderQuietHours, timeToMinute } from '../src/ui/QuietHoursSettings';
import { renderNotificationPreferences, resolvePreferences } from '../src/ui/NotificationPreferences';
import { needsHomeScreenForPush } from '../src/network/PushNotifications';
import type { GameClient } from '../src/network/GameClient';

describe('resolvePreferences', () => {
  it('starts an event the player has never seen on its default channels', () => {
    expect(resolvePreferences(undefined).events.chat_mention).toEqual(['in_app']);
  });

  it('starts news of timed bosses off everywhere', () => {
    expect(resolvePreferences(undefined).events.boss_rising).toEqual([]);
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

describe('notification settings window', () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1';
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
  let container: HTMLElement;
  let send: ReturnType<typeof vi.fn>;
  let replies: Record<string, { status?: number; body: unknown }>;
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const open = (saved?: NotificationPreferences, social: object = {}) => {
    let listener: (state: unknown) => void = () => {};
    const client = {
      lastState: { social: { notificationPreferences: saved, ...social } },
      sendSetNotificationPreferences: send,
      subscribe: (added: typeof listener) => {
        listener = added;
        return () => { listener = () => {}; };
      },
    };
    renderNotificationPreferences(container, client as unknown as GameClient);
    return (notificationPreferences: NotificationPreferences) => {
      client.lastState = { social: { notificationPreferences } };
      listener(client.lastState);
    };
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    send = vi.fn();
    replies = { '/api/notifications/email-configured': { body: { configured: true, problem: null } } };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const { status = 200, body } = replies[url] ?? { body: { publicKey: null } };
      return new Response(JSON.stringify(body), { status });
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('lists guild room events only in a world with guild rooms', () => {
    const row = () => container.querySelector('[data-event="guild_war_won"], [data-category="guild_combat"]');
    open();
    expect(row()).toBeNull();
    open(undefined, { guildWarRev: '1' });
    expect(row()).not.toBeNull();
  });

  it('shows and saves how often each channel sends', () => {
    open({ events: {}, channelDisabled: {}, cadence: { email: 'daily' } });
    const select = (channel: string) => container.querySelector<HTMLSelectElement>(`[data-cadence="${channel}"]`)!;
    expect([select('browser_push').value, select('email').value]).toEqual(['instant', 'daily']);
    select('browser_push').value = 'hourly';
    select('browser_push').dispatchEvent(new Event('change'));
    expect(send.mock.calls[0][0].cadence).toEqual({ email: 'daily', browser_push: 'hourly' });
  });

  it('takes over settings changed elsewhere, so it can\'t undo an unsubscribe link', () => {
    const push = open({ events: { dm_received: ['in_app', 'email'] }, channelDisabled: {} });
    const box = (channel: string) => container.querySelector<HTMLInputElement>(`[data-event="dm_received"][data-channel="${channel}"]`)!;
    push({ events: { dm_received: ['in_app'] }, channelDisabled: { email: true } });
    expect(box('email').checked).toBe(false);
    box('in_app').click();
    expect(send.mock.calls[0][0]).toMatchObject({ events: { dm_received: [] }, channelDisabled: { email: true } });
  });

  it('keeps newer changes while the server is still answering older ones', () => {
    const push = open({ events: { dm_received: ['in_app'] }, channelDisabled: {} });
    const box = (channel: string) => container.querySelector<HTMLInputElement>(`[data-event="dm_received"][data-channel="${channel}"]`)!;
    box('email').click();
    const first = structuredClone(send.mock.calls[0][0]);
    box('in_app').click();
    const second = structuredClone(send.mock.calls[1][0]);
    push(first);
    expect(box('in_app').checked).toBe(false);
    push(second);
    push({ events: { dm_received: [] }, channelDisabled: { email: true } });
    expect(box('email').checked).toBe(false);
  });

  it('says why email stopped, and can start it again', async () => {
    replies['/api/notifications/email-configured'].body = { configured: true, problem: 'bounce' };
    replies['/api/notifications/email-resume'] = { status: 429, body: { error: 'Try again tomorrow.' } };
    open();
    await settle();
    const box = container.querySelector<HTMLElement>('.notif-email-problem')!;
    expect(box.hidden).toBe(false);
    expect(box.textContent).toContain('sent one back');
    box.querySelector('button')!.click();
    await settle();
    expect(box.textContent).toContain('Try again tomorrow.');
    replies['/api/notifications/email-resume'] = { body: { success: true } };
    box.querySelector('button')!.click();
    await settle();
    expect(box.hidden).toBe(true);
  });

  it.each([[IPHONE, 5, true], [MAC, 5, true], [MAC, 0, false]])('%s with %i touch points needs the Home Screen: %s', (userAgent, maxTouchPoints, needs) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
    vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(maxTouchPoints);
    expect(needsHomeScreenForPush()).toBe(needs);
    open();
    expect(container.textContent!.includes('Add to Home Screen')).toBe(needs);
  });
});
