/**
 * Generalized entry gating for rooms (hex tiles) and map transitions.
 *
 * Supersedes the original item-only gate (`requiredItemId`): a gate is now a
 * record of independent requirements, every one of which every party member
 * must satisfy. The legacy scalar field is still honoured — it is folded into
 * this model at read time by {@link toRoomRequirements}, so existing content
 * and existing authoring surfaces keep working with no migration.
 *
 * Gates attach at three levels: a tile type default, a per-room override
 * ({@link mergeRoomRequirements} combines those two per field), and a
 * per-transition gate (evaluated in addition to the destination room's gate).
 *
 * This module is dependency-free so both `hex/` and `systems/` can import it.
 */

/** A room / transition entry gate. Absent fields are unconstrained. */
export interface RoomEntryRequirements {
  /** Minimum character level (inclusive) every member must have. */
  minLevel?: number;
  /** Item every member must have equipped; an enhanced copy counts. */
  requiredItemId?: string;
  /** Quests every member must have completed (turned in). */
  requiredQuestIds?: string[];
  /** Everyone must belong to the party owner's guild or its ally, and that guild must have this level. */
  minGuildLevel?: number;
}

/** A room's whole gate. `guildHall` comes from its tile type and is never authored on a gate. */
export interface RoomGate extends RoomEntryRequirements {
  guildHall?: true;
}

/** The guild of one member, as a gate sees it. */
export interface RoomEntryGuild {
  id: string;
  /** Guilds start at level 1, also in a world without guild levels. */
  level: number;
  allyId?: string;
}

/**
 * Per-member facts needed to evaluate a gate. Pre-resolved by the caller so
 * the validator stays pure — mirrors `DungeonEntryMemberInfo`, but
 * carries whole sets because a movement path evaluates one gate *per room*
 * and the same member info is reused across the whole path.
 */
export interface RoomEntryMemberInfo {
  username: string;
  level: number;
  /** Base ids of what this member wears (`getEquippedBaseIds`), never variant keys. */
  equippedItemIds: ReadonlySet<string>;
  /** Quest IDs this member has turned in. */
  completedQuestIds: ReadonlySet<string>;
  guild?: RoomEntryGuild;
  /** The party's owner, whose guild the others are measured against. Without one it is the first member. */
  owner?: true;
}

/** Display-name resolvers so the validator can produce player-facing prose. */
export interface RoomEntryLabels {
  itemName?: (itemId: string) => string | undefined;
  questName?: (questId: string) => string | undefined;
}

/** Which kind of requirement was unmet. */
export type RoomEntryFailureKind = 'item' | 'level' | 'quest' | 'guild';

/**
 * A single unmet requirement plus the members who don't satisfy it.
 * `reason` is player-facing prose and already uses "room" terminology.
 */
export interface RoomEntryFailure {
  kind: RoomEntryFailureKind;
  reason: string;
  missingPlayers: string[];
  /** Set when kind === 'item'. */
  itemId?: string;
  itemName?: string;
  /** Set when kind === 'quest'. */
  questId?: string;
  questName?: string;
  /** Set when kind === 'level'. */
  minLevel?: number;
  /** Set when kind === 'guild' and only the guild's level is too low. */
  minGuildLevel?: number;
  /** The room whose gate failed; for a door, the room the door is in. */
  roomId?: string;
  /** The failing room or door lies on the way, not at the destination. */
  onRoute?: true;
  /** A door's gate failed: its link's own, or that of the room behind it. */
  door?: true;
  /** For a door, the room it leads to. */
  doorTileId?: string;
}

/** True when a gate constrains nothing (undefined, or every field unset/empty). */
export function isRoomGateEmpty(reqs: RoomGate | undefined): boolean {
  if (!reqs) return true;
  if (reqs.guildHall || reqs.minGuildLevel !== undefined) return false;
  if (reqs.minLevel !== undefined) return false;
  if (reqs.requiredItemId) return false;
  if (reqs.requiredQuestIds && reqs.requiredQuestIds.length > 0) return false;
  return true;
}

