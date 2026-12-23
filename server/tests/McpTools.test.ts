import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { TileType, DEFAULT_MAP_ID } from '@idle-party-rpg/shared';
import type {
  ItemDefinition,
  MapTransitionLink,
  QuestDefinition,
  RoomEntryRequirements,
} from '@idle-party-rpg/shared';

// ContentStore/VersionStore (and, transitively, the MCP tool modules that import
// DraftEditor) resolve their data dirs from process.cwd() at module load, so the
// tmp-dir chdir must happen BEFORE any of them are imported. Mirrors SkillContentStore.test.ts.
type ContentStoreCtor = typeof import('../src/game/ContentStore.js').ContentStore;
type ContentStoreInstance = InstanceType<ContentStoreCtor>;
type VersionStoreCtor = typeof import('../src/game/VersionStore.js').VersionStore;
type VersionStoreInstance = InstanceType<VersionStoreCtor>;
type DraftEditorCtor = typeof import('../src/game/DraftEditor.js').DraftEditor;
type AssetStoreCtor = typeof import('../src/game/AssetStore.js').AssetStore;
type McpToolDeps = import('../src/mcp/tools/McpToolDeps.js').McpToolDeps;
type DraftContentType = import('../src/game/DraftEditor.js').DraftContentType;

let ContentStore: ContentStoreCtor;
let VersionStore: VersionStoreCtor;
let DraftEditor: DraftEditorCtor;
let AssetStore: AssetStoreCtor;
let validateDraft: typeof import('../src/mcp/tools/validateTools.js').validateDraft;
let getOverview: typeof import('../src/mcp/tools/readTools.js').getOverview;
let getContentSchema: typeof import('../src/mcp/tools/readTools.js').getContentSchema;
let getWorld: typeof import('../src/mcp/tools/readTools.js').getWorld;
let getSkillSlots: typeof import('../src/mcp/tools/readTools.js').getSkillSlots;
let upsertContent: typeof import('../src/mcp/tools/writeTools.js').upsertContent;
let upsertTiles: typeof import('../src/mcp/tools/writeTools.js').upsertTiles;
let mergeZones: typeof import('../src/mcp/tools/writeTools.js').mergeZones;
let replaceText: typeof import('../src/mcp/tools/writeTools.js').replaceText;
let createDraft: typeof import('../src/mcp/tools/notesTools.js').createDraft;
let saveNote: typeof import('../src/mcp/tools/notesTools.js').saveNote;

let tmpDir: string;
let originalCwd: string;

const CONTENT_TYPES: DraftContentType[] = [
  'monsters', 'items', 'sets', 'shops', 'henchmen', 'recipes', 'npcs',
  'quests', 'dungeons', 'zones', 'encounters', 'tileTypes',
  'skills', 'designNotes', 'worldEvents', 'bossSchedules', 'cutscenes', 'lore', 'themes', 'cosmetics', 'seasons', 'arenas', 'factions', 'homePlans', 'emotes',
];

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-tools-'));
  process.chdir(tmpDir);
  ({ ContentStore } = await import('../src/game/ContentStore.js'));
  ({ VersionStore } = await import('../src/game/VersionStore.js'));
  ({ DraftEditor } = await import('../src/game/DraftEditor.js'));
  ({ AssetStore } = await import('../src/game/AssetStore.js'));
  ({ validateDraft } = await import('../src/mcp/tools/validateTools.js'));
  ({ getOverview, getContentSchema, getSkillSlots, getWorld } = await import('../src/mcp/tools/readTools.js'));
  ({ upsertContent, upsertTiles, mergeZones, replaceText } = await import('../src/mcp/tools/writeTools.js'));
  ({ createDraft, saveNote } = await import('../src/mcp/tools/notesTools.js'));
});

afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
});

async function setupDeps(): Promise<{ deps: McpToolDeps; contentStore: ContentStoreInstance; versionStore: VersionStoreInstance }> {
  const contentStore = new ContentStore();
  await contentStore.load();
  const versionStore = new VersionStore();
  await versionStore.load();
  const draftEditor = new DraftEditor(versionStore, () => contentStore);
  const deps: McpToolDeps = {
    contentStore: () => contentStore,
    versionStore: () => versionStore,
    draftEditor,
    assetStore: new AssetStore(),
    callerLabel: 'test-label',
  };
  return { deps, contentStore, versionStore };
}

