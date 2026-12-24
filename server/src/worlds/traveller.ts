import {
  ALL_CLASS_NAMES, DISPLAY_EQUIP_SLOTS, MAX_ACTION_ORDER_LENGTH, MAX_ELIXIR_MINUTES, MAX_GOLD, RECALL_COOLDOWN_MS,
  buildItemKey, harvestRoomKey, normalizePotionBelt, parseItemKey, sanitizeCombatPrefs, sanitizeLoadouts, sanitizePrivacy,
} from '@idle-party-rpg/shared';
import type { BlockLevel, ClassName, CompletedQuestEntry, CraftJob, CraftQueueState, MailboxEntry, PrivacySettings, SkillLoadout, WorldTileDefinition } from '@idle-party-rpg/shared';
import { restoreBossClaims } from '../game/BossContent.js';
import type { ContentStore } from '../game/ContentStore.js';
import { Wardrobe } from '../game/cosmetics/Wardrobe.js';
import { CutsceneProgress } from '../game/cutscenes/CutsceneProgress.js';
import { DiceLedger } from '../game/DiceLedger.js';
import type { PlayerSaveData } from '../game/GameStateStore.js';
import { harvestWaitsToSave, restoreHarvestWaits } from '../game/HarvestWaits.js';
import { isJsonObject } from '../game/JsonFiles.js';
import { isSavedId, sanitizeKillCounts, withoutCommissionJobs } from '../game/PlayerSession.js';
import { isVisitId } from './VisitStore.js';

/**
 * What a visit to another world does with a saved field.
 * `travels`: replaced at both ends. `gate`: sent out for locks, ignored on the way back. `own`: each world keeps its own.
 * `fresh`: home's stays, a guest starts empty each visit. `reset`: empty at both ends.
 */
export type FieldRule = 'travels' | 'gate' | 'own' | 'fresh' | 'reset';

type Character = NonNullable<PlayerSaveData['character']>;

/** Typed so a new field fails to compile until its rule is decided. */
const FIELD_RULES = {
  craftQueue: 'travels',
  potionBelt: 'travels',
  loadouts: 'travels',
  knownRecipeIds: 'travels',
  combatPrefs: 'travels',
  cosmetics: 'travels',
  victoryPose: 'travels',
  mentor: 'travels',
  cutscenes: 'travels',
  monsterKills: 'travels',
  clearedDungeons: 'travels',
  activeElixir: 'travels',
  dice: 'travels',
  bossClaims: 'travels',
  recallReadyAt: 'travels',
  harvestReadyAt: 'travels',

  completedQuests: 'gate',
  weeklyCompletions: 'gate',

  battleCount: 'own',
  combatLog: 'own',
  unlockedKeys: 'own',
  unenteredRoomIds: 'own',
  foundWaypointIds: 'own',
  reputation: 'own',
  codex: 'own',
  blockedUsers: 'own',
  blocksBrought: 'own',
  contacts: 'own',
  partyAutoAccept: 'own',
  partyAutoRun: 'own',
  chatHistory: 'own',
  chatSendChannel: 'own',
  chatDmTarget: 'own',
  chatSeenAt: 'own',
  notifications: 'own',
  notificationPreferences: 'own',
  bossNotices: 'own',
  weekStats: 'own',
  autoRetreatNotified: 'own',
  awayLedger: 'own',
  pendingRecap: 'own',

  username: 'fresh',
  position: 'fresh',
  mapId: 'fresh',
  friends: 'fresh',
  outgoingFriendRequests: 'fresh',
  guildId: 'fresh',
  guildMotdSeen: 'fresh',
  mailbox: 'fresh',
  claimedGiftIds: 'fresh',
  boundRoomId: 'fresh',
  activeQuests: 'fresh',
  partyHenchmen: 'fresh',
  innNotice: 'fresh',
  home: 'fresh',
  pushSubscriptions: 'fresh',
  lastVisitId: 'fresh',

  target: 'reset',
  movementQueue: 'reset',
  route: 'reset',
  partyId: 'reset',
  partyRole: 'reset',
  partyGridPosition: 'reset',
  partyInvites: 'reset',
  partyJoinRequest: 'reset',
  partyHeading: 'reset',
  dungeonRun: 'reset',
} as const satisfies Record<Exclude<keyof PlayerSaveData, 'character'>, FieldRule>;

