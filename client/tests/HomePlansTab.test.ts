import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomePlanDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { HomePlansTab } from '../src/admin/tabs/HomePlansTab';

const LOFT: HomePlanDefinition = { id: 'loft', name: 'Loft & Co', description: 'High up.', kind: 'player', cols: 4, rows: 3, price: 1500, requiredLevel: 3, blocked: [{ col: 1, row: 0 }] };

const put = vi.fn();
const alerts = vi.fn();
const patch = vi.fn();
const context = (readOnly = false): AdminContext => ({
  getDisplayContent: () => ({ homePlans: { loft: LOFT }, world: { tiles: [{ id: 'a', name: 'Mill Lane', homePlanIds: ['loft'] }] } }),
  isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1', patchVersionContent: patch, rerenderTab: vi.fn(),
}) as unknown as AdminContext;
const one = (selector: string): HTMLInputElement => document.querySelector<HTMLInputElement>(selector)!;
const set = (selector: string, value: string): void => {
  one(selector).value = value;
  one(selector).dispatchEvent(new Event('change', { bubbles: true }));
};
const page = (readOnly = false): HTMLElement => {
  const el = document.createElement('div');
  document.body.append(el);
  new HomePlansTab().render(el, context(readOnly));
  return el;
};

beforeEach(() => {
  for (const mock of [put, alerts, patch]) mock.mockClear();
  vi.stubGlobal('alert', alerts);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') put(url, JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ homePlans: { loft: LOFT } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('HomePlansTab', () => {
  it('lists each home with its size, price and rooms, without buttons when read only', () => {
    for (const text of ['Loft & Co', '4 × 3', '1,500', 'Mill Lane']) expect(page().textContent).toContain(text);
    document.body.innerHTML = '';
    expect(page(true).querySelector('button')).toBeNull();
  });

  it('saves an edit whole, and drops blocked squares off a smaller floor', async () => {
    page();
    one('.hp-edit').click();
    set('#hpf-name', 'Attic');
    set('#hpf-level', '');
    one('#hpf-floor input[value="3,2"]').click();
    set('#hpf-cols', '3');
    one('#hpf-save').click();
    await vi.waitFor(() => expect(patch).toHaveBeenCalled());
    const { requiredLevel: _gone, ...rest } = LOFT;
    expect(put).toHaveBeenCalledWith('/api/admin/home-plans/loft?versionId=v1', { ...rest, name: 'Attic', cols: 3 });
  });

  it('makes a home into a floor for guild halls', async () => {
    page();
    expect(document.querySelector('tbody')!.textContent).toContain('Home for a player');
    one('.hp-edit').click();
    set('#hpf-kind', 'guild');
    one('#hpf-save').click();
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith('/api/admin/home-plans/loft?versionId=v1', { ...LOFT, kind: 'guild' }));
  });

  it('refuses a home without a name before sending it', () => {
    page();
    one('#hp-add').click();
    one('#hpf-save').click();
    expect(alerts.mock.calls[0][0]).toContain('name');
    expect(put).not.toHaveBeenCalled();
  });
});
