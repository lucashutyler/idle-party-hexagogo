import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ELEMENT_RESIST_FIELDS } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { closeAllModals } from '../src/admin/components/Modal';
import { HenchmenTab } from '../src/admin/tabs/HenchmenTab';
import { ItemsTab } from '../src/admin/tabs/ItemsTab';
import { MonstersTab } from '../src/admin/tabs/MonstersTab';
import { SetsTab } from '../src/admin/tabs/SetsTab';
import { SkillsTab } from '../src/admin/tabs/SkillsTab';
import type { Tab } from '../src/admin/tabs/Tab';
import { setReducedMotionOverride } from '../src/ui/motion';
import type { ContentData } from '../src/admin/types';

const RESISTS = Object.fromEntries(ELEMENT_RESIST_FIELDS.map((field, i) => [field, i + 3]));

const WOLF = {
  id: 'frost_wolf', name: 'Frost Wolf', hp: 10, damage: 2, damageType: 'cold', xp: 1, goldMin: 1, goldMax: 1,
  resistances: [
    { damageType: 'magical', flatReduction: 4, percentReduction: 10 },
    { damageType: 'fire', flatReduction: 0, percentReduction: -30 },
    { damageType: 'nature', flatReduction: 0, percentReduction: 0 },
  ],
  skills: [{ skillId: 'fireball', value: 4, cooldown: 5, damageType: 'cold' }, { skillId: 'heal', value: 4, cooldown: 5 }],
};
const RAT = { id: 'rat', name: 'Rat', hp: 1, damage: 1, damageType: 'physical', xp: 1, goldMin: 1, goldMax: 1 };
const RING = { id: 'ring', name: 'Ember Ring', rarity: 'common', equipSlot: 'ring', ...RESISTS };
const DRAUGHT = { id: 'draught', name: 'Draught', rarity: 'common', consumable: true, elixir: { durationMinutes: 5, bonuses: RESISTS } };
const SCROLL = { id: 'scroll', name: 'Scroll', rarity: 'common', consumable: true, combatScroll: { kind: 'remove_dot' } };
const SET = { id: 'set', name: 'Ember Set', itemIds: ['ring'], breakpoints: [{ piecesRequired: 1, bonuses: RESISTS, look: { effect: 'embers', color: '#ff8a3d', color2: '#ffd27a', name: 'Ember Aura' } }] };
const HIRE = { id: 'hire', name: 'Ash', className: 'Mage', level: 3, maxHp: 9, baseDamage: 2, damageType: 'fire', skillIds: [], emoji: '🔥' };
const BOLT = {
  id: 'bolt', name: 'Frostbolt', description: '', className: 'Mage', type: 'active', unlockLevel: 1, sortOrder: 0, charge: 2, recovery: 1,
  damageType: 'cold', activeEffects: [{ kind: 'high_damage_single', damagePercent: 1.5 }],
};

const content = {
  monsters: { frost_wolf: WOLF, rat: RAT }, items: { ring: RING, draught: DRAUGHT, scroll: SCROLL }, sets: { set: SET }, henchmen: { hire: HIRE }, skills: { bolt: BOLT },
  skillSlotSchedules: {}, recipes: {},
  encounters: { wolves: { id: 'wolves', name: 'Wolves', type: 'random', roomMax: 9, monsterPool: [{ monsterId: 'frost_wolf', min: 1, max: 1 }] },
    rats: { id: 'rats', name: 'Rats', type: 'random', roomMax: 9, monsterPool: [{ monsterId: 'rat', min: 1, max: 1 }] } },
  zones: {
    ice: { id: 'ice', displayName: 'Ice', encounterTable: [{ encounterId: 'wolves', weight: 1 }] },
    moor: { id: 'moor', displayName: 'Moor', encounterTable: [{ encounterId: 'rats', weight: 1 }] },
    mill: { id: 'mill', displayName: 'Mill', encounterTable: [{ encounterId: 'rats', weight: 1 }] },
  },
  dungeons: { den: { id: 'den', name: 'Den', floors: [{ floorNumber: 1, encounterTable: [{ encounterId: 'rats', weight: 1 }] }, { floorNumber: 2, encounterTable: [{ encounterId: 'wolves', weight: 1 }] }] } },
  world: { tiles: [
    { id: 'cellar', zone: 'mill', encounterTable: [{ encounterId: 'wolves', weight: 1 }] },
    { id: 'gate', zone: 'moor', dungeonId: 'den' }, { id: 'lost', zone: 'moor', dungeonId: 'gone' },
  ] },
} as unknown as ContentData;

