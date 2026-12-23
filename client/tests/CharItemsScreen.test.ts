import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMBAT_PACE } from '@idle-party-rpg/shared';
import type { ClassName, ItemDefinition, ServerStateMessage } from '@idle-party-rpg/shared';
import { CharItemsScreen } from '../src/screens/CharItemsScreen';
import { dismissTop } from '../src/ui/ModalStack';
import { forgetMissingAssets } from '../src/ui/assets';
import type { GameClient } from '../src/network/GameClient';
import type { MapRoomsFound, WorldCache } from '../src/network/WorldCache';
import { unnamedControls } from './accessibleNames';

type StateListener = (state: ServerStateMessage) => void;

const ITEMS: Record<string, ItemDefinition> = {
  rusty_sword: { id: 'rusty_sword', name: 'Rusty Sword', rarity: 'common', equipSlot: 'mainhand', bonusAttackMin: 1, bonusAttackMax: 3 },
  small_shield: { id: 'small_shield', name: 'Small Shield', rarity: 'common', equipSlot: 'offhand', damageReductionMin: 1, damageReductionMax: 2 },
  iron_battleaxe: { id: 'iron_battleaxe', name: 'Iron Battleaxe', rarity: 'uncommon', equipSlot: 'twohanded', classRestriction: ['Knight'], bonusAttackMin: 3, bonusAttackMax: 6 },
  old_boot: { id: 'old_boot', name: 'Old Boot', rarity: 'common', equipSlot: 'foot' },
};

type Social = { mailbox?: unknown[]; proposedTrades?: unknown[] };

const SKILLS = {
  bash: { id: 'bash', name: 'Bash', className: 'Knight', type: 'active', sortOrder: 1, unlockLevel: 1, description: 'Hit it.' },
  cleave: { id: 'cleave', name: 'Cleave', className: 'Knight', type: 'active', sortOrder: 2, unlockLevel: 1, description: 'Hit them.' },
  smite: { id: 'smite', name: 'Smite', className: 'Knight', type: 'active', sortOrder: 3, unlockLevel: 50, description: 'Hit hard.' },
};

const BASE_DAMAGE = 2;

function makeState(className: string, inventory: Record<string, number>, equipment: Record<string, string | null>, social: Social = {}): ServerStateMessage {
  return {
    username: 'me',
    character: {
      className,
      level: 5,
      xp: 0,
      xpForNextLevel: 100,
      gold: 10,
      baseDamage: BASE_DAMAGE,
      maxHp: 20,
      inventory,
      equipment,
      skillLoadout: { equippedSkills: [] },
      xpRate: { startTime: Date.now(), totalXp: 0 },
    },
    itemDefinitions: ITEMS,
    setDefinitions: {},
    social: { mailbox: [], proposedTrades: [], ...social },
  } as unknown as ServerStateMessage;
}

function setup(className: string, inventory: Record<string, number>, equipment: Record<string, string | null>, social: Social = {}, activate = true) {
  document.body.innerHTML = '<div id="charitems"></div>';
  const listeners = new Set<StateListener>();
  let bestiaryListener = () => {};
  let lastState = makeState(className, inventory, equipment, social);
  let lastStateAt = Date.now();
  const gameClient = {
    get lastState() { return lastState; },
    get lastStateAt() { return lastStateAt; },
    subscribe: (l: StateListener) => { listeners.add(l); return () => { listeners.delete(l); }; },
    onEquipBlocked: () => () => {},
    onLoadoutApplied: () => () => {},
    onServerError: () => () => {},
    onBestiary: (l: () => void) => { bestiaryListener = l; return () => {}; },
    requestBestiary: vi.fn(),
    sendEquipItem: vi.fn(),
    sendUnequipItem: vi.fn(),
    sendCancelTrade: vi.fn(),
    sendDestroyItems: vi.fn(),
    sendShopSell: vi.fn(() => true),
    sendEquipSkill: vi.fn(),
    sendUnequipSkill: vi.fn(),
  };
  const worldCache = {
    getSkillContent: () => ({ skills: SKILLS }),
    getEmotes: () => [],
    getSlotSchedule: () => [{ type: 'active', unlocksAtLevel: 1 }],
    getSkill: (id: string) => SKILLS[id as keyof typeof SKILLS] ?? null,
    contentGeneration: 0,
    roomsFoundByMap: vi.fn((_unlocked: readonly string[]) => roomsFound),
  };

  const screen = new CharItemsScreen('charitems', gameClient as unknown as GameClient, worldCache as unknown as WorldCache);
  if (activate) screen.onActivate();

  const push = (state: ServerStateMessage) => {
    lastState = state;
    lastStateAt = Date.now();
    for (const l of listeners) l(lastState);
  };
  const openInventoryItem = (itemId: string) => {
    document.querySelector<HTMLElement>(`.items-inv-grid .item-square[data-item="${itemId}"]`)!.click();
  };
  const emitBestiary = () => bestiaryListener();
  const slot = (name: string) => document.querySelector<HTMLElement>(`.items-equip-slot-square[data-slot="${name}"]`)!;
  return { screen, gameClient, worldCache, push, emitBestiary, openInventoryItem, slot };
}

const EMPTY = { mainhand: null, offhand: null };

let roomsFound = new Map<string, MapRoomsFound>();

it('names one damage type for the hero, that of the attack skill if it has one', () => {
  const swing: Record<string, unknown> = { id: 'swing', name: 'Swing', className: 'Knight', type: 'attack', sortOrder: 0, unlockLevel: 1, description: '', recovery: 2 };
  const t = setup('Knight', {}, EMPTY);
  const header = () => document.querySelector('.charitems-passive-info em')!.textContent;
  expect(header()).toBe('physical');
  t.worldCache.getSkillContent = () => ({ skills: { ...SKILLS, swing: { ...swing, damageType: 'cold' } } }) as never;
  t.push(makeState('Knight', {}, EMPTY));
  expect(header()).toBe('cold');
  expect(document.querySelector('#charitems')!.textContent).toContain('Attack cold');
});

it('asks before throwing away a returned gift, shows when a gift goes back, and blocks gold that does not fit', async () => {
  const t = setup('Knight', {}, EMPTY, { mailbox: [
    { id: 'g1', fromUsername: 'bo', gold: 5, sentAt: 1, returned: true },
    { id: 'g2', fromUsername: 'bo', gold: 999_999_999, sentAt: 1, expiresAt: Date.now() + 3 * 86_400_000 - 5 },
  ] });
  expect(document.querySelector('[data-mb-action="discard"][data-entry-id="g1"]')).toBeTruthy();
  expect(document.querySelector('[data-mb-action="deny"][data-entry-id="g2"]')).toBeTruthy();
  expect([...document.querySelectorAll('.mailbox-expiry')].map(el => el.textContent)).toEqual(['Goes back to them in 3 days']);
  expect(document.querySelector<HTMLButtonElement>('[data-mb-action="accept"][data-entry-id="g2"]')!.disabled).toBe(true);
  t.screen.onDeactivate();
});