const CHARACTER_RULES = {
  className: 'travels',
  level: 'travels',
  xp: 'travels',
  gold: 'travels',
  inventory: 'travels',
  equipment: 'travels',
  skillLoadout: 'travels',
  craftLevel: 'travels',
  craftXp: 'travels',

  skillPoints: 'reset',
  stats: 'reset',
  priorityStat: 'reset',
} as const satisfies Record<keyof Character, FieldRule>;

type SaveField = keyof typeof FIELD_RULES;
type CharacterField = keyof typeof CHARACTER_RULES;
type SentField = { [F in SaveField]: (typeof FIELD_RULES)[F] extends 'travels' | 'gate' ? F : never }[SaveField];
type SentCharacterField = { [F in CharacterField]: (typeof CHARACTER_RULES)[F] extends 'travels' ? F : never }[CharacterField];

const SAVE_FIELDS = Object.keys(FIELD_RULES) as SaveField[];
const SENT_CHARACTER_FIELDS = (Object.keys(CHARACTER_RULES) as CharacterField[]).filter((field): field is SentCharacterField => CHARACTER_RULES[field] === 'travels');
const characterFieldName = (field: CharacterField): string => `character.${field}`;

/** Every saved field this server knows. Two worlds must know the same ones before anybody leaves. */
export const KNOWN_FIELDS: readonly string[] = [...SAVE_FIELDS, ...(Object.keys(CHARACTER_RULES) as CharacterField[]).map(characterFieldName)].sort();

/** Without these a traveller has no bag or no self, so it can't be read. */
const REQUIRED_FIELDS: readonly string[] = [...(['className', 'level', 'xp', 'gold', 'inventory', 'equipment'] as const).map(characterFieldName), 'craftQueue'];

/** A room as both worlds know it: their ids for it differ. */
export interface RoomAddress {
  mapId: string;
  col: number;
  row: number;
}

/** A character on its way between two worlds. Room ids inside `save` and `mail` are positions in `rooms`. */
export interface Traveller {
  visitId: string;
  /** What the sender knows. A field listed but absent is cleared; one that isn't listed stays as the receiver has it. */
  fields: string[];
  /** Null for a room the sender doesn't have either. */
  rooms: (RoomAddress | null)[];
  save: Record<string, unknown> & { character: Record<string, unknown> };
  /** Outward only. */
  blocks?: Record<string, BlockLevel>;
  /** Outward only. */
  privacy?: PrivacySettings;
  /** Homeward only: what the guest left in their mailbox. */
  mail?: MailboxEntry[];
}

/** This world's rooms, by id and by address. */
export class RoomPlaces {
  private readonly byId = new Map<string, RoomAddress>();
  private readonly byAddress = new Map<string, string>();

  constructor(tiles: readonly WorldTileDefinition[]) {
    for (const { id, mapId, col, row } of tiles) {
      this.byId.set(id, { mapId, col, row });
      this.byAddress.set(addressKey({ mapId, col, row }), id);
    }
  }

  addressOf(roomId: string): RoomAddress | null {
    return this.byId.get(roomId) ?? null;
  }

  idAt(address: RoomAddress): string | null {
    return this.byAddress.get(addressKey(address)) ?? null;
  }
}

const addressKey = ({ mapId, col, row }: RoomAddress): string => `${mapId}:${col},${row}`;

type SwapRoom = (roomId: string) => string;

export interface Departure {
  visitId: string;
  places: RoomPlaces;
  homeWorldId: string;
  hostWorldId: string;
}

