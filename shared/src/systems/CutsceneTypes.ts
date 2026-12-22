import { isValidAssetId } from '../assets/AssetKinds.js';
import { ALL_CLASS_NAMES } from './CharacterStats.js';
import { CUTSCENE_STEP_INFO, CUTSCENE_TRIGGER_INFO } from './CutsceneCatalog.js';

/** A moment that plays a scene. What each one means: `CUTSCENE_TRIGGER_INFO`. */
export type CutsceneTrigger =
  | { kind: 'class_chosen'; className?: string }
  | { kind: 'enter_room'; roomId: string }
  | { kind: 'enter_zone'; zoneId: string }
  | { kind: 'enter_map'; mapId: string }
  | { kind: 'npc_talk'; npcId: string }
  | { kind: 'quest_accepted' | 'quest_ready' | 'quest_turned_in'; questId: string }
  | { kind: 'meet_monster' | 'kill_monster'; monsterId: string }
  /** Floor 1 is entering the dungeon. */
  | { kind: 'dungeon_floor'; dungeonId: string; floor: number }
  | { kind: 'dungeon_cleared'; dungeonId: string }
  | { kind: 'reach_level'; level: number }
  | { kind: 'get_item'; itemId: string };

export type CutsceneTriggerKind = CutsceneTrigger['kind'];

export const CUTSCENE_ART_KINDS = ['cutscene', 'room-bg', 'combat-bg', 'zone', 'npc', 'monster', 'class', 'henchman'] as const;

export type CutsceneArtKind = (typeof CUTSCENE_ART_KINDS)[number];

export type CutsceneArt =
  | { kind: CutsceneArtKind; id: string }
  /** The viewer's own class portrait. Cast only. */
  | { kind: 'player' };

export interface CutsceneActor {
  id: string;
  /** Portrait kind 'player' shows the viewer's name instead. */
  name: string;
  portrait: CutsceneArt;
}

export interface CutsceneLayer {
  art: CutsceneArt;
  /** 0 (default) moves with the camera, 1 stays still. */
  depth?: number;
}

export const CUTSCENE_PLACES = ['left', 'center', 'right'] as const;
export type CutscenePlace = (typeof CUTSCENE_PLACES)[number];

export const CUTSCENE_MOVES = ['slide', 'fade'] as const;
export type CutsceneMove = (typeof CUTSCENE_MOVES)[number];

export const CUTSCENE_VEILS = ['clear', 'black', 'white'] as const;
export type CutsceneVeil = (typeof CUTSCENE_VEILS)[number];

interface CutsceneStepBase {
  id: string;
  /** The next step starts at once. */
  together?: true;
}

export type CutsceneStep = CutsceneStepBase & (
  /** Back to front. 0 seconds is a cut. */
  | { kind: 'backdrop'; layers: CutsceneLayer[]; seconds?: number; alt?: string }
  /** The focus point in percent of the art. */
  | { kind: 'camera'; x: number; y: number; zoom: number; seconds?: number }
  | { kind: 'fade'; to: CutsceneVeil; seconds?: number }
  | { kind: 'enter'; actorId: string; at: CutscenePlace; by?: CutsceneMove }
  | { kind: 'leave'; actorId: string; by?: CutsceneMove }
  /** No actor is narration. Waits for a tap. */
  | { kind: 'say'; actorId?: string; text: string }
  | { kind: 'wait'; seconds: number });

export type CutsceneStepKind = CutsceneStep['kind'];

/** See docs/architecture/content.md → Cutscenes. */
export interface CutsceneDefinition {
  id: string;
  name: string;
  /** Any of them plays it. */
  triggers: CutsceneTrigger[];
  /** Absent: once per player. */
  repeat?: { everyMinutes: number };
  cast: CutsceneActor[];
  steps: CutsceneStep[];
}

/** What players receive: triggers name other content, so they stay on the server. */
export type CutsceneScript = Pick<CutsceneDefinition, 'id' | 'name' | 'cast' | 'steps'>;

/** Which showing of a scene this is: a repeating one comes back with the same id and a later `at`. */
export interface CutsceneShowing {
  id: string;
  /** When the player reached it. */
  at: number;
}