it('has a Factions tab only while a faction knows the hero', () => {
  const t = setup('Knight', {}, EMPTY);
  const tab = () => [...document.querySelectorAll<HTMLElement>('.hero-segments button')].find(b => b.textContent === 'Factions');
  const known = makeState('Knight', {}, EMPTY);
  Object.assign(known.character!, { reputation: { owls: 5 } });
  Object.assign(t.worldCache, { isLoaded: true, getFaction: () => ({ id: 'owls', name: 'Owls', description: '', min: 0, max: 9, killFloor: 0, killCap: 9, tiers: [{ name: 'New', at: 0 }] }) });
  expect(tab()).toBeUndefined();
  t.push(known);
  tab()!.click();
  const shown = () => document.querySelector<HTMLElement>('[data-hero-tab]')!.dataset.heroTab;
  expect(shown()).toBe('factions');
  expect(document.querySelector('.hero-pane-factions')!.textContent).toContain('Standing 5');
  t.push(makeState('Knight', {}, EMPTY));
  expect(tab()).toBeUndefined();
  expect(shown()).toBe('gear');
  t.screen.onDeactivate();
});

function makeTrade(id: string, lastUpdatedBy: string) {
  return { id, status: 'proposed', lastUpdatedBy, initiator: { username: 'me', items: [] }, target: { username: 'friend', items: [] } };
}

