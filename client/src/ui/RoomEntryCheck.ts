import type {
  ClientCharacterState,
  CompletedQuestEntry,
  GamePartyMember,
  MapTransitionLink,
  RoomEntryFailure,
  RoomEntryGuild,
  RoomEntryMemberInfo,
  RoomEntryRequirements,
  RoomGate,
  ServerStateMessage,
  WorldTileDefinition,
} from '@idle-party-rpg/shared';
import { getEquippedBaseIds, isRoomGateEmpty, resolveTileRequirements, validateRoomEntryAll } from '@idle-party-rpg/shared';
import type { WorldCache } from '../network/WorldCache';
import { isVisiting } from './visiting';

export const UNKNOWN_QUEST_LOCK_TEXT = 'Opens later in the story';
const UNKNOWN_ITEM_NAME = 'a special item';
const NO_COMPLETED_QUESTS: readonly CompletedQuestEntry[] = [];

type TileTypeLookup = Pick<WorldCache, 'getTileTypeDef'>;

/** Keyed by the history array itself: a push that leaves the history unchanged hands back the same one. */
const completedIdsByHistory = new WeakMap<readonly CompletedQuestEntry[], ReadonlySet<string>>();

/** A room's whole gate: its tile type's, overridden field by field by its own. */
export function roomRequirements(def: WorldTileDefinition, worldCache: TileTypeLookup): RoomGate | undefined {
  return resolveTileRequirements(def, worldCache.getTileTypeDef(def.type));
}

/**
 * What would keep this party out of a room with `reqs`, or null when nothing would or the client can't tell.
 * Other members' items and quests are invisible to the client, so only their level can block.
 */
export function previewRoomLock(reqs: RoomGate | undefined, state: ServerStateMessage | null): RoomEntryFailure[] | null {
  if (!state || !reqs || isRoomGateEmpty(reqs)) return null;
  const gate = knowsGuilds(state) ? reqs : { ...reqs, guildHall: undefined, minGuildLevel: undefined };
  const members = gateMembers(gate, state);
  if (!members) return null;
  const failures = validateRoomEntryAll(gate, members, {
    itemName: id => state.itemDefinitions?.[id]?.name,
    questName: id => state.questDefinitions?.[id]?.name,
  });
  return failures.length > 0 ? failures : null;
}

/** The exit's own gate first, then the room it leads to, as the server checks them. */
export function previewTravelLock(
  link: MapTransitionLink,
  destDef: WorldTileDefinition | undefined,
  worldCache: TileTypeLookup,
  state: ServerStateMessage | null,
): RoomEntryFailure[] | null {
  return previewRoomLock(link.entryRequirements, state)
    ?? (destDef ? previewRoomLock(roomRequirements(destDef, worldCache), state) : null);
}

/** Changes whenever a lock preview could: the viewer's level, quests and gear, and the party's levels. */
export function lockPreviewKey(state: ServerStateMessage | null): string {
  const character = state?.character;
  if (!state || !character) return '';
  const completed = state.completedQuests ?? [];
  const equipped = [...equippedIds(character)].sort().join(',');
  const members = otherMembers(state).map(m => `${m.username}:${memberLevel(m, state) ?? '?'}`).join(',');
  const guild = `${state.social?.guild?.id ?? ''}:${state.social?.guildLevel ?? ''}:${knowsGuilds(state)}`;
  return `${character.level}|${guild}|${completed.length}|${completed[completed.length - 1]?.questId ?? ''}|${equipped}|${members}`;
}

/** One player-facing line per unmet requirement, naming only what this player has already seen. */
export function roomLockLines(failures: readonly RoomEntryFailure[], state: ServerStateMessage | null): string[] {
  const lines: string[] = [];
  for (const failure of failures) {
    for (const line of failureLines(failure, state)) {
      if (!lines.includes(line)) lines.push(line);
    }
  }
  return lines;
}