/** Absent parts have nothing to say. */
export interface ClientCutscenes {
  /** The scene to play next. Turning automatic scenes off, a deploy or old age can also take it away. */
  next?: CutsceneShowing;
  /** Absent: scenes play on their own. */
  autoPlay?: false;
}

/** A scene the player has reached, as their Codex lists it. */
export interface CodexCutscene extends CutsceneShowing {
  name: string;
  watched: boolean;
}

export interface CutsceneSaveData {
  /** By scene id. */
  reached?: Record<string, { at: number; watched?: true }>;
  /** Scenes waiting to play, oldest first. Each is in `reached`. */
  pending?: string[];
  /** Absent: on. */
  autoPlay?: false;
}

export interface ClientRequestCutsceneMessage {
  type: 'request_cutscene';
  cutsceneId: string;
}

/** The scene was watched or skipped. `at` is the showing's, from the state or the Codex. */
export interface ClientAckCutsceneMessage {
  type: 'ack_cutscene';
  cutsceneId: string;
  at: number;
  /** Nobody was there: it stops waiting, but stays unwatched. */
  left?: true;
}

/** The player opened a conversation with the NPC in their room. */
export interface ClientNpcTalkedMessage {
  type: 'npc_talked';
  npcId: string;
}

export interface ClientSetCutsceneAutoplayMessage {
  type: 'set_cutscene_autoplay';
  enabled: boolean;
}

export interface ServerCutsceneMessage {
  type: 'cutscene';
  cutsceneId: string;
  /** Null for a scene that is unknown, deleted or not reached: the three can't be told apart. */
  scene: CutsceneScript | null;
}

/** Sent to all of the player's tabs. The only sign that a scene still on screen elsewhere should close. */
export interface ServerCutsceneWatchedMessage {
  type: 'cutscene_watched';
  cutsceneId: string;
  at: number;
}

export const MAX_CUTSCENE_ID = 100;
export const MAX_CUTSCENE_NAME = 60;
export const MAX_CUTSCENE_ACTOR_NAME = 40;
export const MAX_CUTSCENE_ALT = 200;
export const MAX_CUTSCENE_LINE = 300;
export const MAX_CUTSCENE_STEPS = 60;
export const MAX_CUTSCENE_CAST = 8;
export const MAX_CUTSCENE_LAYERS = 4;
export const MAX_CUTSCENE_TRIGGERS = 4;
export const MAX_CUTSCENE_SECONDS = 10;
export const DEFAULT_CUTSCENE_SECONDS = 0.6;
export const DEFAULT_CUTSCENE_CAMERA_SECONDS = 2;
export const MIN_CUTSCENE_ZOOM = 1;
export const MAX_CUTSCENE_ZOOM = 3;
export const MIN_CUTSCENE_REPEAT_MINUTES = 60;
export const MAX_CUTSCENE_REPEAT_MINUTES = 43_200;
export const MAX_CUTSCENE_JSON = 40_000;
export const MAX_CUTSCENES = 500;

/** Stands for the viewer's name in a `say` text. */
export const CUTSCENE_PLAYER_TOKEN = '{player}';

export function cutsceneLineText(text: string, playerName: string): string {
  return text.split(CUTSCENE_PLAYER_TOKEN).join(playerName);
}

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasKey(table: object, key: unknown): key is string {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);
}

function isTextUpTo(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= max;
}

function isBetween(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isWhole(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && isBetween(value, min, max);
}

function idProblem(value: unknown, label: string): string[] {
  const fine = isTextUpTo(value, MAX_CUTSCENE_ID) && !(value in Object.prototype);
  return fine ? [] : [`${label} must be text of 1 to ${MAX_CUTSCENE_ID} characters, and not a reserved word.`];
}

function unknownFields(value: Fields, known: readonly string[], label: string): string[] {
  const extra = Object.keys(value).filter(key => !known.includes(key));
  return extra.length > 0 ? [`${label} has unknown field(s): ${extra.join(', ')}.`] : [];
}

/** Problems of each entry of a list, or of the list itself. */
function listProblems(value: unknown, label: string, min: number, max: number, check: (entry: Fields, index: number) => string[]): string[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    return [`${label} must be a list of ${min} to ${max}.`];
  }
  return value.flatMap((entry, index) => (isFields(entry) ? check(entry, index) : [`${label} entry ${index} must be an object.`]));
}

