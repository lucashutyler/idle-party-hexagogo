import { isValidAssetId } from '../assets/AssetKinds.js';
import { MAX_EMOJI_LENGTH, hasKey, isFields, isOneEmoji, isTextUpTo, unknownFields } from './FieldChecks.js';
import { themeTextIssue } from './ThemeTypes.js';

export const COSMETIC_KINDS = ['dye', 'companion', 'title', 'badge'] as const;
export type CosmeticKind = typeof COSMETIC_KINDS[number];

/** Something a player wears that changes how they look and nothing else. See docs/architecture/content.md → Cosmetics. */
export interface CosmeticDefinition {
  id: string;
  kind: CosmeticKind;
  /** For a title, the words shown after the player's name. */
  name: string;
  description?: string;
  /** Dyes only: one or two `#rrggbb`, for the border and backdrop of the portrait. */
  colors?: string[];
  /** Companions and badges: one emoji, shown where there is no picture. */
  emoji?: string;
}

/** What a player owns and wears, by id. Ids that content no longer has stay, and are not shown. */
export interface PlayerCosmetics extends Partial<Record<CosmeticKind, string>> {
  owned: string[];
}

/** What a player wears, as others see it. */
export interface PlayerLook {
  dye?: string[];
  companion?: { id: string; emoji: string };
  title?: string;
  badge?: { id: string; emoji: string; name: string };
}

/** The names of what only shows on the portrait, for a profile. */
export type WornNames = Partial<Record<'dye' | 'companion', string>>;

/** The player's own cosmetics in `state`. */
export interface OwnCosmetics {
  owned: CosmeticDefinition[];
  worn: Partial<Record<CosmeticKind, string>>;
  /** Not owned yet, and sold in a shop the player has found. */
  sold?: { cosmetic: CosmeticDefinition; shop: string }[];
  /** Kinds with others the player hasn't found, without saying what or how many. */
  unfound?: CosmeticKind[];
}

/** `null` takes a kind off; a kind that is left out stays as it is. */
export interface ClientSetCosmeticsMessage extends Partial<Record<CosmeticKind, string | null>> {
  type: 'set_cosmetics';
}

export interface ClientBuyCosmeticMessage {
  type: 'buy_cosmetic';
  cosmeticId: string;
  /** The price the player was shown. A purchase that would now cost more is refused. */
  seenPrice: number;
}

export interface CosmeticKindInfo {
  label: string;
  plural: string;
  /** For whoever makes one. */
  description: string;
  /** Shops may sell only these; the rest are earned. */
  sold: boolean;
  /** The field it needs besides a name. */
  needs?: 'colors' | 'emoji';
}

export const COSMETIC_KIND_INFO: Readonly<Record<CosmeticKind, CosmeticKindInfo>> = {
  dye: { label: 'Dye', plural: 'Dyes', sold: true, needs: 'colors', description: 'Colours the border and backdrop of the player\'s portrait.' },
  companion: { label: 'Companion', plural: 'Companions', sold: true, needs: 'emoji', description: 'A small animal on the corner of the player\'s portrait. It never fights.' },
  title: { label: 'Title', plural: 'Titles', sold: false, description: 'Words shown after the player\'s name.' },
  badge: { label: 'Badge', plural: 'Badges', sold: false, needs: 'emoji', description: 'A small mark beside the player\'s name.' },
};

export const MAX_COSMETICS = 500;
export const MAX_COSMETIC_ID = 60;
export const MAX_COSMETIC_NAME = 30;
export const MAX_COSMETIC_DESCRIPTION = 200;
export const MAX_DYE_COLORS = 2;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

export function textProblems(value: unknown, label: string, max: number): string[] {
  const fine = isTextUpTo(value, max) && themeTextIssue(value, max) === null;
  return fine ? [] : [`${label} must be 1 to ${max} visible characters on one line, without HTML.`];
}

export function idProblems(id: unknown): string[] {
  const fine = isTextUpTo(id, MAX_COSMETIC_ID) && isValidAssetId(id) && !(id in Object.prototype);
  return fine ? [] : [`id must be 1 to ${MAX_COSMETIC_ID} letters, digits, spaces, '_', '-' and '.', start with a letter or digit, and not be a reserved word.`];
}

