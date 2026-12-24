import { GAME_RULES_KEYS, GAME_RULES_SECTIONS, migrateLegacySet, sameRoomValue } from '@idle-party-rpg/shared';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import { CONTENT_SECTIONS, CONTENT_SECTION_LABELS } from './ContentSections.js';
import type { ContentSection } from './ContentSections.js';
import { bossSchedulesOf, cutscenesOf, loreOf, mapSceneryOf } from './LiveContent.js';
import { sceneryOfMaps } from './SceneryLinks.js';
import { preserveTileGuids } from './TileGuids.js';
import type { ContentSnapshot } from './VersionStore.js';

const EXCERPT_LENGTH = 160;
const EXCERPT_LEAD = 30;

/** One changed field. A side that had nothing is absent. Long values are cut around the first difference. */
export interface FieldChange {
  field: string;
  before?: string;
  after?: string;
}

export interface EntryChange {
  id: string;
  name: string;
  change: 'added' | 'removed' | 'changed';
  fields?: FieldChange[];
}

export interface SectionDiff {
  type: ContentSection;
  label: string;
  added: number;
  removed: number;
  changed: number;
  entries: EntryChange[];
}

type Entry = { id: string; name: string; value: Record<string, unknown> };

/** What deploying `snapshot` would really leave live: keys it lacks keep what is live. Mirrors `ContentStore.replaceAll`. */
export function asDeployed(snapshot: ContentSnapshot, live: ContentSnapshot): ContentSnapshot {
  const { henchmen, skills, skillSlotSchedules, designNotes, worldEvents, themes, cosmetics, seasons, arenas, factions, homePlans, emotes, tileTypes } = live;
  return {
    ...snapshot,
    henchmen: snapshot.henchmen ?? henchmen,
    skills: snapshot.skills ?? skills,
    skillSlotSchedules: snapshot.skillSlotSchedules ?? skillSlotSchedules,
    designNotes: snapshot.designNotes ?? designNotes,
    worldEvents: snapshot.worldEvents ?? worldEvents,
    cutscenes: cutscenesOf(snapshot, live),
    lore: loreOf(snapshot, live),
    bossSchedules: bossSchedulesOf(snapshot, live),
    themes: snapshot.themes ?? themes,
    cosmetics: snapshot.cosmetics ?? cosmetics,
    seasons: snapshot.seasons ?? seasons,
    arenas: snapshot.arenas ?? arenas,
    factions: snapshot.factions ?? factions,
    homePlans: snapshot.homePlans ?? homePlans,
    emotes: snapshot.emotes ?? emotes,
    gameRules: { ...live.gameRules, ...snapshot.gameRules },
    mapScenery: sceneryOfMaps(mapSceneryOf(snapshot, live), snapshot.world),
    tileTypes: snapshot.tileTypes?.length ? snapshot.tileTypes : tileTypes,
  };
}

/** Every entry added, removed or changed from one snapshot to the other, by section; sections with none are left out. */
export function diffSnapshots(before: ContentSnapshot, after: ContentSnapshot): SectionDiff[] {
  const next = structuredClone(after);
  // A deploy carries room ids over by position, so ids alone never count as a change.
  preserveTileGuids(before.world.tiles, next.world.tiles, next.quests, next.cutscenes, next.lore, next.bossSchedules);

  const diffs: SectionDiff[] = [];
  for (const type of CONTENT_SECTIONS) {
    const entries = diffEntries(sectionEntries(before, type), sectionEntries(next, type));
    if (entries.length === 0) continue;
    const count = (change: EntryChange['change']) => entries.filter(e => e.change === change).length;
    diffs.push({ type, label: CONTENT_SECTION_LABELS[type], added: count('added'), removed: count('removed'), changed: count('changed'), entries });
  }
  return diffs;
}

