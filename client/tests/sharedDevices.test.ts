import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeviceReview, SharedDeviceGroup } from '@idle-party-rpg/shared';
import { deviceBadge, deviceGroupHtml, matchesDeviceFilter, wireDeviceGroup } from '../src/admin/sharedDevices';
import type { AccountData } from '../src/admin/types';

const review: DeviceReview = { emails: ['a@x', 'b@x'], status: 'allowed', note: '<i>Sisters</i>', by: '<boss>', at: 1 };
const group = (over: Partial<SharedDeviceGroup> = {}): SharedDeviceGroup => ({ emails: ['a@x', 'b@x'], review: null, ...over });
const accounts = [{ email: 'b@x', username: '<Bea>' }] as AccountData[];
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

afterEach(() => { vi.unstubAllGlobals(); });

describe('shared devices', () => {
  it('filters by what staff decided', () => {
    const allowed = group({ review });
    expect([undefined, group(), allowed].map(g => matchesDeviceFilter(g, ''))).toEqual([true, true, true]);
    expect([undefined, group(), allowed].map(g => matchesDeviceFilter(g, 'any'))).toEqual([false, true, true]);
    expect([undefined, group(), allowed].map(g => matchesDeviceFilter(g, 'unreviewed'))).toEqual([false, true, false]);
    expect(matchesDeviceFilter(allowed, 'allowed')).toBe(true);
    expect(deviceBadge(undefined)).toBe('');
    expect(deviceBadge(allowed)).toContain('allowed');
  });

  it('escapes names and notes, and says when a decision is out of date', () => {
    const html = deviceGroupHtml(group({ outdated: review }), 'a@x', accounts);
    expect(html).toContain('&lt;Bea&gt;');
    expect(html).not.toContain('<i>');
    expect(html).not.toContain('<boss>');
    expect(html).toContain('Another account has joined');
    expect(html).not.toContain('data-device-status=""');
  });

  it('saves the whole group with the note, and lets staff try again after a failure', async () => {
    const root = document.createElement('div');
    root.innerHTML = deviceGroupHtml(group({ review }), 'a@x', accounts);
    let ok = false;
    const sent: unknown[] = [];
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return { ok, status: ok ? 200 : 409, json: async () => (ok ? { groups: [] } : { error: 'Changed' }) };
    }));
    const saved = vi.fn();
    const refused = vi.fn();
    wireDeviceGroup(root, group({ review }), saved, refused);
    const clear = root.querySelector<HTMLButtonElement>('[data-device-status=""]')!;
    clear.click();
    await settle();
    expect(alert).toHaveBeenCalledWith('Changed');
    expect(clear.disabled).toBe(false);
    expect(saved).not.toHaveBeenCalled();
    expect(refused).toHaveBeenCalledOnce();
    ok = true;
    root.querySelector<HTMLButtonElement>('[data-device-status="watching"]')!.click();
    await settle();
    expect(sent).toEqual([{ emails: ['a@x', 'b@x'], status: null, note: '<i>Sisters</i>' }, { emails: ['a@x', 'b@x'], status: 'watching', note: '<i>Sisters</i>' }]);
    expect(saved).toHaveBeenCalledWith([]);
  });
});
