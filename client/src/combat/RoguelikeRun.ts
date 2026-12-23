import type { DungeonDefinition, DungeonRunInfo, RoguelikeRunInfo } from '@idle-party-rpg/shared';
import { describeBoon, describeRoomEffect } from '@idle-party-rpg/shared';
import { floorLabel } from './DungeonRun';
import { escapeHtml, formatAmount } from './CombatFormat';

type Pot = RoguelikeRunInfo['pot'];
type BoonCatalog = Pick<DungeonDefinition, 'roguelike'> | undefined;

export interface BoonText {
  icon: string;
  name: string;
  /** "Your party: +10% damage". Empty when content no longer has the boon. */
  effect: string;
  description?: string;
}

const GONE_BOON: BoonText = { icon: '✨', name: 'Unknown boon', effect: '' };

export function countText(count: number, noun: string): string {
  return `${count.toLocaleString('en-US')} ${noun}${count === 1 ? '' : 's'}`;
}

/** "1,240 gold and 6 items". */
export function potText({ gold, itemCount }: Pot): string {
  const parts = [...(gold > 0 ? [`${gold.toLocaleString('en-US')} gold`] : []), ...(itemCount > 0 ? [countText(itemCount, 'item')] : [])];
  return parts.join(' and ') || 'nothing yet';
}

export function isEmptyPot({ gold, itemCount }: Pot): boolean {
  return gold <= 0 && itemCount <= 0;
}

export function boonText(id: string, dungeon: BoonCatalog): BoonText {
  const boon = dungeon?.roguelike?.boons.find(b => b.id === id);
  if (!boon) return GONE_BOON;
  const description = boon.description?.trim();
  return { icon: boon.icon, name: boon.name, effect: describeBoon(boon), ...(description ? { description } : {}) };
}

export function boonCount({ boons }: Pick<RoguelikeRunInfo, 'boons'>): number {
  return boons.reduce((sum, { count }) => sum + count, 0);
}

/** The boon that `after` has more of than `before`. */
export function boonTaken(before: RoguelikeRunInfo, after: RoguelikeRunInfo): string | undefined {
  return after.boons.find(({ id, count }) => count > (before.boons.find(b => b.id === id)?.count ?? 0))?.id;
}

export function twistText({ effects }: NonNullable<RoguelikeRunInfo['twist']>): string {
  return effects.map(describeRoomEffect).join('. ');
}

/** What leaving costs, or null when this run has no pot. */
export function leavePotWarning(run: RoguelikeRunInfo | undefined, partySize: number): string | null {
  if (!run) return null;
  const tail = 'You keep your XP. Leave anyway?';
  if (partySize > 1) return `This ends the run, and everyone in your party loses their pot. Yours holds ${potText(run.pot)}. ${tail}`;
  return isEmptyPot(run.pot) ? null : `This ends the run, and you lose your pot: ${potText(run.pot)}. ${tail}`;
}

/** The same button for the header of a short screen, which has no room for the line. */
export function runButtonHtml({ name, floor, totalFloors, isBossFloor, roguelike: { offer, pot } }: DungeonRunInfo & { roguelike: RoguelikeRunInfo }): string {
  if (offer) return `✨ ${offer.mine === undefined ? 'Choose a boon' : 'Boon chosen'} <span class="run-offer-time" aria-hidden="true"></span>`;
  return `<span aria-hidden="true">${isBossFloor ? 'BOSS ' : 'F'}${floor}/${totalFloors} · 💰 ${formatAmount(pot.gold)}</span>`
    + `<span class="visually-hidden">${escapeHtml(`${name}: ${floorLabel({ floor, totalFloors, isBossFloor })}. Your pot: ${potText(pot)}. Show this run`)}</span>`;
}

/** The line under the Battle header in a roguelike run: a button for the run, or for the choice while one is open. */
export function runTrackHtml(run: DungeonRunInfo & { roguelike: RoguelikeRunInfo }): string {
  const { offer, pot } = run.roguelike;
  const boons = boonCount(run.roguelike);
  const part = (icon: string, value: string) => `<span class="run-track-part" aria-hidden="true">${icon} ${value}</span>`;
  const spoken = `${run.name}. Your pot: ${potText(pot)}. ${countText(boons, 'boon')}.`;
  if (offer) {
    return `<button type="button" class="dungeon-track run-track" data-offer="${offer.mine === undefined ? 'open' : 'voted'}" aria-haspopup="dialog">`
      + `<span class="dungeon-track-label">✨ ${offer.mine === undefined ? 'Choose a boon' : 'Boon chosen'}</span>`
      + '<span class="run-offer-time" aria-hidden="true"></span></button>';
  }
  return '<button type="button" class="dungeon-track run-track" aria-haspopup="dialog">'
    + `<span class="dungeon-track-label"><span aria-hidden="true">🗝️ </span>${escapeHtml(floorLabel(run))}</span>`
    + `<span class="run-track-bar" aria-hidden="true"><span style="width:${Math.round((run.floor - 1) / run.totalFloors * 100)}%"></span></span>`
    + part('💰', formatAmount(pot.gold)) + part('🎒', String(pot.itemCount)) + part('✨', String(boons))
    + `<span class="visually-hidden">${escapeHtml(spoken)} Show this run</span></button>`;
}