/** What a player takes to another world. */
export function packDeparture(save: PlayerSaveData, { visitId, places, homeWorldId, hostWorldId }: Departure): Traveller {
  const privacy = save.contacts?.privacy;
  return {
    ...pack(save, visitId, new RoomList(places), ['travels', 'gate']),
    blocks: Object.fromEntries(Object.entries(save.blockedUsers ?? {}).map(([name, level]) => [nameAbroad(name, homeWorldId, hostWorldId), level])),
    ...(privacy ? { privacy } : {}),
  };
}

/** What a guest takes home. */
export function packReturn(save: PlayerSaveData, mail: readonly MailboxEntry[], { visitId, places }: { visitId: string; places: RoomPlaces }): Traveller {
  const rooms = new RoomList(places);
  const letters = mail.map(entry => (entry.itemId ? { ...entry, itemId: withRoom(entry.itemId, rooms.add) } : { ...entry }));
  return { ...pack(save, visitId, rooms, ['travels']), mail: letters };
}

/** The traveller in a payload from another world, or null. Refuses only what would lose items or progress; the rest is cleaned as it is used. */
export function readTraveller(raw: unknown): Traveller | null {
  if (!isJsonObject(raw)) return null;
  const { visitId, fields, rooms, save, blocks, mail } = raw;
  if (!isVisitId(visitId) || !isTextList(fields) || !REQUIRED_FIELDS.every(field => fields.includes(field))) return null;
  if (!Array.isArray(rooms) || !rooms.every(room => room === null || isRoomAddress(room))) return null;
  if (!isJsonObject(save) || !isJsonObject(save.character) || !isReadableCharacter(save.character) || !isReadableQueue(save.craftQueue)) return null;
  if (blocks !== undefined && !isJsonObject(blocks)) return null;
  if (mail !== undefined && !(Array.isArray(mail) && mail.every(isReadableMail))) return null;
  return raw as unknown as Traveller;
}

type VisitedContent = Pick<ContentStore, 'getTileById' | 'getTileType' | 'getItem' | 'getAllBossSchedules'>;

export interface Reception {
  content: VisitedContent;
  places: RoomPlaces;
  now: number;
}

/** The guest's save for this visit. `earlier` is what this world kept from their last one. */
export function layOverGuest(earlier: PlayerSaveData | null, traveller: Traveller, { username, room, ...reception }: Reception & { username: string; room: RoomAddress }): PlayerSaveData {
  const { mapId, col, row } = room;
  const base = earlier ?? { username, battleCount: 0, combatLog: [], unlockedKeys: [], unenteredRoomIds: [], position: { col, row }, target: null, movementQueue: [] };
  return {
    ...layOver(base, traveller, reception, { sent: ['travels', 'gate'], emptied: ['fresh', 'reset'] }),
    username,
    position: { col, row },
    mapId,
    ...withBlocks(earlier, traveller.blocks),
    ...(traveller.privacy ? { contacts: { ...earlier?.contacts, privacy: sanitizePrivacy(traveller.privacy) } } : {}),
  };
}

/** The player's own save with what they bring home. */
export function layOverHome(frozen: PlayerSaveData, traveller: Traveller, reception: Reception): PlayerSaveData {
  const save = layOver(frozen, traveller, reception, { sent: ['travels'], emptied: ['reset'] });
  const harvestReadyAt = laterOf(frozen.harvestReadyAt, save.harvestReadyAt);
  return { ...save, ...(harvestReadyAt ? { harvestReadyAt } : {}), lastVisitId: traveller.visitId };
}

/**
 * The guest's mail for their own mailbox. The ids are the same each time, so landing twice adds nothing twice.
 * It never expires or goes back: at home, someone else may have the sender's name.
 */
