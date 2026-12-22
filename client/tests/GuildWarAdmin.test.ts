import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeGuildWarSettings } from '@idle-party-rpg/shared';
import type { DefendableRoom, GuildWarAdminStatus, WorldData } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { mountDefendableRoom, rewardText } from '../src/admin/components/DefendableRoomEditor';
import { GuildWarTab } from '../src/admin/tabs/GuildWarTab';
import type { ContentData } from '../src/admin/types';

let host: HTMLElement;
beforeEach(() => { host = document.body.appendChild(document.createElement('div')); });
afterEach(() => { host.remove(); vi.unstubAllGlobals(); });

const field = <T extends HTMLElement = HTMLInputElement>(selector: string): T => host.querySelector<T>(selector)!;
function change(selector: string, value: string | boolean): void {
  const input = field(selector);
  if (typeof value === 'boolean') input.checked = value;
  else input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('the guild room editor', () => {
  const items = [{ id: 'gem', name: 'Gem <b>' }, { id: 'ore', name: 'Ore' }];
  const mount = (defendable?: DefendableRoom, readOnly = false) => {
    const onChange = vi.fn<(value: DefendableRoom | undefined) => void>();
    mountDefendableRoom(host, { defendable, items, readOnly, onChange });
    return onChange;
  };

  it('saves nothing until there is a reward, then each valid change', () => {
    const onChange = mount();
    expect(field('.dr-reward').hidden).toBe(true);
    change('.dr-on', true);
    expect(field('.dr-reward').hidden).toBe(false);
    expect(field('.dr-problems').textContent).toMatch(/Not saved yet.*needs a reward/);
    expect(onChange).not.toHaveBeenCalled();
    change('.dr-gold', '250');
    expect(onChange).toHaveBeenLastCalledWith({ gold: 250, to: 'bank' });
    expect(field('.dr-problems').textContent).toBe('');

    field('.dr-add').click();
    expect(onChange).toHaveBeenCalledTimes(1);
    change('.dr-item-id', 'gem');
    change('.dr-chance', '7');
    change('.dr-to', 'defenders');
    expect(onChange).toHaveBeenLastCalledWith({ gold: 250, items: [{ itemId: 'gem', quantity: 1, chance: 0.07 }], to: 'defenders' });
    field('.dr-remove').click();
    expect(onChange).toHaveBeenLastCalledWith({ gold: 250, to: 'defenders' });
    change('.dr-on', false);
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('stops at five items', () => {
    mount({ gold: 1, to: 'bank' });
    for (let i = 0; i < 7; i++) field('.dr-add').click();
    expect(host.querySelectorAll('.dr-item')).toHaveLength(5);
  });

  it('shows what is saved, names an item that is gone and locks when read only', () => {
    mount({ items: [{ itemId: 'gone', quantity: 3, chance: 0.5 }], to: 'defenders' }, true);
    expect(field('.dr-item-id').value).toBe('gone');
    expect(field('.dr-chance').value).toBe('50');
    expect(host.querySelector('.dr-add, .dr-remove')).toBeNull();
    expect([...host.querySelectorAll<HTMLInputElement>('input, select')].every(input => input.disabled)).toBe(true);
    expect(host.querySelector('b')).toBeNull();
  });

  it('words a reward', () => {
    expect(rewardText({ gold: 1500, items: [{ itemId: 'gem', quantity: 2 }, { itemId: 'ore', quantity: 1, chance: 0.5 }], to: 'bank' }, id => id))
      .toBe('1,500 gold, 2x gem, 1x ore (50%)');
  });
});

describe('the Guild War tab', () => {
  let world: WorldData;
  let readOnly: boolean;
  const openEntry = vi.fn();
  const status: GuildWarAdminStatus = {
    nextAt: Date.UTC(2026, 5, 10, 20), lastDay: '2026-06-09',
    owners: [{ roomId: 'keep', guild: { guildId: 'g1', name: 'Owls <b>', tag: 'OWL' }, days: 4 }, { roomId: 'gone', guild: { guildId: 'g2', name: 'Lanterns' }, days: 1 }],
    results: [{ roomId: 'keep', to: { guildId: 'g1', name: 'Owls <b>', tag: 'OWL' }, fights: 2 }],
  };
  const put = vi.fn<(url: string, body: Record<string, unknown>) => void>();
  const tab = new GuildWarTab();
  const ctx = {
    getDisplayContent: () => ({ world, items: { gem: { id: 'gem', name: 'Gem' } } }) as unknown as ContentData,
    isReadOnly: () => readOnly,
    versionQueryParam: () => '?versionId=draft',
    patchVersionContent: (patch: Partial<ContentData>) => { world = patch.world!; },
    rerenderTab: () => tab.render(host, ctx),
    openEntry,
  } as unknown as AdminContext;
  const submit = async (): Promise<void> => {
    field<HTMLFormElement>('#gw-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise(resolve => setTimeout(resolve));
  };

  beforeEach(() => {
    readOnly = false;
    put.mockClear();
    openEntry.mockClear();
    world = {
      startTile: { col: 0, row: 0 }, defaultMapId: 'm', maps: [{ id: 'm', name: 'Main', startTile: { col: 0, row: 0 } }],
      tiles: [{ id: 'keep', mapId: 'm', col: 4, row: 2, type: 'plains', zone: 'z', name: 'Keep <i>', defendable: { items: [{ itemId: 'gem', quantity: 2 }], to: 'bank' } }],
      guildWar: { lockMinutes: 10 },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (!init?.body) return { ok: true, status: 200, json: async () => status };
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      put(url, body);
      const changed = changeGuildWarSettings(world.guildWar, body);
      if ('error' in changed) return { ok: false, status: 400, json: async () => changed };
      return { ok: true, status: 200, json: async () => ({ world: { ...world, guildWar: changed.settings } }) };
    }));
    tab.render(host, ctx);
  });

  it('shows what is set, the defaults behind empty fields and every guild room', () => {
    expect(field('[data-setting="lockMinutes"]').value).toBe('10');
    expect(field('[data-setting="battleTime"]').value).toBe('');
    expect(field('[data-setting="battleTime"]').placeholder).toBe('20:00');
    expect(field('tbody').textContent).toMatch(/Keep <i>\s*Main \(4, 2\)\s*2x Gem\s*The guild's bank/);
    field('.gw-open').click();
    expect(openEntry).toHaveBeenCalledWith('rooms', 'keep');
  });

  it('saves changes and puts an emptied field back to its default', async () => {
    field('[data-setting="lockMinutes"]').value = '';
    field('[data-setting="levelGap"]').value = 'true';
    field('[data-setting="healingScale"]').value = '0';
    await submit();
    expect(put).toHaveBeenCalledWith('/api/admin/world/guild-war?versionId=draft', expect.objectContaining({ lockMinutes: null, levelGap: true, healingScale: 0 }));
    expect(world.guildWar).toEqual({ levelGap: true, healingScale: 0 });
  });

  it('says what is wrong instead of sending it', async () => {
    field('[data-setting="timeLimitSeconds"]').value = '20';
    await submit();
    expect(put).not.toHaveBeenCalled();
    expect(field('#gw-error').textContent).toMatch(/must be later than/);
  });

  it('cannot save a version that is read only', async () => {
    readOnly = true;
    tab.render(host, ctx);
    expect(host.querySelector('#gw-save')).toBeNull();
    await submit();
    expect(put).not.toHaveBeenCalled();
  });

  it('shows who holds the rooms on this server and what the last battles changed', async () => {
    tab.render(host, ctx);
    await vi.waitFor(() => expect(field('#gw-status').querySelectorAll('table')).toHaveLength(2));
    const rows = [...field('#gw-status').querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent));
    expect(rows).toEqual([['Keep <i>', 'Owls <b> [OWL]', '4'], ['gone', 'Lanterns', '1'], ['Keep <i>', 'Nobody', 'Owls <b> [OWL]', '2']]);
  });
});
