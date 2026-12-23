import { SET_EFFECT_INFO, isSetLook, setLookName } from '@idle-party-rpg/shared';
import type { SetLook } from '@idle-party-rpg/shared';
import { escapeHtml } from './ItemIcon';

const MOVING_PARTS = 6;

/** The effect as a layer that goes first inside a portrait, or nothing. Its parts move for a few seconds and stop. */
export function setLookHtml(look: SetLook | null | undefined, moves = false): string {
  if (!isSetLook(look)) return '';
  const { effect, color, color2 = color } = look;
  const parts = moves && SET_EFFECT_INFO[effect].moves ? '<i></i>'.repeat(MOVING_PARTS) : '';
  return `<span class="set-look" data-effect="${effect}"${moves ? ' data-moves' : ''} style="--look-a:${color};--look-b:${color2}" aria-hidden="true">${parts}</span>`;
}

/** In words, what the portrait only shows as an effect. */
export function setLookWordsHtml(look: SetLook | null | undefined): string {
  return isSetLook(look) ? `<div class="look-worn">Set look: ${escapeHtml(setLookName(look))}</div>` : '';
}