function failureLines(failure: RoomEntryFailure, state: ServerStateMessage | null): string[] {
  switch (failure.kind) {
    case 'item': {
      const name = (failure.itemId && state?.itemDefinitions?.[failure.itemId]?.name) || UNKNOWN_ITEM_NAME;
      return [`Needs ${name} equipped`];
    }
    case 'quest': {
      const name = failure.questId ? state?.questDefinitions?.[failure.questId]?.name : undefined;
      return [name ? `Complete the quest "${name}"` : UNKNOWN_QUEST_LOCK_TEXT];
    }
    case 'level':
      return levelLines(failure, state);
    case 'guild':
      return [failure.minGuildLevel !== undefined ? `Your guild needs level ${failure.minGuildLevel}` : guildLockText(!state || otherMembers(state).length === 0)];
  }
}

export function guildLockText(solo: boolean): string {
  if (isVisiting()) return 'Only guilds of this world get in, not guests';
  return solo ? 'You need to be in a guild' : "Everyone must be in the party owner's guild or its ally";
}

function levelLines(failure: RoomEntryFailure, state: ServerStateMessage | null): string[] {
  const lines: string[] = [];
  const viewer = state?.username;
  if (viewer && failure.missingPlayers.includes(viewer)) {
    lines.push(`Needs level ${failure.minLevel} (you're level ${state?.character?.level})`);
  }
  const others = failure.missingPlayers.filter(name => name !== viewer);
  if (others.length > 0) {
    lines.push(`${joinNames(others)} ${others.length === 1 ? 'needs' : 'need'} level ${failure.minLevel}`);
  }
  return lines;
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function gateMembers(reqs: RoomEntryRequirements, state: ServerStateMessage): RoomEntryMemberInfo[] | null {
  const character = state.character;
  if (!character) return null;
  const members: RoomEntryMemberInfo[] = [{
    username: state.username,
    level: character.level,
    equippedItemIds: equippedIds(character),
    completedQuestIds: completedQuestIds(state),
  }];
  const guild = ownGuild(state);
  if (guild) members[0].guild = guild;
  const assumedItems = new Set(reqs.requiredItemId ? [reqs.requiredItemId] : []);
  const assumedQuests = new Set(reqs.requiredQuestIds ?? []);
  for (const member of otherMembers(state)) {
    const level = memberLevel(member, state);
    if (level === undefined && reqs.minLevel !== undefined) return null;
    members.push({
      username: member.username,
      level: level ?? 0,
      equippedItemIds: assumedItems,
      completedQuestIds: assumedQuests,
      ...(guild ? { guild } : {}),
    });
  }
  return members;
}

/** Another guild's members can't be told apart, so a mixed party's guilds are for the server to judge. */
function knowsGuilds(state: ServerStateMessage): boolean {
  const mates = new Set((state.social?.guildMembers ?? []).map(m => m.username));
  return otherMembers(state).every(m => mates.has(m.username));
}

function ownGuild(state: ServerStateMessage): RoomEntryGuild | undefined {
  const guild = state.social?.guild;
  return guild ? { id: guild.id, level: state.social?.guildLevel ?? 1, allyId: state.social?.guildAlliance?.guildId } : undefined;
}

function completedQuestIds(state: ServerStateMessage): ReadonlySet<string> {
  const history = state.completedQuests ?? NO_COMPLETED_QUESTS;
  let ids = completedIdsByHistory.get(history);
  if (!ids) {
    ids = new Set(history.map(q => q.questId));
    completedIdsByHistory.set(history, ids);
  }
  return ids;
}

/** The map reads this on every push, so a character without its gear yet must not throw. */
function equippedIds(character: Pick<ClientCharacterState, 'equipment'>): Set<string> {
  return getEquippedBaseIds(character.equipment ?? {});
}

function otherMembers(state: ServerStateMessage): GamePartyMember[] {
  return (state.social?.party?.members ?? []).filter(m => m.username !== state.username);
}

function memberLevel(member: GamePartyMember, state: ServerStateMessage): number | undefined {
  return member.level ?? state.social?.allPlayers?.find(p => p.username === member.username)?.level;
}
