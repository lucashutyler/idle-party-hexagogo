import { DEFAULT_HARVEST_VERB, hasHomes, innOf, isTownLike, publicHarvestOf, townNameOf, waitText, waypointOf } from '@idle-party-rpg/shared';
import type {
  ClientHarvest,
  DungeonDefinition,
  MapTransitionLink,
  NpcDefinition,
  PublicHarvestNode,
  ServerStateMessage,
  ShopSummary,
  TileTypeDefinition,
  WorldMapMeta,
  WorldTileDefinition,
} from '@idle-party-rpg/shared';
import { levelBandText } from './roomLevels';
import type { LevelBand } from './roomLevels';

export type RoomActionKind = 'npc' | 'shop' | 'dungeon' | 'travel' | 'bind' | 'inn' | 'gate' | 'homes' | 'hall' | 'waypoint' | 'harvest';

export interface RoomAction {
  kind: RoomActionKind;
  icon: string;
  name: string;
  detail?: string;
  /** NPC, shop or dungeon id; for travel, the destination tile GUID; empty for an inn, a world gate, homes, a guild hall, a waypoint or a harvest node. */
  targetId: string;
  questReady?: boolean;
  questAvailable?: boolean;
  /** NPC only: one of the quests it can hand out now moves the main story on. */
  questMain?: boolean;
  /** Travel only: the client's preview says this exit would refuse the party. */
  locked?: boolean;
  /** Travel only: the monsters behind this exit are far above the party. */
  danger?: boolean;
  /** Travel only: the player hasn't found the room behind this exit, so `name` doesn't give it away. */
  unknownDoor?: boolean;
  /** Bind only: the room is an inn. */
  atInn?: boolean;
  /** Harvest only: what the player does there, "Mine". */
  verb?: string;
  /** Harvest only: why this player can't harvest now, "Ready in 42 min". */
  blocked?: string;
  /** Harvest only: the wait as a chip's badge, "42m". */
  waitBadge?: string;
  /** Harvest only: every room of this type has it, so the map doesn't mark each one. */
  fromType?: boolean;
}

export interface QuestMarks {
  ready: ReadonlySet<string>;
  available: ReadonlySet<string>;
  /** The main story's quests and the guide's steps toward it. */
  main: ReadonlySet<string>;
}

export interface RoomActionLookups {
  getNpc(id: string): NpcDefinition | undefined;
  getShop(id: string): ShopSummary | undefined;
  getDungeon(id: string): DungeonDefinition | undefined;
  getTileByGuid(id: string): WorldTileDefinition | undefined;
  getMaps(): WorldMapMeta[];
  /** Without it, exits name the room behind them, found or not. */
  isRoomFound?(id: string): boolean;
  getTileTypeDef?(typeId: string): Pick<TileTypeDefinition, 'harvest' | 'guildHall'> | undefined;
  /** The party stands in a guild hall with a floor to look at or lay. */
  hasHallFloor?(): boolean;
  /** The node of the party's room as the server sees it for this player. Without this, the room's own data answers. */
  getHarvest?(): ClientHarvest | undefined;
  /** Without it, exits carry no monster level. */
  getRoomLevels?(def: WorldTileDefinition): LevelBand | undefined;
  /** Without it, no exit is marked as far above the party. */
  isLevelDanger?(band: LevelBand): boolean;
}

export type RoomContents = Pick<WorldTileDefinition, 'npcId' | 'shopId' | 'dungeonId' | 'transitions' | 'waypoint' | 'inn' | 'worldGate' | 'homePlanIds' | 'harvest'>
  & Partial<Pick<WorldTileDefinition, 'type'>>;

export const ROOM_ICONS = {
  shop: '🪙',
  hire: '🤝',
  dungeon: '🗝️',
  travel: '🌀',
  players: '👥',
  bind: '📍',
  inn: '🛏️',
  gate: '🌐',
  homes: '🏠',
  waypoint: '💠',
  harvest: '🧺',
  hall: '🏛️',
  furniture: '🪑',
  lock: '🔒',
} as const;

export const LOCKED_DETAIL = 'Locked';
export const UNKNOWN_DOOR_TEXT = "A door to a room you haven't found";

export const QUEST_READY_DETAIL = 'Quest ready to turn in';
export const QUEST_AVAILABLE_DETAIL = 'New quest available';
export const QUEST_MAIN_DETAIL = 'Main story quest available';
export const HIRE_DETAIL = 'Henchmen for hire';
export const LEVEL_DANGER_TEXT = 'Far above your party';

const MAX_COMPACT_ICONS = 3;

const NO_QUEST_MARKS: QuestMarks = { ready: new Set(), available: new Set(), main: new Set() };

