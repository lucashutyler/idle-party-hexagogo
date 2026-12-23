import {
  factionCountProblem, factionProblems, isMainQuest, monsterReputationProblems, reputationChangeProblems, reputationGateProblem, reputationRequirementProblems, shopGates,
} from '@idle-party-rpg/shared';
import type {
  CosmeticDefinition, FactionDefinition, FactionOf, MonsterDefinition, QuestDefinition, ReputationRequirement, RoomEntryRequirements, ShopDefinition, TileTypeDefinition, WorldTileDefinition,
} from '@idle-party-rpg/shared';
import type { ContentSnapshot } from './VersionStore.js';

/** Everything that can name a faction. */
export interface FactionUsers {
  factions?: readonly FactionDefinition[];
  monsters?: readonly MonsterDefinition[];
  quests?: readonly QuestDefinition[];
  shops?: readonly ShopDefinition[];
}

/** Everything a party can be kept out of. */
export interface GatedPlaces {
  rooms?: readonly Pick<WorldTileDefinition, 'name' | 'entryRequirements' | 'transitions'>[];
  tileTypes?: readonly Pick<TileTypeDefinition, 'name' | 'entryRequirements'>[];
}

interface FactionIssue {
  type: 'factions' | 'monsters' | 'quests' | 'shops';
  id: string;
  message: string;
  /** `removeBrokenLinks` clears it. */
  fixable: boolean;
}

type CosmeticLookup = (id: string) => CosmeticDefinition | undefined;
type Found = Pick<FactionIssue, 'message' | 'fixable'>;

const sound = (factions: readonly FactionDefinition[] = []) => factions.filter(faction => factionProblems(faction).length === 0);
const lookup = (factions: readonly FactionDefinition[] = []): FactionOf => {
  const byId = new Map(factions.map(faction => [faction?.id, faction]));
  return id => byId.get(id);
};
const broken = (message: string): Found => ({ message, fixable: true });
const wrong = (message: string): Found => ({ message, fixable: false });

function linkProblems({ opposes = [], tiers }: FactionDefinition, cosmetic: CosmeticLookup, factionOf: FactionOf): Found[] {
  return [
    ...opposes.filter(({ factionId }) => !factionOf(factionId)).map(({ factionId }) => broken(`opposes unknown faction '${factionId}'.`)),
    ...tiers.flatMap(({ name, cosmeticId }) => {
      if (cosmeticId === undefined) return [];
      const title = cosmetic(cosmeticId);
      if (!title) return [broken(`tier '${name}' gives unknown cosmetic '${cosmeticId}'.`)];
      return title.kind === 'title' ? [] : [wrong(`tier '${name}' gives '${cosmeticId}', a ${title.kind}; a tier can give only a title.`)];
    }),
  ];
}

/** Everything wrong with one faction in the content it would join, gates on its tiers included. */
export function factionProblemsIn(faction: FactionDefinition, cosmetic: CosmeticLookup, users: FactionUsers): string[] {
  const own = factionProblems(faction);
  if (own.length > 0) return own;
  const others = (users.factions ?? []).filter(({ id }) => id !== faction.id);
  const tooMany = factionCountProblem(others.length + 1);
  const lost = gatesOf(users).find(({ required }) => required.factionId === faction.id && !faction.tiers[required.tier]);
  return [
    ...linkProblems(faction, cosmetic, lookup([...others, faction])).map(({ message }) => message),
    ...(lost ? [`${lost.label} asks for tier ${lost.required.tier}, which this no longer has.`] : []),
    ...(tooMany ? [tooMany] : []),
  ];
}

/** What is wrong with a quest's gate and standing rewards by themselves. */
export function questReputationProblems(quest: QuestDefinition): string[] {
  return [
    ...reputationRequirementProblems(quest.requiredReputation),
    ...(quest.rewards ?? []).flatMap((reward, i) => (reward?.kind === 'reputation' ? reputationChangeProblems(reward).map(problem => `reward ${i} (reputation) ${problem}`) : [])),
  ];
}

