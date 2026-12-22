import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomEffect, WorldEventDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { mountRoomEffects } from '../src/admin/components/RoomEffects';
import type { RoomEffectsResult } from '../src/admin/components/RoomEffects';
import { WorldEventsTab, readWorldEventForm, scheduleText, statusText } from '../src/admin/tabs/WorldEventsTab';

const WEEKLY: WorldEventDefinition = {
  id: 'moon', name: 'Blood <Moon>', description: 'Red.', icon: '🌕', modifiers: { dropPercent: 100 }, announce: false,
  schedule: { kind: 'weekly', days: [6, 5], time: '18:00', durationMinutes: 120 },
};

function context(events: WorldEventDefinition[], readOnly = false): AdminContext {
  return {
    getDisplayContent: () => ({ worldEvents: Object.fromEntries(events.map(e => [e.id, e])) }),
    isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
  } as unknown as AdminContext;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('WorldEventsTab', () => {
  it('words schedules and where they stand', () => {
    expect(scheduleText(WEEKLY.schedule)).toBe('Fri, Sat at 18:00 UTC for 120 min');
    const friday = Date.parse('2027-01-01T19:00:00Z');
    expect(statusText(WEEKLY.schedule, friday)).toBe('On until 2027-01-01 20:00 UTC');
    expect(statusText(WEEKLY.schedule, friday + 2 * 3_600_000)).toBe('Next 2027-01-02 18:00 UTC');
    expect(statusText({ kind: 'once', startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-01-02T00:00:00Z' }, friday)).toBe('Over');
  });

  it('lists events, without buttons on a published version', () => {
    const page = document.createElement('div');
    new WorldEventsTab().render(page, context([WEEKLY]));
    expect(page.textContent).toContain('Blood <Moon>');
    expect(page.querySelectorAll('.we-edit')).toHaveLength(1);
    new WorldEventsTab().render(page, context([WEEKLY], true));
    expect(page.querySelectorAll('button')).toHaveLength(0);
  });

  it('gives back from the form what it opened with', () => {
    const once: WorldEventDefinition = {
      id: 'once', name: 'Rain', description: 'Gold.', modifiers: { goldPercent: 20, monsterHpPercent: 10 },
      schedule: { kind: 'once', startsAt: '2027-01-01T18:00:00.000Z', endsAt: '2027-01-02T18:30:00.000Z' },
    };
    for (const event of [WEEKLY, once]) {
      new WorldEventsTab().openEntry(event.id, context([event]));
      const read = readWorldEventForm(document, event.id);
      expect(read).toEqual({ ...event, schedule: event.schedule.kind === 'weekly' ? { ...event.schedule, days: [5, 6] } : event.schedule });
      document.body.innerHTML = '';
    }
  });
});

describe('room effects editor', () => {
  const MONSTERS = [{ id: 'rat', name: 'Rat' }, { id: 'bat', name: 'Bat' }];

  function mount(effects?: RoomEffect[], readOnly = false) {
    const host = document.body.appendChild(document.createElement('div'));
    const seen: RoomEffectsResult[] = [];
    const editor = mountRoomEffects(host, { effects, monsters: MONSTERS, readOnly, onChange: result => seen.push(result) });
    // happy-dom picks the wrong option of a select parsed inside other elements.
    for (const option of host.querySelectorAll<HTMLOptionElement>('select:not([multiple]) option[selected]')) option.closest('select')!.value = option.value;
    return { host, seen, editor };
  }

  it('gives back what it was given', () => {
    const effects: RoomEffect[] = [
      { name: 'Mist', target: { kind: 'class', className: 'Mage' }, damagePercent: -5 },
      { target: { kind: 'monster_ids', monsterIds: ['rat'], groupName: 'Vermin' }, hpPercent: 10, window: { fromHour: 20, toHour: 4 } },
    ];
    expect(mount(effects).editor.read()).toEqual({ effects, problems: [] });
    expect(mount().editor.read()).toEqual({ effects: undefined, problems: [] });
  });

  it('reports a new row as unfinished until it changes something, and goes back to none', () => {
    const { host, seen } = mount();
    host.querySelector<HTMLElement>('.room-effect-add')!.click();
    expect(seen.at(-1)!.problems).toHaveLength(1);
    const input = host.querySelector<HTMLInputElement>('[data-stat="damagePercent"]')!;
    input.value = '5';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(seen.at(-1)).toEqual({ effects: [{ target: { kind: 'party' }, damagePercent: 5 }], problems: [] });
    input.value = '50';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(host.querySelector('.room-effect-problems')!.textContent).toContain('15');
    host.querySelector<HTMLElement>('.re-remove')!.click();
    expect(seen.at(-1)).toEqual({ effects: undefined, problems: [] });
  });

  it('adds one row a click after it is mounted again, and none when read only', () => {
    const { host } = mount();
    mountRoomEffects(host, { effects: undefined, monsters: MONSTERS, readOnly: false });
    host.querySelector<HTMLElement>('.room-effect-add')!.click();
    expect(host.querySelectorAll('.room-effect-row')).toHaveLength(1);
    expect(mount([{ target: { kind: 'party' }, hpPercent: 5 }], true).host.querySelector('button')).toBeNull();
  });
});
