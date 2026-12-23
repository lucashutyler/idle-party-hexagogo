import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  ALL_CLASS_NAMES, DEFAULT_SIM_RUNS, MAX_ACTION_ORDER_LENGTH, MAX_PARTY_SIZE, MAX_SIM_LEVEL, POTION_BELT_SLOTS, SIM_FIELDS,
  canClassEquipItem, combatRealElapsedMs, createSimBatch, defaultHorizonMs, encountersAt, findAttackSkill, firstSkills, formatForecastClock,
  freeName, freeSeat, getSlotSchedule, itemOf, migrateLegacySet, newCharacter, openSimFight, outcomeOf, placeFor, prepareSim, skillChoices, stepSimFight, wearItem,
  boonBonusesFor, dungeonFloors,
} from '@idle-party-rpg/shared';
import type {
  ClassName, EncounterDefinition, HiredHenchman, PartyGridPosition, PlayerCombatSource, SimBatch, SimChange, SimContent, SimFight, SimPlace, SimPlaceContent, SimReport, SimResult, SimTargetKind,
} from '@idle-party-rpg/shared';
import { encounterCountProblems } from '../../admin/contentChecks.js';
import { asDeployed } from '../../game/ContentDiff.js';
import { migrateItem } from '../../game/migrateItem.js';
import type { ContentSnapshot } from '../../game/VersionStore.js';
import { SIMULATION_CALLS, SIMULATION_MAX_MS, SIMULATION_MAX_WAITING } from '../SimulationRunner.js';
import type { SimulationJob } from '../SimulationRunner.js';
import type { McpToolDeps } from './McpToolDeps.js';
import { errorMessage, toolResult } from './mcpResult.js';
import { versionNotFoundError } from './readTools.js';

export const SIMULATE_MAX_RUNS = 500;
export const SIMULATE_MAX_CHANGES = 20;
export const SIMULATE_LOG = { first: 200, last: 100 };
const PLENTY = 99;

export interface SimulateMember {
  className: ClassName;
  level: number;
  name?: string;
  gridPosition?: number;
  gear?: string[];
  skills?: (string | null)[];
  actionOrder?: string[];
  potions?: string[];
  elixirItemId?: string;
}

export interface SimulateFight {
  encounterId?: string;
  zoneId?: string;
  roomId?: string;
  dungeonId?: string;
  floor?: number;
  boons?: string[];
}

export interface SimulateArgs {
  versionId?: string;
  party: SimulateMember[];
  hires?: { henchmanId: string; gridPosition?: number }[];
  fight: SimulateFight;
  utcHour?: number;
  runs?: number;
  seed?: number;
  logRun?: number;
  changes?: { target: SimTargetKind; id: string; field: string; value: number }[];
}

export interface SimulateLog {
  run: number;
  result: SimResult | 'unfinished';
  durationMs: number;
  lines: string[];
  /** Lines cut from the middle. */
  omitted: number;
}

type AllContent = SimContent & SimPlaceContent;
type Hire = Pick<HiredHenchman, 'henchmanId' | 'gridPosition'>;

