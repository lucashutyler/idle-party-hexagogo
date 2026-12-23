import { MAX_STACK } from './ItemTypes.js';
import type { ItemDefinition } from './ItemTypes.js';
import type { ItemMaterial } from './ItemVariants.js';
import { MAX_UPGRADE_LEVEL, buildItemKey, maxSocketsFor, parseItemKey, runeKey } from './ItemVariants.js';

export const MAX_CRAFT_QUEUE = 99;
/** Most kinds of room one recipe may name in `stationTypeIds`. */
export const MAX_STATION_TYPES = 5;

/** Success chance by how many craft levels the worker is above the job's requirement: 0, 1, 2, 3+. */
export const CRAFT_SUCCESS_BY_MARGIN = [0.10, 0.25, 0.50, 1];
/** Share of a recipe's craft XP a failed attempt still grants. */
export const FAILED_CRAFT_XP_SHARE = 0.5;

/** Town artisans: a fixed success chance, and lower caps than player crafters. See #461. */
export const ARTISAN_SUCCESS_CHANCE = 0.5;
export const ARTISAN_MAX_UPGRADE = 1;
export const ARTISAN_MAX_SOCKETS = 1;

export interface RecipeIngredient {
  itemId: string;
  quantity: number;
}

export interface RecipeResult {
  itemId: string;
  quantity: number;
}

/** Work done to an item that already exists. See docs/architecture/content.md → Enhancements. */
export type EnhanceAction = 'upgrade' | 'open_socket' | 'insert_gem' | 'remove_gem' | 'enchant' | 'remove_enchant';

export const ENHANCE_ACTIONS: EnhanceAction[] = ['upgrade', 'open_socket', 'insert_gem', 'remove_gem', 'enchant', 'remove_enchant'];

export const ENHANCE_ACTION_LABELS: Record<EnhanceAction, string> = {
  upgrade: 'Upgrade',
  open_socket: 'Open a socket',
  insert_gem: 'Set a gem',
  remove_gem: 'Remove a gem',
  enchant: 'Enchant',
  remove_enchant: 'Remove an enchant',
};

export interface EnhanceSpec {
  action: EnhanceAction;
  /** upgrade: the materials this recipe can work. Empty or absent means any. */
  materials?: ItemMaterial[];
  /** upgrade: the level it raises an item to, 1 to MAX_UPGRADE_LEVEL. */
  toLevel?: number;
}

export interface RecipeDefinition {
  id: string;
  name: string;
  description?: string;
  /** If present, only these classes can craft this recipe. */
  classRestriction?: string[];
  /** Minimum character level to craft; no requirement when omitted. */
  requiredLevel?: number;
  /** Craft level the success chance is measured from; always succeeds when omitted. */
  requiredCraftLevel?: number;
  durationSeconds: number;
  /** Craft skill XP granted on completion. Default 0 if omitted. */
  xpReward?: number;
  ingredients: RecipeIngredient[];
  /** What a making recipe produces. Enhancement recipes have none. */
  result?: RecipeResult;
  /** Set on a recipe that works on an existing item instead of making one. */
  enhance?: EnhanceSpec;
  /** Only players who learned it, from a recipe scroll or a quest, can do it. Town artisans always can. */
  mustLearn?: boolean;
  /** Tile types; the worker must stand in a room of one of them to start the job, not while it runs. Town artisans needn't. */
  stationTypeIds?: string[];
}

/** What the player picks when queueing an enhancement. */
export interface EnhanceChoice {
  /** The item key worked on. */
  targetKey: string;
  /** insert_gem: the gem; enchant: the enchant item. */
  insertItemId?: string;
  /** remove_gem: which socket. */
  socketIndex?: number;
}

/** A queued job. An enhancement job holds its target and insert item until it ends. */
export interface CraftJob extends Partial<EnhanceChoice> {
  recipeId: string;
  /** Work done for another player: the item goes back to `owner` when it ends. */
  commission?: { id: string; owner: string };
  /** Work a town artisan does for this player, paid in gold up front. */
  artisan?: ArtisanOrder;
  /** The room the teleport rune being made will lead to. */
  destinationTileId?: string;
}

export interface ArtisanOrder {
  shopId: string;
  gold: number;
}

/**
 * Per-player FIFO craft queue.
 * `activeStartedAtMs` is the wall-clock start of jobs[0]; subsequent jobs start when
 * the previous one completes. When the queue is empty, activeStartedAtMs is null.
 */
export interface CraftQueueState {
  activeStartedAtMs: number | null;
  jobs: CraftJob[];
}

export function emptyCraftQueue(): CraftQueueState {
  return { activeStartedAtMs: null, jobs: [] };
}

export type EnhanceError =
  | 'no_target'
  | 'not_enhanceable'
  | 'wrong_material'
  | 'wrong_upgrade_level'
  | 'no_socket_room'
  | 'no_empty_socket'
  | 'no_gem'
  | 'no_enchant'
  | 'missing_insert'
  | 'artisan_cap';