export function mailOf(traveller: Traveller, places: RoomPlaces): MailboxEntry[] {
  const toLocal = localRooms(traveller, places);
  return (traveller.mail ?? []).map(({ expiresAt: _expiresAt, staffGiftId: _staffGiftId, ...entry }) => ({
    ...entry,
    returned: true,
    id: `${traveller.visitId}:${entry.id}`,
    ...(entry.itemId ? { itemId: withRoom(entry.itemId, toLocal) } : {}),
  }));
}

/** A save without what ends when a player leaves this world: their party, their way and their run. */
export function withoutResetFields(save: PlayerSaveData): PlayerSaveData {
  const { character } = save;
  return { ...emptied(save, ['reset']), ...(character ? { character: onlySent(character) as unknown as Character } : {}) };
}

/** What this world keeps of a guest between visits: everything they own went home, or never counted. */
export function emptiedGuest(save: PlayerSaveData): PlayerSaveData {
  const { character } = save;
  return {
    ...emptied(save, ['fresh', 'reset']),
    username: save.username,
    position: save.position,
    ...(save.mapId ? { mapId: save.mapId } : {}),
    craftQueue: { activeStartedAtMs: null, jobs: [] },
    ...(character ? { character: { ...character, gold: 0, inventory: {}, equipment: {} } } : {}),
  };
}

// --- Packing ---

/** Hands out positions in the traveller's `rooms`. */
class RoomList {
  readonly rooms: (RoomAddress | null)[] = [];
  private readonly positions = new Map<string, string>();

  constructor(private readonly places: RoomPlaces) {}

  readonly add: SwapRoom = (roomId) => {
    let position = this.positions.get(roomId);
    if (position === undefined) {
      position = String(this.rooms.push(this.places.addressOf(roomId)) - 1);
      this.positions.set(roomId, position);
    }
    return position;
  };
}

function pack(save: PlayerSaveData, visitId: string, rooms: RoomList, sent: readonly FieldRule[]): Traveller {
  if (!save.character) throw new Error('A player without a character can\'t travel');
  const fields = Object.fromEntries(SAVE_FIELDS.filter(field => sent.includes(FIELD_RULES[field]) && save[field] !== undefined).map(field => [field, save[field]]));
  const { craftQueue, harvestReadyAt } = save;
  return {
    visitId,
    fields: [...KNOWN_FIELDS],
    save: structuredClone({
      ...fields,
      character: { ...onlySent(save.character), inventory: withRoomsInBag(save.character.inventory ?? {}, rooms.add) },
      craftQueue: withRoomsInQueue(withoutCommissionJobs(craftQueue ?? { activeStartedAtMs: null, jobs: [] }), rooms.add),
      ...(harvestReadyAt ? { harvestReadyAt: withRoomsInWaits(harvestReadyAt, rooms.add) } : {}),
    }),
    rooms: rooms.rooms,
  };
}

function onlySent(character: Character): Record<string, unknown> {
  return Object.fromEntries(SENT_CHARACTER_FIELDS.filter(field => character[field] !== undefined).map(field => [field, character[field]]));
}

/** Home's `Bob` is `Bob.east` abroad, and the host's own `Eve.west` is `Eve` there. */
function nameAbroad(name: string, homeWorldId: string, hostWorldId: string): string {
  if (name.endsWith(`.${hostWorldId}`)) return name.slice(0, -hostWorldId.length - 1);
  return name.includes('.') ? name : `${name}.${homeWorldId}`;
}

// --- Rooms ---

function withRoom(itemKey: string, swap: SwapRoom): string {
  const parts = parseItemKey(itemKey);
  return parts?.destinationTileId ? buildItemKey({ ...parts, destinationTileId: swap(parts.destinationTileId) }) : itemKey;
}

function withRoomsInBag(bag: Readonly<Record<string, number>>, swap: SwapRoom): Record<string, number> {
  const swapped = new Map<string, number>();
  for (const [key, count] of Object.entries(bag)) {
    const next = withRoom(key, swap);
    swapped.set(next, (swapped.get(next) ?? 0) + count);
  }
  return Object.fromEntries(swapped);
}