export async function simulateBattle(deps: Pick<McpToolDeps, 'contentStore' | 'versionStore' | 'simulations' | 'callerLabel'>, args: SimulateArgs, signal?: AbortSignal) {
  const { simulations } = deps;
  const busy = { error: `${SIMULATION_MAX_WAITING + 1} simulations are running or waiting already. Try again in a few seconds.` };
  try {
    if (!simulations.allowCall(deps.callerLabel)) return { error: `Too many simulate_battle calls: at most ${SIMULATION_CALLS.limit} a minute. Wait a minute, then try again.` };
    if (simulations.full) return busy;

    const { versionId, seed = 1, runs = DEFAULT_SIM_RUNS, logRun = 1, changes = [] } = args;
    if (versionId !== undefined && !deps.versionStore().get(versionId)) return { error: versionNotFoundError(versionId) };
    const live = deps.contentStore().toSnapshot();
    const content = contentOf(versionId === undefined ? live : asDeployed(await deps.versionStore().loadSnapshot(versionId), live));

    const { characters: seated, hires, notes } = resolveParty(args, content);
    const { place, fight } = resolveFight(args, content, notes);
    const characters = seated.map((character) => {
      const extraBonuses = boonBonusesFor(character.className, fight.boons ?? [], content.dungeons[fight.dungeonId ?? '']?.roguelike);
      return extraBonuses ? { ...character, extraBonuses } : character;
    });
    const setup = { characters, hires, place };
    const before = readyFight(prepareSim(setup, content));
    const after = changes.length > 0 ? readyFight(prepareSim({ ...setup, changes: changes as SimChange[] }, content)) : undefined;
    notes.push(...leftOutNotes(before, after, content));

    const job = new SimulateJob(before, after, { runs, seed, logRun });
    const running = simulations.run(job, signal);
    if (!running) return busy;
    const end = await running;
    if (end === 'cancelled') return { error: 'The simulation was cancelled.' };
    const results = job.results();
    const { report, log } = results;
    const seconds = SIMULATION_MAX_MS / 1000;
    if (report.runs === 0) {
      const none = after ? 'No fight finished both with and without the changes' : 'No fight finished';
      if (!log) return { error: `${none} in ${seconds} seconds: these fights are very long. Try a smaller fight or a stronger party.` };
      notes.push(`Stopped after ${seconds} seconds, so there is no \`report\`, only the log of fight ${log.run}${log.result === 'unfinished' ? ' as far as it got' : ''}. These fights are very long: try a smaller fight, a stronger party, or logRun 0, which leaves all the time for the fights that are counted.`);
    } else if (end === 'stopped') notes.push(`Stopped after ${seconds} seconds with ${report.runs} of ${runs} fights finished.`);
    return {
      versionId: versionId ?? null,
      fight,
      seed,
      party: characters.map(describe),
      hires: hires.map(({ henchmanId, gridPosition }) => ({ henchmanId, name: fighterName(gridPosition, before, after) ?? content.henchmen[henchmanId].name, gridPosition })),
      ...(report.runs > 0 ? results : { log }),
      ...(end === 'stopped' ? { stoppedEarly: true as const } : {}),
      notes,
    };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/** The log fight first, then both batches a fight each in turn, so running out of time still leaves something to compare. */
class SimulateJob implements SimulationJob {
  private readonly before: SimBatch;
  private readonly after?: SimBatch;
  private readonly log?: LoggedFight;

  constructor(before: SimFight, after: SimFight | undefined, { runs, seed, logRun }: { runs: number; seed: number; logRun: number }) {
    this.before = createSimBatch(before, runs, seed);
    if (after) this.after = createSimBatch(after, runs, seed);
    if (logRun > 0) this.log = new LoggedFight(before, seed, logRun);
  }

  get done(): boolean {
    return (this.log?.done ?? true) && this.before.done && (this.after?.done ?? true);
  }

  advance(maxSteps: number): void {
    if (this.log && !this.log.done) this.log.advance(maxSteps);
    else if (this.after && this.after.runs < this.before.runs) this.after.advance(maxSteps);
    else this.before.advance(maxSteps);
  }

  results(): { report: SimReport; changed?: SimReport; log?: SimulateLog } {
    const pairs = Math.min(this.before.runs, this.after?.runs ?? Infinity);
    return {
      report: this.before.report(pairs),
      ...(this.after ? { changed: this.after.report(pairs) } : {}),
      ...(this.log ? { log: this.log.result() } : {}),
    };
  }
}

class LoggedFight implements SimulationJob {
  private readonly opened: ReturnType<typeof openSimFight>;
  private readonly horizonMs: number;
  private readonly head: string[] = [];
  private tail: string[] = [];
  private count = 0;

  constructor(fight: SimFight, seed: number, private readonly run: number) {
    this.opened = openSimFight(fight, seed, run - 1);
    this.horizonMs = defaultHorizonMs(this.opened.state);
  }

  get done(): boolean {
    const { state } = this.opened;
    return state.finished || state.elapsedMs >= this.horizonMs;
  }

  advance(maxSteps: number): void {
    for (let left = maxSteps; left > 0 && !this.done; left--) {
      const { logEntries } = stepSimFight(this.opened);
      const ms = combatRealElapsedMs(this.opened.state);
      const clock = formatForecastClock(ms - ms % 1000);
      for (const entry of logEntries) this.add(`${clock} ${entry}`);
    }
  }

  result(): SimulateLog {
    const { state } = this.opened;
    const tail = this.tail.slice(-SIMULATE_LOG.last);
    return {
      run: this.run,
      result: this.done ? outcomeOf(state, null).result : 'unfinished',
      durationMs: combatRealElapsedMs(state),
      lines: [...this.head, ...tail],
      omitted: this.count - this.head.length - tail.length,
    };
  }

  private add(line: string): void {
    this.count++;
    if (this.head.length < SIMULATE_LOG.first) this.head.push(line);
    else this.tail.push(line);
    if (this.tail.length > SIMULATE_LOG.last * 2) this.tail = this.tail.slice(-SIMULATE_LOG.last);
  }
}

/** Without a prototype, so an id like "constructor" finds nothing. */
function byId<T extends { id: string }>(entries: readonly T[] = []): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, Object.fromEntries(entries.map(entry => [entry.id, entry])));
}