/** Factions a sound quest names that don't exist, or a tier its faction lacks. */
function questLinkProblems({ requiredReputation, rewards }: QuestDefinition, factionOf: FactionOf): Found[] {
  const gate = requiredReputation && reputationGateProblem(requiredReputation, factionOf);
  return [
    ...(gate ? [wrong(gate)] : []),
    ...rewards.flatMap((reward, i) => (reward.kind === 'reputation' && !factionOf(reward.factionId) ? [broken(`reward ${i} (reputation) names unknown faction '${reward.factionId}'.`)] : [])),
  ];
}

function monsterLinkProblems({ reputation = [] }: MonsterDefinition, factionOf: FactionOf): Found[] {
  return reputation.filter(({ factionId }) => !factionOf(factionId)).map(({ factionId }) => broken(`reputation names unknown faction '${factionId}'.`));
}

/** For a live save, where nothing else would check them. */
export function monsterFactionProblems(monster: MonsterDefinition, factionOf: FactionOf): string[] {
  const own = monsterReputationProblems(monster.reputation);
  return own.length > 0 ? own : monsterLinkProblems(monster, factionOf).map(({ message }) => message);
}

export function questFactionProblems(quest: QuestDefinition, quests: readonly QuestDefinition[], factionOf: FactionOf, places: GatedPlaces): string[] {
  const own = questReputationProblems(quest);
  if (own.length > 0) return own;
  const others = quests.filter(({ id }) => id !== quest.id);
  const already = new Set(gatedStoryQuests(others));
  const shutAlready = gatedRoomQuests(others, places);
  return [
    ...questLinkProblems(quest, factionOf).map(({ message }) => message),
    ...gatedStoryQuests([...others, quest]).filter(id => !already.has(id)).map(id => `${id === quest.id ? '' : `leads the main story to quest '${id}', whose `}${STORY_GATE}`),
    ...[...gatedRoomQuests([...others, quest], places)].filter(([id]) => !shutAlready.has(id)).map(([id, place]) => `${id === quest.id ? '' : `leads to quest '${id}', whose `}${roomGate(place)}`),
  ];
}

const STORY_GATE = 'requiredReputation would hold up the main story, a level limit or the end of the tutorial, so it isn\'t allowed there.';
const roomGate = (place: string): string => `requiredReputation would keep parties out of ${place}, which asks for this quest or one that follows it. Standing never locks rooms.`;

/** These quests and everything they wait for. */
function withEarlier(ids: Iterable<string>, byId: ReadonlyMap<string, QuestDefinition>): Set<string> {
  const needed = new Set(ids);
  for (const id of needed) for (const before of byId.get(id)?.prerequisiteQuestIds ?? []) needed.add(before);
  return needed;
}

/** Quests with a gate that the main story, a level limit or the end of the tutorial waits for. */
export function gatedStoryQuests(quests: readonly QuestDefinition[]): string[] {
  const story = quests.filter(quest => isMainQuest(quest) || quest.levelCap != null || quest.endsTutorial === true).map(({ id }) => id);
  const needed = withEarlier(story, new Map(quests.map(quest => [quest.id, quest])));
  return quests.filter(({ id, requiredReputation }) => requiredReputation !== undefined && needed.has(id)).map(({ id }) => id);
}

/** Quests with a gate that a room, a door or a kind of room waits for, each with the first such place. */
export function gatedRoomQuests(quests: readonly QuestDefinition[], { rooms = [], tileTypes = [] }: GatedPlaces): Map<string, string> {
  const placeOf = new Map<string, string>();
  const ask = (requirements: RoomEntryRequirements | undefined, place: string) => {
    for (const id of requirements?.requiredQuestIds ?? []) if (!placeOf.has(id)) placeOf.set(id, place);
  };
  for (const { name, entryRequirements, transitions } of rooms) {
    ask(entryRequirements, `room "${name}"`);
    for (const door of transitions ?? []) ask(door.entryRequirements, `a door in room "${name}"`);
  }
  for (const { name, entryRequirements } of tileTypes) ask(entryRequirements, `rooms of the type "${name}"`);

  const byId = new Map(quests.map(quest => [quest.id, quest]));
  const gated = new Map<string, string>();
  for (const [wanted, place] of placeOf) {
    for (const id of withEarlier([wanted], byId)) if (byId.get(id)?.requiredReputation !== undefined && !gated.has(id)) gated.set(id, place);
  }
  return gated;
}