export function sectionEntries(snapshot: ContentSnapshot, type: ContentSection): Entry[] {
  switch (type) {
    case 'world': {
      const { maps: _maps, tiles: _tiles, guildWar: _guildWar, ...settings } = snapshot.world;
      return [{ id: 'world', name: CONTENT_SECTION_LABELS.world, value: settings }];
    }
    case 'guildWar':
      return [{ id: 'guildWar', name: CONTENT_SECTION_LABELS.guildWar, value: { ...snapshot.world.guildWar } }];
    case 'gameRules':
      return GAME_RULES_KEYS.flatMap(key => {
        const rules = snapshot.gameRules?.[key];
        return rules ? [{ id: key, name: GAME_RULES_SECTIONS[key].label, value: { ...rules } }] : [];
      });
    case 'maps':
      return snapshot.world.maps.map(map => toEntry(map.id, map));
    case 'rooms':
      return roomEntries(snapshot.world.tiles);
    case 'mapScenery':
      return (snapshot.mapScenery ?? []).map(entry => ({ ...toEntry(entry.id, entry), name: snapshot.world.maps.find(m => m.id === entry.id)?.name ?? entry.id }));
    case 'skillSlotSchedules':
      return (snapshot.skillSlotSchedules ?? []).map(s => ({ id: s.className, name: s.className, value: { ...s } }));
    case 'sets':
      return (snapshot.sets ?? []).map(set => toEntry(set.id, migrateLegacySet(set)));
    default:
      return (snapshot[type] ?? []).map(entry => toEntry(entry.id, entry));
  }
}

function toEntry(id: string, value: object): Entry {
  const { name, displayName, title } = value as Record<string, unknown>;
  const label = [name, displayName, title].find(text => typeof text === 'string' && text !== '');
  return { id, name: (label as string | undefined) ?? id, value: { ...value } };
}

function roomEntries(tiles: readonly WorldTileDefinition[]): Entry[] {
  const place = (t: WorldTileDefinition) => `${t.mapId} ${t.col}, ${t.row}`;
  const rooms = new Map(tiles.map(t => [t.id, t]));
  return tiles.map(tile => ({
    id: tile.id,
    name: `${tile.name} (${place(tile)})`,
    value: {
      ...tile,
      transitions: tile.transitions?.map(({ tileId, mapId, ...rest }) => {
        const target = rooms.get(tileId);
        return { to: target ? `${target.name} (${place(target)})` : `${tileId} (${mapId})`, ...rest };
      }),
    },
  }));
}

function diffEntries(before: readonly Entry[], after: readonly Entry[]): EntryChange[] {
  const old = new Map(before.map(entry => [entry.id, entry]));
  const kept = new Set<string>();
  const changes: EntryChange[] = [];
  for (const { id, name, value } of after) {
    const was = old.get(id);
    kept.add(id);
    if (!was) {
      changes.push({ id, name, change: 'added' });
      continue;
    }
    const fields = diffFields(was.value, value);
    if (fields.length > 0) changes.push({ id, name, change: 'changed', fields });
  }
  for (const { id, name } of before) if (!kept.has(id)) changes.push({ id, name, change: 'removed' });
  return changes;
}

function diffFields(before: Record<string, unknown>, after: Record<string, unknown>): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (sameRoomValue(before[field], after[field])) continue;
    const [from, to] = excerpts(asText(before[field]), asText(after[field]));
    changes.push({ field, ...(from !== undefined ? { before: from } : {}), ...(to !== undefined ? { after: to } : {}) });
  }
  return changes;
}

function asText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function excerpts(before: string | undefined, after: string | undefined): [string | undefined, string | undefined] {
  let same = 0;
  if (before !== undefined && after !== undefined && Math.max(before.length, after.length) > EXCERPT_LENGTH) {
    while (same < before.length && before[same] === after[same]) same++;
  }
  const from = Math.max(0, same - EXCERPT_LEAD);
  const cut = (text: string | undefined) => text === undefined ? undefined
    : (from > 0 ? '…' : '') + text.slice(from, from + EXCERPT_LENGTH) + (text.length > from + EXCERPT_LENGTH ? '…' : '');
  return [cut(before), cut(after)];
}