function duplicateProblems(value: unknown, label: string): string[] {
  const ids: unknown[] = Array.isArray(value) ? value.filter(isFields).map(entry => entry.id) : [];
  const repeated = ids.filter((id, i) => typeof id === 'string' && ids.indexOf(id) !== i);
  return repeated.length > 0 ? [`${label} ids must be unique; used twice: ${[...new Set(repeated)].join(', ')}.`] : [];
}

function triggerProblems(trigger: Fields, index: number): string[] {
  const label = `trigger ${index}`;
  if (!hasKey(CUTSCENE_TRIGGER_INFO, trigger.kind)) {
    return [`${label} kind must be one of ${Object.keys(CUTSCENE_TRIGGER_INFO).join(', ')}.`];
  }
  const { fields, target } = CUTSCENE_TRIGGER_INFO[trigger.kind as CutsceneTriggerKind];
  const problems = unknownFields(trigger, ['kind', ...Object.keys(fields)], label);
  if (target) problems.push(...(isTextUpTo(trigger[target.field], 500) ? [] : [`${label} (${trigger.kind}) needs ${target.field}.`]));
  if (trigger.kind === 'dungeon_floor' && !isWhole(trigger.floor, 1, 1000)) problems.push(`${label} floor must be a whole number of 1 or more.`);
  if (trigger.kind === 'reach_level' && !isWhole(trigger.level, 2, 1000)) problems.push(`${label} level must be a whole number of 2 or more.`);
  if (trigger.kind === 'class_chosen' && trigger.className !== undefined && !isClassName(trigger.className)) {
    problems.push(`${label} className must be one of ${ALL_CLASS_NAMES.join(', ')}.`);
  }
  return problems;
}

function isClassName(value: unknown): boolean {
  return (ALL_CLASS_NAMES as readonly unknown[]).includes(value);
}

function artProblems(art: unknown, label: string, allowPlayer: boolean): string[] {
  if (!isFields(art)) return [`${label} must be an object with a kind.`];
  if (art.kind === 'player') {
    return allowPlayer ? unknownFields(art, ['kind'], label) : [`${label} can't be kind 'player', which is only for the cast.`];
  }
  if (!(CUTSCENE_ART_KINDS as readonly unknown[]).includes(art.kind)) {
    return [`${label} kind must be one of ${[...CUTSCENE_ART_KINDS, ...(allowPlayer ? ['player'] : [])].join(', ')}.`];
  }
  const problems = unknownFields(art, ['kind', 'id'], label);
  if (art.kind === 'class') {
    if (!isClassName(art.id)) problems.push(`${label} id must be one of ${ALL_CLASS_NAMES.join(', ')}.`);
  } else if (typeof art.id !== 'string' || !isValidAssetId(art.id)) {
    problems.push(`${label} needs an artwork id: letters, digits, spaces, '_', '-' and '.', at most 128 characters.`);
  }
  return problems;
}

function actorProblems(actor: Fields, index: number): string[] {
  const label = `cast ${index}`;
  return [
    ...unknownFields(actor, ['id', 'name', 'portrait'], label),
    ...idProblem(actor.id, `${label} id`),
    ...(isTextUpTo(actor.name, MAX_CUTSCENE_ACTOR_NAME) ? [] : [`${label} name must be 1 to ${MAX_CUTSCENE_ACTOR_NAME} characters.`]),
    ...artProblems(actor.portrait, `${label} portrait`, true),
  ];
}

function layerProblems(layer: Fields, label: string): string[] {
  return [
    ...unknownFields(layer, ['art', 'depth'], label),
    ...artProblems(layer.art, `${label} art`, false),
    ...(layer.depth === undefined || isBetween(layer.depth, 0, 1) ? [] : [`${label} depth must be from 0 to 1.`]),
  ];
}

function oneOf(value: unknown, allowed: readonly string[], label: string): string[] {
  return (allowed as readonly unknown[]).includes(value) ? [] : [`${label} must be one of ${allowed.join(', ')}.`];
}