describe('CharItemsScreen', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointercancel'));
    vi.useRealTimers();
  });

  it('prebuilds while hidden with no subscription and no request to the server', () => {
    const t = setup('Knight', { old_boot: 1 }, EMPTY, {}, false);
    const cell = () => document.querySelector('.items-inv-grid .item-square[data-item="old_boot"]');
    expect(cell()).toBeNull();

    t.screen.prebuild();
    expect(cell()).toBeTruthy();
    expect(t.gameClient.requestBestiary).not.toHaveBeenCalled();

    t.push(makeState('Knight', {}, EMPTY));
    expect(cell()).toBeTruthy();
  });

  it('opens loadouts from Gear and from Skills, and closes them on leaving', () => {
    const t = setup('Knight', {}, EMPTY);
    const buttons = [...document.querySelectorAll<HTMLElement>('.hero-loadouts-btn')];
    expect(buttons.map(b => b.closest<HTMLElement>('[data-pane]')!.dataset.pane)).toEqual(['gear', 'skills']);
    for (const button of buttons) {
      expect(button.textContent).toContain('Save this gear and skills');
      button.click();
      expect(document.querySelectorAll('.loadouts-dialog')).toHaveLength(1);
    }
    t.screen.onDeactivate();
    expect(document.querySelector('.loadouts-dialog')).toBeNull();
  });

  it('keeps the prebuilt nodes on the first visit when nothing changed', () => {
    const t = setup('Knight', { old_boot: 1 }, EMPTY, {}, false);
    t.screen.prebuild();
    const cell = document.querySelector('.items-inv-grid .item-square[data-item="old_boot"]');

    t.screen.onActivate();

    expect(document.querySelector('.items-inv-grid .item-square[data-item="old_boot"]')).toBe(cell);
    t.screen.onDeactivate();
  });

  it('shows the latest state on the first visit after a stale prebuild', () => {
    const t = setup('Knight', { old_boot: 1 }, EMPTY, {}, false);
    t.screen.prebuild();

    t.push(makeState('Knight', { old_boot: 1, rusty_sword: 1 }, EMPTY));
    t.screen.onActivate();

    expect(document.querySelector('.items-inv-grid .item-square[data-item="rusty_sword"]')).toBeTruthy();
    t.screen.onDeactivate();
  });

  it('shows a renamed item on the first visit after a prebuild', () => {
    const t = setup('Knight', { old_boot: 1 }, EMPTY, {}, false);
    t.screen.prebuild();

    const state = makeState('Knight', { old_boot: 1 }, EMPTY);
    t.push({ ...state, itemDefinitions: { ...ITEMS, old_boot: { ...ITEMS.old_boot, name: 'Worn Boot', rarity: 'epic' } } });
    t.screen.onActivate();

    expect(document.querySelector('.items-inv-grid')!.innerHTML).toContain('Worn Boot');
    t.screen.onDeactivate();
  });

  it('keeps bag nodes across pushes that resend the same definitions', () => {
    const t = setup('Knight', { old_boot: 1 }, EMPTY);
    t.push(makeState('Knight', { old_boot: 2 }, EMPTY));
    const cell = document.querySelector('.items-inv-grid .item-square[data-item="old_boot"]');

    t.push({ ...makeState('Knight', { old_boot: 2 }, EMPTY), itemDefinitions: { ...ITEMS } });

    expect(document.querySelector('.items-inv-grid .item-square[data-item="old_boot"]')).toBe(cell);
    t.screen.onDeactivate();
  });

  it('offers only to take what the Market sent', () => {
    setup('Knight', {}, EMPTY, { mailbox: [
      { id: 'a', fromUsername: 'Market', gold: 95, sentAt: 0, returned: true, market: 'sold' },
      { id: 'b', fromUsername: 'Market', itemId: 'rusty_sword', quantity: 1, sentAt: 0, returned: true, market: 'unsold' },
    ] });
    expect([...document.querySelectorAll('.mailbox-note')].map(el => el.textContent)).toEqual(['(for something you sold)', '(didn\'t sell)']);
    expect([...document.querySelectorAll<HTMLElement>('.mailbox-actions [data-mb-action]')].map(el => el.dataset.mbAction)).toEqual(['accept', 'accept']);
  });

  it('shows a renamed item in the mailbox', () => {
    const gift = { id: 'g1', itemId: 'old_boot', quantity: 1, fromUsername: 'friend' };
    const t = setup('Knight', {}, { mainhand: 'rusty_sword' }, { mailbox: [gift] });
    const state = makeState('Knight', {}, { mainhand: 'rusty_sword' }, { mailbox: [gift] });

    t.push({ ...state, itemDefinitions: { ...ITEMS, old_boot: { ...ITEMS.old_boot, name: 'Worn Boot' } } });

    expect(document.querySelector('.mailbox-item-name')!.textContent).toBe('Worn Boot');
    t.screen.onDeactivate();
  });

  it('shows gold and the message of a staff gift, and offers to discard it', () => {
    const gift = { id: 'g1', gold: 1500, message: '<img src=x>', fromUsername: 'Idle Party RPG', staffGiftId: 'b1', sentAt: 1 };
    const t = setup('Knight', {}, EMPTY, { mailbox: [gift] });
    const row = document.querySelector('.mailbox-row')!;
    expect(row.querySelector('.mailbox-gold')!.textContent).toBe(`${(1500).toLocaleString()} gold`);
    expect(row.querySelector('.mailbox-item-name')).toBeNull();
    expect(row.querySelector('.mailbox-message')!.textContent).toBe('<img src=x>');
    expect(row.querySelector<HTMLButtonElement>('[data-mb-action="accept"]')!.disabled).toBe(false);
    expect(row.querySelector('[data-mb-action="discard"]')).not.toBeNull();
    expect(row.querySelector('[data-mb-action="deny"]')).toBeNull();
    t.screen.onDeactivate();
  });

  it('rechecks a mailbox gift against the bag when the stack it would join grows', () => {
    const gift = { id: 'g1', itemId: 'old_boot', quantity: 5, fromUsername: 'friend' };
    const t = setup('Knight', { old_boot: 90 }, EMPTY, { mailbox: [gift] }, false);
    t.screen.prebuild();
    const accept = () => document.querySelector<HTMLButtonElement>('[data-mb-action="accept"]')!;
    expect(accept().disabled).toBe(false);

    t.push(makeState('Knight', { old_boot: 96 }, EMPTY, { mailbox: [gift] }));
    t.screen.onActivate();

    expect(accept().disabled).toBe(true);
    t.screen.onDeactivate();
  });

  it('shows the look of the worn set on the portrait, and drops it with the piece', () => {
    const look = { effect: 'frost', color: '#8fd8ff' };
    const wearing = (equipment: Record<string, string | null>) => ({
      ...makeState('Knight', {}, equipment),
      setDefinitions: { rime: { id: 'rime', name: 'Rime', itemIds: ['rusty_sword'], breakpoints: [{ piecesRequired: 1, bonuses: {}, look }] } },
    } as unknown as ServerStateMessage);
    const t = setup('Knight', {}, EMPTY);
    const layer = () => document.querySelector('.hero-portrait > .set-look');
    expect(layer()).toBeNull();
    t.push(wearing({ ...EMPTY, mainhand: 'rusty_sword~u1' }));
    expect(layer()!.getAttribute('data-effect')).toBe('frost');
    expect(layer()!.children).toHaveLength(0);
    t.push(wearing(EMPTY));
    expect(layer()).toBeNull();
  });

  it('tries failed class art again once failures are forgotten', () => {
    const t = setup('Knight', {}, EMPTY, {}, false);
    t.screen.prebuild();
    const portraitImg = () => document.querySelector<HTMLImageElement>('.hero-portrait-img');
    portraitImg()!.dispatchEvent(new Event('error'));
    t.push(makeState('Knight', {}, EMPTY));

    forgetMissingAssets();
    t.screen.onActivate();

    expect(portraitImg()).toBeTruthy();
    expect(portraitImg()!.classList.contains('asset-failed')).toBe(false);
    t.screen.onDeactivate();
  });

  it('compares a two-handed weapon against both hand items it would replace', () => {
    const t = setup('Knight', { iron_battleaxe: 1 }, { mainhand: 'rusty_sword', offhand: 'small_shield' });
    t.openInventoryItem('iron_battleaxe');
    expect(document.querySelector('.item-popup-compare .compare-block-old-name')?.textContent).toBe('Rusty Sword (Common) + Small Shield (Common)');
  });

  it('keeps an unusable item from being equipped', () => {
    const t = setup('Mage', { iron_battleaxe: 1 }, { mainhand: null, offhand: null });
    t.openInventoryItem('iron_battleaxe');
    document.querySelector<HTMLButtonElement>('.popup-action-equip')!.click();
    expect(t.gameClient.sendEquipItem).not.toHaveBeenCalled();
    expect(document.querySelector('.item-popup')).toBeTruthy();
  });

  it('holds state updates while a press inside the screen is in flight', () => {
    vi.useFakeTimers();
    const t = setup('Knight', { rusty_sword: 1 }, { mainhand: null, offhand: null });
    const square = document.querySelector<HTMLElement>('.items-inv-grid .item-square[data-item="rusty_sword"]')!;
    square.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    t.push(makeState('Knight', { rusty_sword: 1, small_shield: 1 }, { mainhand: null, offhand: null }));
    expect(square.isConnected).toBe(true);

    square.click();
    expect(document.querySelector('.item-popup-name')?.textContent).toBe('Rusty Sword');
    vi.advanceTimersByTime(0);
    expect(document.querySelector('.items-inv-grid .item-square[data-item="small_shield"]')).toBeTruthy();
  });

  describe('segments', () => {
    const content = () => document.querySelector<HTMLElement>('.charitems-content')!;
    const segment = (id: string) => document.querySelector<HTMLElement>(`[data-seg="${id}"]`)!;

    it('switches panes by attribute, keeping every pane in the DOM', () => {
      setup('Knight', { rusty_sword: 1 }, EMPTY);
      const grid = document.querySelector('.items-inv-grid');
      const square = document.querySelector('.items-inv-grid .item-square');
      expect(content().dataset.heroTab).toBe('gear');

      segment('skills').click();
      expect(content().dataset.heroTab).toBe('skills');
      expect(segment('skills').getAttribute('aria-selected')).toBe('true');

      segment('gear').click();
      expect(document.querySelector('.items-inv-grid')).toBe(grid);
      expect(document.querySelector('.items-inv-grid .item-square')).toBe(square);
    });

    it('opens a sub-view by name and ignores unknown ones', () => {
      const t = setup('Knight', {}, EMPTY);
      t.screen.setSubTab('stats');
      expect(content().dataset.heroTab).toBe('stats');
      t.screen.setSubTab('nonsense');
      expect(content().dataset.heroTab).toBe('stats');
    });

    it('comes back on the sub-view it was left on', () => {
      setup('Knight', {}, EMPTY);
      segment('skills').click();
      setup('Knight', {}, EMPTY);
      expect(content().dataset.heroTab).toBe('skills');
    });

    it('badges Gear with what needs acting on', () => {
      setup('Knight', {}, EMPTY, {
        mailbox: [{ id: 'm1', itemId: 'old_boot', quantity: 1, fromUsername: 'friend' }],
        proposedTrades: [makeTrade('t1', 'friend'), makeTrade('t2', 'me')],
      });
      expect(segment('gear').querySelector('.ui-segment-badge')?.textContent).toBe('2');
    });
  });

  describe('gear', () => {
    it('lays out twelve slots in two rows with the weapons last', () => {
      setup('Knight', {}, EMPTY);
      const slots = [...document.querySelectorAll<HTMLElement>('.items-equip-panel .items-equip-slot-square')];
      expect(slots).toHaveLength(12);
      expect(slots[5].dataset.slot).toBe('mainhand');
      expect(slots[11].dataset.slot).toBe('offhand');
    });

    it('puts the mailbox and trades waiting on you above the banner, sent trades below the inventory', () => {
      setup('Knight', {}, EMPTY, {
        mailbox: [{ id: 'm1', itemId: 'old_boot', quantity: 1, fromUsername: 'friend' }],
        proposedTrades: [makeTrade('waiting', 'friend'), makeTrade('sent', 'me')],
      });
      const pane = document.querySelector('[data-pane="gear"]')!;
      const order = [...pane.children].map(el => el.className);
      expect(order.indexOf('items-mailbox')).toBeLessThan(order.indexOf('hero-loadout'));
      expect(order.indexOf('items-trades')).toBeLessThan(order.indexOf('hero-loadout'));
      expect(order.indexOf('items-trades-sent')).toBeGreaterThan(order.indexOf('hero-inventory'));
      expect(document.querySelector('.items-trades [data-trade-id="waiting"]')).toBeTruthy();
      expect(document.querySelector('.items-trades-sent [data-trade-id="sent"]')).toBeTruthy();
    });

    it('says the rarity of what a trade offers', () => {
      const trade = { ...makeTrade('t1', 'friend'), target: { username: 'friend', items: [{ itemId: 'iron_battleaxe', quantity: 2 }, { itemId: 'gone', quantity: 1 }] } };
      setup('Knight', {}, EMPTY, { proposedTrades: [trade] });
      expect([...document.querySelectorAll('.trade-row-item')].map(el => el.textContent)).toEqual(['Iron Battleaxe ×2 (Uncommon)', 'gone ×1']);
    });

    it('dims gear the class cannot equip', () => {
      setup('Mage', { iron_battleaxe: 1, rusty_sword: 1 }, EMPTY);
      const cell = (id: string) => document.querySelector(`.item-square[data-item="${id}"]`)!.closest('.item-cell')!;
      expect(cell('iron_battleaxe').classList.contains('item-cell-unusable')).toBe(true);
      expect(cell('rusty_sword').classList.contains('item-cell-unusable')).toBe(false);
    });

    it('shows each inventory item name under its square and opens it from the name', () => {
      setup('Knight', { rusty_sword: 1 }, EMPTY);
      const name = document.querySelector<HTMLElement>('.item-cell-name')!;
      expect(name.textContent).toBe('Rusty Sword');
      name.click();
      expect(document.querySelector('.item-popup-name')?.textContent).toBe('Rusty Sword');
    });
  });

  describe('empty slot picker', () => {
    const rows = () => [...document.querySelectorAll<HTMLElement>('.hero-picker-row')];

    it('lists only bag items that fit the slot, including two-handers for the main hand', () => {
      const t = setup('Knight', { rusty_sword: 1, iron_battleaxe: 1, small_shield: 1, old_boot: 1 }, EMPTY);
      t.slot('mainhand').click();
      expect(rows().map(r => r.dataset.pickerItem).sort()).toEqual(['iron_battleaxe', 'rusty_sword']);
    });

    it('equips from the list and closes', () => {
      const t = setup('Knight', { old_boot: 1 }, EMPTY);
      t.slot('foot').click();
      document.querySelector<HTMLElement>('[data-picker-equip="old_boot"]')!.click();
      expect(t.gameClient.sendEquipItem).toHaveBeenCalledWith('old_boot');
      expect(document.querySelector('.item-popup')).toBeNull();
    });

    it('offers no Equip on gear the class cannot use, and sinks it to the bottom', () => {
      const t = setup('Mage', { iron_battleaxe: 1, rusty_sword: 1 }, EMPTY);
      t.slot('mainhand').click();
      expect(rows().map(r => r.dataset.pickerItem)).toEqual(['rusty_sword', 'iron_battleaxe']);
      expect(rows()[1].querySelector('[data-picker-equip]')).toBeNull();
      expect(rows()[1].querySelector('.hero-picker-note')?.textContent).toBe('Knight only');
    });

    it('opens item details from a row', () => {
      const t = setup('Knight', { old_boot: 1 }, EMPTY);
      t.slot('foot').click();
      rows()[0].click();
      expect(document.querySelector('.item-popup-name')?.textContent).toBe('Old Boot');
      expect(document.querySelector('.hero-picker-row')).toBeNull();
    });

    it('says so when nothing fits', () => {
      const t = setup('Knight', {}, EMPTY);
      t.slot('head').click();
      expect(document.querySelector('.item-popup .ui-empty')?.textContent).toContain('Nothing in your bag');
    });

    it('is reached from an equipped item through Change, but only when something fits', () => {
      const t = setup('Knight', { old_boot: 1 }, { ...EMPTY, foot: 'old_boot', mainhand: 'rusty_sword' });
      t.slot('mainhand').click();
      expect(document.querySelector('.popup-action-change')).toBeNull();

      t.slot('foot').click();
      document.querySelector<HTMLElement>('.popup-action-change')!.click();
      expect(rows().map(r => r.dataset.pickerItem)).toEqual(['old_boot']);
    });
  });

  describe('panes in the stylesheet', () => {
    it('only ever shows the Gear grid while Gear is the chosen tab', () => {
      const css = readFileSync(resolve(__dirname, '../src/styles/hero.css'), 'utf8');
      const displayRules = [...css.matchAll(/([^{}]*\.hero-pane-gear[^{}]*)\{([^}]*)\}/g)]
        .filter(([, selector, body]) => selector.trim().endsWith('.hero-pane-gear') && /(^|\s)display\s*:/.test(body))
        .map(([, selector]) => selector.trim());
      expect(displayRules.length).toBeGreaterThan(0);
      for (const selector of displayRules) expect(selector).toContain("[data-hero-tab='gear']");
    });
  });

  describe('skill picker', () => {
    const openPicker = () => {
      setup('Knight', {}, EMPTY);
      document.querySelector<HTMLElement>('.charitems-skill-slot[data-slot-index="0"]')!.click();
    };

    it('makes selectable rows keyboard buttons, focuses the first, and leaves locked rows out', () => {
      const state = makeState('Knight', {}, EMPTY);
      state.character!.skillLoadout = { equippedSkills: [null], unlockedSkills: ['bash', 'cleave'] } as never;
      const t = setup('Knight', {}, EMPTY);
      t.push(state);
      document.querySelector<HTMLElement>('.charitems-skill-slot[data-slot-index="0"]')!.click();

      const rows = [...document.querySelectorAll<HTMLElement>('.charitems-skill-row')];
      expect(rows.map(r => r.getAttribute('role'))).toEqual(['button', 'button', null]);
      expect(rows[2].hasAttribute('tabindex')).toBe(false);
      expect(document.activeElement).toBe(rows[0]);

      rows[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(t.gameClient.sendEquipSkill).toHaveBeenCalledWith('cleave', 0);
      expect(document.querySelector('.charitems-skill-popup-overlay')).toBeNull();
    });

    it('opens with nothing to choose without failing', () => {
      openPicker();
      expect(document.querySelector('.charitems-skill-popup')).toBeTruthy();
      document.querySelector<HTMLElement>('.cancel-btn')!.click();
    });
  });

  describe('stat card', () => {
    const hit = (className: ClassName, damage: number) => Math.round(damage * COMBAT_PACE.classSeconds[className]! / COMBAT_PACE.clock);
    const cardAtk = () => document.querySelector('[data-tooltip="ATK"]')!.closest('.charitems-stat')!.querySelector('.charitems-stat-value')!.textContent;
    const listAtk = () => document.querySelector('.hero-stat-row-value')!.textContent;

    it('shows ATK as each class hits in play', () => {
      setup('Knight', {}, EMPTY);
      expect(cardAtk()).toBe(`${hit('Knight', BASE_DAMAGE)}`);
      expect(listAtk()).toBe(`${hit('Knight', BASE_DAMAGE)}`);

      setup('Priest', {}, EMPTY);
      expect(cardAtk()).toBe(`${hit('Priest', BASE_DAMAGE)}`);
    });

    it('scales a weapon\'s range along with the base damage', () => {
      setup('Knight', {}, { ...EMPTY, mainhand: 'rusty_sword' });
      const { bonusAttackMin, bonusAttackMax } = ITEMS.rusty_sword;
      const range = `${hit('Knight', BASE_DAMAGE + bonusAttackMin!)}-${hit('Knight', BASE_DAMAGE + bonusAttackMax!)}`;
      expect(cardAtk()).toBe(range);
      expect(listAtk()).toBe(range);
    });
  });

  describe('solo help', () => {
    const row = () => [...document.querySelectorAll('.hero-stat-row')].find(el => el.textContent!.includes('On your own'));

    it('has a row on Stats only while the class has some', () => {
      const t = setup('Archer', {}, EMPTY);
      expect(row()).toBeUndefined();
      t.push({ ...makeState('Archer', {}, EMPTY), soloHelp: 10 } as ServerStateMessage);
      expect(row()!.querySelector('.hero-stat-row-value')!.textContent).toBe('10%');
      expect(row()!.textContent).toContain('It fades from 6 levels above and ends at 10.');
      t.push(makeState('Archer', {}, EMPTY));
      expect(row()).toBeUndefined();
    });
  });

  describe('XP gauge', () => {
    const rate = () => document.querySelector('.charitems-xp-gauge-rate')!.textContent;
    const level = () => document.querySelector('.charitems-xp-gauge-level')!.textContent;
    const since = () => document.querySelector('.charitems-xp-rate-since')!.textContent;
    const withGauge = (xpGauge: ServerStateMessage['xpGauge']) => ({ ...makeState('Knight', {}, EMPTY), xpGauge }) as ServerStateMessage;

    it('shows the rate, the time to the next level and the reset counter on Stats', () => {
      const t = setup('Knight', {}, EMPTY);
      expect(rate()).toBe('Measuring');
      expect(since()).toMatch(/^Since \d\d:\d\d: 0 XP in 0 min$/);

      t.push(withGauge({ basis: 'steady', perHour: 50 }));
      expect(rate()).toBe('50 XP/hr');
      expect(level()).toBe('Level 6 in about 2 h');
      expect(document.querySelector('.charitems-xp-rate-reset')).toBeTruthy();
    });

    it('adds the long-fight note when the fight under way gets long, without a push', () => {
      vi.useFakeTimers();
      const t = setup('Knight', {}, EMPTY);
      t.push(withGauge({ basis: 'steady', perHour: 50, longFightInMs: 4000 }));
      expect(rate()).toBe('50 XP/hr');
      vi.advanceTimersByTime(3999);
      expect(rate()).toBe('50 XP/hr');
      vi.advanceTimersByTime(1);
      expect(rate()).toBe('50 XP/hr (long fight under way)');
      t.push(withGauge({ basis: 'steady', perHour: 50 }));
      expect(rate()).toBe('50 XP/hr');
    });

    it('times a long fight from when the push arrived, even if the screen opens later', () => {
      vi.useFakeTimers();
      const t = setup('Knight', {}, EMPTY);
      t.screen.onDeactivate();
      t.push(withGauge({ basis: 'steady', perHour: 50, longFightInMs: 4000 }));
      vi.advanceTimersByTime(3000);
      t.screen.onActivate();
      expect(rate()).toBe('50 XP/hr');
      vi.advanceTimersByTime(1000);
      expect(rate()).toBe('50 XP/hr (long fight under way)');
    });

    it('gives no time to level inside a dungeon', () => {
      const t = setup('Knight', {}, EMPTY);
      t.push(withGauge({ basis: 'run', perHour: 50 }));
      expect(rate()).toBe('50 XP/hr this run so far');
      expect(document.querySelector('.charitems-xp-gauge-level')).toBeNull();
      t.push(withGauge({ basis: 'run' }));
      expect(rate()).toBe('Measuring');
      expect(document.querySelector('.charitems-xp-gauge-level')).toBeNull();
    });

    it('stops its long-fight timer when the screen is left', () => {
      vi.useFakeTimers();
      const t = setup('Knight', {}, EMPTY);
      t.push(withGauge({ basis: 'steady', perHour: 50, longFightInMs: 4000 }));
      t.screen.onDeactivate();
      vi.advanceTimersByTime(5000);
      expect(rate()).toBe('50 XP/hr');
    });
  });

  describe('stat tooltip', () => {
    it('closes from Back or Escape through the modal stack', () => {
      setup('Knight', {}, EMPTY);
      document.querySelector<HTMLElement>('.charitems-stat')!.click();
      expect(document.querySelector('.charitems-stat-tooltip')).toBeTruthy();
      expect(dismissTop()).toBe(true);
      expect(document.querySelector('.charitems-stat-tooltip')).toBeNull();
      expect(dismissTop()).toBe(false);
    });
  });

  describe('bag repaints', () => {
    it('rewrites only the badge when a stack changes, keeping every cell', () => {
      const t = setup('Knight', { rusty_sword: 2, old_boot: 1 }, EMPTY);
      const cell = document.querySelector('.items-inv-grid .item-cell');
      t.push(makeState('Knight', { rusty_sword: 3, old_boot: 2 }, EMPTY));
      expect(document.querySelector('.items-inv-grid .item-cell')).toBe(cell);
      const qty = (id: string) => document.querySelector(`.item-square[data-item="${id}"] .item-square-qty`)?.textContent;
      expect(qty('rusty_sword')).toBe('3');
      expect(qty('old_boot')).toBe('2');
    });

    it('rebuilds when an item arrives or leaves', () => {
      const t = setup('Knight', { rusty_sword: 2 }, EMPTY);
      const cell = document.querySelector('.items-inv-grid .item-cell');
      t.push(makeState('Knight', { rusty_sword: 2, old_boot: 1 }, EMPTY));
      expect(document.querySelector('.items-inv-grid .item-cell')).not.toBe(cell);
      expect(document.querySelectorAll('.items-inv-grid .item-cell')).toHaveLength(2);
      t.push(makeState('Knight', { old_boot: 1 }, EMPTY));
      expect(document.querySelectorAll('.items-inv-grid .item-cell')).toHaveLength(1);
    });
  });

  describe('item popup dismissal', () => {
    it('goes back to the item when a destroy prompt is cancelled', () => {
      const t = setup('Knight', { rusty_sword: 1, old_boot: 3 }, EMPTY);
      for (const id of ['rusty_sword', 'old_boot']) {
        t.openInventoryItem(id);
        document.querySelector<HTMLElement>('.popup-action-destroy')!.click();
        expect(document.querySelector('.items-modal-confirm')).toBeTruthy();
        document.querySelector<HTMLElement>('.items-modal-cancel')!.click();
        expect(document.querySelector('.items-modal-confirm')).toBeNull();
        expect(document.querySelector('.popup-action-destroy')).toBeTruthy();
        expect(document.querySelector('.item-popup-name')!.textContent).toBe(ITEMS[id].name);
        document.querySelector<HTMLElement>('.item-popup-close')!.click();
      }
      expect(t.gameClient.sendDestroyItems).not.toHaveBeenCalled();
    });

    it('closes from Back or Escape through the modal stack', () => {
      const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
      t.openInventoryItem('rusty_sword');
      expect(dismissTop()).toBe(true);
      expect(document.querySelector('.item-popup')).toBeNull();
      expect(document.querySelector<HTMLElement>('.items-modal-overlay')!.style.display).toBe('none');
      expect(dismissTop()).toBe(false);
    });

    it('closes from the X and the backdrop, not from a click inside', () => {
      const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
      t.openInventoryItem('rusty_sword');
      document.querySelector<HTMLElement>('.item-popup-name')!.click();
      expect(document.querySelector('.item-popup')).toBeTruthy();

      document.querySelector<HTMLElement>('.item-popup-close')!.click();
      expect(document.querySelector('.item-popup')).toBeNull();

      t.openInventoryItem('rusty_sword');
      document.querySelector<HTMLElement>('.item-popup-overlay')!.click();
      expect(document.querySelector('.item-popup')).toBeNull();
    });

    it('closes when the screen is left', () => {
      const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
      t.openInventoryItem('rusty_sword');
      t.screen.onDeactivate();
      expect(document.querySelector('.item-popup')).toBeNull();
      expect(dismissTop()).toBe(false);
    });

    it('escapes item names in the destroy prompts', () => {
      const t = setup('Knight', { tagged: 1 }, EMPTY);
      const defs = ITEMS as Record<string, ItemDefinition>;
      defs.tagged = { id: 'tagged', name: '<b>Tagged</b>', rarity: 'common' };
      t.push(makeState('Knight', { tagged: 2, rusty_sword: 1 }, EMPTY));
      t.openInventoryItem('tagged');
      document.querySelector<HTMLElement>('.popup-action-destroy')!.click();
      expect(document.querySelector('.item-popup-name b')).toBeNull();
      delete defs.tagged;
    });
  });

  describe('selling and quest items', () => {
    const withKept = (state: ServerStateMessage, kept: string[]): ServerStateMessage => ({
      ...state,
      character: { ...state.character!, questKeptItemIds: kept },
    });
    const q = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);

    it('offers Sell at the item\'s price next to Destroy', () => {
      const t = setup('Knight', { gem: 2 }, EMPTY);
      t.push({ ...makeState('Knight', { gem: 2 }, EMPTY), itemDefinitions: { ...ITEMS, gem: { id: 'gem', name: 'Gem', rarity: 'rare', value: 7 } } });
      t.openInventoryItem('gem');
      expect(q('.popup-action-sell')!.textContent).toBe('Sell (7g each)');
      expect(q('.popup-action-destroy')).toBeTruthy();
    });

    it('picks between 1 and the stack, shows the total, and sends the sale', () => {
      const t = setup('Knight', { old_boot: 3 }, EMPTY);
      t.openInventoryItem('old_boot');
      q('.popup-action-sell')!.click();
      expect(q('.item-popup-name')!.textContent).toBe('Sell Old Boot');
      expect(q('.items-modal-confirm')!.classList.contains('danger')).toBe(false);

      q('.items-modal-minus')!.click();
      expect(q('.items-modal-count-value')!.textContent).toBe('1');
      for (let i = 0; i < 5; i++) q('.items-modal-plus')!.click();
      expect(q('.items-modal-count-value')!.textContent).toBe('3');
      expect(q('.items-modal-total')!.textContent).toBe('Total: 3 gold');

      q('.items-modal-confirm')!.click();
      expect(t.gameClient.sendShopSell).toHaveBeenCalledWith('old_boot', 3, 100);
      expect(q('.item-popup')).toBeNull();
    });

    it('sells a single item from a short prompt', () => {
      const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
      t.openInventoryItem('rusty_sword');
      q('.popup-action-sell')!.click();
      expect(q('.items-modal-count-row')).toBeNull();
      expect(q('.items-modal-total')!.textContent).toBe('Total: 1 gold');
      q('.items-modal-confirm')!.click();
      expect(t.gameClient.sendShopSell).toHaveBeenCalledWith('rusty_sword', 1, 100);
    });

    it('shows what selling pays here, and sends the rate the prompt was made with', () => {
      const t = setup('Knight', { crown: 2 }, EMPTY);
      const at = (sellPercent: number) => {
        const state = makeState('Knight', { crown: 2 }, EMPTY);
        t.push({ ...state, sellPercent, itemDefinitions: { ...state.itemDefinitions, crown: { id: 'crown', name: 'Crown', rarity: 'common', value: 90 } } });
      };
      at(50);
      t.openInventoryItem('crown');
      expect(q('.popup-action-sell')!.textContent).toBe('Sell (45g each)');
      at(25);
      expect(q('.popup-action-sell')!.textContent).toBe('Sell (22g each)');
      at(50);
      q('.popup-action-sell')!.click();
      q('.items-modal-max')!.click();
      expect(q('.items-modal-total')!.textContent).toBe('Total: 90 gold');
      at(25);
      q('.items-modal-confirm')!.click();
      expect(t.gameClient.sendShopSell).toHaveBeenCalledWith('crown', 2, 50);
    });

    it('goes back to the item when a sale is cancelled', () => {
      const t = setup('Knight', { old_boot: 3 }, EMPTY);
      t.openInventoryItem('old_boot');
      q('.popup-action-sell')!.click();
      q('.items-modal-cancel')!.click();
      expect(q('.popup-action-sell')).toBeTruthy();
      expect(t.gameClient.sendShopSell).not.toHaveBeenCalled();
    });

    const USES: Record<string, ItemDefinition> = {
      ...ITEMS,
      blade: { id: 'blade', name: 'Blade', rarity: 'common', equipSlot: 'mainhand', salvage: [{ itemId: 'scrap', quantity: 2 }] },
      scrap: { id: 'scrap', name: 'Scrap', rarity: 'common' },
      scroll: { id: 'scroll', name: 'Page', rarity: 'common', teachesRecipeId: 'secret' },
      portal: { id: 'portal', name: 'Portal', rarity: 'common', portal: true },
    };
    function openUse(itemId: string, inventory: Record<string, number>, extra: object = {}, kept: string[] = [], known: string[] = []) {
      const t = setup('Knight', inventory, EMPTY);
      const send = { sendSalvageItems: vi.fn(), sendLearnRecipe: vi.fn(), sendUsePortal: vi.fn() };
      Object.assign(t.gameClient, send);
      Object.assign(t.worldCache, { getTileByGuid: (id: string) => (id === 'inn' ? { id, name: 'Inn', mapId: 'm' } : undefined), getMaps: () => [] });
      const state = makeState('Knight', inventory, EMPTY);
      t.push({
        ...state, itemDefinitions: USES, craftingCatalog: { recipes: [{ id: 'secret', name: 'Secret', mustLearn: true }], itemDefs: {} },
        character: { ...state.character!, questKeptItemIds: kept, knownRecipeIds: known, boundRoomId: 'inn' }, ...extra,
      } as unknown as ServerStateMessage);
      t.openInventoryItem(itemId);
      return { ...t, ...send };
    }

    it('salvages the picked count only after a second, listed confirm', async () => {
      const t = openUse('blade', { blade: 3 });
      q('.popup-action-salvage')!.click();
      q('.items-modal-minus')!.click();
      q('.items-modal-plus')!.click();
      q('.items-modal-confirm')!.click();
      expect(t.sendSalvageItems).not.toHaveBeenCalled();
      expect(q('.confirm-overlay')!.textContent).toContain('Scrap ×4');
      q('.confirm-ok')!.click();
      await vi.waitFor(() => expect(t.sendSalvageItems).toHaveBeenCalledWith('blade', 2));
    });

    it('offers no salvage without a table, for a quest item, or without room', () => {
      openUse('old_boot', { old_boot: 1 });
      expect(q('.popup-action-salvage')).toBeNull();
      openUse('blade', { blade: 1 }, {}, ['blade']);
      expect(q('.popup-action-salvage')).toBeNull();
      const t = openUse('blade', { blade: 1, scrap: 98 });
      q('.popup-action-salvage')!.click();
      expect(q('.item-popup')!.textContent).toContain('room for the materials');
      expect(t.sendSalvageItems).not.toHaveBeenCalled();
    });

    it('learns from a scroll, once', () => {
      const t = openUse('scroll', { scroll: 1 });
      q('.popup-action-learn')!.click();
      expect(t.sendLearnRecipe).toHaveBeenCalledWith('scroll');
      openUse('scroll', { scroll: 1 }, {}, [], ['secret']);
      expect(q('.popup-action-learn')).toBeNull();
      expect(q('.item-popup')!.textContent).toContain('You know this recipe');
    });

    it('names the town before opening a portal, and refuses a plain member and a dungeon run', async () => {
      const t = openUse('portal', { portal: 1 });
      q('.popup-action-portal')!.click();
      expect(q('.confirm-overlay')!.textContent).toContain('Open a portal to Inn?');
      q('.confirm-ok')!.click();
      await vi.waitFor(() => expect(t.sendUsePortal).toHaveBeenCalledWith('portal'));

      for (const extra of [{ dungeon: {} }, { social: { mailbox: [], proposedTrades: [], party: { members: [{ username: 'me', role: 'member' }] } } }]) {
        const refused = openUse('portal', { portal: 1 }, extra);
        q('.popup-action-portal')!.click();
        expect(q('.confirm-overlay')).toBeNull();
        expect(q('.item-popup')!.textContent).toMatch(/dungeon|leader/);
        expect(refused.sendUsePortal).not.toHaveBeenCalled();
      }
    });

    it('never offers Sell on an equipped item', () => {
      const t = setup('Knight', {}, { mainhand: 'rusty_sword', offhand: null });
      t.slot('mainhand').click();
      expect(q('.popup-action-unequip')).toBeTruthy();
      expect(q('.popup-action-sell')).toBeNull();
    });

    it('says an item a quest needs is kept, with no Sell or Destroy', () => {
      const t = setup('Knight', { old_boot: 2 }, EMPTY);
      t.push(withKept(makeState('Knight', { old_boot: 2 }, EMPTY), ['old_boot']));
      t.openInventoryItem('old_boot');
      expect(q('.popup-action-kept')!.textContent).toBe('Needed for a quest');
      expect(q('.popup-action-sell')).toBeNull();
      expect(q('.popup-action-destroy')).toBeNull();
    });

    it('sends nothing when the item turns out to be needed for a quest while the prompt is open', () => {
      const t = setup('Knight', { old_boot: 2 }, EMPTY);
      t.openInventoryItem('old_boot');
      q('.popup-action-destroy')!.click();
      t.push(withKept(makeState('Knight', { old_boot: 2 }, EMPTY), ['old_boot']));
      q('.items-modal-confirm')!.click();
      expect(t.gameClient.sendDestroyItems).not.toHaveBeenCalled();
      expect(q('.popup-action-kept')).toBeTruthy();
    });
  });

  it('names a gift in the mailbox the player does not own', () => {
    const gift = { id: 'g1', itemId: 'small_shield', quantity: 2, fromUsername: 'friend' };
    setup('Knight', {}, EMPTY, { mailbox: [gift] });
    expect(document.querySelector('.mailbox-item-name')!.textContent).toBe('Small Shield');
    expect(document.querySelector('.mailbox-row .item-square')).toBeTruthy();
  });

  it('holds a bestiary repaint while a press inside the screen is in flight', () => {
    vi.useFakeTimers();
    const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
    const square = document.querySelector<HTMLElement>('.items-inv-grid .item-square[data-item="rusty_sword"]')!;
    square.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    t.push(makeState('Knight', { small_shield: 1 }, EMPTY));
    t.emitBestiary();
    expect(square.isConnected).toBe(true);
  });

  it('cancels a trade only after confirming', async () => {
    const t = setup('Knight', {}, EMPTY, { proposedTrades: [makeTrade('t1', 'friend')] });
    document.querySelector<HTMLElement>('[data-trade-cancel="t1"]')!.click();
    expect(t.gameClient.sendCancelTrade).not.toHaveBeenCalled();
    document.querySelector<HTMLElement>('.confirm-ok')!.click();
    await Promise.resolve();
    expect(t.gameClient.sendCancelTrade).toHaveBeenCalledWith('t1');
  });

  describe('exploration', () => {
    const card = () => document.querySelector<HTMLElement>('.hero-pane-stats .hero-exploration')!;
    const rows = () => [...card().querySelectorAll('.hero-exploration-row')].map(row =>
      [row.querySelector('.hero-exploration-map')!.textContent, row.querySelector('.hero-exploration-count')!.textContent]);
    const exploring = (unlocked: string[]) => ({ ...makeState('Knight', {}, EMPTY), unlocked }) as ServerStateMessage;

    afterEach(() => { roomsFound = new Map(); });

    it('lists the rooms found in each region visited, then how many regions are left', () => {
      roomsFound = new Map([
        ['isle', { name: 'Gull Isle', found: 41, total: 77 }],
        ['cave', { name: 'Damp Cave', found: 0, total: 12 }],
        ['town', { name: 'Old Town', found: 1, total: 1 }],
        ['peak', { name: 'Far Peak', found: 0, total: 30 }],
      ]);
      const t = setup('Knight', {}, EMPTY);
      t.push(exploring(['a', 'b']));
      expect(card().querySelector('.items-section-label')!.textContent).toBe('Exploration');
      expect(rows()).toEqual([['Gull Isle', '41 of 77 rooms'], ['Old Town', '1 of 1 room']]);
      expect(card().querySelector<HTMLElement>('.hero-exploration-fill')!.style.transform).toBe('scaleX(0.532)');
      expect(card().querySelector('.hero-exploration-rest')!.textContent).toBe('2 regions not yet visited');
      expect(t.worldCache.roomsFoundByMap).toHaveBeenLastCalledWith(['a', 'b']);
    });

    it('asks again only when the number of rooms found changes', () => {
      roomsFound = new Map([['isle', { name: 'Gull Isle', found: 2, total: 9 }]]);
      const t = setup('Knight', {}, EMPTY);
      t.push(exploring(['a', 'b']));
      const calls = t.worldCache.roomsFoundByMap.mock.calls.length;
      const before = card().firstElementChild;
      t.push(exploring(['a', 'b']));
      expect(t.worldCache.roomsFoundByMap).toHaveBeenCalledTimes(calls);
      expect(card().firstElementChild).toBe(before);

      roomsFound = new Map([['isle', { name: 'Gull Isle', found: 3, total: 9 }]]);
      t.push(exploring(['a', 'b', 'c']));
      expect(t.worldCache.roomsFoundByMap).toHaveBeenCalledTimes(calls + 1);
      expect(rows()).toEqual([['Gull Isle', '3 of 9 rooms']]);
      expect(card().querySelector('.hero-exploration-rest')).toBeNull();
    });

    it('stays empty until a room is found', () => {
      roomsFound = new Map([['isle', { name: 'Gull Isle', found: 0, total: 9 }]]);
      setup('Knight', {}, EMPTY);
      expect(card().innerHTML).toBe('');
    });
  });
});