let container: HTMLElement;
let sent: Record<string, unknown>[];

const ctx = {
  getDisplayContent: () => structuredClone(content), isReadOnly: () => false, versionQueryParam: () => '', rerenderTab: vi.fn(), patchVersionContent: vi.fn(),
} as unknown as AdminContext;

/** happy-dom resolves `<option selected>` to the wrong option; browsers don't. */
function applySelected(root: ParentNode): void {
  for (const select of root.querySelectorAll('select')) {
    const marked = select.querySelector<HTMLOptionElement>('option[selected]');
    if (marked) select.value = marked.value;
  }
}

function open(tab: Tab, id: string): HTMLElement {
  tab.openEntry!(id, ctx);
  const modal = document.body.querySelector<HTMLElement>('.admin-modal')!;
  applySelected(modal);
  return modal;
}

async function save(modal: HTMLElement, button: string): Promise<Record<string, unknown>> {
  modal.querySelector<HTMLButtonElement>(button)!.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(alert).not.toHaveBeenCalled();
  return sent[0];
}

function set(root: ParentNode, selector: string, value: string): void {
  const el = root.querySelector<HTMLInputElement>(selector)!;
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  sent = [];
  container = document.body.appendChild(document.createElement('div'));
  vi.stubGlobal('alert', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return { ok: true, status: 200, json: async () => ({}) };
  }));
});

afterEach(() => {
  closeAllModals();
  container.remove();
  vi.unstubAllGlobals();
  setReducedMotionOverride(null);
});

describe('opening an entry with elements and saving it changes nothing', () => {
  it.each<[string, () => Tab, string, string, object]>([
    ['monster', () => new MonstersTab(), 'frost_wolf', '#mf-save', WOLF],
    ['item', () => new ItemsTab(), 'ring', '#if-save', RING],
    ['elixir', () => new ItemsTab(), 'draught', '#if-save', DRAUGHT],
    ['combat scroll', () => new ItemsTab(), 'scroll', '#if-save', SCROLL],
    ['set', () => new SetsTab(), 'set', '#sf-save', SET],
    ['henchman', () => new HenchmenTab(), 'hire', '#hf-save', HIRE],
    ['skill', () => new SkillsTab(), 'bolt', '#skf-save', BOLT],
  ])('%s', async (_, tab, id, button, entry) => {
    expect(await save(open(tab(), id), button)).toEqual(entry);
  });
});

describe('the look of a set tier', () => {
  const isShown = (modal: HTMLElement) => ['.sf-look-replay', '.sf-look-still'].map(part => modal.querySelector<HTMLElement>(part)!.style.display !== 'none');
  const tiers = (entry: Record<string, unknown>) => entry.breakpoints as { look?: object }[];

  it('is shown while it is picked, and saved', async () => {
    const modal = open(new SetsTab(), 'set');
    set(modal, '.sf-look-effect', 'frost');
    set(modal, '.sf-look-color', '#8fd8ff');
    expect(modal.querySelector('.set-look')!.getAttribute('data-effect')).toBe('frost');
    expect(modal.querySelector('.sf-look-about')!.textContent).toContain('crystals');
    expect(tiers(await save(modal, '#sf-save'))[0].look).toEqual({ effect: 'frost', color: '#8fd8ff', color2: '#ffd27a', name: 'Ember Aura' });
  });

  it('can be played again, where it moves', () => {
    setReducedMotionOverride(false);
    const modal = open(new SetsTab(), 'set');
    set(modal, '.sf-look-effect', 'frost');
    const replay = modal.querySelector<HTMLButtonElement>('.sf-look-replay')!;
    const layer = modal.querySelector('.set-look');
    expect(isShown(modal)).toEqual([true, false]);
    replay.click();
    expect(modal.querySelector('.set-look')).not.toBe(layer);
    expect(modal.querySelectorAll('.set-look')).toHaveLength(1);
    set(modal, '.sf-look-effect', 'outline');
    expect(isShown(modal)).toEqual([false, false]);
  });

  it('says why it is still when motion is reduced', () => {
    setReducedMotionOverride(true);
    const modal = open(new SetsTab(), 'set');
    set(modal, '.sf-look-effect', 'frost');
    expect(isShown(modal)).toEqual([false, true]);
  });

  it('is gone from the tier when None is picked', async () => {
    const modal = open(new SetsTab(), 'set');
    set(modal, '.sf-look-effect', '');
    expect(tiers(await save(modal, '#sf-save'))[0]).not.toHaveProperty('look');
  });
});

