import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemDefinition } from '@idle-party-rpg/shared';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { applyColorVision, savedColorVision, setColorVision } from '../src/ui/colorVision';
import { RARITY_COLORS, renderItemCell, renderItemIcon } from '../src/ui/ItemIcon';
import type { GameClient } from '../src/network/GameClient';
import { accessibleName } from './accessibleNames';

const root = document.documentElement;
const item = (rarity: string) => ({ id: 'axe', name: 'Iron Axe', rarity }) as ItemDefinition;

describe('Colours setting', () => {
  beforeEach(() => {
    localStorage.clear();
    delete root.dataset.colorVision;
    document.body.innerHTML = '<div id="screen-settings"></div>';
  });
  afterEach(() => vi.restoreAllMocks());

  it('is off for nothing saved or a value it does not know', () => {
    expect(savedColorVision()).toBe('off');
    localStorage.setItem('colorVision', 'sepia');
    applyColorVision();
    expect(root.dataset.colorVision).toBeUndefined();
  });

  it('puts a saved choice on the root', () => {
    localStorage.setItem('colorVision', 'blueyellow');
    applyColorVision();
    expect(root.dataset.colorVision).toBe('blueyellow');
  });

  it('still applies when the browser refuses to save', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('private'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('private'); });
    expect(savedColorVision()).toBe('off');
    setColorVision('redgreen');
    expect(root.dataset.colorVision).toBe('redgreen');
  });

  it('is chosen in Player Options, over a named sample of every rarity', () => {
    const client = { lastState: { username: 'me', character: { level: 3 } }, subscribe: () => () => {} } as unknown as GameClient;
    new SettingsScreen('screen-settings', client).openPlayerOptions();
    const row = document.querySelector('.settings-option-row-colours')!;
    expect([...row.querySelectorAll('.rarity-swatches li')].map(li => li.textContent))
      .toEqual(['Janky', 'Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Heirloom']);
    row.querySelector<HTMLButtonElement>('[data-choice="redgreen"]')!.click();
    expect(root.dataset.colorVision).toBe('redgreen');
    expect(savedColorVision()).toBe('redgreen');
    row.querySelector<HTMLButtonElement>('[data-choice="off"]')!.click();
    expect(root.dataset.colorVision).toBeUndefined();
    expect(savedColorVision()).toBe('off');
  });
});

describe('rarity without colour', () => {
  const mount = (html: string) => {
    document.body.innerHTML = html;
    return document.body.firstElementChild!;
  };

  it('marks every item square with its rarity', () => {
    for (const rarity of Object.keys(RARITY_COLORS)) {
      expect(mount(renderItemIcon('axe', item(rarity))).getAttribute('data-rarity')).toBe(rarity);
    }
    expect(mount(renderItemIcon('axe', item('mythic'))).getAttribute('data-rarity')).toBe('common');
  });

  it('says the rarity in the accessible name', () => {
    expect(accessibleName(mount(renderItemIcon('axe', item('rare'), { interactive: true })))).toBe('Iron Axe, rare');
    expect(accessibleName(mount(renderItemIcon('axe', item('rare'), { named: true })))).toBe('Iron Axe, rare');
    expect(accessibleName(mount(renderItemCell('axe', item('epic'), { qty: 2 })))).toBe('2 Epic Iron Axe');
  });
});