describe('dragging items', () => {
  const cell = (id: string) => document.querySelector<HTMLElement>(`.items-inv-grid .item-square[data-item="${id}"]`)!;
  const sellZone = () => document.querySelector<HTMLElement>('.items-sell-zone')!;
  const ghost = () => document.querySelector('.item-drag-ghost');
  const popup = () => document.querySelector('.item-popup');
  let under: Element | null = null;

  const fire = (target: EventTarget, type: string, x: number, y: number, over: PointerEventInit = {}) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, isPrimary: true, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, ...over }));
  /** Press and move onto `to`; the button is still down. */
  const dragOnto = (from: HTMLElement, to: Element | null) => {
    fire(from, 'pointerdown', 0, 0);
    under = to;
    fire(document, 'pointermove', 50, 50);
  };
  const drop = (from: HTMLElement) => {
    fire(document, 'pointerup', 50, 50, { buttons: 0 });
    from.click();
  };
  const touch: PointerEventInit = { pointerType: 'touch' };

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    sessionStorage.clear();
    under = null;
    document.elementFromPoint = () => under;
  });
  afterEach(() => {
    fire(document, 'pointercancel', 0, 0);
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('equips from the bag onto the matching slot only, without opening the item', () => {
    const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
    dragOnto(cell('rusty_sword'), t.slot('mainhand'));
    expect(ghost()).toBeTruthy();
    expect(t.slot('mainhand').classList.contains('item-drop-ok')).toBe(true);
    expect(t.slot('offhand').classList.contains('item-drop-ok')).toBe(false);
    drop(cell('rusty_sword'));
    expect(t.gameClient.sendEquipItem).toHaveBeenCalledExactlyOnceWith('rusty_sword');
    expect(ghost()).toBeNull();
    expect(popup()).toBeNull();
    expect(document.querySelector('.item-drop-ok, .item-drag-over, .item-drag-source')).toBeNull();
  });

  it('does nothing when dropped anywhere else', () => {
    const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
    dragOnto(cell('rusty_sword'), t.slot('offhand'));
    drop(cell('rusty_sword'));
    expect(t.gameClient.sendEquipItem).not.toHaveBeenCalled();
    expect(popup()).toBeNull();
  });

  it('explains a class restriction instead of equipping', () => {
    const t = setup('Mage', { iron_battleaxe: 1 }, EMPTY);
    dragOnto(cell('iron_battleaxe'), t.slot('mainhand'));
    drop(cell('iron_battleaxe'));
    expect(t.gameClient.sendEquipItem).not.toHaveBeenCalled();
    expect(popup()!.textContent).toContain('Iron Battleaxe');
  });

  it('takes a worn item off into the bag, and offers no sale', () => {
    const t = setup('Knight', { old_boot: 1 }, { mainhand: 'rusty_sword', offhand: null });
    dragOnto(t.slot('mainhand'), cell('old_boot'));
    expect(sellZone().hidden).toBe(true);
    drop(t.slot('mainhand'));
    expect(t.gameClient.sendUnequipItem).toHaveBeenCalledExactlyOnceWith('mainhand');
  });

  it('asks how many before selling, and warns about a loadout', () => {
    const t = setup('Knight', { old_boot: 3 }, EMPTY);
    const state = makeState('Knight', { old_boot: 3 }, EMPTY);
    (state.character as unknown as { loadouts: unknown[] }).loadouts = [{ id: 'l', name: 'L', equipment: { foot: 'old_boot' }, equippedSkills: [] }];
    t.push(state);
    dragOnto(cell('old_boot'), sellZone());
    drop(cell('old_boot'));
    expect(t.gameClient.sendShopSell).not.toHaveBeenCalled();
    expect(document.querySelector('.items-modal-warning')!.textContent).toContain('In a loadout');
    document.querySelector<HTMLElement>('.items-modal-plus')!.click();
    document.querySelector<HTMLElement>('.items-modal-confirm')!.click();
    expect(t.gameClient.sendShopSell).toHaveBeenCalledExactlyOnceWith('old_boot', 2, 100);
  });

  it('takes no quest item for sale', () => {
    const t = setup('Knight', { old_boot: 1 }, EMPTY);
    const state = makeState('Knight', { old_boot: 1 }, EMPTY);
    (state.character as unknown as { questKeptItemIds: string[] }).questKeptItemIds = ['old_boot'];
    t.push(state);
    dragOnto(cell('old_boot'), sellZone());
    expect(sellZone().textContent).toBe('Needed for a quest');
    drop(cell('old_boot'));
    expect(popup()).toBeNull();
  });

  it('holds every repaint for as long as the drag lasts, then shows the latest', () => {
    const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
    const source = cell('rusty_sword');
    dragOnto(source, t.slot('mainhand'));
    vi.advanceTimersByTime(20_000);
    t.push(makeState('Knight', { old_boot: 1 }, EMPTY));
    vi.advanceTimersByTime(20_000);
    expect(source.isConnected).toBe(true);
    expect(ghost()).toBeTruthy();
    drop(source);
    expect(cell('rusty_sword')).toBeNull();
    expect(cell('old_boot')).toBeTruthy();
    expect(t.gameClient.sendEquipItem).not.toHaveBeenCalled();
  });

  it.each([
    ['Escape', () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
    ['a lost pointer', () => fire(document, 'pointercancel', 50, 50)],
    ['a second finger', () => fire(document.body, 'pointerdown', 9, 9, { pointerId: 2, isPrimary: false })],
    ['the window losing focus', () => window.dispatchEvent(new Event('blur'))],
  ])('puts the item back on %s', (_what, act) => {
    const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
    dragOnto(cell('rusty_sword'), t.slot('mainhand'));
    act();
    expect(ghost()).toBeNull();
    drop(cell('rusty_sword'));
    expect(t.gameClient.sendEquipItem).not.toHaveBeenCalled();
  });

  it('puts the item back when the screen is left', () => {
    const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
    dragOnto(cell('rusty_sword'), t.slot('mainhand'));
    t.screen.onDeactivate();
    expect(ghost()).toBeNull();
  });

  it('leaves a swipe to the browser and starts only after a long press', () => {
    const t = setup('Knight', { rusty_sword: 1 }, EMPTY);
    const source = cell('rusty_sword');
    const touchMove = () => {
      const e = new Event('touchmove', { bubbles: true, cancelable: true });
      source.dispatchEvent(e);
      return e.defaultPrevented;
    };
    fire(source, 'pointerdown', 0, 0, touch);
    fire(document, 'pointermove', 0, 30, touch);
    vi.advanceTimersByTime(1_000);
    expect(ghost()).toBeNull();
    expect(touchMove()).toBe(false);
    fire(document, 'pointerup', 0, 30, touch);

    fire(source, 'pointerdown', 0, 0, touch);
    vi.advanceTimersByTime(400);
    expect(ghost()).toBeTruthy();
    expect(touchMove()).toBe(true);
    under = t.slot('mainhand');
    fire(document, 'pointermove', 50, 50, touch);
    fire(document, 'pointerup', 50, 50, touch);
    expect(t.gameClient.sendEquipItem).toHaveBeenCalledExactlyOnceWith('rusty_sword');
  });

  it('still opens the item on a tap, a shaky click and a long press let go in place', () => {
    setup('Knight', { rusty_sword: 1 }, EMPTY);
    const source = cell('rusty_sword');
    fire(source, 'pointerdown', 0, 0);
    fire(document, 'pointermove', 2, 2);
    fire(document, 'pointerup', 2, 2, { buttons: 0 });
    source.click();
    expect(popup()).toBeTruthy();
    document.querySelector<HTMLElement>('.item-popup-close')!.click();
    vi.advanceTimersByTime(1_000);

    fire(cell('rusty_sword'), 'pointerdown', 0, 0, touch);
    vi.advanceTimersByTime(600);
    fire(document, 'pointerup', 0, 0, touch);
    cell('rusty_sword').click();
    expect(popup()).toBeTruthy();
  });
});

describe('Hero screen for screen readers', () => {
  afterEach(() => {
    while (dismissTop()) { /* drain */ }
    document.body.innerHTML = '';
  });

  it('names every control, and the windows an item and a slot open', () => {
    setup('Knight', { rusty_sword: 2, old_boot: 1 }, { mainhand: 'rusty_sword' });
    expect(document.querySelectorAll('[data-item-id]').length).toBeGreaterThan(1);
    expect(unnamedControls()).toEqual([]);

    (document.querySelector('.items-equip-slot-square[data-slot="mainhand"]') as HTMLElement).click();
    expect(document.querySelector('.item-popup')!.getAttribute('aria-label')).toContain('Rusty Sword');
    expect(unnamedControls()).toEqual([]);
  });
});