function withRoomsInQueue(queue: CraftQueueState, swap: SwapRoom): CraftQueueState {
  return {
    ...queue,
    jobs: queue.jobs.map(job => ({
      ...job,
      ...(job.targetKey ? { targetKey: withRoom(job.targetKey, swap) } : {}),
      ...(job.insertItemId ? { insertItemId: withRoom(job.insertItemId, swap) } : {}),
      ...(job.destinationTileId ? { destinationTileId: swap(job.destinationTileId) } : {}),
    })),
  };
}

function withRoomsInWaits(waits: Readonly<Record<string, number>>, swap: SwapRoom): Record<string, number> {
  return Object.fromEntries(Object.entries(waits).map(([key, readyAt]) => {
    const id = key.slice(key.indexOf(':') + 1);
    return [key === harvestRoomKey(id) ? harvestRoomKey(swap(id)) : key, readyAt];
  }));
}

/** A room this world lacks gets an id no room has, so a rune to it stays as unusable as one to a deleted room. */
function localRooms({ visitId, rooms }: Traveller, places: RoomPlaces): SwapRoom {
  return (position) => {
    const address = /^\d+$/.test(position) ? rooms[Number(position)] : undefined;
    return (address && places.idAt(address)) ?? `gone-${visitId}-${position}`.slice(0, 64);
  };
}

// --- Laying over ---

type Clean<T> = (value: unknown, reception: Reception) => T | undefined;

/** Saved ids that content no longer has are kept, as in every save. Waits are shortened, never refused. */
const CLEAN: { [F in SentField]: Clean<PlayerSaveData[F]> } = {
  craftQueue: (value, { now }) => {
    const { jobs, activeStartedAtMs } = value as CraftQueueState;
    if (jobs.length === 0) return { activeStartedAtMs: null, jobs };
    return withoutCommissionJobs({ activeStartedAtMs: isFinite(activeStartedAtMs) ? Math.min(activeStartedAtMs, now) : now, jobs }, now);
  },
  potionBelt: value => (Array.isArray(value) ? normalizePotionBelt(value) : undefined),
  loadouts: value => (value === undefined ? undefined : sanitizeLoadouts(value)),
  knownRecipeIds: textList,
  combatPrefs: value => (value === undefined ? undefined : sanitizeCombatPrefs(value)),
  cosmetics: value => Wardrobe.fromSave(value).toSave(),
  victoryPose: value => (isSavedId(value) ? value : undefined),
  mentor: value => (value === true ? true : undefined),
  cutscenes: (value, { now }) => CutsceneProgress.fromSave(value, now).toSave(),
  monsterKills: value => (value === undefined ? undefined : { ...sanitizeKillCounts(value) }),
  clearedDungeons: textList,
  activeElixir: (value, { content, now }) => {
    if (!isJsonObject(value) || typeof value.itemId !== 'string' || !isFinite(value.expiresAtMs)) return undefined;
    const minutes = content.getItem(value.itemId)?.elixir?.durationMinutes ?? MAX_ELIXIR_MINUTES;
    return { itemId: value.itemId, expiresAtMs: Math.min(value.expiresAtMs, now + minutes * 60_000) };
  },
  dice: (value, { now }) => DiceLedger.fromSave(value).toSave(now),
  bossClaims: (value, { content, now }) => {
    const claims = restoreBossClaims(value, content.getAllBossSchedules(), now);
    return claims.size > 0 ? Object.fromEntries(claims) : undefined;
  },
  recallReadyAt: (value, { now }) => (isFinite(value) ? Math.min(value, now + RECALL_COOLDOWN_MS) : undefined),
  harvestReadyAt: (value, { content, now }) => harvestWaitsToSave(restoreHarvestWaits(value, content, now), now),
  completedQuests: value => (Array.isArray(value)
    ? value.filter((entry): entry is CompletedQuestEntry => isJsonObject(entry) && typeof entry.questId === 'string' && typeof entry.completedAt === 'string')
    : undefined),
  weeklyCompletions: value => (isJsonObject(value) ? Object.fromEntries(Object.entries(value).filter((row): row is [string, string] => typeof row[1] === 'string')) : undefined),
};