/** Everything a room offers, in display order: NPC, shop, inn, world gate, homes, guild hall, dungeon, waypoint, harvest node, then one entry per exit. */
export function getRoomActions(
  room: RoomContents,
  lookups: RoomActionLookups,
  quests: QuestMarks = NO_QUEST_MARKS,
): RoomAction[] {
  const actions: RoomAction[] = [];

  const npc = room.npcId ? lookups.getNpc(room.npcId) : undefined;
  if (npc) actions.push(npcAction(npc, quests));

  const shop = room.shopId ? lookups.getShop(room.shopId) : undefined;
  if (shop) actions.push(shopAction(shop));

  const inn = innOf(room);
  if (inn) actions.push({ kind: 'inn', icon: ROOM_ICONS.inn, name: inn.name ?? 'Inn', targetId: '' });
  if (room.worldGate) actions.push({ kind: 'gate', icon: ROOM_ICONS.gate, name: 'World gate', targetId: '' });
  if (hasHomes(room, room.type ? lookups.getTileTypeDef?.(room.type) : undefined)) actions.push({ kind: 'homes', icon: ROOM_ICONS.homes, name: 'Homes', targetId: '' });
  if (lookups.hasHallFloor?.()) actions.push({ kind: 'hall', icon: ROOM_ICONS.furniture, name: 'Look around', targetId: '' });

  const dungeon = room.dungeonId ? lookups.getDungeon(room.dungeonId) : undefined;
  if (dungeon) {
    actions.push({ kind: 'dungeon', icon: ROOM_ICONS.dungeon, name: dungeon.name, targetId: dungeon.id });
  }

  if (waypointOf(room)) actions.push({ kind: 'waypoint', icon: ROOM_ICONS.waypoint, name: 'Waypoint', targetId: '' });

  const harvest = lookups.getHarvest ? liveHarvestAction(lookups.getHarvest(), Date.now()) : harvestAction(room, lookups);
  if (harvest) actions.push(harvest);

  for (const link of room.transitions ?? []) {
    const dest = lookups.getTileByGuid(link.tileId);
    const levels = dest ? lookups.getRoomLevels?.(dest) : undefined;
    const unknownDoor = lookups.isRoomFound?.(link.tileId) === false;
    actions.push({
      kind: 'travel',
      icon: ROOM_ICONS.travel,
      name: unknownDoor ? UNKNOWN_DOOR_TEXT : transitionName(link, dest, lookups),
      targetId: link.tileId,
      ...(unknownDoor ? { unknownDoor } : {}),
      ...(levels ? { detail: levelBandText(levels) } : {}),
      ...(levels && lookups.isLevelDanger?.(levels) ? { danger: true } : {}),
    });
  }

  return actions;
}

/** Offers to make the town or inn the party stands in where town portals and Return to town lead; empty when it already is. */
export function bindAction(
  room: Pick<WorldTileDefinition, 'id' | 'type' | 'name' | 'inn'>,
  state: Pick<ServerStateMessage, 'character' | 'dungeon' | 'visiting'>,
): RoomAction[] {
  const boundRoomId = state.character?.boundRoomId;
  if (!isTownLike(room) || state.dungeon || state.visiting || !boundRoomId || boundRoomId === room.id) return [];
  return [{ kind: 'bind', icon: ROOM_ICONS.bind, name: townNameOf(room), targetId: room.id, ...(innOf(room) ? { atInn: true } : {}) }];
}

/** Marks each travel action whose exit `isLocked` refuses; other actions pass through untouched. */
export function lockTravel(
  actions: RoomAction[],
  room: Pick<RoomContents, 'transitions'>,
  isLocked: (link: MapTransitionLink) => boolean,
): RoomAction[] {
  const links = room.transitions ?? [];
  if (links.length === 0) return actions;
  return actions.map(action => {
    if (action.kind !== 'travel') return action;
    const link = links.find(l => l.tileId === action.targetId);
    return link && isLocked(link) ? { ...action, locked: true } : action;
  });
}

/** Button/chip text for acting on a room action. */
export function actionLabel(action: RoomAction): string {
  switch (action.kind) {
    case 'npc': return `Talk to ${action.name}`;
    case 'shop': return action.name;
    case 'dungeon': return `Enter ${action.name}`;
    case 'travel': return action.unknownDoor ? "Travel to a room you haven't found" : `Travel to ${action.name}`;
    case 'bind': return action.atInn ? 'Stay at this inn' : 'Make this your town';
    case 'inn': return action.name;
    case 'gate': return 'World gate';
    case 'homes': return 'Homes';
    case 'hall': return 'Look around';
    case 'waypoint': return 'Travel by waypoint';
    case 'harvest': return `${action.verb} ${action.name}`;
  }
}

/** What a small surface has room for: a few actions, with several exits as one (an open one when there is one), and how many are left out. */
export function compactActions(actions: readonly RoomAction[]): { shown: RoomAction[]; more: number } {
  const exits = actions.filter(({ kind }) => kind === 'travel');
  const exit = exits.find(({ locked }) => !locked) ?? exits[0];
  const icons = [...actions.filter(({ kind }) => kind !== 'travel'), ...(exit ? [exit] : [])];
  return { shown: icons.slice(0, MAX_COMPACT_ICONS), more: Math.max(0, icons.length - MAX_COMPACT_ICONS) };
}