export type EnqueueError =
  | 'queue_full'
  | 'unknown_recipe'
  | 'level_too_low'
  | 'craft_level_too_low'
  | 'class_restricted'
  | 'not_learned'
  | 'missing_ingredients'
  | 'wrong_station'
  | 'no_destination'
  | EnhanceError;

/** Player-facing text for each reason a job can't be queued. */
export const ENQUEUE_ERROR_TEXT: Record<EnqueueError | 'no_character' | 'unknown_recipe', string> = {
  no_character: 'Pick a class first.',
  unknown_recipe: 'Unknown recipe.',
  queue_full: 'Craft queue is full.',
  level_too_low: 'You are not high enough level for this recipe.',
  craft_level_too_low: 'Your craft level is too low for this work.',
  class_restricted: 'Your class cannot do this work.',
  not_learned: 'You have not learned this recipe yet.',
  missing_ingredients: 'Missing materials.',
  wrong_station: 'Start this in a kind of room its recipe names, outside a dungeon.',
  no_destination: 'Pick a room you have found for the rune to lead to.',
  no_target: 'Pick an item from your bags to work on.',
  not_enhanceable: 'That item cannot be worked on.',
  wrong_material: 'This work needs an item of a different material.',
  wrong_upgrade_level: 'That item is not at the right upgrade level for this work.',
  no_socket_room: 'That item has no room for another socket.',
  no_empty_socket: 'That item has no empty socket.',
  no_gem: 'That socket holds no gem.',
  no_enchant: 'That item has no enchant to remove.',
  missing_insert: 'Pick a gem or enchant from your bags.',
  artisan_cap: 'Artisans only upgrade to +1 and open the first socket.',
};

export type ItemLookup = (id: string) => ItemDefinition | undefined;

export interface CrafterContext {
  craftLevel?: number;
  /** Required for enhancement recipes. */
  lookup?: ItemLookup;
  /** A town artisan does the work: no class or craft-level gate, artisan caps instead. */
  artisan?: ArtisanOrder;
  knownRecipeIds?: readonly string[];
  /** Tile type of the room the worker stands in; absent in a dungeon. */
  roomTypeId?: string;
  /** The work is only being asked for, so where the worker stands doesn't matter yet. */
  skipStation?: boolean;
  /** For a teleport rune: the room picked for it, once checked. */
  destinationTileId?: string;
}

const MAX_CHOICE_KEY_LENGTH = 200;

/** An EnhanceChoice from untrusted input, or undefined when it isn't one. */
export function parseEnhanceChoice(value: unknown): EnhanceChoice | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const isKey = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_CHOICE_KEY_LENGTH;
  if (!isKey(raw.targetKey)) return undefined;
  const choice: EnhanceChoice = { targetKey: raw.targetKey };
  if (isKey(raw.insertItemId)) choice.insertItemId = raw.insertItemId;
  if (typeof raw.socketIndex === 'number' && Number.isInteger(raw.socketIndex) && raw.socketIndex >= 0) choice.socketIndex = raw.socketIndex;
  return choice;
}

export function isEnhanceRecipe(recipe: RecipeDefinition): recipe is RecipeDefinition & { enhance: EnhanceSpec } {
  return !!recipe.enhance;
}

/** Whether the recipe makes teleport runes, so queueing it needs a room to lead to. */
export function makesRune(recipe: RecipeDefinition, lookup: ItemLookup | undefined): boolean {
  return !recipe.enhance && !!recipe.result && !!lookup?.(recipe.result.itemId)?.rune;
}

/** Chance a job succeeds for a worker at `craftLevel`. 0 when below the requirement. */
export function craftSuccessChance(craftLevel: number, requiredCraftLevel: number | undefined): number {
  if (requiredCraftLevel == null) return 1;
  const margin = Math.floor(craftLevel) - requiredCraftLevel;
  if (margin < 0) return 0;
  return CRAFT_SUCCESS_BY_MARGIN[Math.min(margin, CRAFT_SUCCESS_BY_MARGIN.length - 1)];
}

/** The chance this job succeeds for a worker at `craftLevel`; an artisan's own work has a fixed chance. */
export function jobSuccessChance(recipe: RecipeDefinition, job: CraftJob, craftLevel: number): number {
  if (job.artisan) return recipe.requiredCraftLevel == null ? 1 : ARTISAN_SUCCESS_CHANCE;
  return craftSuccessChance(craftLevel, recipe.requiredCraftLevel);
}

/** Craft XP a finished job grants: full on success, a share on failure, none for an artisan's work. */
export function craftXpFor(recipe: RecipeDefinition, success: boolean, job?: CraftJob): number {
  if (job?.artisan) return 0;
  const xp = recipe.xpReward ?? 0;
  return success ? xp : Math.floor(xp * FAILED_CRAFT_XP_SHARE);
}