function stepProblems(step: Fields, index: number, actorIds: ReadonlySet<unknown>): string[] {
  const label = `step ${index}${typeof step.id === 'string' ? ` ('${step.id}')` : ''}`;
  if (!hasKey(CUTSCENE_STEP_INFO, step.kind)) {
    return [`${label} kind must be one of ${Object.keys(CUTSCENE_STEP_INFO).join(', ')}.`];
  }
  const kind = step.kind as CutsceneStepKind;
  const problems = [
    ...unknownFields(step, ['id', 'kind', 'together', ...Object.keys(CUTSCENE_STEP_INFO[kind].fields)], label),
    ...idProblem(step.id, `${label} id`),
  ];
  if (step.together !== undefined && step.together !== true) problems.push(`${label} together must be true or left out.`);
  if ((kind === 'wait' || step.seconds !== undefined) && !isBetween(step.seconds, 0, MAX_CUTSCENE_SECONDS)) {
    problems.push(`${label} seconds must be from 0 to ${MAX_CUTSCENE_SECONDS}.`);
  }
  if (kind === 'enter' || kind === 'leave' || (kind === 'say' && step.actorId !== undefined)) {
    if (!actorIds.has(step.actorId)) problems.push(`${label} actorId names nobody in the cast.`);
  }
  if ((kind === 'enter' || kind === 'leave') && step.by !== undefined) problems.push(...oneOf(step.by, CUTSCENE_MOVES, `${label} by`));

  switch (kind) {
    case 'backdrop':
      problems.push(...listProblems(step.layers, `${label} layers`, 1, MAX_CUTSCENE_LAYERS, (layer, i) => layerProblems(layer, `${label} layer ${i}`)));
      if (step.alt !== undefined && !isTextUpTo(step.alt, MAX_CUTSCENE_ALT)) problems.push(`${label} alt must be 1 to ${MAX_CUTSCENE_ALT} characters.`);
      break;
    case 'camera':
      for (const axis of ['x', 'y']) if (!isBetween(step[axis], 0, 100)) problems.push(`${label} ${axis} must be from 0 to 100.`);
      if (!isBetween(step.zoom, MIN_CUTSCENE_ZOOM, MAX_CUTSCENE_ZOOM)) problems.push(`${label} zoom must be from ${MIN_CUTSCENE_ZOOM} to ${MAX_CUTSCENE_ZOOM}.`);
      break;
    case 'fade':
      problems.push(...oneOf(step.to, CUTSCENE_VEILS, `${label} to`));
      break;
    case 'enter':
      problems.push(...oneOf(step.at, CUTSCENE_PLACES, `${label} at`));
      break;
    case 'say':
      if (!isTextUpTo(step.text, MAX_CUTSCENE_LINE)) problems.push(`${label} text must be 1 to ${MAX_CUTSCENE_LINE} characters.`);
      if (step.together !== undefined) problems.push(`${label} can't be together: a line waits for a tap.`);
      break;
    case 'leave':
    case 'wait':
      break;
  }
  return problems;
}

function sequenceProblems(steps: readonly unknown[]): string[] {
  const problems: string[] = [];
  const list = steps.filter(isFields);
  const last = list[list.length - 1];
  if (last && last.together !== undefined && last.kind !== 'say') problems.push('the last step can\'t be together: nothing follows it.');
  if (!list.some(step => step.kind === 'say' || step.kind === 'backdrop')) problems.push('needs at least one say or backdrop step.');

  const places = new Map<unknown, unknown>();
  steps.forEach((step, index) => {
    if (!isFields(step)) return;
    if (step.kind === 'enter') {
      const taken = [...places].find(([actorId, at]) => at === step.at && actorId !== step.actorId);
      if (taken) problems.push(`step ${index} ('${String(step.id)}') enters at ${String(step.at)}, where '${String(taken[0])}' still stands.`);
      places.set(step.actorId, step.at);
    } else if (step.kind === 'leave') {
      places.delete(step.actorId);
    }
  });
  return problems;
}

