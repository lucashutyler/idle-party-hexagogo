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
  const open = (saved?: NotificationPreferences, social: object = {}, isAbsent?: (eventKey: string) => boolean) => {
    let listener: (state: unknown) => void = () => {};
    const client = {
      lastState: { social: { notificationPreferences: saved, ...social } },
      sendSetNotificationPreferences: send,
      subscribe: (added: typeof listener) => {
        listener = added;
        return () => { listener = () => {}; };
      },
    };
    renderNotificationPreferences(container, client as unknown as GameClient, isAbsent);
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

  it('leaves out events of a feature this world has none of, and keeps their choices', () => {
    const row = (event: string) => container.querySelector(`[data-event="${event}"]`);
    const saved: NotificationPreferences = { events: { home_invite: ['email'] }, channelDisabled: {} };
    open(saved, {}, event => event === 'home_invite');
    expect(row('home_invite')).toBeNull();
    const box = container.querySelector<HTMLInputElement>('[data-event="dm_received"]')!;
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change'));
    expect(send.mock.calls[0][0].events.home_invite).toEqual(['email']);
    open(saved);
    expect(row('home_invite')).not.toBeNull();
  });

  it('shows and saves how often each channel sends', () => {
    open({ events: {}, channelDisabled: {}, cadence: { email: 'daily' } });
    const select = (channel: string) => container.querySelector<HTMLSelectElement>(`[data-cadence="${channel}"]`)!;
    expect([select('browser_push').value, select('email').value]).toEqual(['instant', 'daily']);
    select('browser_push').value = 'hourly';
    select('browser_push').dispatchEvent(new Event('change'));
    expect(send.mock.calls[0][0].cadence).toEqual({ email: 'daily', browser_push: 'hourly' });
  });

  describe('Discord', () => {
    const ROUTE = '/api/notifications/discord';
    const saved: NotificationPreferences = { events: { dm_received: ['in_app', 'discord'] }, channelDisabled: {}, cadence: { discord: 'daily' } };
    const box = () => container.querySelector<HTMLElement>('.notif-discord')!;
    const cell = () => container.querySelector<HTMLInputElement>('[data-event="dm_received"][data-channel="discord"]');
    const press = (action: string) => box().querySelector<HTMLElement>(`[data-discord="${action}"]`)!.click();
    const bulk = (what: string) => container.querySelector<HTMLElement>(`[data-bulk="${what}"]`)!.click();
    const show = async (body: object) => {
      replies[ROUTE] = { body };
      open(structuredClone(saved));
      await settle();
    };

    it.each([['has none', { body: { configured: false, link: null } }], ['doesn\'t answer', { status: 500, body: {} }]])('leaves no trace when the server %s, and keeps what was saved', async (_what, reply) => {
      replies[ROUTE] = reply;
      open(structuredClone(saved));
      await settle();
      expect(box().hidden).toBe(true);
      expect(cell()).toBeNull();
      expect(container.querySelector('[data-cadence="discord"]')).toBeNull();
      expect(container.querySelectorAll('.notif-prefs-cat-row td')[0].getAttribute('colspan')).toBe('4');
      bulk('enable');
      expect(send.mock.calls[0][0].events.dm_received).toContain('discord');
      expect(send.mock.calls[0][0].events.quest_ready).not.toContain('discord');
      expect(send.mock.calls[0][0].cadence).toEqual({ discord: 'daily' });
    });

    it('can\'t be ticked until an account is linked', async () => {
      await show({ configured: true, link: null });
      expect(box().textContent).toContain('Link Discord');
      expect(cell()!.disabled).toBe(true);
      expect(container.querySelector('.notif-prefs-unavailable')!.textContent).toContain('Discord: link your account first.');
    });

    it('is a channel like the others once linked, with the name shown as text', async () => {
      await show({ configured: true, link: { name: '<b>Ada</b>' } });
      expect(box().textContent).toContain('Linked to <b>Ada</b>.');
      expect([cell()!.disabled, cell()!.checked]).toEqual([false, true]);
      expect(container.querySelector<HTMLSelectElement>('[data-cadence="discord"]')!.value).toBe('daily');
      cell()!.click();
      expect(send.mock.calls[0][0].events.dm_received).toEqual(['in_app']);
    });

    it('says why messages don\'t arrive, and works again after a test gets through', async () => {
      await show({ configured: true, inviteUrl: 'https://discord.gg/game', link: { name: 'Ada', problem: 'no_shared_server' } });
      expect(box().textContent).toContain('Discord won\'t let us message Ada.');
      expect(box().querySelector('a')!.getAttribute('href')).toBe('https://discord.gg/game');
      expect(cell()!.disabled).toBe(true);
      replies[`${ROUTE}/test`] = { status: 409, body: { error: 'Discord still won\'t.' } };
      press('test');
      await settle();
      expect(box().querySelector('[role="status"]')!.textContent).toBe('Discord still won\'t.');
      replies[`${ROUTE}/test`] = { body: { success: true } };
      replies[ROUTE] = { body: { configured: true, link: { name: 'Ada' } } };
      press('test');
      await settle();
      expect(box().textContent).toContain('Sent.');
      expect(cell()!.disabled).toBe(false);
    });

    it('gives other advice on a server without an invite', async () => {
      await show({ configured: true, link: { name: 'Ada', problem: 'refused' } });
      expect(box().querySelector('a')).toBeNull();
      expect(box().textContent).toContain('privacy settings');
    });

    it('asks before it unlinks', async () => {
      await show({ configured: true, link: { name: 'Ada' } });
      box().querySelector<HTMLElement>('[data-discord="unlink"]')!.focus();
      press('unlink');
      await settle();
      const calls = () => vi.mocked(fetch).mock.calls.map(([url]) => url).filter(url => url === `${ROUTE}/unlink`);
      expect(calls()).toEqual([]);
      replies[`${ROUTE}/unlink`] = { body: { success: true } };
      replies[ROUTE] = { body: { configured: true, link: null } };
      [...document.querySelectorAll('button')].filter(button => button.textContent!.trim() === 'Unlink').at(-1)!.click();
      await settle();
      await settle();
      expect(calls()).toHaveLength(1);
      expect(box().textContent).toContain('Unlinked.');
      expect(cell()!.disabled).toBe(true);
      expect((document.activeElement as HTMLElement).dataset.discord).toBe('start');
    });

    it('keeps the choices when "Enable all" is pressed while Discord refuses messages', async () => {
      await show({ configured: true, link: { name: 'Ada', problem: 'refused' } });
      bulk('enable');
      const { events, channelDisabled } = send.mock.calls[0][0];
      expect(events.dm_received).toContain('discord');
      expect(events.quest_ready).not.toContain('discord');
      expect(channelDisabled.discord).toBe(false);
    });

    it('offers only Unlink when the server has switched Discord off', async () => {
      await show({ configured: false, link: { name: '<b>Ada</b>' } });
      expect(box().hidden).toBe(false);
      expect(box().textContent).toContain('Discord is off on this server');
      expect(box().textContent).toContain('<b>Ada</b>');
      expect([...box().querySelectorAll<HTMLElement>('[data-discord]')].map(button => button.dataset.discord)).toEqual(['unlink']);
      expect(cell()).toBeNull();
      expect(container.querySelector('[data-cadence="discord"]')).toBeNull();
      replies[`${ROUTE}/unlink`] = { body: { success: true } };
      replies[ROUTE] = { body: { configured: false, link: null } };
      box().querySelector<HTMLElement>('[data-discord="unlink"]')!.focus();
      press('unlink');
      await settle();
      document.querySelector<HTMLElement>('.confirm-ok')!.click();
      await settle();
      await settle();
      expect(box().textContent).toContain('Unlinked.');
      expect(box().querySelector('button')).toBeNull();
      expect(document.activeElement).toBe(box().querySelector('h2'));
    });

    it('keeps the keyboard\'s place when the link changes', async () => {
      await show({ configured: true, link: null });
      const comeBack = async (link: object | null) => {
        replies[ROUTE] = { body: { configured: true, link } };
        document.dispatchEvent(new Event('visibilitychange'));
        await settle();
      };
      const email = () => container.querySelector<HTMLElement>('[data-cadence="email"]')!;
      email().focus();
      await comeBack({ name: 'Ada' });
      expect(container.querySelector('[data-cadence="discord"]')).not.toBeNull();
      expect(document.activeElement).toBe(email());

      const before = email();
      cell()!.focus();
      await comeBack({ name: 'Ada B' });
      expect(document.activeElement).toBe(cell());
      expect(email()).toBe(before);

      await comeBack({ name: 'Ada B', problem: 'refused' });
      expect(cell()!.disabled).toBe(true);
      expect(container.querySelector('.notif-prefs-channels')!.contains(document.activeElement)).toBe(true);
    });

    it('looks again when the player comes back to the page', async () => {
      await show({ configured: true, link: null });
      replies[ROUTE] = { body: { configured: true, link: { name: 'Ada' } } };
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();
      expect(cell()!.disabled).toBe(false);
    });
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