function makeQuest(id: string, overrides: Partial<QuestDefinition> = {}): QuestDefinition {
  return {
    id,
    name: `Quest ${id}`,
    description: 'Test quest',
    scope: 'solo',
    objectives: [],
    rewards: [],
    ...overrides,
  };
}

function makeItem(id: string, overrides: Partial<ItemDefinition> = {}): ItemDefinition {
  return {
    id,
    name: `Item ${id}`,
    rarity: 'common',
    value: 1,
    ...overrides,
  };
}

/** Create-or-update a room on the seeded overworld and return its stable GUID. */
async function upsertRoom(
  deps: McpToolDeps,
  versionId: string,
  input: {
    col: number;
    row: number;
    name: string;
    entryRequirements?: RoomEntryRequirements;
    transitions?: MapTransitionLink[];
  },
): Promise<string> {
  const result = await deps.draftEditor.upsertTile(versionId, {
    mapId: DEFAULT_MAP_ID,
    type: TileType.Plains,
    zone: 'hatchetmill',
    ...input,
  });
  expect(result.success).toBe(true);
  if (!result.success) throw new Error('unreachable');
  const tile = result.world.tiles.find(t => t.mapId === DEFAULT_MAP_ID && t.col === input.col && t.row === input.row);
  expect(tile).toBeDefined();
  return tile!.id;
}

