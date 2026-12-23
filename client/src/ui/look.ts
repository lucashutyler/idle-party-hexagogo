import { COSMETIC_KIND_INFO, lookOf } from '@idle-party-rpg/shared';
import type { ClientSocialState, CosmeticDefinition, OwnCosmetics, PlayerListEntry, PlayerLook, WornNames } from '@idle-party-rpg/shared';
import { artworkUrl, renderTrackedImg } from './assets';
import { escapeHtml } from './ItemIcon';

const looksByRoster = new WeakMap<readonly PlayerListEntry[], Map<string, PlayerLook>>();

/** What any listed player wears, online or not. */
export function rosterLookOf(social: Pick<ClientSocialState, 'allPlayers'> | null | undefined, username: string): PlayerLook | undefined {
  const players = social?.allPlayers;
  if (!players) return undefined;
  let looks = looksByRoster.get(players);
  if (!looks) {
    looks = new Map(players.flatMap(p => (p.look ? [[p.username, p.look] as const] : [])));
    looksByRoster.set(players, looks);
  }
  return looks.get(username);
}

export function ownLook(cosmetics: OwnCosmetics | undefined): PlayerLook | undefined {
  return cosmetics && lookOf(cosmetics.worn, id => cosmetics.owned.find(cosmetic => cosmetic.id === id));
}

const COLOR = /^#[0-9a-f]{6}$/i;

function dyeColors(look: Pick<PlayerLook, 'dye'> | undefined): [string, string] | null {
  const [first, second = first] = look?.dye ?? [];
  return first && COLOR.test(first) && COLOR.test(second) ? [first, second] : null;
}

/** Attributes that dye a portrait's border and backdrop, or nothing. */
export function dyeAttrs(look: Pick<PlayerLook, 'dye'> | undefined): string {
  const colors = dyeColors(look);
  return colors ? ` data-dye style="--dye-a:${colors[0]};--dye-b:${colors[1]}"` : '';
}

export function paintDye(portrait: HTMLElement, look: PlayerLook | undefined): void {
  const colors = dyeColors(look);
  portrait.toggleAttribute('data-dye', colors !== null);
  for (const [i, name] of ['--dye-a', '--dye-b'].entries()) {
    if (colors) portrait.style.setProperty(name, colors[i]);
    else portrait.style.removeProperty(name);
  }
}

/** Its picture over its emoji, so a missing picture still shows something. */
function iconHtml({ id, emoji }: { id: string; emoji: string }): string {
  return `<span class="cosmetic-emoji">${escapeHtml(emoji)}</span>${renderTrackedImg(artworkUrl('cosmetic', id), { className: 'cosmetic-img', lazy: true })}`;
}

/** For the corner of a portrait, which holds it. */
export function companionHtml(look: PlayerLook | undefined): string {
  return look?.companion ? `<span class="look-companion" aria-hidden="true">${iconHtml(look.companion)}</span>` : '';
}

export function lookBadgeHtml(look: PlayerLook | undefined): string {
  if (!look?.badge) return '';
  const name = escapeHtml(look.badge.name);
  return `<span class="look-badge" role="img" aria-label="${name}" title="${name}">${iconHtml(look.badge)}</span>`;
}

/** In words, what the portrait only shows as a colour and a picture. */
export function wornNamesHtml(names: WornNames | undefined): string {
  const parts = (['dye', 'companion'] as const).flatMap(kind => (names?.[kind] ? [`${COSMETIC_KIND_INFO[kind].label}: ${escapeHtml(names[kind])}`] : []));
  return parts.length > 0 ? `<div class="look-worn">${parts.join(' · ')}</div>` : '';
}

export function lookTitleHtml(look: PlayerLook | undefined): string {
  return look?.title ? `<span class="look-title">${escapeHtml(look.title)}</span>` : '';
}

/** What one cosmetic looks like, in a box of its own. Titles are words and have none. */
export function cosmeticSwatchHtml(cosmetic: CosmeticDefinition): string {
  if (cosmetic.kind === 'dye') return `<span class="cosmetic-swatch"${dyeAttrs({ dye: cosmetic.colors })} aria-hidden="true"></span>`;
  return cosmetic.emoji ? `<span class="cosmetic-swatch" aria-hidden="true">${iconHtml({ id: cosmetic.id, emoji: cosmetic.emoji })}</span>` : '';
}

export function cosmeticKindLabel({ kind }: CosmeticDefinition): string {
  return COSMETIC_KIND_INFO[kind].label;
}