/** Why a live room or kind of room can't be saved with these requirements, or null. */
export function lockedByStandingProblem(places: GatedPlaces, quests: readonly QuestDefinition[]): string | null {
  const [first] = gatedRoomQuests(quests, places);
  return first ? `Quest '${first[0]}': its ${roomGate(first[1])}` : null;
}

export function findFactionIssues(snapshot: ContentSnapshot): FactionIssue[] {
  const { factions = [], monsters, quests = [], shops = [], cosmetics = [] } = snapshot;
  const cosmeticsById = new Map(cosmetics.map(cosmetic => [cosmetic?.id, cosmetic]));
  const factionOf = lookup(factions);
  const issues: FactionIssue[] = [];
  const add = (type: FactionIssue['type'], id: string, label: string, found: readonly Found[]) => {
    issues.push(...found.map(({ message, fixable }) => ({ type, id, message: `${label} ${message}`, fixable })));
  };

  factions.forEach((faction, index) => {
    const id = String(faction?.id ?? `#${index}`);
    const own = factionProblems(faction);
    add('factions', id, `Faction '${id}':`, own.length > 0 ? own.map(wrong) : linkProblems(faction, cosmeticId => cosmeticsById.get(cosmeticId), factionOf));
  });
  const tooMany = factionCountProblem(factions.length);
  if (tooMany) issues.push({ type: 'factions', id: '', message: tooMany, fixable: false });

  for (const monster of monsters) {
    const own = monsterReputationProblems(monster.reputation);
    add('monsters', monster.id, `Monster '${monster.id}'`, own.length > 0 ? own.map(wrong) : monsterLinkProblems(monster, factionOf));
  }
  const storyGates = new Set(gatedStoryQuests(quests));
  const roomGates = gatedRoomQuests(quests, { rooms: snapshot.world.tiles, tileTypes: snapshot.tileTypes });
  for (const quest of quests) {
    const own = questReputationProblems(quest);
    add('quests', quest.id, `Quest '${quest.id}'`, own.length > 0 ? own.map(wrong) : questLinkProblems(quest, factionOf));
    if (storyGates.has(quest.id)) add('quests', quest.id, `Quest '${quest.id}'`, [wrong(STORY_GATE)]);
    const place = roomGates.get(quest.id);
    if (place !== undefined) add('quests', quest.id, `Quest '${quest.id}'`, [wrong(roomGate(place))]);
  }
  for (const shop of shops) {
    for (const { on, required } of shopGates(shop)) {
      const problem = reputationRequirementProblems(required).length > 0 ? null : reputationGateProblem(required, factionOf);
      if (problem) add('shops', shop.id, `Shop '${shop.id}'`, [wrong(`${on}: ${problem}`)]);
    }
  }
  return issues;
}

function gatesOf({ quests = [], shops = [] }: FactionUsers): { label: string; required: ReputationRequirement }[] {
  return [
    ...quests.flatMap(({ name, requiredReputation: required }) => (required ? [{ label: `Quest "${name}"`, required }] : [])),
    ...shops.flatMap(shop => shopGates(shop).map(({ required }) => ({ label: `Shop "${shop.name}"`, required }))),
  ];
}

/** Why a faction can't be deleted, or null. */
export function deletedFactionProblem(id: string, users: FactionUsers): string | null {
  const gate = gatesOf(users).find(({ required }) => required.factionId === id);
  if (gate) return `Cannot delete: ${gate.label} needs standing with this faction.`;
  const quest = users.quests?.find(({ rewards }) => rewards.some(reward => reward.kind === 'reputation' && reward.factionId === id));
  if (quest) return `Cannot delete: quest "${quest.name}" changes standing with this faction.`;
  const monster = users.monsters?.find(({ reputation }) => reputation?.some(change => change.factionId === id));
  if (monster) return `Cannot delete: killing ${monster.name} changes standing with this faction.`;
  const rival = users.factions?.find(({ id: other, opposes }) => other !== id && opposes?.some(({ factionId }) => factionId === id));
  return rival ? `Cannot delete: faction "${rival.name}" opposes this one.` : null;
}