describe('validateDraft', () => {
  it('reports zero problems on a clean draft fresh from ContentStore.toSnapshot()', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const snapshot = contentStore.toSnapshot();
    const version = await versionStore.createDraft('clean draft', null, snapshot);

    const result = await validateDraft(deps, version.id);
    expect(result.error).toBeUndefined();
    expect(result.problems).toEqual([]);
  });

  it('reports a broken quest prerequisite reference and nothing else spurious', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const snapshot = contentStore.toSnapshot();
    const version = await versionStore.createDraft('bad quest draft', null, snapshot);

    const quest = makeQuest('quest_with_bad_prereq', { prerequisiteQuestIds: ['nonexistent_quest'] });
    const upsertResult = await deps.draftEditor.upsertQuest(version.id, quest);
    expect(upsertResult.success).toBe(true);

    const result = await validateDraft(deps, version.id);
    expect(result.error).toBeUndefined();
    expect(result.problems).toBeDefined();
    expect(result.problems).toContain(
      "Quest 'quest_with_bad_prereq' prerequisiteQuestIds references unknown quest 'nonexistent_quest' (index 0).",
    );
  });

  it('reports a dungeon floor reward referencing an unknown item, and an unknown entryRequirements item', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('bad dungeon draft', null, contentStore.toSnapshot());

    const upsertResult = await deps.draftEditor.upsertDungeon(version.id, {
      id: 'bad_dungeon',
      name: 'Bad Dungeon',
      floors: [{
        floorNumber: 1,
        gridShape: { cols: 3, rows: 3 },
        encounterTable: [],
        rewards: [{ itemId: 'nonexistent_item', chance: 1 }],
      }],
      entryRequirements: { requiredItemId: 'also_nonexistent' },
    });
    expect(upsertResult.success).toBe(true);

    const result = await validateDraft(deps, version.id);
    expect(result.problems).toContain(
      "Dungeon 'bad_dungeon' floor 0 (floorNumber 1) reward 0 references unknown item 'nonexistent_item'.",
    );
    expect(result.problems).toContain(
      "Dungeon 'bad_dungeon' entryRequirements.requiredItemId references unknown item 'also_nonexistent'.",
    );
  });

  it('reports a tile type whose requiredItemId references an unknown item', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('bad tile type draft', null, contentStore.toSnapshot());

    const upsertResult = await deps.draftEditor.upsertTileType(version.id, {
      id: 'gated_type',
      name: 'Gated',
      icon: '?',
      color: '#000000',
      traversable: true,
      requiredItemId: 'nonexistent_item',
    });
    expect(upsertResult.success).toBe(true);

    const result = await validateDraft(deps, version.id);
    expect(result.problems).toContain(
      "Tile type 'gated_type' requiredItemId references unknown item 'nonexistent_item'.",
    );
  });

  it('reports a room whose entryRequirements.requiredItemId references an unknown item', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('bad room item gate draft', null, contentStore.toSnapshot());

    const roomId = await upsertRoom(deps, version.id, {
      col: 42,
      row: 42,
      name: 'Locked Room',
      entryRequirements: { requiredItemId: 'nonexistent_item' },
    });

    const result = await validateDraft(deps, version.id);
    expect(result.problems).toContain(
      `Room 'Locked Room' (${roomId}) entryRequirements.requiredItemId references unknown item 'nonexistent_item'.`,
    );
  });

  it('reports a room entryRequirements quest reference by index, leaving the known quest alone', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('bad room quest gate draft', null, contentStore.toSnapshot());

    const questResult = await deps.draftEditor.upsertQuest(version.id, makeQuest('known_gate_quest'));
    expect(questResult.success).toBe(true);

    const roomId = await upsertRoom(deps, version.id, {
      col: 42,
      row: 42,
      name: 'Quest Room',
      entryRequirements: { requiredQuestIds: ['known_gate_quest', 'nonexistent_quest'] },
    });

    const result = await validateDraft(deps, version.id);
    expect(result.problems).toContain(
      `Room 'Quest Room' (${roomId}) entryRequirements.requiredQuestIds references unknown quest 'nonexistent_quest' (index 1).`,
    );
    expect(result.problems).not.toContain(
      `Room 'Quest Room' (${roomId}) entryRequirements.requiredQuestIds references unknown quest 'known_gate_quest' (index 0).`,
    );
  });

  it("reports a transition's entryRequirements quest reference under the transition label", async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('bad transition gate draft', null, contentStore.toSnapshot());

    const landingId = await upsertRoom(deps, version.id, { col: 43, row: 42, name: 'Sewer Landing' });
    const doorId = await upsertRoom(deps, version.id, {
      col: 42,
      row: 42,
      name: 'Manhole',
      transitions: [{
        mapId: DEFAULT_MAP_ID,
        tileId: landingId,
        entryRequirements: { requiredQuestIds: ['nonexistent_quest'] },
      }],
    });

    const result = await validateDraft(deps, version.id);
    expect(result.problems).toContain(
      `Room 'Manhole' (${doorId}) transition 0 entryRequirements.requiredQuestIds references unknown quest 'nonexistent_quest' (index 0).`,
    );
    // The link itself resolves — only the gate is broken.
    expect(result.problems).not.toContain(
      `Room 'Manhole' (${doorId}) transition 0 targets unknown room '${landingId}' on map '${DEFAULT_MAP_ID}'.`,
    );
  });

  it('reports a transition whose destination room no longer exists', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('dangling transition draft', null, contentStore.toSnapshot());

    const doorId = await upsertRoom(deps, version.id, {
      col: 42,
      row: 42,
      name: 'Landing Stage',
      transitions: [{ mapId: DEFAULT_MAP_ID, tileId: 'deleted-room-guid' }],
    });

    const result = await validateDraft(deps, version.id);
    expect(result.problems).toContain(
      `Room 'Landing Stage' (${doorId}) transition 0 targets unknown room 'deleted-room-guid' on map '${DEFAULT_MAP_ID}'.`,
    );
  });

  it('reports a tile type whose entryRequirements references an unknown item', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('bad tile type gate draft', null, contentStore.toSnapshot());

    const upsertResult = await deps.draftEditor.upsertTileType(version.id, {
      id: 'gated_type',
      name: 'Gated',
      icon: '?',
      color: '#000000',
      traversable: true,
      entryRequirements: { requiredItemId: 'nonexistent_item' },
    });
    expect(upsertResult.success).toBe(true);

    const result = await validateDraft(deps, version.id);
    expect(result.problems).toContain(
      "Tile type 'gated_type' entryRequirements.requiredItemId references unknown item 'nonexistent_item'.",
    );
  });

  it('reports an entryRequirements.minLevel below 1', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('bad min level draft', null, contentStore.toSnapshot());

    const roomId = await upsertRoom(deps, version.id, {
      col: 42,
      row: 42,
      name: 'Level Zero Room',
      entryRequirements: { minLevel: 0 },
    });

    const result = await validateDraft(deps, version.id);
    expect(result.problems).toContain(
      `Room 'Level Zero Room' (${roomId}) entryRequirements.minLevel must be at least 1.`,
    );
  });

  it('reports no problems for gates whose item, quest and minLevel all resolve', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('valid gate draft', null, contentStore.toSnapshot());

    const itemResult = await deps.draftEditor.upsertItem(version.id, makeItem('gate_key'));
    expect(itemResult.success).toBe(true);
    const questResult = await deps.draftEditor.upsertQuest(version.id, makeQuest('gate_quest'));
    expect(questResult.success).toBe(true);
    const tileTypeResult = await deps.draftEditor.upsertTileType(version.id, {
      id: 'vault_type',
      name: 'Vault',
      icon: '?',
      color: '#000000',
      traversable: true,
      entryRequirements: { minLevel: 1, requiredItemId: 'gate_key', requiredQuestIds: ['gate_quest'] },
    });
    expect(tileTypeResult.success).toBe(true);

    await upsertRoom(deps, version.id, {
      col: 42,
      row: 42,
      name: 'Vault',
      entryRequirements: { minLevel: 5, requiredItemId: 'gate_key', requiredQuestIds: ['gate_quest'] },
    });

    const result = await validateDraft(deps, version.id);
    expect(result.error).toBeUndefined();
    expect(result.problems).toEqual([]);
  });

  it('reports an error (not problems) for a non-existent version id', async () => {
    const { deps } = await setupDeps();
    const result = await validateDraft(deps, 'does-not-exist');
    expect(result.error).toBe('Version not found.');
    expect(result.problems).toBeUndefined();
  });

  it('reports an error for a published (non-draft) version', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('to publish', null, contentStore.toSnapshot());
    await versionStore.publish(version.id);

    const result = await validateDraft(deps, version.id);
    expect(result.error).toContain('Only drafts can be validated');
  });
});

