import { beforeEach, describe, expect, it } from 'vitest';
import { DAMAGE_TYPES, ELEMENTS } from '@idle-party-rpg/shared';
import type { ItemDefinition, SkillDefinition } from '@idle-party-rpg/shared';
import { CombatFx } from '../src/combat/CombatFx';
import { CombatLogFormatter } from '../src/combat/CombatLogFormatter';
import { renderEquipCompareBlock } from '../src/ui/EquipCompare';
import { renderSkillCardMeta, skillMetaParts } from '../src/ui/SkillCardChip';
import { ELEMENT_ICONS, monsterTraitsHtml, weaknessText } from '../src/ui/damageTypes';

const text = (html: string): string => {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el.textContent!.replace(/\s+/g, ' ').trim();
};

describe('elements in the log', () => {
  const formatter = new CombatLogFormatter();

  it.each(ELEMENTS)('marks %s damage with its colour and icon', (element) => {
    for (const line of [`Ann hits Rat for 12 ${element} damage`, `Ann hits Rat for 12 ${element} + 3 holy damage`, `Rat casts Curse! (4 ${element} damage per second)`]) {
      expect(formatter.format(line)).toContain(`<span class="dmg-${element}"><span aria-hidden="true">${ELEMENT_ICONS[element]}</span> ${element}</span>`);
    }
  });

  it('leaves names that hold an element word alone', () => {
    for (const line of ['Dark Elf hits Ann for 12 physical damage', 'Ann uses Cold Snap on Fire Imp for 9 magical damage', 'nature damage', 'Ann receives 3 holy damage from dark damage!']) {
      expect(formatter.format(line)).not.toMatch(/dmg-(fire|cold|nature|dark)/);
    }
  });
});

describe('damage numbers', () => {
  let layer: HTMLElement;
  let fx: CombatFx;

  beforeEach(() => {
    document.body.innerHTML = '<div class="layer"></div><div class="grid"></div><div class="combat-banner"></div>';
    layer = document.querySelector('.layer')!;
    fx = new CombatFx(layer, document.querySelector('.grid')!, document.querySelector('.combat-banner')!);
  });

  it('put an icon beside an element, and only there', () => {
    const at = { x: 0, y: 0, w: 10, h: 10 };
    for (const type of DAMAGE_TYPES) {
      fx.number(type, at, 12, type);
      const shown = layer.querySelector(`.combat-floater-${type}`)!;
      expect(shown.textContent).toBe(type in ELEMENT_ICONS ? `${ELEMENT_ICONS[type as 'fire']}12` : '12');
    }
    fx.number('heal', at, 5, 'heal');
    expect(layer.querySelector('.combat-floater-heal')!.textContent).toBe('+5');
  });

  it('merge hits of one element and keep two apart', () => {
    const at = { x: 0, y: 0, w: 10, h: 10 };
    fx.number('m', at, 5, 'fire', { now: 0 });
    fx.number('m', at, 6, 'fire', { now: 10 });
    fx.number('m', at, 7, 'cold', { now: 20 });
    expect(layer.querySelector('.combat-floater-fire')!.textContent).toBe('🔥11');
    expect(layer.querySelector('.combat-floater-cold')!.textContent).toBe('❄️7');
  });
});

describe('monster traits', () => {
  it('read as sentences, in words', () => {
    expect(text(monsterTraitsHtml({ deals: ['cold'], weakTo: ['fire', 'holy'], resists: ['magical'], unaffectedBy: ['dark'] })))
      .toBe('Attacks with ❄️ coldWeak to 🔥 fire holyResists magical (cold and nature too)Takes normal damage from 🌑 dark');
    expect(weaknessText({ weakTo: ['fire', 'holy'] })).toBe('Weak to fire, holy');
  });

  it('say which elements a magical weakness or resistance covers', () => {
    expect(text(monsterTraitsHtml({ weakTo: ['magical'] }))).toBe('Weak to magical (fire, cold, nature and dark too)');
    expect(text(monsterTraitsHtml({ resists: ['magical', 'fire'], weakTo: ['cold'], unaffectedBy: ['nature'] }))).toBe('Weak to ❄️ coldResists magical (dark too) 🔥 fireTakes normal damage from 🌿 nature');
    expect(text(monsterTraitsHtml({ resists: ['magical', 'fire', 'cold'], unaffectedBy: ['nature', 'dark'] }))).toBe('Resists magical 🔥 fire ❄️ coldTakes normal damage from 🌿 nature 🌑 dark');
    expect(text(monsterTraitsHtml({ resists: ['fire'] }))).toBe('Resists 🔥 fire');
  });

  it('show nothing when there is nothing to tell, or the type is not one this client knows', () => {
    expect(monsterTraitsHtml(undefined)).toBe('');
    expect(weaknessText(undefined)).toBe('');
    expect(monsterTraitsHtml({ weakTo: ['<b>' as 'fire'] })).toBe('');
  });
});

it('a skill card names the damage type a skill sets', () => {
  const skill: SkillDefinition = {
    id: 's', name: 'Frostbolt', description: '', className: 'Mage', type: 'active', unlockLevel: 1, sortOrder: 0, charge: 2,
    activeEffects: [{ kind: 'high_damage_single', damagePercent: 1 }], damageType: 'cold',
  } as SkillDefinition;
  expect(skillMetaParts(skill)).toContain('Cold damage');
  expect(text(renderSkillCardMeta(skill))).toContain('❄️ Cold damage');
  expect(renderSkillCardMeta(skill)).not.toContain('ignores');
  expect(text(renderSkillCardMeta({ ...skill, activeEffects: [{ kind: 'ignore_dr_single' }] }))).toContain('Cold damage, ignores weaknesses and resistances');
  expect(renderSkillCardMeta({ ...skill, damageType: undefined })).not.toContain('damage</span>');
});

it('comparing gear lists element resistance', () => {
  const ring = (id: string, extra: Partial<ItemDefinition>): ItemDefinition => ({ id, name: id, rarity: 'common', equipSlot: 'ring', ...extra });
  const html = renderEquipCompareBlock(ring('new', { fireResistPercent: 8 }), { ring: 'old' }, { old: ring('old', { fireResistPercent: 5, darkResistPercent: 3 }) });
  expect(text(html)).toMatch(/Fire resist ?8% ?↑ ?5%/);
  expect(text(html)).toMatch(/Dark resist ?— ?3%/);
  expect(html).not.toContain('Cold resist');
});