const CLEAN_CHARACTER: { [F in SentCharacterField]: (value: unknown) => Character[F] } = {
  className: value => value as ClassName,
  level: value => whole(value, 1),
  xp: value => whole(value, 0),
  gold: value => whole(value, 0, MAX_GOLD),
  inventory: value => Object.fromEntries(Object.entries(value as Record<string, number>).map(([key, count]) => [key, Math.floor(count)] as const).filter(([, count]) => count >= 1)),
  equipment: value => Object.fromEntries(DISPLAY_EQUIP_SLOTS.map(slot => [slot, (value as Record<string, string | null>)[slot] || null])),
  skillLoadout: cleanSkills,
  craftLevel: value => whole(value, 1),
  craftXp: value => whole(value, 0),
};

interface Overlay {
  sent: readonly FieldRule[];
  emptied: readonly FieldRule[];
}

/** Works from the table, never from the payload's keys. */
function layOver(base: PlayerSaveData, traveller: Traveller, reception: Reception, { sent, emptied: gone }: Overlay): PlayerSaveData {
  const toLocal = localRooms(traveller, reception.places);
  const save: Record<string, unknown> = { ...emptied(base, gone) };
  const arrived = withLocalRooms(traveller.save, toLocal);
  for (const field of SAVE_FIELDS) {
    if (!sent.includes(FIELD_RULES[field]) || !traveller.fields.includes(field)) continue;
    set(save, field, CLEAN[field as SentField](arrived[field], reception));
  }
  save.character = layOverCharacter(base.character, traveller, arrived.character);
  return structuredClone(save) as unknown as PlayerSaveData;
}

function layOverCharacter(base: Character | undefined, { fields }: Traveller, arrived: Record<string, unknown>): Character {
  const character: Record<string, unknown> = base ? onlySent(base) : {};
  for (const field of SENT_CHARACTER_FIELDS) {
    if (fields.includes(characterFieldName(field))) set(character, field, CLEAN_CHARACTER[field](arrived[field]));
  }
  return withStrayGearInBag(character as unknown as Character, arrived.equipment as Record<string, string | null>);
}

/** An old save may wear something in a slot that is no more. */
function withStrayGearInBag(character: Character, worn: Readonly<Record<string, string | null>>): Character {
  const inventory = { ...character.inventory };
  for (const [slot, itemId] of Object.entries(worn)) {
    if (itemId && !DISPLAY_EQUIP_SLOTS.some(known => known === slot)) inventory[itemId] = (inventory[itemId] ?? 0) + 1;
  }
  return { ...character, inventory };
}

function withLocalRooms(save: Traveller['save'], toLocal: SwapRoom): Traveller['save'] {
  return {
    ...save,
    character: { ...save.character, inventory: withRoomsInBag(save.character.inventory as Record<string, number>, toLocal) },
    craftQueue: withRoomsInQueue(save.craftQueue as CraftQueueState, toLocal),
    ...(isJsonObject(save.harvestReadyAt) ? { harvestReadyAt: withRoomsInWaits(save.harvestReadyAt as Record<string, number>, toLocal) } : {}),
  };
}

/** Fields every save has, as empty as they get. The rest are left out. */
const EMPTY: Partial<PlayerSaveData> = { target: null, movementQueue: [] };

function emptied(save: PlayerSaveData, rules: readonly FieldRule[]): PlayerSaveData {
  const next: Record<string, unknown> = { ...save };
  for (const field of SAVE_FIELDS) if (rules.includes(FIELD_RULES[field])) set(next, field, structuredClone(EMPTY[field]));
  return next as unknown as PlayerSaveData;
}

function set(target: Record<string, unknown>, field: string, value: unknown): void {
  if (value === undefined) delete target[field];
  else target[field] = value;
}

