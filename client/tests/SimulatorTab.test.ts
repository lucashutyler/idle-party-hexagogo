import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SEED_ENCOUNTERS, SEED_ITEMS, SEED_MONSTERS, SEED_SKILLS, SEED_SKILL_SLOT_SCHEDULES, SEED_ZONES,
} from '@idle-party-rpg/shared';
import type { PlayerInspection } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import type { ContentData } from '../src/admin/types';
import { SimulatorTab } from '../src/admin/tabs/SimulatorTab';
import {
  allowedSkills, changeClass, characterFromInspection, fightChoices, firstSkills, freeName, freeSeat, gearChoices, missingFrom, newCharacter, placeFor, simContentOf, skillChoices, wearItem,
} from '../src/admin/simulator/simParty';
import { simReportHtml, winsTellApart } from '../src/admin/simulator/simReport';

const FLOOR = { floorNumber: 1, gridShape: { cols: 4, rows: 2 }, encounterTable: [{ encounterId: 'duel', weight: 1 }] };
const CONTENT = {
  monsters: SEED_MONSTERS,
  items: {
    ...SEED_ITEMS,
    blade: { id: 'blade', name: 'Blade', rarity: 'common', equipSlot: 'mainhand', bonusAttackMin: 1, bonusAttackMax: 2, classRestriction: ['Knight'] },
    maul: { id: 'maul', name: 'Maul', rarity: 'common', equipSlot: 'twohanded', bonusAttackMin: 1, bonusAttackMax: 2 },
    board: { id: 'board', name: 'Board', rarity: 'common', equipSlot: 'offhand' },
    charm: { id: 'charm', name: 'Charm', rarity: 'common', equipSlot: 'necklace', grantedSkillIds: ['mage_magic_missile'] },
  },
  zones: SEED_ZONES, sets: {}, shops: {}, tileTypes: {}, recipes: {}, npcs: {}, quests: {}, designNotes: {},
  henchmen: { guard: { id: 'guard', name: 'Guard <i>', className: 'Knight', level: 3, maxHp: 80, baseDamage: 6, skillIds: [], emoji: '' } },
  encounters: { ...SEED_ENCOUNTERS, duel: { id: 'duel', name: 'A Duel', type: 'random', monsterPool: [{ monsterId: 'goblin', min: 1, max: 1 }] } },
  dungeons: { hall: { id: 'hall', name: 'Hall', floors: [FLOOR, { ...FLOOR, floorNumber: 2, isBoss: true }] } },
  skills: SEED_SKILLS, skillSlotSchedules: SEED_SKILL_SLOT_SCHEDULES,
  world: { tiles: [
    { id: 'gate', mapId: 'm', col: 1, row: 2, type: 'dungeon', zone: 'friendly_forest', name: 'Gate', dungeonId: 'hall' },
    { id: 'den', mapId: 'm', col: 3, row: 4, type: 'forest', zone: 'friendly_forest', name: 'Den', encounterTable: [{ encounterId: 'duel', weight: 1 }] },
  ] },
} as unknown as ContentData;
const SIM = simContentOf(CONTENT);