/** Whether a town artisan may do this enhancement: upgrades to +1 and a first socket only. */
export function artisanBlock(recipe: RecipeDefinition, choice: EnhanceChoice | undefined): EnhanceError | null {
  const spec = recipe.enhance;
  if (!spec) return null;
  if (spec.action === 'upgrade' && (spec.toLevel ?? 1) > ARTISAN_MAX_UPGRADE) return 'artisan_cap';
  if (spec.action === 'open_socket') {
    const parts = choice?.targetKey ? parseItemKey(choice.targetKey) : null;
    if (parts && parts.sockets.length >= ARTISAN_MAX_SOCKETS) return 'artisan_cap';
  }
  return null;
}

/** Whether a player who learned `knownRecipeIds` has this recipe. One that needn't be learned is everyone's. */
export function knowsRecipe(recipe: RecipeDefinition, knownRecipeIds: readonly string[] | undefined): boolean {
  return !recipe.mustLearn || !!knownRecipeIds?.includes(recipe.id);
}

/** Why the job can't start in a room of this tile type, or null. */
export function stationBlock(recipe: RecipeDefinition, roomTypeId: string | undefined): 'wrong_station' | null {
  if (!recipe.stationTypeIds?.length) return null;
  return roomTypeId !== undefined && recipe.stationTypeIds.includes(roomTypeId) ? null : 'wrong_station';
}

/** What is wrong with a recipe's `stationTypeIds`, from untrusted input. Whether the tile types exist is not checked. */
export function stationProblems(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || !raw.every(id => typeof id === 'string' && id.length > 0)) return ['stationTypeIds must be a list of tile type ids.'];
  if (raw.length === 0 || raw.length > MAX_STATION_TYPES) return [`stationTypeIds needs 1 to ${MAX_STATION_TYPES} tile types; leave it out for a recipe that can be started anywhere.`];
  return new Set(raw).size < raw.length ? ['stationTypeIds names a tile type twice.'] : [];
}

/** Who may do the recipe and whether they know it and are skilled enough, ignoring materials and the queue. */
export function crafterBlock(
  recipe: RecipeDefinition,
  className: string | null,
  level: number,
  craftLevel: number = 1,
  knownRecipeIds?: readonly string[],
): EnqueueError | null {
  if (recipe.requiredLevel != null && level < recipe.requiredLevel) return 'level_too_low';
  if (recipe.classRestriction && recipe.classRestriction.length > 0) {
    if (!className || !recipe.classRestriction.includes(className)) return 'class_restricted';
  }
  if (!knowsRecipe(recipe, knownRecipeIds)) return 'not_learned';
  if (craftSuccessChance(craftLevel, recipe.requiredCraftLevel) <= 0) return 'craft_level_too_low';
  return null;
}

/**
 * Whether an enhancement can be done to `choice.targetKey` as it is now. Doesn't check that the
 * player holds the target or insert; `canQueueRecipe` does.
 */
export function enhanceBlock(spec: EnhanceSpec, choice: EnhanceChoice | undefined, lookup: ItemLookup): EnhanceError | null {
  if (!choice?.targetKey) return 'no_target';
  const parts = parseItemKey(choice.targetKey);
  const target = lookup(choice.targetKey);
  const base = parts ? lookup(parts.baseId) : undefined;
  if (!parts || !target || !base?.equipSlot) return 'not_enhanceable';
  switch (spec.action) {
    case 'upgrade': {
      const toLevel = spec.toLevel ?? parts.upgrade + 1;
      if (spec.materials?.length && (!base.material || !spec.materials.includes(base.material))) return 'wrong_material';
      if (toLevel < 1 || toLevel > MAX_UPGRADE_LEVEL || parts.upgrade !== toLevel - 1) return 'wrong_upgrade_level';
      return null;
    }
    case 'open_socket':
      return parts.sockets.length < maxSocketsFor(base) ? null : 'no_socket_room';
    case 'insert_gem': {
      if (!parts.sockets.includes(null)) return 'no_empty_socket';
      const gem = choice.insertItemId ? lookup(choice.insertItemId) : undefined;
      return gem?.socketable ? null : 'missing_insert';
    }
    case 'remove_gem': {
      const index = choice.socketIndex ?? parts.sockets.findIndex(g => !!g);
      return index >= 0 && !!parts.sockets[index] ? null : 'no_gem';
    }
    case 'enchant': {
      const enchant = choice.insertItemId ? lookup(choice.insertItemId) : undefined;
      return enchant?.enchantment ? null : 'missing_insert';
    }
    case 'remove_enchant':
      return parts.enchantId ? null : 'no_enchant';
  }
}