function repeatProblems(repeat: unknown, triggers: unknown): string[] {
  if (repeat === undefined) return [];
  if (!isFields(repeat)) return ['repeat must be {everyMinutes}, or left out.'];
  const problems = unknownFields(repeat, ['everyMinutes'], 'repeat');
  if (!isWhole(repeat.everyMinutes, MIN_CUTSCENE_REPEAT_MINUTES, MAX_CUTSCENE_REPEAT_MINUTES)) {
    problems.push(`repeat.everyMinutes must be a whole number from ${MIN_CUTSCENE_REPEAT_MINUTES} to ${MAX_CUTSCENE_REPEAT_MINUTES}.`);
  }
  const kinds = Array.isArray(triggers) ? triggers.filter(isFields).map(trigger => trigger.kind) : [];
  const once = kinds.filter(kind => hasKey(CUTSCENE_TRIGGER_INFO, kind) && CUTSCENE_TRIGGER_INFO[kind as CutsceneTriggerKind].once);
  if (once.length > 0 && once.length === kinds.length) problems.push(`can't repeat: ${[...new Set(once)].join(', ')} only counts the first time.`);
  return problems;
}

function jsonLength(value: unknown): number {
  try {
    return JSON.stringify(value).length;
  } catch {
    return Infinity;
  }
}

/** What is wrong with a scene on its own, whatever it is handed. Empty when it can be saved. */
export function cutsceneProblems(scene: unknown): string[] {
  if (!isFields(scene)) return ['must be an object.'];
  if (jsonLength(scene) > MAX_CUTSCENE_JSON) return [`must be at most ${MAX_CUTSCENE_JSON} characters of JSON in all.`];
  const actorIds = new Set(Array.isArray(scene.cast) ? scene.cast.filter(isFields).map(actor => actor.id) : []);
  return [
    ...unknownFields(scene, ['id', 'name', 'triggers', 'repeat', 'cast', 'steps'], 'the scene'),
    ...idProblem(scene.id, 'id'),
    ...(isTextUpTo(scene.name, MAX_CUTSCENE_NAME) ? [] : [`name must be 1 to ${MAX_CUTSCENE_NAME} characters.`]),
    ...listProblems(scene.triggers, 'triggers', 0, MAX_CUTSCENE_TRIGGERS, triggerProblems),
    ...repeatProblems(scene.repeat, scene.triggers),
    ...listProblems(scene.cast, 'cast', 0, MAX_CUTSCENE_CAST, actorProblems),
    ...duplicateProblems(scene.cast, 'cast'),
    ...listProblems(scene.steps, 'steps', 1, MAX_CUTSCENE_STEPS, (step, index) => stepProblems(step, index, actorIds)),
    ...duplicateProblems(scene.steps, 'step'),
    ...(Array.isArray(scene.steps) ? sequenceProblems(scene.steps) : []),
  ];
}

/** Why one more scene doesn't fit, or null. */
export function cutsceneCountProblem(count: number): string | null {
  return count > MAX_CUTSCENES ? `There can be at most ${MAX_CUTSCENES} cutscenes; this would make ${count}.` : null;
}

/** The lowest free `s1`, `s2`, … */
export function nextCutsceneStepId(steps: readonly unknown[]): string {
  const used = new Set(steps.filter(isFields).map(step => step.id));
  let n = 1;
  while (used.has(`s${n}`)) n++;
  return `s${n}`;
}

/** The scene with an id on every step that has none. Anything malformed comes back as it was, for `cutsceneProblems` to refuse. */
export function withCutsceneStepIds<T>(scene: T): T {
  if (!isFields(scene) || !Array.isArray(scene.steps)) return scene;
  const steps: unknown[] = [...scene.steps];
  steps.forEach((step, index) => {
    if (isFields(step) && step.id === undefined) steps[index] = { ...step, id: nextCutsceneStepId(steps) };
  });
  return { ...scene, steps };
}

function entriesOf(value: unknown): Fields[] {
  return Array.isArray(value) ? value.filter(isFields) : [];
}

/** A scene's triggers, leaving out what a damaged file has instead of them. */
export function cutsceneTriggers(scene: CutsceneDefinition): CutsceneTrigger[] {
  return entriesOf(scene?.triggers) as unknown as CutsceneTrigger[];
}

/** Every picture a scene names, portraits first. Like `cutsceneTriggers`, safe on a damaged scene. */
export function cutsceneArts(scene: Pick<CutsceneDefinition, 'cast' | 'steps'>): CutsceneArt[] {
  const arts = [
    ...entriesOf(scene?.cast).map(actor => actor.portrait),
    ...entriesOf(scene?.steps).flatMap(step => (step.kind === 'backdrop' ? entriesOf(step.layers).map(layer => layer.art) : [])),
  ];
  return arts.filter(isFields) as unknown as CutsceneArt[];
}