describe('simulator party', () => {
  it('gives a new character the skills their level allows', () => {
    const low = newCharacter('Knight', 1, 5, 'A', SIM);
    const high = newCharacter('Knight', 60, 5, 'A', SIM);
    const filled = (skills: readonly unknown[]) => skills.filter(Boolean).length;
    expect(filled(high.equippedSkills)).toBeGreaterThan(filled(low.equippedSkills));
    expect(new Set(high.equippedSkills.filter(Boolean)).size).toBe(filled(high.equippedSkills));
    expect(allowedSkills({ ...high, level: 1 }, SIM).filter(Boolean).length).toBeLessThanOrEqual(filled(low.equippedSkills));
  });

  it('wears gear by the game\'s rules', () => {
    const start = newCharacter('Knight', 5, 5, 'A', SIM);
    const armed = wearItem(wearItem(start, 'mainhand', 'blade', SIM), 'offhand', 'board', SIM);
    expect(armed.equipment).toMatchObject({ mainhand: 'blade', offhand: 'board' });
    const two = wearItem(armed, 'mainhand', 'maul', SIM);
    expect(two.equipment).toMatchObject({ mainhand: 'maul', offhand: 'maul' });
    expect(wearItem(two, 'offhand', null, SIM).equipment).toMatchObject({ mainhand: null, offhand: null });
    expect(start.equipment.mainhand).toBeNull();
    expect(gearChoices('mainhand', 'Mage', SIM).map(i => i.id)).not.toContain('blade');
    const mage = changeClass(armed, 'Mage', SIM);
    expect(mage.equipment).toMatchObject({ mainhand: null, offhand: 'board' });
    expect(mage.equippedSkills).toEqual(firstSkills(mage, SIM));
  });

  it('fights under the game rules of the version on screen', () => {
    const gameRules = { soloHelp: { archerPercent: 10 } };
    expect(simContentOf({ ...CONTENT, gameRules }).gameRules).toBe(gameRules);
  });

  it('offers a skill that gear grants while it is worn', () => {
    const knight = newCharacter('Knight', 60, 5, 'A', SIM);
    const slot = SEED_SKILL_SLOT_SCHEDULES.Knight.findIndex(s => s.type === 'active');
    const ids = (c: typeof knight) => skillChoices(c, slot, SIM).map(s => s.id);
    expect(ids(knight)).not.toContain('mage_magic_missile');
    expect(ids(wearItem(knight, 'necklace', 'charm', SIM))).toContain('mage_magic_missile');
  });

  it('picks free seats and names', () => {
    expect(freeSeat([])).toBe(5);
    expect(freeSeat([5, 2])).toBe(8);
    expect(freeName('Test', ['Test', 'Test 2'])).toBe('Test 3');
  });

  it('finds what each kind of fight is made of', () => {
    expect(fightChoices('floor', CONTENT)).toEqual([{ id: '0:hall', label: 'Hall, floor 1' }, { id: '1:hall', label: 'Hall, floor 2 (boss)' }]);
    expect(placeFor('floor', '1:hall', CONTENT)).toEqual({ zoneId: 'friendly_forest', table: FLOOR.encounterTable, floorGrid: { cols: 4, rows: 2 }, dungeon: true });
    expect(fightChoices('room', CONTENT).map(c => c.id)).toEqual(['den']);
    expect(placeFor('room', 'den', CONTENT)).toEqual({ zoneId: 'friendly_forest', table: FLOOR.encounterTable });
    const mist = { target: { kind: 'monsters' as const }, damagePercent: 10 };
    const dusk = { target: { kind: 'party' as const }, speedPercent: -5, window: { fromHour: 18, toHour: 22 } };
    const misty = { ...CONTENT, tileTypes: { dungeon: { effects: [mist, dusk] } } } as unknown as ContentData;
    expect(fightChoices('room', misty).map(c => c.id).sort()).toEqual(['den', 'gate']);
    expect(placeFor('room', 'gate', misty, 12)).toEqual({ zoneId: 'friendly_forest', table: undefined, effects: [mist] });
    expect(placeFor('room', 'gate', misty, 19)?.effects).toEqual([mist, dusk]);
    expect(placeFor('encounter', 'gone', CONTENT)).toBeUndefined();
    expect(placeFor('floor', '7:hall', CONTENT)).toBeUndefined();
  });
});

function inspection(over: Partial<PlayerInspection> = {}): PlayerInspection {
  return {
    username: 'Zed', takenAt: 1000, source: 'live', isOnline: true,
    character: { className: 'Archer', level: 12, xp: 0, gold: 0, craftLevel: 1, craftXp: 0 },
    equipment: [{ slot: 'offhand', id: 'board', name: 'Board' }, { slot: 'head', id: 'lost_hat', name: 'Lost Hat' }],
    inventory: [{ id: 'brew', name: 'Brew', quantity: 3 }],
    skills: { equipped: [null, { id: 'archer_pierce', name: 'Pierce' }], priority: [] },
    consumables: { belt: [{ id: 'brew', name: 'Brew' }], elixir: { id: 'tonic', name: 'Tonic', expiresAt: 2000 } },
    monsterKills: [{ id: 'goblin', name: 'Goblin', kills: 40 }],
    ...over,
  } as PlayerInspection;
}

describe('characterFromInspection', () => {
  it('keeps what matters in a fight', () => {
    const copy = characterFromInspection(inspection(), 3)!;
    expect(copy).toEqual({
      username: 'Zed', className: 'Archer', level: 12, gridPosition: 3, equipment: { offhand: 'board', head: 'lost_hat' }, equippedSkills: [null, 'archer_pierce'],
      elixirItemId: 'tonic', monsterKills: { goblin: 40 }, potionBelt: ['brew'], inventory: { brew: 3 },
    });
    expect(missingFrom(copy, SIM)).toEqual(['lost_hat', 'brew', 'tonic']);
  });

  it('leaves out an elixir that has run out, and a player with no character', () => {
    const { consumables } = inspection();
    expect(characterFromInspection(inspection({ consumables: { ...consumables, elixir: { ...consumables.elixir!, expiresAt: 900 } } }), 3)).not.toHaveProperty('elixirItemId');
    expect(characterFromInspection(inspection({ character: null }), 3)).toBeNull();
  });
});