export function canQueueRecipe(
  recipe: RecipeDefinition,
  inventory: Record<string, number>,
  queue: CraftQueueState,
  className: string | null,
  level: number,
  crafter: CrafterContext = {},
  choice?: EnhanceChoice,
): { ok: true } | { ok: false; reason: EnqueueError } {
  if (queue.jobs.length >= MAX_CRAFT_QUEUE) return { ok: false, reason: 'queue_full' };
  const block = crafter.artisan ? artisanBlock(recipe, choice) : crafterBlock(recipe, className, level, crafter.craftLevel, crafter.knownRecipeIds);
  if (block) return { ok: false, reason: block };
  if (!hasIngredients(recipe, inventory, choice)) return { ok: false, reason: 'missing_ingredients' };
  if (recipe.enhance) {
    if (!crafter.lookup) return { ok: false, reason: 'not_enhanceable' };
    const enhanceErr = enhanceBlock(recipe.enhance, choice, crafter.lookup);
    if (enhanceErr) return { ok: false, reason: enhanceErr };
    if (!choice || (inventory[choice.targetKey] ?? 0) < 1) return { ok: false, reason: 'no_target' };
    if (needsInsert(recipe.enhance) && !holdsInsert(inventory, choice)) return { ok: false, reason: 'missing_insert' };
  }
  const away = crafter.artisan || crafter.skipStation ? null : stationBlock(recipe, crafter.roomTypeId);
  return away ? { ok: false, reason: away } : { ok: true };
}

function needsInsert(spec: EnhanceSpec): boolean {
  return spec.action === 'insert_gem' || spec.action === 'enchant';
}

function holdsInsert(inventory: Record<string, number>, choice: EnhanceChoice): boolean {
  if (!choice.insertItemId) return false;
  const needed = choice.insertItemId === choice.targetKey ? 2 : 1;
  return (inventory[choice.insertItemId] ?? 0) >= needed;
}

function hasIngredients(recipe: RecipeDefinition, inventory: Record<string, number>, choice?: EnhanceChoice): boolean {
  for (const ing of recipe.ingredients) {
    const heldElsewhere = choice && (ing.itemId === choice.targetKey || ing.itemId === choice.insertItemId) ? 1 : 0;
    if ((inventory[ing.itemId] ?? 0) - heldElsewhere < ing.quantity) return false;
  }
  return true;
}

function takeFromInventory(inventory: Record<string, number>, itemId: string, quantity: number): void {
  const next = (inventory[itemId] ?? 0) - quantity;
  if (next <= 0) delete inventory[itemId];
  else inventory[itemId] = next;
}

/** Add up to `quantity`, capped at MAX_STACK. Returns how many fit. */
export function giveToInventory(inventory: Record<string, number>, itemId: string, quantity: number): number {
  const cur = inventory[itemId] ?? 0;
  const fits = Math.max(0, Math.min(MAX_STACK - cur, quantity));
  if (fits > 0) inventory[itemId] = cur + fits;
  return fits;
}

/** Adds what fits, and says what went in and what didn't. */
function storeItems(inventory: Record<string, number>, items: readonly ItemStack[]): { delivered: ItemStack[]; left: ItemStack[] } {
  const delivered: ItemStack[] = [];
  const left: ItemStack[] = [];
  for (const { itemId, quantity } of items) {
    const fits = giveToInventory(inventory, itemId, quantity);
    if (fits > 0) delivered.push({ itemId, quantity: fits });
    if (fits < quantity) left.push({ itemId, quantity: quantity - fits });
  }
  return { delivered, left };
}

/** The items a job holds: its ingredients, plus an enhancement's target and insert. */
export function jobHeldItems(recipe: RecipeDefinition, job: CraftJob): RecipeIngredient[] {
  const held = recipe.ingredients.map(ing => ({ ...ing }));
  if (job.targetKey) held.push({ itemId: job.targetKey, quantity: 1 });
  if (job.insertItemId) held.push({ itemId: job.insertItemId, quantity: 1 });
  return held;
}

/**
 * Append a job to the queue and reserve ingredients (and an enhancement's target and insert) from inventory.
 * Mutates inventory and queue in place.
 */
export function enqueueRecipe(
  recipe: RecipeDefinition,
  inventory: Record<string, number>,
  queue: CraftQueueState,
  className: string | null,
  level: number,
  now: number,
  crafter: CrafterContext = {},
  choice?: EnhanceChoice,
): { ok: true; job: CraftJob } | { ok: false; reason: EnqueueError } {
  const check = canQueueRecipe(recipe, inventory, queue, className, level, crafter, choice);
  if (!check.ok) return check;
  const job = buildJob(recipe, choice);
  if (makesRune(recipe, crafter.lookup)) {
    if (!crafter.destinationTileId || !runeKey(recipe.result!.itemId, crafter.destinationTileId)) return { ok: false, reason: 'no_destination' };
    job.destinationTileId = crafter.destinationTileId;
  }
  if (crafter.artisan) job.artisan = { ...crafter.artisan };
  for (const held of jobHeldItems(recipe, job)) takeFromInventory(inventory, held.itemId, held.quantity);
  pushJob(queue, job, now);
  return { ok: true, job };
}

