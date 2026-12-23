import {
  ELEMENT_RESIST_FIELDS,
  MAX_UPGRADE_LEVEL,
  STATUS_RESIST_FIELDS,
  averageTries,
  buildItemKey,
  effectiveDropChance,
  getItemEffectText,
  indexItemSources,
  oddsWithin,
  resolveItemVariant,
  triesForOdds,
} from '@idle-party-rpg/shared';
import type { CombatScrollKind, ElementResistField, ElixirBonuses, EquipSlot, ItemDefinition, ItemSource, ItemSourceKind, SkillDefinition, StatusResistField } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';
import type { ContentData } from '../types';

const KILLS_SHOWN = [10, 50, 100];

const STATS = [
  { label: 'Attack', min: 'bonusAttackMin', max: 'bonusAttackMax' },
  { label: 'Blocks damage (DR)', min: 'damageReductionMin', max: 'damageReductionMax' },
  { label: 'Blocks magic (MR)', min: 'magicReductionMin', max: 'magicReductionMax' },
] as const;

const SOURCE_LABELS: Record<ItemSourceKind, string> = {
  monster: 'Monster drop',
  dungeon: 'Dungeon reward',
  shop: 'Shop',
  recipe: 'Recipe',
  quest: 'Quest reward',
  salvage: 'Salvage',
  harvest: 'Harvest',
};

export function formatChance(chance: number): string {
  const percent = chance * 100;
  if (percent <= 0) return '0%';
  if (percent < 0.01) return 'under 0.01%';
  if (percent > 99.9 && percent < 100) return 'over 99.9%';
  return `${Number(percent.toFixed(percent < 1 ? 2 : 1))}%`;
}

function formatTries(tries: number): string {
  return tries < 10 ? String(Number(tries.toFixed(1))) : Math.round(tries).toLocaleString();
}

/** What a stated monster drop chance means in play, or '' when it isn't one. */
export function dropOddsText(authoredChance: number): string {
  if (!(authoredChance > 0 && authoredChance <= 1)) return '';
  const chance = effectiveDropChance(authoredChance);
  if (chance >= 1) return 'Every kill drops it';
  return `${formatChance(chance)} a kill in play, about 1 in ${formatTries(averageTries(chance))}; 90% sure by ${triesForOdds(chance, 0.9).toLocaleString()} kills`;
}

