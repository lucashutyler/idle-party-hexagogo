import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { TileType, DEFAULT_MAP_ID } from '@idle-party-rpg/shared';
import type { NpcDefinition, WorldTileDefinition, ZoneDefinition } from '@idle-party-rpg/shared';

// VersionStore resolves its data dir from process.cwd() at module load: chdir before importing it.
type ContentStoreCtor = typeof import('../src/game/ContentStore.js').ContentStore;
type VersionStoreCtor = typeof import('../src/game/VersionStore.js').VersionStore;
type DraftEditorCtor = typeof import('../src/game/DraftEditor.js').DraftEditor;
type MergeZonesInput = import('../src/game/ZoneMerge.js').MergeZonesInput;
type ContentSnapshot = import('../src/game/VersionStore.js').ContentSnapshot;

let ContentStore: ContentStoreCtor;
let VersionStore: VersionStoreCtor;
let DraftEditor: DraftEditorCtor;
let tmpDir: string;
let originalCwd: string;

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'draft-zone-merge-'));
  process.chdir(tmpDir);
  ({ ContentStore } = await import('../src/game/ContentStore.js'));
  ({ VersionStore } = await import('../src/game/VersionStore.js'));
  ({ DraftEditor } = await import('../src/game/DraftEditor.js'));
});

afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
});

const SECOND_MAP = 'second_map';
const ROOM_TABLE = [{ encounterId: 'darkwood_wolves', weight: 5 }];
const WOOD_TABLE = [{ encounterId: 'darkwood_wolves', weight: 2 }];

function zoneFixtures(): ZoneDefinition[] {
  return [
    { id: 'z_town', displayName: 'Test Town', levelRange: [1, 2], encounterTable: [{ encounterId: 'hatchetmill_goblins', weight: 1 }], starterZone: true },
    { id: 'z_field', displayName: 'Test Field', levelRange: [3, 5], encounterTable: [{ encounterId: 'darkwood_goblins', weight: 1 }] },
    { id: 'z_wood', displayName: 'Test Wood', levelRange: [4, 8], encounterTable: WOOD_TABLE },
    { id: 'z_far', displayName: 'Far Zone', levelRange: [1, 1], encounterTable: [{ encounterId: 'darkwood_wolves', weight: 1 }] },
    { id: 'z_bare', displayName: 'Bare Zone', levelRange: [1, 1], encounterTable: [] },
  ];
}

function room(id: string, zone: string, col: number, overrides: Partial<WorldTileDefinition> = {}): WorldTileDefinition {
  return { id, mapId: DEFAULT_MAP_ID, col, row: 90, type: TileType.Plains, zone, name: `Room ${id}`, ...overrides };
}

function roomFixtures(): WorldTileDefinition[] {
  return [
    room('r_field', 'z_field', 90),
    room('r_field_own', 'z_field', 91, { encounterTable: ROOM_TABLE }),
    room('r_field_peak', 'z_field', 92, { type: TileType.Mountain }),
    room('r_wood', 'z_wood', 93, { dungeonId: 'd_test' }),
    room('r_town', 'z_town', 94),
    room('r_far', 'z_far', 95, { mapId: SECOND_MAP }),
    room('r_bare', 'z_bare', 96),
  ];
}

async function setupDraft(edit: (snapshot: ContentSnapshot) => void) {
  const contentStore = new ContentStore();
  await contentStore.load();
  const versionStore = new VersionStore();
  await versionStore.load();
  const draftEditor = new DraftEditor(versionStore, () => contentStore);
  const snapshot = contentStore.toSnapshot();
  edit(snapshot);
  const version = await versionStore.createDraft('zone merge', null, snapshot);
  return { versionStore, draftEditor, versionId: version.id };
}

function setupZoneDraft(extra: (snapshot: ContentSnapshot) => void = () => undefined) {
  return setupDraft(snapshot => {
    extra(snapshot);
    snapshot.zones.push(...zoneFixtures());
    snapshot.world.tiles.push(...roomFixtures());
    snapshot.world.maps.push({ id: SECOND_MAP, name: 'Second', startTile: { col: 95, row: 90 } });
    snapshot.dungeons = [...(snapshot.dungeons ?? []), {
      id: 'd_test',
      name: 'Test Dungeon',
      floors: [
        { floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [] },
        { floorNumber: 2, gridShape: { cols: 3, rows: 3 }, encounterTable: ROOM_TABLE },
      ],
    }];
  });
}