describe('simReportHtml', () => {
  const report = (wins: number, name = 'A <b>') => ({
    runs: 100, wins, losses: 100 - wins, stalls: 0, winPct: wins, ci: [wins - 5, wins + 5] as [number, number], medianMs: 65_000,
    party: [{ name, dealt: 1200, taken: 30, downPct: 5 }], monsters: [{ name: 'Goblin', dealt: 30, taken: 1200 }], partyDealt: 1200, partyTaken: 30,
  });

  it('sets both results side by side, and says when they could be chance', () => {
    const box = document.createElement('div');
    box.innerHTML = simReportHtml(report(50), report(80));
    expect(box.querySelector('b')).toBeNull();
    expect([...box.querySelectorAll('tbody tr')[0].children].map(c => c.textContent)).toEqual(['Wins', '50% (45% to 55%)', '80% (75% to 85%)', '+30%']);
    expect(box.textContent).toContain('further apart than chance');
    expect(winsTellApart(report(50), report(55))).toBe(false);
    box.innerHTML = simReportHtml(report(50));
    expect(box.querySelectorAll('thead th')).toHaveLength(2);
  });
});

describe('SimulatorTab', () => {
  let container: HTMLElement;
  let tab: SimulatorTab;
  let fetched: ReturnType<typeof vi.fn>;
  const ctx = {
    getDisplayContent: () => CONTENT, accounts: [{ username: 'Zed', className: 'Archer' }], versions: [{ id: 'v', name: 'Winter' }], selectedVersionId: 'v',
  } as unknown as AdminContext;
  const el = <T extends HTMLElement>(selector: string): T => container.querySelector<T>(selector)!;
  const click = (act: string) => el(`[data-act="${act}"]`).click();
  const pick = (field: string, value: string) => {
    const input = el<HTMLInputElement>(`[data-field="${field}"]`);
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const text = () => container.textContent!;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    container = document.body.appendChild(document.createElement('div'));
    fetched = vi.fn(async () => ({ ok: true, status: 200, json: async () => inspection() }));
    vi.stubGlobal('fetch', fetched);
    tab = new SimulatorTab();
    tab.render(container, ctx);
    pick('fight-id', 'duel');
  });
  afterEach(() => {
    tab.cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('plays, pauses, steps and finishes one fight without the server', () => {
    click('start');
    expect(el('.sim-clock').textContent).toBe('0:00');
    expect(container.querySelectorAll('.sim-unit')).toHaveLength(2);
    click('next');
    expect(container.querySelectorAll('.sim-log > div').length).toBeGreaterThan(0);

    click('play');
    expect(el('[data-act="play"]').textContent).toBe('Pause');
    const clock = el('.sim-clock').textContent;
    vi.advanceTimersByTime(3000);
    expect(el('.sim-clock').textContent).not.toBe(clock);
    if (!el<HTMLButtonElement>('[data-act="play"]').disabled) click('play');
    const paused = el('.sim-clock').textContent;
    vi.advanceTimersByTime(3000);
    expect(el('.sim-clock').textContent).toBe(paused);

    if (!el<HTMLButtonElement>('[data-act="end"]').disabled) click('end');
    expect(el('.sim-clock').textContent).toMatch(/wins|loses|stall/);
    expect(el<HTMLButtonElement>('[data-act="play"]').disabled).toBe(true);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('shows a character by its class symbol', () => {
    click('start');
    const name = el('.sim-unit-name').textContent!;
    expect(name).toContain('🛡️');
    expect(name).not.toContain('.png');
  });

  it('sets the boons a party has taken by a roguelike floor', () => {
    const { dungeons } = CONTENT;
    const boon = (id: string, extra: object) => ({ id, name: id, icon: '*', weight: 1, target: { kind: 'party' }, bonuses: { percentHp: 25 }, ...extra });
    CONTENT.dungeons = { ...dungeons, maze: { id: 'maze', name: 'Maze', floors: [], roguelike: {
      floorCount: 2, bands: [{ ...FLOOR, fromFloor: 1, toFloor: 2 }], boons: [boon('hide', { maxPicks: 2 }), boon('oath', { target: { kind: 'class', className: 'Mage' } })],
    } } } as unknown as ContentData['dungeons'];
    const health = () => { click('start'); return Number(/([\d,]+)\s*$/.exec(el('.sim-unit-hp').textContent!)![1].replace(',', '')); };
    const boonField = (id: string) => el<HTMLInputElement>(`[data-field="boon"][data-key="${id}"]`);
    const setBoon = (id: string, value: string) => { boonField(id).value = value; boonField(id).dispatchEvent(new Event('change', { bubbles: true })); };
    try {
      pick('fight-kind', 'floor');
      expect(container.querySelector('.sim-boons')).toBeNull();
      pick('fight-id', '1:maze');
      const plain = health();
      setBoon('oath', '1');
      expect(health(), 'a Mage\'s boon does nothing for a Knight').toBe(plain);
      setBoon('hide', '9');
      expect(boonField('hide').value).toBe('2');
      expect(health()).toBeGreaterThan(plain * 1.3);
      pick('fight-id', '0:hall');
      expect(container.querySelector('.sim-boons')).toBeNull();
      expect(health()).toBe(plain);
    } finally {
      CONTENT.dungeons = dungeons;
    }
  });

  it('replays the same fight from the same seed', () => {
    const log = () => { click('start'); click('end'); return el('.sim-log').textContent; };
    const first = log();
    expect(log()).toBe(first);
    pick('seed', '9');
    expect(log()).not.toBe(first);
  });

  it('tests many fights with and without a change, and changes nothing', () => {
    const before = JSON.stringify(CONTENT);
    pick('runs', '5');
    click('add-change');
    expect(el<HTMLSelectElement>('[data-field="change-id"]').options[0].textContent).toContain('in this fight');
    pick('change-id', 'goblin');
    pick('change-field', 'damage');
    pick('change-value', '90000');
    click('run');
    vi.runAllTimers();
    expect(text()).toContain('Winter');
    const wins = [...el('.sim-report tbody tr').children].map(c => c.textContent);
    expect(wins[2]).toContain('0%');
    expect(wins).toHaveLength(4);
    expect(JSON.stringify(CONTENT)).toBe(before);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('says what is wrong with a change instead of running it', () => {
    click('add-change');
    pick('change-value', '-4');
    click('run');
    expect(el('.sim-progress').textContent).toContain('0 or more');
    expect(container.querySelector('.sim-report')).toBeNull();
  });

  it('stops working when the tab is left', () => {
    pick('runs', '1000');
    click('start');
    click('play');
    click('run');
    expect(vi.getTimerCount()).toBe(2);
    tab.cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('copies a player through the read-only route', async () => {
    el<HTMLInputElement>('[data-field="player-name"]').value = 'Zed';
    click('copy-player');
    await vi.waitFor(() => expect(text()).toContain('Copied Zed'));
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched).toHaveBeenCalledWith('/api/admin/players/Zed/state', { credentials: 'include' });
    expect(container.querySelectorAll('[data-member]')).toHaveLength(1);
    expect(text()).toContain('counts for nothing: lost_hat, brew, tonic');
  });

  it('shows a change whose target has gone, so another can be picked', async () => {
    click('add-change');
    pick('change-target', 'character');
    el<HTMLInputElement>('[data-field="player-name"]').value = 'Zed';
    click('copy-player');
    await vi.waitFor(() => expect(text()).toContain('Copied Zed'));
    const target = el<HTMLSelectElement>('[data-field="change-id"]');
    expect(target.value).toBe('Test');
    expect(target.selectedOptions[0].textContent).toBe('Test (not here)');
    pick('change-id', 'Zed');
    expect(text()).not.toContain('not here');
  });

  it('keeps a party of five at most, and swaps seats', () => {
    for (let i = 0; i < 4; i++) click('add-character');
    expect(el<HTMLButtonElement>('[data-act="add-character"]').disabled).toBe(true);
    const seats = () => [...container.querySelectorAll<HTMLSelectElement>('[data-field="seat"]')].map(s => [...s.options].find(o => o.hasAttribute('selected'))!.value);
    expect(seats()).toEqual(['5', '2', '8', '4', '1']);
    pick('seat', '2');
    expect(seats()).toEqual(['2', '5', '8', '4', '1']);
  });

  it('leaves a henchman out of a dungeon and says so, with the name escaped', () => {
    pick('hire-pick', 'guard');
    click('add-hire');
    pick('fight-kind', 'floor');
    pick('runs', '1');
    click('run');
    vi.runAllTimers();
    expect(text()).toContain('Left out of the fight: Guard <i>');
    click('start');
    expect(container.querySelectorAll('.sim-grid')[0].children).toHaveLength(1);
    expect(el<HTMLElement>('.sim-grid:last-child').style.gridTemplateColumns).toContain('repeat(4');
  });
});