function contentOf(snapshot: ContentSnapshot): AllContent {
  return {
    monsters: byId(snapshot.monsters),
    items: byId(snapshot.items.map(migrateItem)),
    zones: byId(snapshot.zones),
    encounters: byId(snapshot.encounters),
    sets: byId(snapshot.sets?.map(migrateLegacySet)),
    henchmen: byId(snapshot.henchmen),
    dungeons: byId(snapshot.dungeons),
    tileTypes: byId(snapshot.tileTypes),
    skills: {
      skills: byId(snapshot.skills),
      slotSchedules: Object.fromEntries((snapshot.skillSlotSchedules ?? []).map(({ className, slots }) => [className, slots])),
    },
    world: snapshot.world,
    gameRules: snapshot.gameRules,
  };
}

function readyFight(fight: SimFight | { problem: string }): SimFight {
  if ('problem' in fight) throw new Error(fight.problem);
  return fight;
}

function fighterName(seat: number, ...fights: (SimFight | undefined)[]): string | undefined {
  return fights.flatMap(fight => fight?.players ?? []).find(p => p.gridPosition === seat)?.username;
}

/** Changing a level can keep a hire out of one side of the comparison, or let one in. */
function leftOutNotes(before: SimFight, after: SimFight | undefined, { henchmen }: AllContent): string[] {
  const changedOut = after?.leftOut ?? before.leftOut;
  const note = (ids: string[], where: string, why: string): string[] => (ids.length > 0 ? [`${where}: ${ids.map(id => henchmen[id].name).join(', ')}. ${why}`] : []);
  return [
    ...note(before.leftOut.filter(id => changedOut.includes(id)), 'Left out of the fight', before.place.dungeon ? 'Hires can\'t enter a dungeon.' : 'Their level is too high for this party.'),
    ...note(before.leftOut.filter(id => !changedOut.includes(id)), 'Left out of `report` but fighting in `changed`', 'Their level is too high for this party without the changes, so the two reports compare different parties.'),
    ...note(changedOut.filter(id => !before.leftOut.includes(id)), 'Left out of `changed` but fighting in `report`', 'With the changes their level is too high for this party, so the two reports compare different parties.'),
  ];
}

function resolveParty({ party, hires = [] }: SimulateArgs, content: AllContent): { characters: PlayerCombatSource[]; hires: Hire[]; notes: string[] } {
  if (party.length + hires.length > MAX_PARTY_SIZE) throw new Error(`A party has at most ${MAX_PARTY_SIZE} members, hires included.`);
  const notes: string[] = [];
  const seats = [...party, ...hires].flatMap(m => (m.gridPosition === undefined ? [] : [m.gridPosition]));
  const seatOf = (wanted: number | undefined): PartyGridPosition => {
    if (wanted !== undefined) return wanted as PartyGridPosition;
    const seat = freeSeat(seats);
    seats.push(seat);
    return seat;
  };
  const names = party.flatMap(m => (m.name === undefined ? [] : [m.name]));
  const characters = party.map(member => {
    const name = member.name ?? freeName(member.className, names);
    if (member.name === undefined) names.push(name);
    return resolveCharacter(member, name, seatOf(member.gridPosition), content, notes);
  });
  return {
    characters,
    hires: hires.map(({ henchmanId, gridPosition }) => {
      if (!content.henchmen[henchmanId]) throw new Error(`There is no henchman "${henchmanId}" in this version.`);
      return { henchmanId, gridPosition: seatOf(gridPosition) };
    }),
    notes,
  };
}