function areColors(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= MAX_DYE_COLORS
    && value.every(isHexColor);
}

function neededFieldProblems(kind: CosmeticKind, cosmetic: Record<string, unknown>): string[] {
  const { needs } = COSMETIC_KIND_INFO[kind];
  const wrong = needs === 'colors' && !areColors(cosmetic.colors)
    ? [`colors must be a list of 1 to ${MAX_DYE_COLORS} colours, each like #aabbcc.`]
    : needs === 'emoji' && !isOneEmoji(cosmetic.emoji) ? [`emoji must be one emoji, at most ${MAX_EMOJI_LENGTH} characters.`] : [];
  const unused = (['colors', 'emoji'] as const).filter(field => field !== needs && cosmetic[field] !== undefined);
  return [...wrong, ...unused.map(field => `${field} does nothing on a ${kind}: leave it out.`)];
}

/** What is wrong with a cosmetic on its own, whatever it is handed. Empty when it can be saved. */
export function cosmeticProblems(cosmetic: unknown): string[] {
  if (!isFields(cosmetic)) return ['must be an object.'];
  const { kind } = cosmetic;
  return [
    ...unknownFields(cosmetic, ['id', 'kind', 'name', 'description', 'colors', 'emoji'], 'the cosmetic'),
    ...idProblems(cosmetic.id),
    ...textProblems(cosmetic.name, 'name', MAX_COSMETIC_NAME),
    ...(cosmetic.description === undefined ? [] : textProblems(cosmetic.description, 'description', MAX_COSMETIC_DESCRIPTION)),
    ...(isCosmeticKind(kind) ? neededFieldProblems(kind, cosmetic) : [`kind must be one of ${COSMETIC_KINDS.join(', ')}.`]),
  ];
}

/** Why one more cosmetic doesn't fit, or null. */
export function cosmeticCountProblem(count: number): string | null {
  return count > MAX_COSMETICS ? `There can be at most ${MAX_COSMETICS} cosmetics; this would make ${count}.` : null;
}

export function isCosmeticKind(value: unknown): value is CosmeticKind {
  return hasKey(COSMETIC_KIND_INFO, value);
}

/** Whether a shop may sell it. */
export function isSoldCosmetic(cosmetic: CosmeticDefinition): boolean {
  return isCosmeticKind(cosmetic.kind) && COSMETIC_KIND_INFO[cosmetic.kind].sold;
}

function wornOf(worn: Partial<Record<CosmeticKind, string>>, kind: CosmeticKind, cosmeticOf: (id: string) => CosmeticDefinition | undefined): CosmeticDefinition | undefined {
  const id = worn[kind];
  const cosmetic = id === undefined ? undefined : cosmeticOf(id);
  return cosmetic?.kind === kind ? cosmetic : undefined;
}

export function wornNames(worn: Partial<Record<CosmeticKind, string>>, cosmeticOf: (id: string) => CosmeticDefinition | undefined): WornNames | undefined {
  const dye = wornOf(worn, 'dye', cosmeticOf)?.name;
  const companion = wornOf(worn, 'companion', cosmeticOf)?.name;
  return dye || companion ? { ...(dye && { dye }), ...(companion && { companion }) } : undefined;
}

/** What others see of these cosmetics, or undefined when nothing worn can be shown. */
export function lookOf(worn: Partial<Record<CosmeticKind, string>>, cosmeticOf: (id: string) => CosmeticDefinition | undefined): PlayerLook | undefined {
  const [dye, companion, title, badge] = COSMETIC_KINDS.map(kind => wornOf(worn, kind, cosmeticOf));
  const look: PlayerLook = {
    ...(areColors(dye?.colors) && { dye: dye.colors }),
    ...(companion?.emoji && { companion: { id: companion.id, emoji: companion.emoji } }),
    ...(title && { title: title.name }),
    ...(badge?.emoji && { badge: { id: badge.id, emoji: badge.emoji, name: badge.name } }),
  };
  return Object.keys(look).length > 0 ? look : undefined;
}
