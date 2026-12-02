import type { DungeonRunInfo } from '@idle-party-rpg/shared';
import { escapeHtml } from './CombatFormat';

/** How long after the client first sees a run start the Battle screen still opens with its title card. */
export const DUNGEON_INTRO_WINDOW_MS = 15_000;

export type FloorPipState = 'cleared' | 'current' | 'ahead';

export interface FloorPip {
  floor: number;
  state: FloorPipState;
  boss: boolean;
}

export interface DungeonStageCard {
  kind: 'enter' | 'floor' | 'boss';
  eyebrow: string;
  title: string;
  sub: string;
}

/** Boss flags come from the dungeon catalog when the client has it; the current floor's from the run itself. */
export function floorPips(run: DungeonRunInfo, floors?: readonly { isBoss?: boolean }[]): FloorPip[] {
  const pips: FloorPip[] = [];
  for (let floor = 1; floor <= run.totalFloors; floor++) {
    const state: FloorPipState = floor < run.floor ? 'cleared' : floor === run.floor ? 'current' : 'ahead';
    const boss = floor === run.floor ? run.isBossFloor : !!floors?.[floor - 1]?.isBoss;
    pips.push({ floor, state, boss });
  }
  return pips;
}

export function floorLabel(run: Pick<DungeonRunInfo, 'floor' | 'totalFloors' | 'isBossFloor'>): string {
  const base = `Floor ${run.floor} of ${run.totalFloors}`;
  return run.isBossFloor ? `${base} · Boss` : base;
}

/** The progress line under the Battle header while the party is in a dungeon. */
export function dungeonTrackHtml(run: DungeonRunInfo, floors?: readonly { isBoss?: boolean }[]): string {
  const pips = floorPips(run, floors).map(pip =>
    `<span class="dungeon-track-pip" data-state="${pip.state}"${pip.boss ? ' data-boss="1"' : ''}>${pip.boss ? '♛' : ''}</span>`,
  ).join('');
  const spoken = `${run.name}: ${floorLabel(run)}`;
  return `<div class="dungeon-track" role="img" aria-label="${escapeHtml(spoken)}">`
    + `<span class="dungeon-track-label">🗝️ ${escapeHtml(floorLabel(run))}</span>`
    + `<span class="dungeon-track-pips" aria-hidden="true">${pips}</span></div>`;
}

/** The title card a new run or a new floor gets on the stage; null when nothing changed worth one. */
export function dungeonStageCard(
  previous: DungeonRunInfo | null,
  next: DungeonRunInfo | null,
  entering: boolean,
  bossFloor?: number,
): DungeonStageCard | null {
  if (!next) return null;
  if (entering && next.floor === 1) {
    const floors = next.totalFloors === 1 ? '1 floor' : `${next.totalFloors} floors`;
    const boss = bossFloor && next.totalFloors > 1 ? ` · boss on floor ${bossFloor}` : '';
    return { kind: 'enter', eyebrow: 'Entering', title: next.name, sub: `${floors}${boss}` };
  }
  if (!previous || previous.dungeonId !== next.dungeonId || next.floor <= previous.floor) return null;
  const title = `Floor ${next.floor} of ${next.totalFloors}`;
  if (next.isBossFloor) return { kind: 'boss', eyebrow: 'Boss floor', title, sub: next.name };
  return { kind: 'floor', eyebrow: next.name, title, sub: next.floor === next.totalFloors ? 'The last floor' : 'Deeper in' };
}

export function dungeonStageCardHtml(card: DungeonStageCard): string {
  return `<div class="combat-dungeon-card" data-kind="${card.kind}" aria-hidden="true">`
    + `<span class="combat-dungeon-card-eyebrow">${escapeHtml(card.eyebrow)}</span>`
    + `<span class="combat-dungeon-card-title">${escapeHtml(card.title)}</span>`
    + `<span class="combat-dungeon-card-sub">${escapeHtml(card.sub)}</span></div>`;
}