function resolveCharacter(member: SimulateMember, name: string, seat: PartyGridPosition, content: AllContent, notes: string[]): PlayerCombatSource {
  const { className, level, gear = [], skills, actionOrder = [], potions = [], elixirItemId } = member;
  let character = newCharacter(className, level, seat, name, content);
  for (const id of gear) {
    const item = itemOf(id, content);
    if (!item) throw new Error(`${name}: there is no item "${id}" in this version.`);
    if (!item.equipSlot) throw new Error(`${name}: ${item.name} (${id}) can't be worn.`);
    if (!canClassEquipItem(item, className)) throw new Error(`${name}: a ${className} can't wear ${item.name} (${id}).`);
    character = wearItem(character, item.equipSlot, id, content);
  }
  const worn = new Set(Object.values(character.equipment));
  const replaced = [...new Set(gear)].filter(id => !worn.has(id));
  if (replaced.length > 0) notes.push(`${name}: not worn, because later gear takes the same slot: ${replaced.join(', ')}.`);

  character.equippedSkills = skills ? checkedSkills(character, skills, content) : firstSkills(character, content);

  const usable = new Set([...character.equippedSkills, findAttackSkill(className, content.skills.skills)?.id]);
  for (const id of actionOrder) {
    if (!usable.has(id)) throw new Error(`${name}: "${id}" is in actionOrder but is neither an equipped skill nor the class's attack.`);
  }
  if (actionOrder.length > 0) character.actionOrder = actionOrder;

  for (const id of potions) if (!itemOf(id, content)?.potion) throw new Error(`${name}: "${id}" is not a potion in this version.`);
  if (potions.length > 0) {
    character.potionBelt = potions;
    character.inventory = Object.fromEntries(potions.map(id => [id, PLENTY]));
  }
  if (elixirItemId !== undefined) {
    if (!itemOf(elixirItemId, content)?.elixir) throw new Error(`${name}: "${elixirItemId}" is not an elixir in this version.`);
    character.elixirItemId = elixirItemId;
  }
  return character;
}

function checkedSkills(character: PlayerCombatSource, wanted: readonly (string | null)[], content: AllContent): (string | null)[] {
  const { username, className, level } = character;
  const schedule = getSlotSchedule(className, content.skills);
  if (wanted.length > schedule.length) throw new Error(`${username}: a ${className} has ${schedule.length} skill slots, not ${wanted.length}.`);
  const picked = wanted.filter(id => id !== null);
  if (new Set(picked).size < picked.length) throw new Error(`${username}: a skill is in two slots.`);
  return schedule.map((slot, index) => {
    const id = wanted[index] ?? null;
    if (id === null) return null;
    if (!content.skills.skills[id]) throw new Error(`${username}: there is no skill "${id}" in this version.`);
    if (!skillChoices(character, index, content).some(skill => skill.id === id)) {
      throw new Error(`${username}: a level ${level} ${className} with this gear can't put "${id}" in skill slot ${index + 1} (${slot.type}, opens at level ${slot.unlocksAtLevel}).`);
    }
    return id;
  });
}

function namedMonsterIds(encounter?: EncounterDefinition): string[] {
  const named = encounter?.type === 'explicit' ? encounter.placements ?? [] : (encounter?.monsterPool ?? []).filter(entry => entry.max > 0);
  return [...new Set(named.map(entry => entry.monsterId))];
}