/** What came along on an earlier visit counts only if it comes along again. */
function withBlocks(earlier: PlayerSaveData | null, brought: Readonly<Record<string, BlockLevel>> = {}): Pick<PlayerSaveData, 'blockedUsers' | 'blocksBrought'> {
  const own = Object.entries(earlier?.blockedUsers ?? {}).filter(([name]) => !earlier?.blocksBrought?.includes(name));
  const blocks = new Map(own);
  for (const [name, level] of Object.entries(brought)) {
    if (level === 'all' || (level === 'dm' && !blocks.has(name))) blocks.set(name, level);
  }
  const ownNames = new Set(own.map(([name]) => name));
  return { blockedUsers: Object.fromEntries(blocks), blocksBrought: [...blocks.keys()].filter(name => !ownNames.has(name)) };
}

function laterOf(own: Readonly<Record<string, number>> = {}, brought: Readonly<Record<string, number>> = {}): Record<string, number> | undefined {
  const waits = new Map(Object.entries(own));
  for (const [key, readyAt] of Object.entries(brought)) waits.set(key, Math.max(readyAt, waits.get(key) ?? 0));
  return waits.size > 0 ? Object.fromEntries(waits) : undefined;
}

// --- Reading untrusted values ---

function isReadableCharacter({ className, level, xp, gold, inventory, equipment, craftLevel, craftXp }: Record<string, unknown>): boolean {
  return ALL_CLASS_NAMES.some(name => name === className)
    && [level, xp, gold].every(isFinite)
    && [craftLevel, craftXp].every(value => value === undefined || isFinite(value))
    && isJsonObject(inventory) && Object.values(inventory).every(isFinite)
    && isJsonObject(equipment) && Object.values(equipment).every(itemId => itemId === null || typeof itemId === 'string');
}

function isReadableQueue(queue: unknown): boolean {
  return isJsonObject(queue) && Array.isArray(queue.jobs) && queue.jobs.every(isReadableJob);
}

function isReadableJob(job: unknown): job is CraftJob {
  if (!isJsonObject(job) || typeof job.recipeId !== 'string') return false;
  const { targetKey, insertItemId, destinationTileId, socketIndex, artisan } = job;
  return [targetKey, insertItemId, destinationTileId].every(value => value === undefined || typeof value === 'string')
    && (socketIndex === undefined || Number.isInteger(socketIndex))
    && (artisan === undefined || (isJsonObject(artisan) && typeof artisan.shopId === 'string' && isFinite(artisan.gold)));
}

function isReadableMail(entry: unknown): entry is MailboxEntry {
  if (!isJsonObject(entry) || typeof entry.id !== 'string' || typeof entry.fromUsername !== 'string') return false;
  const { itemId, quantity, gold } = entry;
  const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 1;
  if (itemId === undefined ? quantity !== undefined : !(typeof itemId === 'string' && isCount(quantity))) return false;
  return gold === undefined || isCount(gold);
}

function isRoomAddress(value: unknown): value is RoomAddress {
  return isJsonObject(value) && typeof value.mapId === 'string' && Number.isInteger(value.col) && Number.isInteger(value.row);
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string');
}

function textList(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : undefined;
}

function cleanSkills(value: unknown): SkillLoadout | undefined {
  if (!isJsonObject(value) || !Array.isArray(value.equippedSkills)) return undefined;
  const order = textList(value.actionOrder)?.slice(0, MAX_ACTION_ORDER_LENGTH) ?? [];
  return {
    unlockedSkills: textList(value.unlockedSkills) ?? [],
    equippedSkills: value.equippedSkills.map(skill => (typeof skill === 'string' && skill ? skill : null)),
    ...(order.length > 0 ? { actionOrder: order } : {}),
  };
}

function isFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function whole(value: unknown, least: number, most = Number.MAX_SAFE_INTEGER): number {
  return isFinite(value) ? Math.min(most, Math.max(least, Math.floor(value))) : least;
}