/**
 * Fold a legacy top-level `requiredItemId` into a requirements object. The
 * object's own `requiredItemId` wins. Returns undefined when nothing is gated,
 * so callers can treat "no gate" as a single falsy case.
 */
export function toRoomRequirements(
  reqs: RoomEntryRequirements | undefined,
  legacyRequiredItemId?: string,
): RoomEntryRequirements | undefined {
  const itemId = reqs?.requiredItemId || legacyRequiredItemId || undefined;
  const questIds = reqs?.requiredQuestIds && reqs.requiredQuestIds.length > 0 ? reqs.requiredQuestIds : undefined;
  const minLevel = reqs?.minLevel;
  const minGuildLevel = reqs?.minGuildLevel;
  if (itemId === undefined && questIds === undefined && minLevel === undefined && minGuildLevel === undefined) return undefined;
  const out: RoomEntryRequirements = {};
  if (minLevel !== undefined) out.minLevel = minLevel;
  if (itemId !== undefined) out.requiredItemId = itemId;
  if (questIds !== undefined) out.requiredQuestIds = questIds;
  if (minGuildLevel !== undefined) out.minGuildLevel = minGuildLevel;
  return out;
}

/**
 * Combine a tile-type default with a per-room override, field by field: a
 * field set on the override wins, an unset field falls through to the base.
 *
 * This generalizes the original scalar rule (`perTile ?? tileTypeDef`). Whole-
 * object replacement was rejected because adding a level requirement to one
 * room would silently drop the item requirement it inherits from its type.
 * The trade-off is that a room cannot *clear* a requirement its type sets.
 */
export function mergeRoomRequirements(
  base: RoomEntryRequirements | undefined,
  override: RoomEntryRequirements | undefined,
): RoomEntryRequirements | undefined {
  if (!base) return override;
  if (!override) return base;
  const merged: RoomEntryRequirements = {};
  const minLevel = override.minLevel ?? base.minLevel;
  const requiredItemId = override.requiredItemId ?? base.requiredItemId;
  const requiredQuestIds = override.requiredQuestIds ?? base.requiredQuestIds;
  const minGuildLevel = override.minGuildLevel ?? base.minGuildLevel;
  if (minLevel !== undefined) merged.minLevel = minLevel;
  if (requiredItemId !== undefined) merged.requiredItemId = requiredItemId;
  if (requiredQuestIds !== undefined) merged.requiredQuestIds = requiredQuestIds;
  if (minGuildLevel !== undefined) merged.minGuildLevel = minGuildLevel;
  return merged;
}

/** Anything that carries a room gate: a room or a tile type, with the legacy scalar item gate beside it. */
export interface RoomGateSource {
  entryRequirements?: RoomEntryRequirements;
  requiredItemId?: string;
}

/**
 * The gate a party must satisfy to enter a room: its tile type's gate, overridden
 * field by field by the room's own, with the legacy `requiredItemId` folded in at
 * both levels. Undefined when the room is ungated.
 */
export function resolveTileRequirements(
  tile: RoomGateSource | undefined,
  tileType: (RoomGateSource & { guildHall?: true }) | undefined,
): RoomGate | undefined {
  const gate = mergeRoomRequirements(
    toRoomRequirements(tileType?.entryRequirements, tileType?.requiredItemId),
    toRoomRequirements(tile?.entryRequirements, tile?.requiredItemId),
  );
  return tileType?.guildHall === true ? { ...gate, guildHall: true } : gate;
}

/**
 * Validate whether a party may enter a gated room or take a gated transition.
 * Returns the first unmet requirement, or `null` if entry is allowed.
 *
 * ALL members must satisfy every requirement — the same semantics the item
 * gate has always had. Pure and deterministic so it can be unit-tested and
 * reused on client and server, mirroring `validateDungeonEntry`.
 *
 * Checks run item → level → quest → guild so that a purely item-gated room produces
 * exactly the rejection it produced before this model existed.
 */