function resolveFight({ fight, utcHour = new Date().getUTCHours() }: SimulateArgs, content: AllContent, notes: string[]): { place: SimPlace; fight: SimulateFight & { name: string; utcHour?: number } } {
  const { encounterId, zoneId, roomId, dungeonId, floor, boons = [] } = fight;
  if ([encounterId, zoneId, roomId, dungeonId].filter(id => id !== undefined).length !== 1) throw new Error('fight needs exactly one of encounterId, zoneId, roomId or dungeonId.');
  if ((dungeonId === undefined) !== (floor === undefined)) throw new Error('dungeonId and floor go together.');
  if (boons.length > 0 && dungeonId === undefined) throw new Error('boons need a dungeonId.');

  let place: SimPlace | undefined;
  let name: string | undefined;
  if (encounterId !== undefined) {
    place = placeFor('encounter', encounterId, content);
    name = content.encounters[encounterId]?.name;
  } else if (zoneId !== undefined) {
    place = placeFor('zone', zoneId, content);
    name = content.zones[zoneId]?.displayName;
  } else if (roomId !== undefined) {
    place = placeFor('room', roomId, content, utcHour);
    name = content.world.tiles.find(tile => tile.id === roomId)?.name;
  } else {
    const dungeon = content.dungeons[dungeonId!];
    const floors = dungeon ? dungeonFloors(dungeon).length : 0;
    if (dungeon && floor! > floors) throw new Error(`${dungeon.name} has ${floors} floors, so there is no floor ${floor}.`);
    place = placeFor('floor', `${floor! - 1}:${dungeonId}`, content);
    name = dungeon?.name;
    const unknown = boons.find(id => !dungeon?.roguelike?.boons.some(boon => boon.id === id));
    if (dungeon && unknown !== undefined) throw new Error(dungeon.roguelike ? `${dungeon.name} has no boon "${unknown}".` : `${dungeon.name} has fixed floors, so it has no boons.`);
    if (dungeon?.roguelike) {
      notes.push(place?.twists
        ? `A roguelike floor: each fight draws its encounter from the band's table, and a twist ${Math.round((place.twists.twistChance ?? 0) * 100)}% of the time.`
        : "A roguelike floor: each fight draws its encounter from the band's table.");
    }
  }
  if (!place) {
    const [kind, id] = encounterId !== undefined ? ['encounter', encounterId] : zoneId !== undefined ? ['zone', zoneId] : roomId !== undefined ? ['room', roomId] : ['dungeon', dungeonId];
    throw new Error(`There is no ${kind} "${id}" in this version.`);
  }

  if (Object.keys(content.monsters).length === 0) throw new Error('There are no monsters in this version to fight.');
  const entries = encountersAt(place, content);
  const ids = [...new Set(entries.map(e => e.encounterId))];
  const problems = ids.flatMap(id => (content.encounters[id] ? encounterCountProblems(content.encounters[id]) : []));
  if (problems.length > 0) throw new Error(problems.join(' '));
  const named = ids.map(id => ({ id, monsterIds: namedMonsterIds(content.encounters[id]) }));
  const known = (monsterId: string): boolean => content.monsters[monsterId] !== undefined;
  const empty = named.filter(e => !e.monsterIds.some(known)).map(e => e.id);
  const missing = named.filter(e => e.monsterIds.some(known)).flatMap(({ id, monsterIds }) => monsterIds.filter(m => !known(m)).map(m => `${m} (in ${content.encounters[id].name})`));
  if (entries.length === 0) notes.push('No encounters are set here, so the game\'s fallback monsters were fought.');
  if (empty.length > 0) notes.push(`These encounters are missing or have no monsters in this version, so the game's fallback monsters were fought in their place: ${empty.join(', ')}.`);
  if (missing.length > 0) notes.push(`Monsters missing from this version, so not fought: ${missing.join(', ')}.`);
  return { place, fight: { ...fight, name: name || 'Unnamed room', ...(roomId !== undefined ? { utcHour } : {}) } };
}

function describe({ username, className, level, gridPosition, equipment, equippedSkills, actionOrder, potionBelt, elixirItemId }: PlayerCombatSource) {
  const potions = potionBelt?.filter(id => id !== null) ?? [];
  return {
    name: username, className, level, gridPosition,
    gear: Object.fromEntries(Object.entries(equipment).filter(([, id]) => id !== null)),
    skills: equippedSkills,
    ...(actionOrder ? { actionOrder } : {}),
    ...(potions.length > 0 ? { potions } : {}),
    ...(elixirItemId ? { elixirItemId } : {}),
  };
}

const ID = z.string().min(1).max(200);
const SEAT = z.number().int().min(0).max(8).optional().describe('Place on the 3x3 party grid: row * 3 + column, column 2 nearest the monsters. Default: a free place, front first.');