/** What some kills of one monster give on average, and how likely each drop is to show up at all. */
export function dropRunHtml(drops: readonly { name: string; chance: number }[], kills: number): string {
  const real = drops.filter(d => d.chance > 0 && d.chance <= 1).map(d => ({ name: d.name, chance: effectiveDropChance(d.chance) }));
  if (real.length === 0 || !(kills >= 1)) return '';
  const rows = real.map(({ name, chance }) =>
    `<tr><td>${escapeHtml(name)}</td><td>${formatTries(chance * kills)}</td><td>${formatChance(oddsWithin(chance, kills))}</td></tr>`).join('');
  return `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Drop</th><th>On average</th><th>Chance of at least one</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** The stats now in the item form, forgiving about half-typed fields. */
export function readItemPreview(root: ParentNode, saved: ItemDefinition): ItemDefinition {
  const value = (selector: string) => root.querySelector<HTMLInputElement | HTMLSelectElement>(selector)?.value ?? '';
  const number = (selector: string) => Math.max(0, parseInt(value(selector)) || 0);
  const item: ItemDefinition = { ...saved, id: 'preview', name: value('#if-name') || 'This item', rarity: value('#if-rarity') as ItemDefinition['rarity'] };
  item.equipSlot = (value('#if-equipSlot') || undefined) as EquipSlot | undefined;
  item.value = parseInt(value('#if-value')) || 1;
  item.bonusAttackMin = number('#if-atkMin');
  item.bonusAttackMax = number('#if-atkMax');
  item.damageReductionMin = number('#if-drMin');
  item.damageReductionMax = number('#if-drMax');
  item.magicReductionMin = number('#if-mrMin');
  item.magicReductionMax = number('#if-mrMax');
  for (const input of root.querySelectorAll<HTMLInputElement>('.if-resist')) {
    item[input.dataset.field as StatusResistField | ElementResistField] = number(`.if-resist[data-field="${input.dataset.field}"]`);
  }
  const checked = (selector: string) => [...root.querySelectorAll<HTMLInputElement>(selector)].filter(box => box.checked).map(box => box.value);
  item.classRestriction = checked('.if-class-check');
  item.grantedSkillIds = checked('.if-skill-check');
  item.socketable = checked('#if-socketable').length > 0;
  item.enchantment = checked('#if-enchantment').length > 0;
  readUse(root, value('#if-use-kind'), number, item);
  return item;
}

function readUse(root: ParentNode, kind: string, number: (selector: string) => number, item: ItemDefinition): void {
  const { teachesRecipeId } = item;
  delete item.potion;
  delete item.elixir;
  delete item.teachesRecipeId;
  delete item.portal;
  delete item.rune;
  delete item.combatScroll;
  delete item.furnishing;
  if (kind === 'potion') {
    const effect = root.querySelector<HTMLSelectElement>('#if-potion-kind')?.value;
    const belowHpPercent = number('#if-potion-below') || undefined;
    item.potion = effect === 'cure' ? { kind: 'cure' }
      : effect === 'revive' ? { kind: 'revive', hpPercent: number('#if-potion-hp') }
        : { kind: 'heal', amount: number('#if-potion-amount'), belowHpPercent };
  } else if (kind === 'elixir') {
    const bonuses: ElixirBonuses = {};
    for (const input of root.querySelectorAll<HTMLInputElement>('.if-elixir-bonus')) {
      const bonus = parseInt(input.value);
      if (bonus) bonuses[input.dataset.field as keyof ElixirBonuses] = bonus;
    }
    item.elixir = { durationMinutes: number('#if-elixir-minutes'), bonuses };
  } else if (kind === 'recipe') {
    item.teachesRecipeId = root.querySelector<HTMLSelectElement>('#if-teaches')?.value || teachesRecipeId || '?';
  } else if (kind === 'portal') {
    item.portal = true;
  } else if (kind === 'rune') {
    item.rune = true;
  } else if (kind === 'scroll') {
    item.combatScroll = { kind: root.querySelector<HTMLSelectElement>('#if-scroll-kind')?.value as CombatScrollKind };
  } else if (kind === 'furniture') {
    item.furnishing = { width: number('#if-furniture-width'), height: number('#if-furniture-height') };
  }
}

/** What players will read and what each upgrade level makes of it. */
export function itemPreviewHtml(item: ItemDefinition, skills: Record<string, SkillDefinition> = {}): string {
  const levels = item.equipSlot ? Array.from({ length: MAX_UPGRADE_LEVEL + 1 }, (_, i) => i) : [0];
  const copies = levels.map(upgrade => resolveItemVariant(buildItemKey({ baseId: item.id, upgrade, sockets: [], enchantId: null }), () => item) ?? item);

  const rows = STATS.filter(s => item[s.min] || item[s.max]).map(({ label, min, max }) => {
    const cells = copies.map(copy => {
      const [low, high] = [copy[min] ?? 0, copy[max] ?? 0];
      return `<td>${low}–${high}<span class="admin-muted"> avg ${Number(((low + high) / 2).toFixed(1))}</span></td>`;
    }).join('');
    return `<tr><th scope="row">${label}</th>${cells}</tr>`;
  });
  rows.push(`<tr><th scope="row">Value</th>${copies.map(copy => `<td>${copy.value ?? 1}g</td>`).join('')}</tr>`);

  const backwards = STATS.filter(s => (item[s.min] ?? 0) > (item[s.max] ?? 0)).map(s => s.label);
  const resists = [...STATUS_RESIST_FIELDS, ...ELEMENT_RESIST_FIELDS].some(field => (item[field] ?? 0) > 0);
  return `
    <p>Players read: <strong>${escapeHtml(getItemEffectText(item, skills))}</strong></p>
    ${backwards.length > 0 ? `<div class="admin-warn-box">The least is higher than the most: ${escapeHtml(backwards.join(', '))}.</div>` : ''}
    <div class="admin-table-wrap"><table class="admin-table item-preview-table">
      <thead><tr><th></th>${levels.map(level => `<th scope="col">${level === 0 ? 'As made' : `+${level}`}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table></div>
    ${item.rarity === 'heirloom' ? '<p class="admin-form-hint">An heirloom multiplies these by the wearer\'s level.</p>' : ''}
    ${resists && item.equipSlot ? '<p class="admin-form-hint">Upgrades don\'t raise resistances.</p>' : ''}`;
}

function sourceDetail(source: ItemSource): string {
  const { kind, chance = 1, minQty = 1, maxQty = minQty, price, floor, toFloor } = source;
  const amount = maxQty > minQty ? `${minQty}–${maxQty}` : String(minQty);
  switch (kind) {
    case 'monster':
      return dropOddsText(chance) || 'Never drops: its chance is 0';
    case 'dungeon':
      return `${floor === undefined ? 'First clear' : toFloor === undefined ? `Floor ${floor}` : `Floors ${floor}–${toFloor}`}: ${formatChance(chance)}, ${amount} each time`;
    case 'shop':
      return `${price ?? 0}g each`;
    case 'salvage':
      return `${formatChance(chance)}, ${amount} each`;
    case 'harvest':
      return `${formatChance(chance)}, ${amount} each time`;
    default:
      return `Gives ${amount}`;
  }
}

/** Everything in the open version that gives an item, with the real odds of a drop. */
export function itemSourcesHtml(itemId: string, content: ContentData): string {
  const values = <T>(record: Record<string, T> | undefined) => Object.values(record ?? {});
  const sources = indexItemSources({
    monsters: values(content.monsters),
    dungeons: values(content.dungeons),
    shops: values(content.shops),
    recipes: values(content.recipes),
    quests: values(content.quests),
    items: values(content.items),
    tileTypes: values(content.tileTypes),
    rooms: content.world?.tiles ?? [],
  }).get(itemId) ?? [];
  if (sources.length === 0) return '<p class="admin-muted">Nothing gives this item yet.</p>';

  const rows = sources.map(s => `<tr><td>${SOURCE_LABELS[s.kind]}</td><td>${escapeHtml(s.name)}</td><td>${escapeHtml(sourceDetail(s))}</td></tr>`).join('');
  const drops = sources.filter(s => s.kind === 'monster' && effectiveDropChance(s.chance ?? 0) > 0);
  const oddsRows = drops.map(s => {
    const chance = effectiveDropChance(s.chance ?? 0);
    return `<tr><td>${escapeHtml(s.name)}</td>${KILLS_SHOWN.map(kills => `<td>${formatChance(oddsWithin(chance, kills))}</td>`).join('')}</tr>`;
  }).join('');
  return `
    <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>From</th><th>Name</th><th>How often</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${drops.length > 0 ? `
      <h4>Chance to have seen one after</h4>
      <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Killing</th>${KILLS_SHOWN.map(kills => `<th>${kills} kills</th>`).join('')}</tr></thead><tbody>${oddsRows}</tbody></table></div>
      <p class="admin-form-hint">These use the chance in play, which is higher than the chance set on the monster because fights are slower than they were authored for. Each drop goes to one member of the party at random, and a hired henchman's share is lost.</p>` : ''}`;
}