function factionGiving(cosmeticId: string, factions: Iterable<FactionDefinition>): FactionDefinition | undefined {
  return sound([...factions]).find(({ tiers }) => tiers.some(tier => tier.cosmeticId === cosmeticId));
}

/** Why a cosmetic can't be saved while a faction gives it, or null. */
export function factionTitleProblem(cosmetic: CosmeticDefinition, factions: Iterable<FactionDefinition>): string | null {
  const faction = cosmetic.kind === 'title' ? undefined : factionGiving(cosmetic.id, factions);
  return faction ? `Cannot make this a ${cosmetic.kind}: faction "${faction.name}" gives it, and factions can give only titles.` : null;
}

export function deletedFactionTitleProblem(cosmeticId: string, factions: Iterable<FactionDefinition>): string | null {
  const faction = factionGiving(cosmeticId, factions);
  return faction ? `Cannot delete: cosmetic is given by faction "${faction.name}".` : null;
}

/** Factions no quest or monster changes a player's standing with. */
export function untouchedFactions({ factions, monsters, quests = [] }: ContentSnapshot): FactionDefinition[] {
  const gained = new Set([
    ...monsters.flatMap(({ reputation = [] }) => reputation.map(({ factionId }) => factionId)),
    ...quests.flatMap(({ rewards }) => rewards.flatMap(reward => (reward.kind === 'reputation' ? [reward.factionId] : []))),
  ]);
  return sound(factions).filter(({ id }) => !gained.has(id));
}

/** Quests and shops with a gate that these monsters and quests can never open. */
export function unreachableGates(
  factions: readonly FactionDefinition[] | undefined,
  { monsters, quests }: { monsters: readonly MonsterDefinition[]; quests: readonly QuestDefinition[] },
  gated: { quests: readonly QuestDefinition[]; shops: readonly ShopDefinition[] },
): { quests: QuestDefinition[]; shops: ShopDefinition[] } {
  const best = new Map(sound(factions).map(faction => [faction.id, { faction, standing: bestStanding(faction, monsters, quests) }]));
  const isShut = ({ factionId, tier }: ReputationRequirement) => {
    const known = best.get(factionId);
    const start = known?.faction.tiers[tier]?.at;
    return known !== undefined && start !== undefined && start > known.standing;
  };
  return {
    quests: gated.quests.filter(({ requiredReputation }) => requiredReputation && isShut(requiredReputation)),
    shops: gated.shops.filter(shop => shopGates(shop).some(({ required }) => isShut(required))),
  };
}

function bestStanding({ id, max, killCap }: FactionDefinition, monsters: readonly MonsterDefinition[], quests: readonly QuestDefinition[]): number {
  let standing = monsters.some(({ reputation }) => reputation?.some(({ factionId, amount }) => factionId === id && amount > 0)) ? killCap : 0;
  for (const { repeat, rewards } of quests) {
    const gain = rewards.reduce((sum, reward) => (reward.kind === 'reputation' && reward.factionId === id ? sum + reward.amount : sum), 0);
    if (gain > 0) standing += repeat === 'weekly' ? max : gain;
  }
  return Math.min(max, standing);
}

/** Drops an opponent or a title that no longer exists. Returns how many went. */
export function dropUnknownFactionLinks(faction: FactionDefinition, factions: ReadonlySet<string>, cosmetics: ReadonlySet<string> | undefined): number {
  let removed = 0;
  if (faction.opposes) {
    const kept = faction.opposes.filter(({ factionId }) => factions.has(factionId));
    removed += faction.opposes.length - kept.length;
    if (kept.length > 0) faction.opposes = kept; else delete faction.opposes;
  }
  for (const tier of cosmetics ? faction.tiers : []) {
    if (tier.cosmeticId === undefined || cosmetics!.has(tier.cosmeticId)) continue;
    delete tier.cosmeticId;
    removed++;
  }
  return removed;
}