export function registerSimulateTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    'simulate_battle',
    {
      description: `Read-only: fights a made-up party against an encounter, zone, room or dungeon floor with the game's own combat rules, and returns the win rate, fight length, damage by fighter and the log of one fight. Works on live content or any version, drafts included; nothing is saved and no player is touched. The same input gives the same fights (for a room, pass utcHour too). \`changes\` tries other numbers on the same seeds without editing anything and adds a \`changed\` report. Each fight starts at full HP, so a dungeon is one floor per call. World events, kill mastery and entry requirements are left out. In \`report\`, winPct and downPct are percentages, ci is the 95% interval of winPct, medianMs is real time, and dealt and taken are averages per fight; stalls count as losses in the game. Read \`notes\` for anything left out. At most ${SIMULATION_CALLS.limit} calls a minute; after ${SIMULATION_MAX_MS / 1000} seconds it returns the fights finished so far with \`stoppedEarly\`, or only the log, without \`report\`, when none had finished.`,
      inputSchema: {
        versionId: ID.optional().describe('Draft or published version to take content from. Omit for live content.'),
        party: z.array(z.strictObject({
          className: z.enum(ALL_CLASS_NAMES as [ClassName, ...ClassName[]]),
          level: z.number().int().min(1).max(MAX_SIM_LEVEL),
          name: z.string().trim().min(1).max(40).optional().describe('Default: the class name, numbered when repeated ("Knight", "Knight 2").'),
          gridPosition: SEAT,
          gear: z.array(ID).max(20).optional().describe('Item ids to wear; each goes in its own slot. Upgraded copies use the game\'s item keys, such as "iron_sword~u2". Default: none.'),
          skills: z.array(ID.nullable()).max(20).optional().describe('Skill ids in slot order, null for an empty slot. Default: every open slot is filled with the first skill that fits.'),
          actionOrder: z.array(ID).max(MAX_ACTION_ORDER_LENGTH).optional().describe('Equipped skills and the class\'s attack skill, first to be used first. Default: slot order, then the attack.'),
          potions: z.array(ID).max(POTION_BELT_SLOTS).optional().describe('Potion item ids on the belt.'),
          elixirItemId: ID.optional().describe('An elixir at work during the fight.'),
        })).min(1).max(MAX_PARTY_SIZE).describe(`The characters. With hires, at most ${MAX_PARTY_SIZE} in all.`),
        hires: z.array(z.strictObject({ henchmanId: ID, gridPosition: SEAT })).max(MAX_PARTY_SIZE - 1).optional().describe('Henchmen fighting beside them.'),
        fight: z.strictObject({
          encounterId: ID.optional(),
          zoneId: ID.optional().describe('Fights from the zone\'s encounter table.'),
          roomId: ID.optional().describe('A room\'s `id` from get_world: its own encounters, or its zone\'s, with its effects.'),
          dungeonId: ID.optional().describe('Needs `floor`.'),
          floor: z.number().int().min(1).optional().describe('Dungeon floor, from 1. On a roguelike dungeon, each fight draws its encounter and twist from that floor\'s band.'),
          boons: z.array(ID).max(50).optional().describe('Boon ids of a roguelike dungeon the party has taken by this floor; repeat an id for one taken twice. Default: none.'),
        }).describe('Exactly one of encounterId, zoneId, roomId, or dungeonId with floor.'),
        utcHour: z.number().int().min(0).max(23).optional().describe('Hour of day (UTC) for a room\'s timed effects. Default: now.'),
        runs: z.number().int().min(1).max(SIMULATE_MAX_RUNS).optional().describe(`Fights to run. Default ${DEFAULT_SIM_RUNS}.`),
        seed: z.number().int().min(0).optional().describe('Default 1. Another seed rolls other dice.'),
        logRun: z.number().int().min(0).max(SIMULATE_MAX_RUNS).optional().describe(`Which fight to return the log of, from 1, always without \`changes\`. Default 1; 0 for no log. A long log keeps its first ${SIMULATE_LOG.first} and last ${SIMULATE_LOG.last} lines.`),
        changes: z.array(z.strictObject({
          target: z.enum(Object.keys(SIM_FIELDS) as [SimTargetKind, ...SimTargetKind[]]),
          id: ID.describe('Monster, item or henchman id, or the name of a party member.'),
          field: z.string().describe(Object.entries(SIM_FIELDS).map(([target, fields]) => `${target}: ${fields.join(', ')}`).join('; ')),
          value: z.number(),
        })).max(SIMULATE_MAX_CHANGES).optional().describe('Numbers to try in place of the real ones.'),
      },
    },
    async (args, { signal }) => toolResult(await simulateBattle(deps, args, signal)),
  );
}