export function validateRoomEntry(
  reqs: RoomGate | undefined,
  members: RoomEntryMemberInfo[],
  labels?: RoomEntryLabels,
): RoomEntryFailure | null {
  return validateRoomEntryAll(reqs, members, labels)[0] ?? null;
}

/**
 * Every unmet requirement, in the order {@link validateRoomEntry} checks them
 * (item → level → each quest in list order → guild), so its first entry is exactly
 * what `validateRoomEntry` returns. Empty when entry is allowed.
 */
export function validateRoomEntryAll(
  reqs: RoomGate | undefined,
  members: RoomEntryMemberInfo[],
  labels?: RoomEntryLabels,
): RoomEntryFailure[] {
  const failures: RoomEntryFailure[] = [];
  if (!reqs) return failures;

  const itemId = reqs.requiredItemId;
  if (itemId) {
    const missingPlayers = members.filter(m => !m.equippedItemIds.has(itemId)).map(m => m.username);
    if (missingPlayers.length > 0) {
      const itemName = labels?.itemName?.(itemId) ?? itemId;
      failures.push({
        kind: 'item',
        itemId,
        itemName,
        missingPlayers,
        reason: `${itemName} is required to enter this room.`,
      });
    }
  }

  const minLevel = reqs.minLevel;
  if (minLevel !== undefined) {
    const missingPlayers = members.filter(m => m.level < minLevel).map(m => m.username);
    if (missingPlayers.length > 0) {
      failures.push({
        kind: 'level',
        minLevel,
        missingPlayers,
        reason: `Level ${minLevel} is required to enter this room.`,
      });
    }
  }

  for (const questId of reqs.requiredQuestIds ?? []) {
    const missingPlayers = members.filter(m => !m.completedQuestIds.has(questId)).map(m => m.username);
    if (missingPlayers.length > 0) {
      const questName = labels?.questName?.(questId) ?? questId;
      failures.push({
        kind: 'quest',
        questId,
        questName,
        missingPlayers,
        reason: `"${questName}" must be completed to enter this room.`,
      });
    }
  }

  const guildFailure = checkGuild(reqs, members);
  if (guildFailure) failures.push(guildFailure);
  return failures;
}

/** The guild that hosts these members in a hall: the owner's, as long as everyone is in it or its ally. */
export function hostGuildOf(members: readonly Pick<RoomEntryMemberInfo, 'guild' | 'owner'>[]): RoomEntryGuild | undefined {
  const host = (members.find(m => m.owner) ?? members[0])?.guild;
  return host && members.every(m => belongsWith(host, m.guild)) ? host : undefined;
}

function belongsWith(host: RoomEntryGuild, guild: RoomEntryGuild | undefined): boolean {
  return guild !== undefined && (guild.id === host.id || guild.allyId === host.id);
}

function checkGuild({ guildHall, minGuildLevel }: RoomGate, members: RoomEntryMemberInfo[]): RoomEntryFailure | null {
  if (!guildHall && minGuildLevel === undefined) return null;
  const host = hostGuildOf(members);
  if (!host) {
    const owners = (members.find(m => m.owner) ?? members[0])?.guild;
    const missing = members.filter(m => !(owners ? belongsWith(owners, m.guild) : m.guild));
    return { kind: 'guild', missingPlayers: missing.map(m => m.username), reason: 'Only members of one guild can enter this room.' };
  }
  if (minGuildLevel === undefined || host.level >= minGuildLevel) return null;
  return {
    kind: 'guild',
    minGuildLevel,
    missingPlayers: members.filter(m => m.guild?.id === host.id).map(m => m.username),
    reason: `Your guild needs level ${minGuildLevel} to enter this room.`,
  };
}