function fightsByRoom(snapshot: ContentSnapshot): Record<string, unknown> {
  const zones = new Map(snapshot.zones.map(z => [z.id, z]));
  const fights: Record<string, unknown> = {};
  for (const tile of snapshot.world.tiles) {
    if (tile.type === TileType.Mountain) continue;
    fights[tile.id] = tile.encounterTable?.length ? tile.encounterTable : zones.get(tile.zone)?.encounterTable;
  }
  return fights;
}

describe('DraftEditor.mergeZones', () => {
  it('points hunts at the merged zone when theirs is absorbed', async () => {
    const hunt = (zoneId: string) => ({ kind: 'hunt' as const, count: 20, zoneId });
    const { draftEditor, versionStore, versionId } = await setupZoneDraft(snapshot => {
      snapshot.quests = [{
        id: 'q_hunts',
        name: 'Hunts',
        description: '',
        scope: 'party_shared',
        objectives: [hunt('z_field'), hunt('z_wood'), hunt('z_town'), { kind: 'hunt', count: 5, tier: 'elite' }],
        rewards: [],
      }];
    });

    const result = await draftEditor.mergeZones(versionId, { into: { id: 'z_wood' }, from: ['z_field'] });
    if (!result.success) throw new Error(result.error);
    expect(result.huntsRepointed).toBe(1);

    const after = await versionStore.loadSnapshot(versionId);
    expect(after.quests?.[0].objectives).toEqual([hunt('z_wood'), hunt('z_wood'), hunt('z_town'), { kind: 'hunt', count: 5, tier: 'elite' }]);
  });

  it('creates a new zone and keeps every walkable room fighting what it fought before', async () => {
    const { draftEditor, versionStore, versionId } = await setupZoneDraft();
    const before = await versionStore.loadSnapshot(versionId);

    const result = await draftEditor.mergeZones(versionId, { into: { id: 'z_wild', displayName: 'The Wild' }, from: ['z_field', 'z_wood'] });
    if (!result.success) throw new Error(result.error);
    expect(result.zone).toEqual({ id: 'z_wild', displayName: 'The Wild', levelRange: [3, 8], encounterTable: [{ encounterId: 'darkwood_goblins', weight: 1 }] });
    expect(result.removedZoneIds).toEqual(['z_field', 'z_wood']);
    expect(result.roomsRepointed).toBe(4);
    expect(result.roomsPinned).toBe(1);
    expect(result.dungeonFloorsPinned).toBe(1);

    const after = await versionStore.loadSnapshot(versionId);
    expect(fightsByRoom(after)).toEqual(fightsByRoom(before));
    const tile = (id: string) => after.world.tiles.find(t => t.id === id);
    expect(tile('r_field')?.encounterTable).toBeUndefined();
    expect(tile('r_field_own')?.encounterTable).toEqual(ROOM_TABLE);
    expect(tile('r_wood')?.encounterTable).toEqual(WOOD_TABLE);
    expect(tile('r_field_peak')).toMatchObject({ zone: 'z_wild' });
    expect(tile('r_field_peak')?.encounterTable).toBeUndefined();
    expect(after.zones.some(z => z.id === 'z_field' || z.id === 'z_wood')).toBe(false);
    const dungeon = after.dungeons?.find(d => d.id === 'd_test');
    expect(dungeon?.floors[0].encounterTable).toEqual(WOOD_TABLE);
    expect(dungeon?.floors[1].encounterTable).toEqual(ROOM_TABLE);
  });

  it('keeps an existing target and pins its own rooms when its table is replaced', async () => {
    const { draftEditor, versionStore, versionId } = await setupZoneDraft();
    const before = await versionStore.loadSnapshot(versionId);
    const newTable = [{ encounterId: 'darkwood_wolves', weight: 9 }];

    const result = await draftEditor.mergeZones(versionId, { into: { id: 'z_field', encounterTable: newTable }, from: ['z_wood'] });
    if (!result.success) throw new Error(result.error);
    expect(result.zone).toMatchObject({ id: 'z_field', displayName: 'Test Field', levelRange: [3, 8], encounterTable: newTable });
    expect(result.roomsRepointed).toBe(1);
    expect(result.roomsPinned).toBe(2);

    const after = await versionStore.loadSnapshot(versionId);
    expect(fightsByRoom(after)).toEqual(fightsByRoom(before));
    expect(after.world.tiles.find(t => t.id === 'r_field_peak')?.encounterTable).toBeUndefined();
  });

  it('only repoints rooms when pinning is off', async () => {
    const { draftEditor, versionStore, versionId } = await setupZoneDraft();
    const result = await draftEditor.mergeZones(versionId, { into: { id: 'z_field' }, from: ['z_wood'], pinEncounterTables: false });
    if (!result.success) throw new Error(result.error);
    expect(result.roomsPinned).toBe(0);
    expect(result.dungeonFloorsPinned).toBe(0);
    const wood = (await versionStore.loadSnapshot(versionId)).world.tiles.find(t => t.id === 'r_wood');
    expect(wood).toMatchObject({ zone: 'z_field' });
    expect(wood?.encounterTable).toBeUndefined();
  });

  it.each<[string, MergeZonesInput, RegExp]>([
    ['a starter mismatch', { into: { id: 'z_town' }, from: ['z_field'] }, /starter zones z_town; non-starter zones z_field/],
    ['a starter flag that would change rooms', { into: { id: 'z_field', starterZone: true }, from: ['z_wood'] }, /starter status/],
    ['zones on two maps', { into: { id: 'z_field' }, from: ['z_far'] }, /one map/],
    ['an unknown zone', { into: { id: 'z_field' }, from: ['z_missing'] }, /Unknown zone\(s\) in from: z_missing/],
    ['a new zone without a name', { into: { id: 'z_new' }, from: ['z_field'] }, /displayName/],
    ['the target listed in from', { into: { id: 'z_field' }, from: ['z_field'] }, /cannot include the target/],
    ['rooms that fight the fallback pack', { into: { id: 'z_field' }, from: ['z_bare'] }, /no encounter table/],
  ])('refuses %s and leaves the draft untouched', async (_label, input, message) => {
    const { draftEditor, versionStore, versionId } = await setupZoneDraft();
    const before = JSON.stringify(await versionStore.loadSnapshot(versionId));
    const result = await draftEditor.mergeZones(versionId, input);
    if (result.success) throw new Error('expected a refusal');
    expect(result.error).toMatch(message);
    expect(JSON.stringify(await versionStore.loadSnapshot(versionId))).toBe(before);
  });
});