export function buildJob(recipe: RecipeDefinition, choice?: EnhanceChoice): CraftJob {
  const job: CraftJob = { recipeId: recipe.id };
  if (!recipe.enhance || !choice) return job;
  job.targetKey = choice.targetKey;
  if (needsInsert(recipe.enhance) && choice.insertItemId) job.insertItemId = choice.insertItemId;
  if (recipe.enhance.action === 'remove_gem') {
    const parts = parseItemKey(choice.targetKey);
    job.socketIndex = choice.socketIndex ?? parts?.sockets.findIndex(g => !!g) ?? 0;
  }
  return job;
}

/** Add an already-built job whose items are held elsewhere (a commission's escrow). */
export function pushJob(queue: CraftQueueState, job: CraftJob, now: number): void {
  if (queue.jobs.length === 0) queue.activeStartedAtMs = now;
  queue.jobs.push(job);
}

export interface ItemStack {
  itemId: string;
  quantity: number;
}

/**
 * Remove the job at `index` and return everything it held. Items go back to `inventory`
 * as far as MAX_STACK allows, with the rest in `left`, unless the job is a commission, whose items are returned
 * for the caller to send back to the owner. If the active job (index 0) is cancelled, the next
 * job's start time becomes `now`.
 */
export function cancelJobAt(
  index: number,
  recipes: Record<string, RecipeDefinition>,
  inventory: Record<string, number>,
  queue: CraftQueueState,
  now: number,
): { job: CraftJob; returned: ItemStack[]; left: ItemStack[] } | null {
  if (index < 0 || index >= queue.jobs.length) return null;
  const job = queue.jobs[index];
  const recipe = recipes[job.recipeId];
  const returned = recipe ? jobHeldItems(recipe, job) : heldWithoutRecipe(job);
  queue.jobs.splice(index, 1);
  if (index === 0) {
    queue.activeStartedAtMs = queue.jobs.length > 0 ? now : null;
  }
  const left = job.commission ? [] : storeItems(inventory, returned).left;
  return { job, returned, left };
}

function heldWithoutRecipe(job: CraftJob): ItemStack[] {
  const held: ItemStack[] = [];
  if (job.targetKey) held.push({ itemId: job.targetKey, quantity: 1 });
  if (job.insertItemId) held.push({ itemId: job.insertItemId, quantity: 1 });
  return held;
}

export interface CompletedJobEvent {
  recipeId: string;
  job: CraftJob;
  success: boolean;
  /** What the job hands back: a made item, or the worked item (changed on success) and any removed gem. */
  outputs: ItemStack[];
  /** Outputs actually added to the worker's inventory (none for a commission). */
  delivered: ItemStack[];
  /** Outputs that didn't fit the worker's inventory. */
  left: ItemStack[];
  /** A rune with no room to lead to: none was picked before the recipe made runes, or it is gone. What the job held went back instead. */
  handedBack?: true;
}

/** What a job hands back when it ends. Ingredients are always used up; equipment never is. */
export function jobOutputs(recipe: RecipeDefinition, job: CraftJob, success: boolean, lookup?: ItemLookup): ItemStack[] {
  if (!recipe.enhance) {
    if (!success || !recipe.result) return [];
    const { itemId, quantity } = recipe.result;
    const rune = job.destinationTileId && makesRune(recipe, lookup) ? runeKey(itemId, job.destinationTileId) : null;
    return [{ itemId: rune ?? itemId, quantity }];
  }
  if (!job.targetKey) return [];
  const parts = parseItemKey(job.targetKey);
  if (!success || !parts) return [{ itemId: job.targetKey, quantity: 1 }];
  const out: ItemStack[] = [];
  switch (recipe.enhance.action) {
    case 'upgrade':
      parts.upgrade = Math.min(MAX_UPGRADE_LEVEL, recipe.enhance.toLevel ?? parts.upgrade + 1);
      break;
    case 'open_socket':
      parts.sockets.push(null);
      break;
    case 'insert_gem': {
      const empty = parts.sockets.indexOf(null);
      if (empty >= 0 && job.insertItemId) parts.sockets[empty] = job.insertItemId;
      break;
    }
    case 'remove_gem': {
      const index = job.socketIndex ?? -1;
      const gem = parts.sockets[index];
      if (gem) {
        out.push({ itemId: gem, quantity: 1 });
        parts.sockets[index] = null;
      }
      break;
    }
    case 'enchant':
      parts.enchantId = job.insertItemId ?? parts.enchantId;
      break;
    case 'remove_enchant':
      parts.enchantId = null;
      break;
  }
  return [{ itemId: buildItemKey(parts), quantity: 1 }, ...out];
}