describe('getOverview', () => {
  it('reports counts that match live ContentStore state, plus versions and active version id', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('v1', null, contentStore.toSnapshot());
    await versionStore.setActive(version.id);

    const result = await getOverview(deps);
    expect('error' in result).toBe(false);
    if ('error' in result) throw new Error('unreachable');
    expect(result.counts.monsters).toBe(Object.keys(contentStore.getAllMonsters()).length);
    expect(result.counts.items).toBe(Object.keys(contentStore.getAllItems()).length);
    expect(result.counts.designNotes).toBe(Object.keys(contentStore.getAllDesignNotes()).length);
    expect(result.versions.map(v => v.id)).toContain(version.id);
    expect(result.activeVersionId).toBe(version.id);
    expect(result.restApi.fullLiveExport).toBe('GET /api/admin/content');
  });
});

describe('getWorld', () => {
  it('returns every tile as objects by default', async () => {
    const { deps, contentStore } = await setupDeps();
    const result = await getWorld(deps, {});
    if ('error' in result || !('tiles' in result)) throw new Error('expected tiles');
    expect(result.tiles).toEqual(contentStore.getWorld().tiles);
    expect(result.tileCount).toBe(contentStore.getWorld().tiles.length);
  });

  it('filters by zone and inclusive area bounds', async () => {
    const { deps, contentStore } = await setupDeps();
    const sample = contentStore.getWorld().tiles[0];
    const result = await getWorld(deps, { zone: sample.zone, area: { colMin: sample.col, colMax: sample.col, rowMin: sample.row, rowMax: sample.row } });
    if ('error' in result || !('tiles' in result)) throw new Error('expected tiles');
    expect(result.tiles).toEqual([sample]);
  });

  it('projects objects down to the requested fields', async () => {
    const { deps } = await setupDeps();
    const result = await getWorld(deps, { fields: ['col', 'row'] });
    if ('error' in result || !('tiles' in result)) throw new Error('expected tiles');
    for (const tile of result.tiles) expect(Object.keys(tile).sort()).toEqual(['col', 'row']);
  });

  it("table format lists each key once and uses null for absent fields", async () => {
    const { deps, contentStore } = await setupDeps();
    const tiles = contentStore.getWorld().tiles;
    const result = await getWorld(deps, { format: 'table', fields: ['col', 'row', 'shopId'] });
    if ('error' in result || !('rows' in result)) throw new Error('expected rows');
    expect(result.columns).toEqual(['col', 'row', 'shopId']);
    expect(result.rows).toEqual(tiles.map(t => [t.col, t.row, t.shopId ?? null]));
  });

  it('table format without fields uses only columns some tile actually has', async () => {
    const { deps, contentStore } = await setupDeps();
    const result = await getWorld(deps, { format: 'table' });
    if ('error' in result || !('rows' in result)) throw new Error('expected rows');
    expect(result.columns.slice(0, 4)).toEqual(['id', 'mapId', 'col', 'row']);
    expect(result.rows).toHaveLength(contentStore.getWorld().tiles.length);
    for (const column of result.columns) {
      expect(result.rows.some(row => row[result.columns.indexOf(column)] !== null)).toBe(true);
    }
  });
});