describe('DraftEditor.replaceText', () => {
  const keeper: NpcDefinition = { id: 'n_keeper', name: 'Keeper', emoji: 'K', greeting: 'Mossport is lovely.', questIds: ['q_Mossport'] } as NpcDefinition;
  const dock = room('r_dock', 'hatchetmill', 97, { name: 'Mossport Dock', entryRequirements: { minLevel: 3 } });

  function setupTextDraft() {
    return setupDraft(snapshot => {
      snapshot.quests = [
        { id: 'q_Mossport', name: 'Back to Mossport', description: 'Mossport needs you. Sail to Mossport.', scope: 'solo', objectives: [], rewards: [], completionText: 'Welcome home.' },
        { id: 'q_lower', name: 'Quiet', description: 'Nobody says mossport in lower case.', scope: 'solo', objectives: [], rewards: [] },
      ];
      snapshot.npcs = [keeper];
      snapshot.world.tiles.push(dock);
    });
  }

  it('reports every hit on a dry run without changing anything', async () => {
    const { draftEditor, versionStore, versionId } = await setupTextDraft();
    const before = JSON.stringify(await versionStore.loadSnapshot(versionId));
    const result = await draftEditor.replaceText(versionId, { find: 'Mossport', replace: 'Fernhaven', types: ['quests', 'npcs'], dryRun: true });
    if (!result.success) throw new Error(result.error);
    expect(result.applied).toBe(false);
    expect(result.totalMatches).toBe(4);
    expect(result.changes.map(c => [c.type, c.id, c.field, c.matches])).toEqual([
      ['quests', 'q_Mossport', 'name', 1],
      ['quests', 'q_Mossport', 'description', 2],
      ['npcs', 'n_keeper', 'greeting', 1],
    ]);
    expect(result.changes[1]).toMatchObject({ before: 'Mossport needs you. Sail to Mossport.', after: 'Fernhaven needs you. Sail to Fernhaven.' });
    expect(JSON.stringify(await versionStore.loadSnapshot(versionId))).toBe(before);
  });

  it('writes exactly the reported fields, case-sensitively, leaving ids and other fields alone', async () => {
    const { draftEditor, versionStore, versionId } = await setupTextDraft();
    const result = await draftEditor.replaceText(versionId, { find: 'Mossport', replace: 'Fernhaven', types: ['quests', 'npcs', 'rooms'], dryRun: false });
    if (!result.success) throw new Error(result.error);
    expect(result.applied).toBe(true);
    expect(result.totalMatches).toBe(5);

    const after = await versionStore.loadSnapshot(versionId);
    expect(after.quests?.[0]).toEqual({ id: 'q_Mossport', name: 'Back to Fernhaven', description: 'Fernhaven needs you. Sail to Fernhaven.', scope: 'solo', objectives: [], rewards: [], completionText: 'Welcome home.' });
    expect(after.quests?.[1].description).toBe('Nobody says mossport in lower case.');
    expect(after.npcs?.[0]).toEqual({ ...keeper, greeting: 'Fernhaven is lovely.' });
    expect(after.world.tiles.find(t => t.id === 'r_dock')).toEqual({ ...dock, name: 'Fernhaven Dock' });
  });

  it('replaces inside each step text of a staged quest', async () => {
    const { draftEditor, versionStore, versionId } = await setupDraft(snapshot => {
      snapshot.quests = [{
        id: 'q_steps', name: 'Steps', description: '', scope: 'solo', objectives: [], rewards: [],
        stageTexts: ['Leave Mossport.', '', 'Return to Mossport from Mossport Deep.'],
      }];
    });
    const result = await draftEditor.replaceText(versionId, { find: 'Mossport', replace: 'Fernhaven', types: ['quests'], dryRun: false });
    if (!result.success) throw new Error(result.error);
    expect(result.changes.map(c => [c.field, c.matches])).toEqual([['stageTexts[0]', 1], ['stageTexts[2]', 2]]);
    expect((await versionStore.loadSnapshot(versionId)).quests?.[0].stageTexts)
      .toEqual(['Leave Fernhaven.', '', 'Return to Fernhaven from Fernhaven Deep.']);
  });

  it('keeps skills valid when renaming them', async () => {
    const { draftEditor, versionStore, versionId } = await setupDraft(() => undefined);
    const skill = (await versionStore.loadSnapshot(versionId)).skills?.[0];
    if (!skill) throw new Error('seed has no skills');
    const result = await draftEditor.replaceText(versionId, { find: skill.name, replace: `${skill.name} Prime`, types: ['skills'], dryRun: false });
    if (!result.success) throw new Error(result.error);
    expect(result.applied).toBe(true);
    const renamed = (await versionStore.loadSnapshot(versionId)).skills?.find(s => s.id === skill.id);
    expect({ ...renamed, description: skill.description }).toEqual({ ...skill, name: `${skill.name} Prime` });
  });

  it.each([
    ['an empty find', '', 'x'],
    ['a find under four characters', 'Mos', 'Fen'],
    ['find equal to replace', 'Mossport', 'Mossport'],
  ])('refuses %s', async (_label, find, replace) => {
    const { draftEditor, versionId } = await setupTextDraft();
    const result = await draftEditor.replaceText(versionId, { find, replace, types: ['quests'], dryRun: false });
    expect(result.success).toBe(false);
  });
});