/**
 * Pop completed jobs from the queue. Each job rolls its success from the worker's `craftLevel`;
 * outputs go into `inventory` (commission outputs are only reported). Walks the queue advancing
 * the head's start time as each completes, so offline catch-up can finish many jobs in one call.
 */
export function processCompletions(
  recipes: Record<string, RecipeDefinition>,
  inventory: Record<string, number>,
  queue: CraftQueueState,
  now: number,
  craftLevel: number = 1,
  rng: () => number = Math.random,
  lookup?: ItemLookup,
  canLeadTo: (roomId: string) => boolean = () => true,
): CompletedJobEvent[] {
  const events: CompletedJobEvent[] = [];
  while (queue.jobs.length > 0 && queue.activeStartedAtMs !== null) {
    const head = queue.jobs[0];
    const recipe = recipes[head.recipeId];
    if (!recipe) {
      // Recipe deleted out from under us: hand back what the job held, never lose equipment.
      queue.jobs.shift();
      queue.activeStartedAtMs = queue.jobs.length > 0 ? now : null;
      const outputs = heldWithoutRecipe(head);
      if (outputs.length > 0) events.push(deliver(inventory, head.recipeId, head, false, outputs));
      continue;
    }
    const completesAt = queue.activeStartedAtMs + recipe.durationSeconds * 1000;
    if (completesAt > now) break;
    if (makesRune(recipe, lookup) && !(head.destinationTileId && canLeadTo(head.destinationTileId))) {
      events.push({ ...deliver(inventory, recipe.id, head, false, jobHeldItems(recipe, head)), handedBack: true });
    } else {
      const success = rng() < jobSuccessChance(recipe, head, craftLevel);
      events.push(deliver(inventory, recipe.id, head, success, jobOutputs(recipe, head, success, lookup)));
    }
    queue.jobs.shift();
    queue.activeStartedAtMs = queue.jobs.length > 0 ? completesAt : null;
  }
  return events;
}

function deliver(
  inventory: Record<string, number>,
  recipeId: string,
  job: CraftJob,
  success: boolean,
  outputs: ItemStack[],
): CompletedJobEvent {
  const stored = job.commission ? { delivered: [], left: [] } : storeItems(inventory, outputs);
  return { recipeId, job, success, outputs, ...stored };
}

export interface ActiveJobProgress {
  recipeId: string;
  startedAtMs: number;
  durationMs: number;
  elapsedMs: number;
  remainingMs: number;
}

export function getActiveJobProgress(
  recipes: Record<string, RecipeDefinition>,
  queue: CraftQueueState,
  now: number,
): ActiveJobProgress | null {
  if (queue.jobs.length === 0 || queue.activeStartedAtMs === null) return null;
  const head = queue.jobs[0];
  const recipe = recipes[head.recipeId];
  if (!recipe) return null;
  const durationMs = recipe.durationSeconds * 1000;
  const elapsedMs = Math.max(0, Math.min(durationMs, now - queue.activeStartedAtMs));
  return {
    recipeId: head.recipeId,
    startedAtMs: queue.activeStartedAtMs,
    durationMs,
    elapsedMs,
    remainingMs: Math.max(0, durationMs - elapsedMs),
  };
}

/** Filter recipes to those visible to a player (class + always-show shared recipes). */
export function getVisibleRecipes(
  recipes: Record<string, RecipeDefinition>,
  className: string | null,
): RecipeDefinition[] {
  const out: RecipeDefinition[] = [];
  for (const recipe of Object.values(recipes)) {
    if (recipe.classRestriction && recipe.classRestriction.length > 0) {
      if (!className || !recipe.classRestriction.includes(className)) continue;
    }
    out.push(recipe);
  }
  return out;
}

/** Item keys in `inventory` an enhancement recipe could work on right now. */
export function enhanceTargets(
  recipe: RecipeDefinition,
  inventory: Record<string, number>,
  lookup: ItemLookup,
): string[] {
  if (!recipe.enhance) return [];
  const spec = recipe.enhance;
  return Object.keys(inventory).filter(key => {
    if ((inventory[key] ?? 0) < 1) return false;
    const err = enhanceBlock(spec, { targetKey: key, insertItemId: '__any__' }, id => (id === '__any__' ? ANY_INSERT : lookup(id)));
    return err === null;
  });
}

const ANY_INSERT: ItemDefinition = { id: '__any__', name: '', rarity: 'common', socketable: true, enchantment: true };

const SEED_UPGRADE_LEVELS = [
  { toLevel: 1, requiredCraftLevel: 1, durationSeconds: 60, pelts: 2, xp: 15 },
  { toLevel: 2, requiredCraftLevel: 3, durationSeconds: 120, pelts: 4, xp: 25 },
  { toLevel: 3, requiredCraftLevel: 5, durationSeconds: 240, pelts: 8, xp: 40 },
];