describe('getSkillSlots', () => {
  it('returns live schedules when no versionId is given', async () => {
    const { deps, contentStore } = await setupDeps();
    const result = await getSkillSlots(deps, {});
    if ('error' in result) throw new Error(result.error);
    expect(result.schedules).toEqual(contentStore.getAllSkillSlotSchedules());
  });

  it('returns the draft schedule after set_skill_slots writes it', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('slots', null, contentStore.toSnapshot());
    const slots = [{ type: 'passive' as const, unlocksAtLevel: 1 }, { type: 'active' as const, unlocksAtLevel: 3 }];
    const write = await deps.draftEditor.setSkillSlotSchedule(version.id, 'Knight', slots);
    expect(write.success).toBe(true);

    const result = await getSkillSlots(deps, { versionId: version.id });
    if ('error' in result) throw new Error(result.error);
    expect(result.schedules.Knight).toEqual(slots);
  });

  it('errors for a version that does not exist', async () => {
    const { deps } = await setupDeps();
    const result = await getSkillSlots(deps, { versionId: 'nope' });
    expect('error' in result).toBe(true);
  });
});

describe('upsertTiles (writeTools)', () => {
  const room = { col: 40, row: 40, type: TileType.Plains, zone: 'hatchetmill', name: 'Test Room' };

  it('returns only the touched rooms with their ids, not the whole world', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('tiles', null, contentStore.toSnapshot());
    const result = await upsertTiles(deps, version.id, [room]);
    if ('error' in result) throw new Error(result.error);
    expect('world' in result).toBe(false);
    expect('clearedFields' in result).toBe(false);
    expect(result.rooms).toHaveLength(1);
    expect(result.rooms[0]).toMatchObject({ mapId: DEFAULT_MAP_ID, col: 40, row: 40 });
    expect(typeof result.rooms[0].id).toBe('string');
  });

  it('writes a waypoint into the draft and warns when an overwrite drops it', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('tiles', null, contentStore.toSnapshot());
    await upsertTiles(deps, version.id, [{ ...room, waypoint: { cost: 40 } }]);
    const saved = (await versionStore.loadSnapshot(version.id)).world.tiles.find(t => t.col === 40 && t.row === 40);
    expect(saved?.waypoint).toEqual({ cost: 40 });
    expect(await upsertTiles(deps, version.id, [room])).toMatchObject({ clearedFields: [{ cleared: { waypoint: { cost: 40 } } }] });
  });

  it('reports fields an overwrite dropped, with their old values', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('tiles', null, contentStore.toSnapshot());
    const gate = { minLevel: 5 };
    await upsertTiles(deps, version.id, [{ ...room, entryRequirements: gate, requiredItemId: 'key' }]);

    const result = await upsertTiles(deps, version.id, [{ ...room, name: 'Renamed', requiredItemId: 'key' }]);
    if ('error' in result) throw new Error(result.error);
    if (!('clearedFields' in result)) throw new Error('expected clearedFields');
    expect(result.clearedFields).toEqual([
      { mapId: DEFAULT_MAP_ID, col: 40, row: 40, cleared: { entryRequirements: gate } },
    ]);
  });

  it('reports nothing when the overwrite keeps every field', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('tiles', null, contentStore.toSnapshot());
    await upsertTiles(deps, version.id, [{ ...room, requiredItemId: 'key' }]);
    const result = await upsertTiles(deps, version.id, [{ ...room, name: 'Renamed', requiredItemId: 'key' }]);
    if ('error' in result) throw new Error(result.error);
    expect('clearedFields' in result).toBe(false);
  });
});

