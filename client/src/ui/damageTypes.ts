import { ELEMENTS, ELEMENT_RESIST_FIELDS, ELEMENT_RESIST_LABELS, MAX_ELEMENT_RESIST_PERCENT, isDamageType, isElement } from '@idle-party-rpg/shared';
import type { DamageType, Element, ElementResistField, MonsterTraits } from '@idle-party-rpg/shared';

export const ELEMENT_ICONS: Record<Element, string> = { fire: '🔥', cold: '❄️', nature: '🌿', dark: '🌑' };

const TRAIT_LABELS: [keyof MonsterTraits, string][] = [
  ['deals', 'Attacks with'],
  ['weakTo', 'Weak to'],
  ['resists', 'Resists'],
  ['unaffectedBy', 'Takes normal damage from'],
];

/** The type in words, with its icon if it is an element. */
export function damageTypeHtml(type: DamageType): string {
  const icon = isElement(type) ? `<span aria-hidden="true">${ELEMENT_ICONS[type]}</span> ` : '';
  return `<span class="dmg-${type}">${icon}${type}</span>`;
}

/** The log's own wording only ("12 fire damage", "9 cold + 3 holy damage"), so a monster called Dark Elf keeps its name. */
const LOGGED_ELEMENT_RE = new RegExp(`(\\d )(${ELEMENTS.join('|')})(?= damage\\b| \\+ \\d)`, 'g');

export function markLoggedElements(html: string): string {
  return html.replace(LOGGED_ELEMENT_RE, (_, amount: string, element: Element) => amount + damageTypeHtml(element));
}

/** One line per kind of trait: "Weak to 🔥 fire". */
export function monsterTraitsHtml(traits: MonsterTraits | undefined): string {
  const rows = TRAIT_LABELS.flatMap(([key, label]) => {
    const types = (traits?.[key] ?? []).filter(isDamageType);
    return types.length > 0 ? [`<div class="monster-trait"><span class="monster-trait-label">${label}</span> ${types.map(damageTypeHtml).join(' ')}</div>`] : [];
  });
  return rows.length > 0 ? `<div class="monster-traits">${rows.join('')}</div>` : '';
}

/** For one line of a list: "Weak to fire, holy". */
export function weaknessText(traits: MonsterTraits | undefined): string {
  const types = (traits?.weakTo ?? []).filter(isDamageType);
  return types.length > 0 ? `Weak to ${types.join(', ')}` : '';
}

export const ELEMENT_RESIST_TOOLTIPS = Object.fromEntries(ELEMENT_RESIST_FIELDS.map((field, i) => [field, {
  full: ELEMENT_RESIST_LABELS[field],
  desc: `Takes this much off ${ELEMENTS[i]} damage, on top of magic resistance. Never above ${MAX_ELEMENT_RESIST_PERCENT}%.`,
}])) as Record<ElementResistField, { full: string; desc: string }>;