function seedUpgrades(prefix: string, name: string, className: string, materials: ItemMaterial[], verb: string): Record<string, RecipeDefinition> {
  const out: Record<string, RecipeDefinition> = {};
  for (const lvl of SEED_UPGRADE_LEVELS) {
    const id = `${prefix}_plus_${lvl.toLevel}`;
    out[id] = {
      id,
      name: `${name} +${lvl.toLevel}`,
      description: `${verb} ${materials.join(' or ')} gear to +${lvl.toLevel}.`,
      classRestriction: [className],
      requiredCraftLevel: lvl.requiredCraftLevel,
      durationSeconds: lvl.durationSeconds,
      xpReward: lvl.xp,
      ingredients: [{ itemId: 'mangy_pelt', quantity: lvl.pelts }],
      enhance: { action: 'upgrade', materials, toLevel: lvl.toLevel },
    };
  }
  return out;
}

export const SEED_RECIPES: Record<string, RecipeDefinition> = {
  reinforced_leather_vest: {
    id: 'reinforced_leather_vest',
    name: 'Reinforced Leather Vest',
    description: 'Stitch a vest from cured pelts.',
    classRestriction: ['Knight'],
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 5 }],
    result: { itemId: 'leather_vest', quantity: 1 },
  },
  shortbow_assembly: {
    id: 'shortbow_assembly',
    name: 'Shortbow Assembly',
    description: 'Carve a shortbow from sinew and bone.',
    classRestriction: ['Archer'],
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'short_bow', quantity: 1 },
  },
  blessed_prayer_beads: {
    id: 'blessed_prayer_beads',
    name: 'Blessed Prayer Beads',
    description: 'String beads with a quiet blessing.',
    classRestriction: ['Priest'],
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 4 }],
    result: { itemId: 'prayer_beads', quantity: 1 },
  },
  carved_gnarled_wand: {
    id: 'carved_gnarled_wand',
    name: 'Carved Gnarled Wand',
    description: 'Whittle a focus from twisted wood.',
    classRestriction: ['Mage'],
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 4 }],
    result: { itemId: 'gnarled_wand', quantity: 1 },
  },
  brew_lesser_red_potion: {
    id: 'brew_lesser_red_potion',
    name: 'Brew Lesser Red Potion',
    description: 'Distill a basic red brew from a tattered pelt.',
    classRestriction: ['Mage'],
    durationSeconds: 30,
    xpReward: 10,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 1 }],
    result: { itemId: 'lesser_red_potion', quantity: 1 },
  },
  brew_bitter_antidote: {
    id: 'brew_bitter_antidote',
    name: 'Brew Bitter Antidote',
    description: 'A sharp tonic that clears poison and curses.',
    classRestriction: ['Mage'],
    requiredCraftLevel: 2,
    durationSeconds: 45,
    xpReward: 12,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 2 }],
    result: { itemId: 'bitter_antidote', quantity: 1 },
  },
  brew_phoenix_draught: {
    id: 'brew_phoenix_draught',
    name: 'Brew Phoenix Draught',
    description: 'Embers in a bottle, for the moment you fall.',
    classRestriction: ['Mage'],
    requiredCraftLevel: 4,
    durationSeconds: 120,
    xpReward: 30,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 6 }],
    result: { itemId: 'phoenix_draught', quantity: 1 },
  },
  brew_ironhide_elixir: {
    id: 'brew_ironhide_elixir',
    name: 'Brew Ironhide Elixir',
    description: 'For Knights: tougher skin for half an hour.',
    classRestriction: ['Mage'],
    requiredCraftLevel: 2,
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'ironhide_elixir', quantity: 1 },
  },
  brew_quickdraw_elixir: {
    id: 'brew_quickdraw_elixir',
    name: 'Brew Quickdraw Elixir',
    description: 'For Archers: faster skills for half an hour.',
    classRestriction: ['Mage'],
    requiredCraftLevel: 2,
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'quickdraw_elixir', quantity: 1 },
  },
  brew_devotion_elixir: {
    id: 'brew_devotion_elixir',
    name: 'Brew Devotion Elixir',
    description: 'For Priests: steadier under fire for half an hour.',
    classRestriction: ['Mage'],
    requiredCraftLevel: 2,
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'devotion_elixir', quantity: 1 },
  },
  brew_sages_elixir: {
    id: 'brew_sages_elixir',
    name: "Brew Sage's Elixir",
    description: 'For Mages: sharper spells for half an hour.',
    classRestriction: ['Mage'],
    requiredCraftLevel: 2,
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'sages_elixir', quantity: 1 },
  },
  brew_troubadours_elixir: {
    id: 'brew_troubadours_elixir',
    name: "Brew Troubadour's Elixir",
    description: 'For Bards: more stamina for half an hour.',
    classRestriction: ['Mage'],
    requiredCraftLevel: 2,
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'troubadours_elixir', quantity: 1 },
  },
  tin_whistle_craft: {
    id: 'tin_whistle_craft',
    name: 'Tin Whistle',
    description: 'Hammer a whistle from scrap tin.',
    classRestriction: ['Bard'],
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 4 }],
    result: { itemId: 'tin_whistle', quantity: 1 },
  },
  cut_rough_garnet: {
    id: 'cut_rough_garnet',
    name: 'Cut Rough Garnet',
    description: 'A red gem that sharpens any weapon or armor it is set in.',
    classRestriction: ['Bard'],
    requiredCraftLevel: 1,
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'rough_garnet', quantity: 1 },
  },
  cut_rough_quartz: {
    id: 'cut_rough_quartz',
    name: 'Cut Rough Quartz',
    description: 'A clear gem that hardens what it is set in.',
    classRestriction: ['Bard'],
    requiredCraftLevel: 1,
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'rough_quartz', quantity: 1 },
  },
  cut_rough_lapis: {
    id: 'cut_rough_lapis',
    name: 'Cut Rough Lapis',
    description: 'A blue gem that turns aside magic.',
    classRestriction: ['Bard'],
    requiredCraftLevel: 1,
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'rough_lapis', quantity: 1 },
  },
  inscribe_rune_of_warding: {
    id: 'inscribe_rune_of_warding',
    name: 'Inscribe Rune of Warding',
    description: 'An enchant that turns aside a little magic.',
    classRestriction: ['Priest'],
    requiredCraftLevel: 1,
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'rune_of_warding', quantity: 1 },
  },
  inscribe_rune_of_valor: {
    id: 'inscribe_rune_of_valor',
    name: 'Inscribe Rune of Valor',
    description: 'An enchant that steadies the hand.',
    classRestriction: ['Priest'],
    requiredCraftLevel: 1,
    durationSeconds: 60,
    xpReward: 15,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    result: { itemId: 'rune_of_valor', quantity: 1 },
  },
  forge_socket_pick: {
    id: 'forge_socket_pick',
    name: 'Forge Socket Pick',
    description: 'A fine tool for prying a gem out of its socket.',
    classRestriction: ['Knight'],
    durationSeconds: 30,
    xpReward: 5,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 1 }],
    result: { itemId: 'socket_pick', quantity: 1 },
  },
  ...seedUpgrades('rivet', 'Rivet', 'Knight', ['leather', 'wood'], 'Rivet and temper'),
  ...seedUpgrades('pad', 'Pad and Strap', 'Archer', ['metal'], 'Pad and strap'),
  ...seedUpgrades('embroider', 'Embroider', 'Bard', ['cloth'], 'Embroider and line'),
  drill_socket: {
    id: 'drill_socket',
    name: 'Drill a Socket',
    description: 'Open a socket in any gear, ready for a gem.',
    classRestriction: ['Knight'],
    requiredCraftLevel: 2,
    durationSeconds: 120,
    xpReward: 20,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 3 }],
    enhance: { action: 'open_socket' },
  },
  pry_gem: {
    id: 'pry_gem',
    name: 'Pry Out a Gem',
    description: 'Take a gem back out of its socket. A failure uses up the pick and leaves the gem in place.',
    classRestriction: ['Knight'],
    requiredCraftLevel: 2,
    durationSeconds: 90,
    xpReward: 10,
    ingredients: [{ itemId: 'socket_pick', quantity: 1 }],
    enhance: { action: 'remove_gem' },
  },
  set_gem: {
    id: 'set_gem',
    name: 'Set a Gem',
    description: 'Press a gem into an open socket. A failure loses the gem.',
    durationSeconds: 30,
    xpReward: 5,
    ingredients: [],
    enhance: { action: 'insert_gem' },
  },
  enchant_gear: {
    id: 'enchant_gear',
    name: 'Enchant Gear',
    description: 'Bind an enchant to any gear, replacing the one it had.',
    classRestriction: ['Priest'],
    requiredCraftLevel: 2,
    durationSeconds: 120,
    xpReward: 20,
    ingredients: [],
    enhance: { action: 'enchant' },
  },
  cleanse_enchant: {
    id: 'cleanse_enchant',
    name: 'Cleanse an Enchant',
    description: 'Lift the enchant off a piece of gear.',
    classRestriction: ['Priest'],
    durationSeconds: 60,
    xpReward: 5,
    ingredients: [],
    enhance: { action: 'remove_enchant' },
  },
  patched_cloak: {
    id: 'patched_cloak',
    name: 'Patched Cloak',
    description: 'Patch together a cloak from spare hides.',
    durationSeconds: 30,
    xpReward: 5,
    ingredients: [{ itemId: 'mangy_pelt', quantity: 2 }],
    result: { itemId: 'moth_eaten_cloak', quantity: 1 },
  },
};