describe('merge_zones and replace_text (writeTools)', () => {
  it('merge_zones returns the merged zone and counts, not the world', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const snapshot = contentStore.toSnapshot();
    snapshot.zones.push({ id: 'z_probe', displayName: 'Probe', levelRange: [2, 9], encounterTable: [{ encounterId: 'darkwood_wolves', weight: 1 }] });
    snapshot.world.tiles.push({ id: 'r_probe', mapId: DEFAULT_MAP_ID, col: 80, row: 80, type: TileType.Plains, zone: 'z_probe', name: 'Probe Room' });
    const version = await versionStore.createDraft('merge', null, snapshot);
    const target = snapshot.zones.find(z => z.id === 'darkwood');
    if (!target) throw new Error('seed has no darkwood zone');

    const result = await mergeZones(deps, version.id, { into: { id: 'darkwood' }, from: ['z_probe'] });
    if ('error' in result) throw new Error(result.error);
    expect(Object.keys(result).sort()).toEqual(['cutscenesRepointed', 'dungeonFloorsPinned', 'huntsRepointed', 'removedZoneIds', 'roomsPinned', 'roomsRepointed', 'success', 'zone']);
    expect(result).toMatchObject({ removedZoneIds: ['z_probe'], roomsRepointed: 1, roomsPinned: 1 });
    expect(result.zone.levelRange).toEqual([Math.min(2, target.levelRange[0]), Math.max(9, target.levelRange[1])]);
    const after = await versionStore.loadSnapshot(version.id);
    expect(after.world.tiles.find(t => t.id === 'r_probe')).toMatchObject({ zone: 'darkwood', encounterTable: [{ encounterId: 'darkwood_wolves', weight: 1 }] });
  });

  it('writes and checks the quest that ends the tutorial', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('tutorial', null, contentStore.toSnapshot());
    await upsertContent(deps, 'quests', version.id, makeQuest('q_end', { endsTutorial: true }) as unknown as Record<string, unknown>);
    const { quests } = await versionStore.loadSnapshot(version.id);
    expect(quests?.find(q => q.id === 'q_end')?.endsTutorial).toBe(true);
    expect((await validateDraft(deps, version.id)).problems).toContain("Quest 'q_end' has endsTutorial but no NPC standing in a room offers it.");
    expect((await getContentSchema({ type: 'quests' }) as { description: string }).description).toContain('endsTutorial');
    await contentStore.replaceAll({ ...contentStore.toSnapshot(), quests: [makeQuest('q_a'), makeQuest('q_end', { endsTutorial: true })] });
    expect(contentStore.getTutorialQuestId()).toBe('q_end');
  });

  it('replace_text defaults to a dry run over quests and npcs', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const snapshot = contentStore.toSnapshot();
    snapshot.quests = [makeQuest('q_probe', { description: 'Find the Probe Harbor.' })];
    const version = await versionStore.createDraft('replace', null, snapshot);

    const dry = await replaceText(deps, version.id, { find: 'Probe Harbor', replace: 'Calm Bay' });
    if ('error' in dry) throw new Error(dry.error);
    expect(dry).toMatchObject({ applied: false, totalMatches: 1, fieldsMatched: 1 });
    expect((await versionStore.loadSnapshot(version.id)).quests?.[0].description).toBe('Find the Probe Harbor.');

    const real = await replaceText(deps, version.id, { find: 'Probe Harbor', replace: 'Calm Bay', dryRun: false });
    if ('error' in real) throw new Error(real.error);
    expect(real.applied).toBe(true);
    expect((await versionStore.loadSnapshot(version.id)).quests?.[0].description).toBe('Find the Calm Bay.');
    expect(await replaceText(deps, version.id, { find: 'Bay', replace: 'Cove' })).toHaveProperty('error');
  });

  it('replace_text covers what an item says about itself', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const snapshot = contentStore.toSnapshot();
    snapshot.items.push({ ...makeItem('probe_item'), description: 'Dug up at Probe Harbor.' });
    const version = await versionStore.createDraft('replace', null, snapshot);
    expect(await replaceText(deps, version.id, { find: 'Probe Harbor', replace: 'Calm Bay', types: ['items'], dryRun: false })).toMatchObject({ applied: true, totalMatches: 1 });
    expect((await versionStore.loadSnapshot(version.id)).items.find(i => i.id === 'probe_item')?.description).toBe('Dug up at Calm Bay.');
  });
});

describe('world events and room effects in a draft', () => {
  const moon = {
    id: 'moon', name: 'Moon', description: 'Red.', modifiers: { xpPercent: 50 },
    schedule: { kind: 'weekly', days: [5], time: '18:00', durationMinutes: 60 },
  };

  it('are written, and refused outside their limits', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('Draft', null, contentStore.toSnapshot());
    expect(await upsertContent(deps, 'worldEvents', version.id, moon)).toMatchObject({ success: true, upserted: ['moon'], totalOfType: 1 });
    expect(await upsertContent(deps, 'worldEvents', version.id, { ...moon, modifiers: { xpPercent: 51 } })).toMatchObject({ error: expect.stringContaining('xpPercent') });
    const type = Object.values(contentStore.getAllTileTypes())[0];
    const bad = [{ target: { kind: 'party' }, damagePercent: 90 }];
    expect(await upsertContent(deps, 'tileTypes', version.id, { ...type, effects: bad })).toMatchObject({ error: expect.stringContaining('damagePercent') });
    expect((await versionStore.loadSnapshot(version.id)).worldEvents).toEqual([moon]);
    expect(contentStore.getAllWorldEvents()).toEqual({});
  });
});

