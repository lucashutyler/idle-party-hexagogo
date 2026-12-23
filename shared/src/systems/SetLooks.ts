import { DEFAULT_THEME_COLORS, hexContrast } from './ThemeTokens.js';
import { isHexColor, textProblems } from './CosmeticTypes.js';
import { hasKey, isFields, unknownFields } from './FieldChecks.js';
import { NO_SET_BONUS, getSetBonusText, wornSets } from './SetTypes.js';
import type { SetBreakpoint, SetDefinition } from './SetTypes.js';
import type { SkillDefinition } from './SkillTypes.js';

export interface SetEffectInfo {
  label: string;
  /** For whoever picks one. */
  description: string;
  /** It has moving parts, which play at the start of a fight and then leave the glow. */
  moves: boolean;
}

/** Every effect the client can draw. See docs/architecture/content.md → Set looks. */
export const SET_EFFECT_INFO = {
  outline: { label: 'Outline', moves: false, description: 'A thin ring around the portrait, turning from color to color2. On a dyed portrait it is a soft glow instead, because the border belongs to the dye.' },
  glow: { label: 'Glow', moves: false, description: 'A strong glow behind the portrait that swells a few times when a fight starts.' },
  embers: { label: 'Embers', moves: true, description: 'Small sparks of fire that float up.' },
  frost: { label: 'Frost', moves: true, description: 'Ice crystals that twinkle around the edge.' },
  motes: { label: 'Motes', moves: true, description: 'Points of light that circle the portrait.' },
  leaves: { label: 'Leaves', moves: true, description: 'Leaves that drift down.' },
  sparks: { label: 'Sparks', moves: true, description: 'Short streaks that shoot outwards.' },
  shadow: { label: 'Shadow', moves: true, description: 'Smoke that curls around the edge. Pick a colour lighter than black, or nobody sees it.' },
} as const satisfies Record<string, SetEffectInfo>;

export type SetEffect = keyof typeof SET_EFFECT_INFO;

export const SET_EFFECTS = Object.keys(SET_EFFECT_INFO) as [SetEffect, ...SetEffect[]];

/** An effect behind the portrait of whoever wears enough of the set. It changes how a fighter looks and nothing else. */
export interface SetLook {
  effect: SetEffect;
  /** `#rrggbb`, as `color2` is. */
  color: string;
  /** For a second colour in the ring and among the moving parts; `color` when absent. */
  color2?: string;
  /** What players read in the set's tiers. The effect's own label when absent. */
  name?: string;
}

export const MAX_SET_LOOK_NAME = 30;

/** Below this against the default panel colour, an effect hardly shows. */
export const MIN_SET_LOOK_CONTRAST = 2;

/** What is wrong with a look on its own, whatever it is handed. Empty when it can be saved. */
export function setLookProblems(look: unknown): string[] {
  if (!isFields(look)) return ['look must be an object.'];
  const { effect, color, color2, name } = look;
  return [
    ...unknownFields(look, ['effect', 'color', 'color2', 'name'], 'look'),
    ...(hasKey(SET_EFFECT_INFO, effect) ? [] : [`look.effect must be one of ${SET_EFFECTS.join(', ')}.`]),
    ...(isHexColor(color) ? [] : ['look.color must be a colour like #aabbcc.']),
    ...(color2 === undefined || isHexColor(color2) ? [] : ['look.color2 must be a colour like #aabbcc, or left out.']),
    ...(name === undefined ? [] : textProblems(name, 'look.name', MAX_SET_LOOK_NAME)),
  ];
}

export function isSetLook(look: unknown): look is SetLook {
  return setLookProblems(look).length === 0;
}

/** The problems of every look on a set, each naming its tier. Pass the set as it was sent: `migrateLegacySet` drops a look that is on no tier. */
export function setLooksProblems(set: Pick<SetDefinition, 'id'> & { breakpoints?: SetBreakpoint[]; look?: unknown }): string[] {
  const tiers = Array.isArray(set.breakpoints) ? set.breakpoints : [];
  return [
    ...(set.look == null ? [] : [`Set '${set.id}' look belongs on a tier: put it in one of the breakpoints.`]),
    ...tiers.flatMap(({ piecesRequired, look }) => (look == null ? [] : setLookProblems(look).map(problem => `Set '${set.id}' tier for ${piecesRequired} worn: ${problem}`))),
  ];
}

/** Whether either colour of a look is too dark to show on the default panel colour. */
export function isFaintSetLook({ color, color2 = color }: SetLook): boolean {
  return [color, color2].some(shown => hexContrast(shown, DEFAULT_THEME_COLORS.panel) < MIN_SET_LOOK_CONTRAST);
}

/** The look this set gives with this many pieces worn: a tier without one leaves the look of the tier under it. */
export function setLookAt({ breakpoints }: Pick<SetDefinition, 'breakpoints'>, pieces: number): SetLook | undefined {
  let best: SetBreakpoint | undefined;
  for (const tier of breakpoints ?? []) {
    if (tier.piecesRequired <= pieces && isSetLook(tier.look) && (!best || tier.piecesRequired > best.piecesRequired)) best = tier;
  }
  return best?.look;
}

/** The one look this gear gives: that of the tier with the most pieces, then of the lower set id. A tier without one leaves the look of the tier under it. */
export function activeSetLook(
  equipment: Record<string, string | null>,
  sets: Record<string, SetDefinition>,
  className?: string | null,
): SetLook | null {
  let best: { setId: string; pieces: number; look: SetLook } | null = null;
  for (const { set, count } of wornSets(equipment, sets, className)) {
    for (const { piecesRequired: pieces, look } of set.breakpoints ?? []) {
      if (pieces > count || !isSetLook(look)) continue;
      if (!best || pieces > best.pieces || (pieces === best.pieces && set.id < best.setId)) best = { setId: set.id, pieces, look };
    }
  }
  return best?.look ?? null;
}

export function setLookName({ effect, name }: SetLook): string {
  return name ?? SET_EFFECT_INFO[effect].label;
}

/** What a tier gives, in words: its bonuses and its look. */
export function getSetTierText({ bonuses, look }: Pick<SetBreakpoint, 'bonuses' | 'look'>, skills?: Record<string, SkillDefinition>): string {
  const bonusText = getSetBonusText(bonuses, skills);
  if (!isSetLook(look)) return bonusText;
  const lookText = `Look: ${setLookName(look)}`;
  return bonusText === NO_SET_BONUS ? lookText : `${bonusText}, ${lookText}`;
}