describe('the monster form', () => {
  const row = (modal: HTMLElement, type: string): HTMLElement => modal.querySelector<HTMLElement>(`.monster-resistance-row[data-type="${type}"]`)!;
  const says = (modal: HTMLElement, type: string): string => row(modal, type).querySelector('.mf-res-text')!.textContent!;

  it('says how much of each type the monster takes, as the numbers change', () => {
    const modal = open(new MonstersTab(), 'frost_wolf');
    expect(says(modal, 'physical')).toBe('normal');
    expect(says(modal, 'fire')).toBe('takes 30% more');
    expect(says(modal, 'nature')).toBe('normal');
    expect(says(modal, 'dark')).toBe('takes 10% less, flat 4');
    set(row(modal, 'magical'), '.mf-res-percent', '-20');
    expect(says(modal, 'dark')).toBe('takes 20% more, flat 4');
    expect(says(modal, 'fire')).toBe('takes 30% more');
  });

  it('drops an element\'s own entry when it is set to follow magical again', async () => {
    const modal = open(new MonstersTab(), 'frost_wolf');
    const same = row(modal, 'fire').querySelector<HTMLInputElement>('.mf-res-same')!;
    same.checked = true;
    same.dispatchEvent(new Event('change', { bubbles: true }));
    expect(row(modal, 'fire').querySelector<HTMLInputElement>('.mf-res-percent')!.disabled).toBe(true);
    expect(says(modal, 'fire')).toBe('takes 10% less, flat 4');
    expect((await save(modal, '#mf-save')).resistances).toEqual([WOLF.resistances[0], WOLF.resistances[2]]);
  });

  it('offers a damage type only on skills that do damage', async () => {
    const modal = open(new MonstersTab(), 'frost_wolf');
    const [bolt, heal] = modal.querySelectorAll<HTMLElement>('.monster-skill-row');
    const label = (skill: HTMLElement): HTMLElement => skill.querySelector('.mf-skill-type')!.closest('label')!;
    expect([label(bolt).hidden, label(heal).hidden]).toEqual([false, true]);
    set(bolt, '.mf-skill-id', 'heal');
    expect(label(bolt).hidden).toBe(true);
    expect((await save(modal, '#mf-save')).skills).not.toContainEqual(expect.objectContaining({ damageType: 'cold' }));
  });
});

describe('the weakness table', () => {
  const names = (): string[] => [...container.querySelectorAll('tbody th')].map(th => th.textContent!);

  it('lists every monster against every type, and can show one zone', () => {
    const tab = new MonstersTab();
    tab.render(container, ctx);
    container.querySelector<HTMLButtonElement>('#monster-view-btn')!.click();
    expect(names()).toEqual(['Frost Wolf', 'Rat']);
    const [wolf] = container.querySelectorAll('tbody tr');
    expect([...wolf.querySelectorAll('td')].map(td => td.textContent)).toEqual([
      'normal', 'takes 10% less, flat 4', 'normal', 'takes 30% more', 'takes 10% less, flat 4 (as magical)', 'normal', 'takes 10% less, flat 4 (as magical)',
    ]);
    set(container, '#monster-zone', 'ice');
    expect(names()).toEqual(['Frost Wolf']);
    set(container, '#monster-zone', 'mill');
    expect(names(), 'a room with a table of its own counts too').toEqual(['Frost Wolf', 'Rat']);
    set(container, '#monster-zone', 'moor');
    expect(names(), 'so do the floors of a dungeon entered from there').toEqual(['Frost Wolf', 'Rat']);
    container.querySelector<HTMLButtonElement>('#monster-view-btn')!.click();
    expect(container.querySelector('.monster-edit-btn')).not.toBeNull();
  });
});

it('refuses more element resistance than counts', async () => {
  const modal = open(new ItemsTab(), 'ring');
  set(modal, '.if-resist[data-field="fireResistPercent"]', '41');
  modal.querySelector<HTMLButtonElement>('#if-save')!.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(alert).toHaveBeenCalledWith('Resistances must be whole numbers from 0 to 40.');
  expect(sent).toEqual([]);
});