describe('replace_text field table', () => {
  it('is the list docs/architecture/mcp.md gives', async () => {
    const { describeReplaceTextFields } = await import('../src/game/TextReplace.js');
    const doc = await fs.readFile(new URL('../../docs/architecture/mcp.md', import.meta.url), 'utf8');
    expect(doc).toContain(describeReplaceTextFields());
  });
});

describe('content write results (writeTools)', () => {
  it('upsert_content returns the written ids and a count, not every entry of the type', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('items', null, contentStore.toSnapshot());
    const result = await upsertContent(deps, 'items', version.id, makeItem('probe_item') as unknown as Record<string, unknown>);
    expect(result).toEqual({
      success: true,
      type: 'items',
      upserted: ['probe_item'],
      totalOfType: Object.keys(contentStore.getAllItems()).length + 1,
    });
  });
});

describe('getContentSchema', () => {
  it('returns a non-empty description string for all 14 content types', async () => {
    for (const type of CONTENT_TYPES) {
      const result = await getContentSchema({ type });
      expect('error' in result).toBe(false);
      if ('error' in result) throw new Error('unreachable');
      expect(typeof result.description).toBe('string');
      expect(result.description.length).toBeGreaterThan(0);
      expect(result.type).toBe(type);
    }
  });

  it('includes the skill option catalog only for the "skills" type', async () => {
    const skillsResult = await getContentSchema({ type: 'skills' });
    expect('skillOptionCatalog' in skillsResult).toBe(true);

    const monstersResult = await getContentSchema({ type: 'monsters' });
    expect('skillOptionCatalog' in monstersResult).toBe(false);
  });
});

describe('createDraft (notesTools)', () => {
  it('creates a new draft version seeded from live content when fromVersionId is omitted', async () => {
    const { deps, contentStore } = await setupDeps();
    const result = await createDraft(deps, { name: 'my new draft' });
    expect('error' in result).toBe(false);
    if ('error' in result) throw new Error('unreachable');
    expect(result.status).toBe('draft');
    expect(result.name).toBe('my new draft');

    const snapshot = await deps.versionStore().loadSnapshot(result.id);
    expect(snapshot.monsters.length).toBe(Object.keys(contentStore.getAllMonsters()).length);
  });

  it('reports an error when fromVersionId does not exist', async () => {
    const { deps } = await setupDeps();
    const result = await createDraft(deps, { name: 'orphan draft', fromVersionId: 'does-not-exist' });
    expect('error' in result).toBe(true);
  });
});

describe('saveNote (notesTools)', () => {
  it('sets author from the caller token label and fills createdAt/updatedAt', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('notes draft', null, contentStore.toSnapshot());

    const result = await saveNote(deps, { versionId: version.id, note: { title: 'Starter island plan', body: 'Goblins x3, one shop.' } });
    expect('error' in result).toBe(false);
    if ('error' in result) throw new Error('unreachable');
    expect(result.author).toBe('test-label');
    expect(result.title).toBe('Starter island plan');
    expect(result.createdAt).toBe(result.updatedAt);
    expect('body' in result).toBe(false);
  });

  it('preserves createdAt and updates updatedAt when editing an existing note', async () => {
    const { deps, contentStore, versionStore } = await setupDeps();
    const version = await versionStore.createDraft('notes draft 2', null, contentStore.toSnapshot());

    const created = await saveNote(deps, { versionId: version.id, note: { title: 'v1', body: 'first' } });
    if ('error' in created) throw new Error('unreachable');

    await new Promise(resolve => setTimeout(resolve, 5));
    const updated = await saveNote(deps, { versionId: version.id, note: { id: created.id, title: 'v2', body: 'second' } });
    if ('error' in updated) throw new Error('unreachable');

    expect(updated.id).toBe(created.id);
    expect(updated.createdAt).toBe(created.createdAt);
    expect(updated.title).toBe('v2');
  });
});
