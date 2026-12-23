import type {
  ClassName,
  ClientCharacterState,
  DungeonDefinition,
  DungeonEntryItem,
  DungeonEntryMemberInfo,
  DungeonEntryRequirements,
  GamePartyMember,
  ServerStateMessage,
} from '@idle-party-rpg/shared';
import { ALL_CLASS_NAMES, distinctClassRuleText, hasUnequipped, holdsAnyCopy, takesPlainCopy, validateDungeonEntry } from '@idle-party-rpg/shared';

const UNKNOWN_ITEM_NAME = 'a key item';

type RosterEntry = Pick<GamePartyMember, 'username' | 'level' | 'className'>;

/**
 * The server's refusal reason for this party entering `dungeon` now, or null when entry looks allowed
 * or a member can't be resolved. Other members' items are invisible to the client, so they never block.
 */
export function previewDungeonEntry(dungeon: DungeonDefinition, state: ServerStateMessage): string | null {
  const members: DungeonEntryMemberInfo[] = [];
  for (const entry of partyRoster(state)) {
    const info = resolveMember(entry, dungeon.entryRequirements, state);
    if (!info) return null;
    members.push(info);
  }
  return validateDungeonEntry(dungeon, members, dungeonItem(dungeon, state));
}

/** What the dungeon asks each member to hold or give up, or undefined when it asks for no item. */
export function dungeonItemRule(dungeon: DungeonDefinition, state: ServerStateMessage | null): string | undefined {
  const req = dungeon.entryRequirements;
  const item = dungeonItem(dungeon, state);
  if (!req || !item) return undefined;
  if (takesPlainCopy(req, item)) return `Consumes a plain ${item.name} from the bags, not a worn or enhanced one (per member)`;
  return `${req.consumeRequiredItem ? 'Consumes' : 'Requires'} ${item.name} (per member)`;
}

function dungeonItem(dungeon: DungeonDefinition, state: ServerStateMessage | null): DungeonEntryItem | undefined {
  const itemId = dungeon.entryRequirements?.requiredItemId;
  if (!itemId) return undefined;
  return state?.itemDefinitions?.[itemId] ?? { name: UNKNOWN_ITEM_NAME };
}

/** What the dungeon asks of a party, as short plain texts. */
export function dungeonRequirementLines(dungeon: DungeonDefinition, state: ServerStateMessage | null): string[] {
  const req = dungeon.entryRequirements;
  if (!req) return [];
  const lines: string[] = [];

  if (req.minLevel !== undefined && req.maxLevel !== undefined) {
    lines.push(`Level ${req.minLevel}–${req.maxLevel}`);
  } else if (req.minLevel !== undefined) {
    lines.push(`Level ${req.minLevel}+`);
  } else if (req.maxLevel !== undefined) {
    lines.push(`Level ${req.maxLevel} or below`);
  }

  if (req.minPartySize !== undefined && req.maxPartySize !== undefined) {
    lines.push(`Party of ${req.minPartySize}–${req.maxPartySize}`);
  } else if (req.minPartySize !== undefined) {
    lines.push(`At least ${req.minPartySize} party member${req.minPartySize === 1 ? '' : 's'}`);
  } else if (req.maxPartySize !== undefined) {
    lines.push(`At most ${req.maxPartySize} party member${req.maxPartySize === 1 ? '' : 's'}`);
  }

  if (req.requiredClasses && req.requiredClasses.length > 0) lines.push(`Classes: ${req.requiredClasses.join(', ')}`);
  const classMix = distinctClassRuleText(req);
  if (classMix) lines.push(classMix);

  const itemRule = dungeonItemRule(dungeon, state);
  if (itemRule) lines.push(itemRule);
  return lines;
}

function partyRoster(state: ServerStateMessage): RosterEntry[] {
  const members = state.social?.party?.members ?? [];
  return members.length > 0 ? members : [{ username: state.username }];
}

function resolveMember(
  entry: RosterEntry,
  req: DungeonEntryRequirements | undefined,
  state: ServerStateMessage,
): DungeonEntryMemberInfo | null {
  if (entry.username === state.username) {
    const character = state.character;
    if (!character || !isClassName(character.className)) return null;
    return {
      username: entry.username,
      level: character.level,
      className: character.className,
      hasRequiredItem: holdsRequiredItem(req, character),
    };
  }
  const listed = state.social?.allPlayers.find(p => p.username === entry.username);
  const level = entry.level ?? listed?.level;
  const className = entry.className ?? listed?.className;
  if (level === undefined || !isClassName(className)) return null;
  return { username: entry.username, level, className, hasRequiredItem: true };
}

function holdsRequiredItem(req: DungeonEntryRequirements | undefined, character: ClientCharacterState): boolean {
  const itemId = req?.requiredItemId;
  if (!itemId) return true;
  return req.consumeRequiredItem
    ? hasUnequipped(itemId, character.inventory)
    : holdsAnyCopy(itemId, character.inventory, character.equipment);
}

function isClassName(value: string | undefined): value is ClassName {
  return value !== undefined && (ALL_CLASS_NAMES as string[]).includes(value);
}