/** One word for where a chip has no room for the full label. */
export function actionShortLabel(action: RoomAction): string {
  switch (action.kind) {
    case 'npc': return 'Talk';
    case 'shop': return action.icon === ROOM_ICONS.hire ? 'Hire' : 'Shop';
    case 'dungeon': return 'Dungeon';
    case 'travel': return 'Travel';
    case 'bind': return action.atInn ? 'Stay' : 'My town';
    case 'inn': return 'Inn';
    case 'gate': return 'Gate';
    case 'homes': return 'Homes';
    case 'hall': return 'Look';
    case 'waypoint': return 'Waypoint';
    case 'harvest': return action.verb ?? DEFAULT_HARVEST_VERB;
  }
}

/** Quests ready to turn in, quests some NPC can hand out now and the main story's, from the latest state push. */
export function questMarks(state?: ServerStateMessage | null): QuestMarks {
  const ready = (state?.activeQuests ?? []).filter(q => q.status === 'ready').map(q => q.questId);
  const guide = state?.questGuide;
  const main = [...(guide?.mainQuestIds ?? []), ...(guide?.steps ?? []).map(step => step.questId)];
  return { ready: new Set(ready), available: new Set(state?.availableQuestIds ?? []), main: new Set(main) };
}

/** A turn-in wins over a new main-story quest, which wins over any other new quest. */
export function questPipClass(action: RoomAction): string {
  if (action.questReady) return 'quest-ready-pip';
  if (action.questMain) return 'quest-main-pip';
  if (action.questAvailable) return 'quest-available-pip';
  return '';
}

function npcAction(npc: NpcDefinition, quests: QuestMarks): RoomAction {
  const action: RoomAction = { kind: 'npc', icon: npc.emoji, name: npc.name, targetId: npc.id };
  const questIds = npc.questIds ?? [];
  if (questIds.some(id => quests.ready.has(id))) return { ...action, detail: QUEST_READY_DETAIL, questReady: true };
  const available = questIds.filter(id => quests.available.has(id));
  if (available.some(id => quests.main.has(id))) return { ...action, detail: QUEST_MAIN_DETAIL, questAvailable: true, questMain: true };
  if (available.length > 0) return { ...action, detail: QUEST_AVAILABLE_DETAIL, questAvailable: true };
  return action;
}

function harvestAction(room: RoomContents, lookups: RoomActionLookups): RoomAction | undefined {
  const node: PublicHarvestNode | undefined = publicHarvestOf(room, room.type ? lookups.getTileTypeDef?.(room.type) : undefined);
  if (!node) return undefined;
  return {
    ...harvestBase(node),
    ...(node.minLevel && node.minLevel > 1 ? { detail: `Needs level ${node.minLevel}` } : {}),
    ...(room.harvest ? {} : { fromType: true }),
  };
}

function liveHarvestAction(harvest: ClientHarvest | undefined, now: number): RoomAction | undefined {
  if (!harvest) return undefined;
  const base = harvestBase(harvest);
  if (harvest.lockedLevel) {
    const blocked = `Needs level ${harvest.lockedLevel}`;
    return { ...base, detail: blocked, blocked, waitBadge: ROOM_ICONS.lock };
  }
  const wait = (harvest.readyAt ?? 0) - now;
  if (wait <= 0) return base;
  const blocked = `Ready in ${waitText(wait)}`;
  return { ...base, detail: blocked, blocked, waitBadge: waitBadge(wait) };
}

function harvestBase({ name, icon, verb = DEFAULT_HARVEST_VERB }: Pick<PublicHarvestNode, 'name' | 'icon' | 'verb'>): RoomAction {
  return { kind: 'harvest', icon: icon ?? ROOM_ICONS.harvest, name, verb, targetId: '' };
}

/** "42m", "3h" or "2d", rounded up. */
function waitBadge(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.ceil(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.ceil(hours / 24)}d`;
}

export function shopIcon(shop: ShopSummary): string {
  return shop.hiresHenchmen && !shop.sellsItems && !shop.sellsCosmetics && !shop.hasDice ? ROOM_ICONS.hire : ROOM_ICONS.shop;
}

function shopAction(shop: ShopSummary): RoomAction {
  return {
    kind: 'shop',
    icon: shopIcon(shop),
    name: shop.name,
    targetId: shop.id,
    ...(shop.sellsItems && shop.hiresHenchmen ? { detail: HIRE_DETAIL } : {}),
  };
}

function transitionName(link: MapTransitionLink, dest: WorldTileDefinition | undefined, lookups: RoomActionLookups): string {
  if (dest?.name) return dest.name;
  return lookups.getMaps().find(m => m.id === link.mapId)?.name ?? 'a passage';
}
