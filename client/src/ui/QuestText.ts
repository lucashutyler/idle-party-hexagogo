import type {
  ClearObjective,
  FactionOf,
  HuntObjective,
  LevelLimit,
  QuestDefinition,
  QuestObjective,
  QuestReward,
  QuestScope,
  QuestScreen,
  QuestStatus,
  ServerStateMessage,
} from '@idle-party-rpg/shared';
import { getObjectiveTarget } from '@idle-party-rpg/shared';
import { escapeHtml } from './ItemIcon';
import { codexLinkHtml } from './codexLinks';
import { questStandingTexts } from './factions';
import { huntTargetText, levelLimitText, openScreenText, partyRuleText, questStepView, xpRewardLost } from './QuestLogModel';

export type QuestResolutions = ServerStateMessage['questResolutions'];

/** HTML-safe objective line with capped progress, e.g. "Kill Goblin (2/5)". */
export function objectiveText(obj: QuestObjective, progress: number, resolutions: QuestResolutions): string {
  const target = getObjectiveTarget(obj);
  const cap = Math.min(progress, target);
  if (obj.kind === 'kill') {
    return `Kill ${escapeHtml(resolutions?.monsters[obj.monsterId] ?? 'unknown monster')} (${cap}/${target})${escapeHtml(partyRuleText(obj.party))}`;
  }
  if (obj.kind === 'hunt' || obj.kind === 'clear') return countedText(obj, cap, target, resolutions);
  if (obj.kind === 'collect') {
    return `Collect ${escapeHtml(resolutions?.items[obj.itemId] ?? 'unknown item')} (${cap}/${target})`;
  }
  if (obj.kind === 'open') return openText(obj.screen, cap);
  const place = escapeHtml(roomText(obj.tileId, resolutions));
  return cap >= 1 ? `Visit ${place} — done` : `Visit ${place}`;
}

/** `objectiveText` with its target as a Codex link: monsters and items always, a room once it is found. */
export function objectiveHtml(obj: QuestObjective, progress: number, resolutions: QuestResolutions, found: ReadonlySet<string>): string {
  const target = getObjectiveTarget(obj);
  const cap = Math.min(progress, target);
  if (obj.kind === 'kill') {
    const name = resolutions?.monsters[obj.monsterId];
    return `Kill ${name ? codexLinkHtml({ kind: 'monster', id: obj.monsterId }, name) : 'unknown monster'} (${cap}/${target})${escapeHtml(partyRuleText(obj.party))}`;
  }
  if (obj.kind === 'hunt' || obj.kind === 'clear') return countedText(obj, cap, target, resolutions);
  if (obj.kind === 'collect') {
    const name = resolutions?.items[obj.itemId];
    return `Collect ${name ? codexLinkHtml({ kind: 'item', id: obj.itemId }, name) : 'unknown item'} (${cap}/${target})`;
  }
  if (obj.kind === 'open') return openText(obj.screen, cap);
  const label = roomText(obj.tileId, resolutions);
  const place = found.has(obj.tileId) ? codexLinkHtml({ kind: 'room', id: obj.tileId }, label) : escapeHtml(label);
  return cap >= 1 ? `Visit ${place} — done` : `Visit ${place}`;
}

/** HTML-safe comma-separated reward list, or "none". */
export function rewardsText(rewards: readonly QuestReward[], resolutions: QuestResolutions, factionOf: FactionOf): string {
  const standings = questStandingTexts(rewards.filter(r => r.kind === 'reputation'), factionOf, id => resolutions?.factions?.[id] ?? 'an unknown faction');
  return [...rewards.flatMap(r => (r.kind === 'reputation' ? [] : [rewardText(r, resolutions)])), ...standings.map(escapeHtml)].join(', ') || 'none';
}

/** A card's "Rewards:" line; while XP is paused it says an XP reward would be lost. */
export function rewardsLineHtml(
  quest: Pick<QuestDefinition, 'id' | 'rewards'>,
  resolutions: QuestResolutions,
  factionOf: FactionOf,
  paused: LevelLimit | null = null,
): string {
  const lost = xpRewardLost(quest, paused) ? ' <span class="quest-card-rewards-lost">XP is paused: the XP would be lost.</span>' : '';
  return `<div class="quest-card-rewards">Rewards: ${rewardsText(quest.rewards, resolutions, factionOf)}${lost}</div>`;
}

/** A card's level-limit line; '' when the quest holds no limit over a player of `level`. */
export function levelLimitHtml(quest: Pick<QuestDefinition, 'levelCap' | 'repeat'>, level: number | undefined): string {
  const text = levelLimitText(quest, level);
  return text ? `<div class="quest-card-limit">${escapeHtml(text)}</div>` : '';
}

export function statusLabel(status: QuestStatus): string {
  switch (status) {
    case 'accepted': return 'Accepted';
    case 'in_progress': return 'In progress';
    case 'ready': return 'Ready to turn in';
    case 'completed': return 'Completed';
  }
}

export function scopeBadgeHtml(scope: QuestScope): string {
  return scope === 'solo'
    ? `<span class="quest-pill quest-scope-solo">Solo</span>`
    : `<span class="quest-pill quest-scope-party">Party</span>`;
}

/** "Step 2 of 4" and the step's own line; '' for a quest with one step. */
export function questStepHtml(def: Pick<QuestDefinition, 'objectives' | 'stageTexts'>, progress: readonly number[]): string {
  const view = questStepView(def, progress);
  if (!view) return '';
  const text = view.text ? ` <span class="quest-card-step-text">${escapeHtml(view.text)}</span>` : '';
  return `<div class="quest-card-step"><span class="quest-card-step-count">Step ${view.step} of ${view.steps}</span>${text}</div>`;
}

/** HTML-safe "Kill elite monsters in the Dig (3/50) — 3+ players" or "Clear the Night Shift (0/1)". */
function countedText(obj: HuntObjective | ClearObjective, cap: number, target: number, resolutions: QuestResolutions): string {
  if (obj.kind === 'clear') return `Clear ${escapeHtml(resolutions?.dungeons?.[obj.dungeonId] ?? 'a dungeon')} (${cap}/${target})`;
  return `Kill ${escapeHtml(huntTargetText(obj, resolutions))} (${cap}/${target})${escapeHtml(partyRuleText(obj.party))}`;
}

function openText(screen: QuestScreen, cap: number): string {
  return cap >= 1 ? `${escapeHtml(openScreenText(screen))} — done` : escapeHtml(openScreenText(screen, true));
}

function rewardText(reward: Exclude<QuestReward, { kind: 'reputation' }>, resolutions: QuestResolutions): string {
  if (reward.kind === 'xp') return `${reward.amount.toLocaleString('en-US')} XP`;
  if (reward.kind === 'gold') return `${reward.amount.toLocaleString('en-US')} Gold`;
  if (reward.kind === 'recipe') return `Recipe: ${escapeHtml(resolutions?.recipes?.[reward.recipeId] ?? 'unknown recipe')}`;
  return `${reward.quantity}× ${escapeHtml(resolutions?.items[reward.itemId] ?? 'unknown item')}`;
}

function roomText(tileId: string, resolutions: QuestResolutions): string {
  const tile = resolutions?.tiles[tileId];
  if (!tile) return 'a specific room';
  if (!tile.name) return tile.zoneName ? `a room in ${tile.zoneName}` : 'a specific room';
  return tile.zoneName ? `${tile.name}, ${tile.zoneName}` : tile.name;
}
