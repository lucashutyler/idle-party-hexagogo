import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { RequestHandler } from 'express';
import fs from 'fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'os';
import path from 'path';
import { DEFAULT_MAP_ID, MAX_CUTSCENES } from '@idle-party-rpg/shared';
import type { CutsceneDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

type Modules = {
  ContentStore: typeof import('../src/game/ContentStore.js').ContentStore;
  VersionStore: typeof import('../src/game/VersionStore.js').VersionStore;
  DraftEditor: typeof import('../src/game/DraftEditor.js').DraftEditor;
  AssetStore: typeof import('../src/game/AssetStore.js').AssetStore;
  createAdminRoutes: typeof import('../src/admin/adminRoutes.js').createAdminRoutes;
  findContentProblems: typeof import('../src/game/ContentValidation.js').findContentProblems;
  findContentAdvice: typeof import('../src/game/ContentLint.js').findContentAdvice;
};

let m: Modules;
let tmpDir: string;
let originalCwd: string;
let content: InstanceType<Modules['ContentStore']>;
let versions: InstanceType<Modules['VersionStore']>;
let editor: InstanceType<Modules['DraftEditor']>;
let server: Server;
let base: string;

const scene = (changes: Partial<CutsceneDefinition> = {}): CutsceneDefinition => ({
  id: 'bay', name: 'The Bay', triggers: [{ kind: 'reach_level', level: 5 }], cast: [], steps: [{ id: 's1', kind: 'say', text: 'Hi.' }], ...changes,
});

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cutscenes-'));
  process.chdir(tmpDir);
  m = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'),
    ...await import('../src/game/DraftEditor.js'), ...await import('../src/game/AssetStore.js'),
    ...await import('../src/admin/adminRoutes.js'), ...await import('../src/game/ContentValidation.js'),
    ...await import('../src/game/ContentLint.js'),
  } as Modules;
});
afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
  content = new m.ContentStore();
  await content.load();
  versions = new m.VersionStore();
  await versions.load();
  editor = new m.DraftEditor(versions, () => content);
  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use(m.createAdminRoutes({
    playerManager: () => ({}), accountStore: {}, inviteListStore: {}, apiTokenStore: {}, mcpOAuthStore: {}, assetStore: new m.AssetStore(),
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    contentStore: () => content, versionStore: () => versions, rebuildGrid: () => 0, deployVersion: async () => ({ success: true }),
  } as never));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise(resolve => server.close(resolve)));

async function call(method: string, url: string, body?: unknown): Promise<{ status: number; body: Record<string, any> }> {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

/** A draft of the live content; with `old`, one saved before cutscenes existed. */
async function draft(edit: (snapshot: ContentSnapshot) => void = () => {}, old = false): Promise<string> {
  const snapshot = structuredClone(content.toSnapshot()) as ContentSnapshot;
  if (old) delete snapshot.cutscenes;
  edit(snapshot);
  return (await versions.createDraft('Draft', null, snapshot)).id;
}

const saved = async (id: string) => (await versions.loadSnapshot(id)).cutscenes;

describe('cutscenes as content', () => {
  it('start empty and survive a restart', async () => {
    expect(content.getAllCutscenes()).toEqual({});
    await content.addOrUpdateCutscene(scene());
    const again = new m.ContentStore();
    await again.load();
    expect(again.getAllCutscenes()).toEqual({ bay: scene() });
  });

  it('are kept by a snapshot without the key and cleared by an empty list', async () => {
    await content.addOrUpdateCutscene(scene());
    const { cutscenes, ...old } = content.toSnapshot();
    expect(cutscenes).toEqual([scene()]);
    await content.replaceAll(old);
    expect(content.getAllCutscenes()).toEqual({ bay: scene() });
    await content.replaceAll({ ...old, cutscenes: [] });
    expect(content.getAllCutscenes()).toEqual({});
  });
});

describe('over REST', () => {
  it('saves, exports and deletes a live scene, filling in step ids', async () => {
    const { id: _none, ...step } = scene().steps[0];
    expect((await call('PUT', '/cutscenes/bay', { ...scene(), steps: [step] })).body).toEqual({ success: true, cutscenes: { bay: scene() } });
    expect((await call('GET', '/cutscenes')).body).toEqual({ cutscenes: { bay: scene() } });
    expect((await call('GET', '/content')).body.cutscenes).toEqual({ bay: scene() });
    expect((await call('DELETE', '/cutscenes/bay')).status).toBe(200);
    expect((await call('DELETE', '/cutscenes/bay')).status).toBe(400);
  });

  it('refuses a broken scene, live and in a draft, listing every problem', async () => {
    for (const query of ['', `?versionId=${await draft()}`]) {
      const { status, body } = await call('PUT', `/cutscenes/bay${query}`, { ...scene(), name: '', steps: [{ kind: 'wait', seconds: 99 }] });
      expect(status).toBe(400);
      expect(body.problems).toHaveLength(3);
    }
    expect(content.getAllCutscenes()).toEqual({});
  });

  it('refuses one scene too many but still lets one be changed', async () => {
    const full = { ...content.toSnapshot(), cutscenes: Array.from({ length: MAX_CUTSCENES }, (_, i) => scene({ id: `c${i}` })) };
    await content.replaceAll(full);
    const id = await draft();
    for (const query of ['', `?versionId=${id}`]) {
      expect((await call('PUT', `/cutscenes/extra${query}`, scene())).body.error).toContain(String(MAX_CUTSCENES));
      expect((await call('PUT', `/cutscenes/c0${query}`, scene({ name: 'Changed' }))).status).toBe(200);
    }
  });

  it('edits a draft without touching live content', async () => {
    const id = await draft();
    expect((await call('PUT', `/cutscenes/bay?versionId=${id}`, scene())).status).toBe(200);
    expect((await call('GET', `/versions/${id}/content`)).body.cutscenes).toEqual({ bay: scene() });
    expect(content.getAllCutscenes()).toEqual({});
    expect((await call('DELETE', `/cutscenes/bay?versionId=${id}`)).body.cutscenes).toEqual({});
    expect((await call('DELETE', `/cutscenes/bay?versionId=${id}`)).status).toBe(400);
  });

  it('reports coverage for a version, and 404 for one that is gone', async () => {
    const id = await draft(s => {
      s.cutscenes = [scene({ steps: [{ id: 's1', kind: 'backdrop', layers: [{ art: { kind: 'cutscene', id: 'bay-sky' } }] }] })];
    });
    const { body } = await call('GET', `/assets/coverage?kind=cutscene&includeEntries=true&versionId=${id}`);
    expect(body.kinds[0]).toMatchObject({ required: 1, missing: 1, entries: [{ id: 'bay-sky', label: 'The Bay' }] });
    expect((await call('GET', '/assets/coverage?kind=cutscene')).body.kinds[0].required).toBe(0);
    expect((await call('GET', '/assets/coverage?versionId=gone')).status).toBe(404);
  });
});

describe('a draft saved before cutscenes existed', () => {
  it('shows the live scenes and starts from them on its first edit', async () => {
    await content.addOrUpdateCutscene(scene());
    const id = await draft(undefined, true);
    expect((await call('GET', `/versions/${id}/content`)).body.cutscenes).toEqual({ bay: scene() });
    await call('PUT', `/cutscenes/two?versionId=${id}`, scene());
    expect((await saved(id))?.map(c => c.id)).toEqual(['bay', 'two']);
  });

  it('points room triggers at its own id for the same place', async () => {
    const [room, other] = content.getWorld().tiles;
    const live = scene({ triggers: [{ kind: 'enter_room', roomId: room.id }, { kind: 'enter_room', roomId: other.id }] });
    await content.addOrUpdateCutscene(live);
    const id = await draft(s => { s.world.tiles.find(t => t.id === room.id)!.id = 'own-id'; }, true);
    const shown = (await call('GET', `/versions/${id}/content`)).body.cutscenes.bay as CutsceneDefinition;
    expect(shown.triggers).toEqual([{ kind: 'enter_room', roomId: 'own-id' }, { kind: 'enter_room', roomId: other.id }]);
    expect(content.getCutscene('bay')).toEqual(live);
  });

  it('takes the live scenes in for a text replace only when one changes', async () => {
    await content.addOrUpdateCutscene(scene({ name: 'Probe Harbor' }));
    const id = await draft(undefined, true);
    const input = { find: 'Probe Harbor', replace: 'Calm Bay', types: ['cutscenes', 'npcs'] as const };
    expect(await editor.replaceText(id, { ...input, dryRun: true })).toMatchObject({ totalMatches: 1 });
    expect(await editor.replaceText(id, { ...input, find: 'Nowhere', dryRun: false })).toMatchObject({ totalMatches: 0 });
    expect(await saved(id)).toBeUndefined();
    expect(await editor.replaceText(id, { ...input, dryRun: false })).toMatchObject({ applied: true });
    expect((await saved(id))?.[0].name).toBe('Calm Bay');
    expect(content.getCutscene('bay')?.name).toBe('Probe Harbor');
  });
});

describe('merging zones', () => {
  const zones = (s: ContentSnapshot) => {
    for (const [i, id] of ['z_one', 'z_two', 'z_three'].entries()) {
      s.zones.push({ id, displayName: id, levelRange: [1, 2], encounterTable: [{ encounterId: s.encounters![0].id, weight: 1 }] });
      s.world.tiles.push({ id: `r_${id}`, mapId: DEFAULT_MAP_ID, col: 90 + i, row: 90, type: 'plains', zone: id, name: id });
    }
  };
  const enter = (zoneId: string) => ({ kind: 'enter_zone' as const, zoneId });
  const merge = (id: string) => editor.mergeZones(id, { into: { id: 'z_three' }, from: ['z_one', 'z_two'] });

  it('repoints scenes, with one trigger left when several name merged zones', async () => {
    const id = await draft(s => {
      zones(s);
      s.cutscenes = [scene({ triggers: [enter('z_one'), enter('z_two'), enter('z_three')] }), scene({ id: 'far', triggers: [enter('z_three')] })];
    });
    expect(await merge(id)).toMatchObject({ success: true, cutscenesRepointed: 1 });
    expect((await saved(id))?.map(c => c.triggers)).toEqual([[enter('z_three')], [enter('z_three')]]);
  });

  it('takes the live scenes into an old draft only when one names a merged zone', async () => {
    await content.addOrUpdateCutscene(scene());
    const untouched = await draft(zones, true);
    expect(await merge(untouched)).toMatchObject({ success: true, cutscenesRepointed: 0 });
    expect(await saved(untouched)).toBeUndefined();

    await content.addOrUpdateCutscene(scene({ triggers: [enter('z_one')] }));
    const id = await draft(zones, true);
    expect(await merge(id)).toMatchObject({ success: true, cutscenesRepointed: 1 });
    expect((await saved(id))?.[0].triggers).toEqual([enter('z_three')]);
  });
});

describe('content checks', () => {
  const problems = (cutscenes: unknown[], change: (s: ContentSnapshot) => void = () => {}): string[] => {
    const snapshot = structuredClone(content.toSnapshot()) as ContentSnapshot;
    change(snapshot);
    const before = new Set(m.findContentProblems(snapshot));
    snapshot.cutscenes = cutscenes as CutsceneDefinition[];
    return m.findContentProblems(snapshot).filter(problem => !before.has(problem));
  };

  it('name each trigger target that does not exist', () => {
    const triggers: CutsceneDefinition['triggers'] = [
      { kind: 'enter_room', roomId: 'gone' }, { kind: 'enter_zone', zoneId: 'gone' }, { kind: 'enter_map', mapId: 'gone' }, { kind: 'npc_talk', npcId: 'gone' },
      { kind: 'quest_ready', questId: 'gone' }, { kind: 'kill_monster', monsterId: 'gone' }, { kind: 'dungeon_cleared', dungeonId: 'gone' }, { kind: 'get_item', itemId: 'gone' },
    ];
    for (const trigger of triggers) {
      expect(problems([scene({ triggers: [trigger] })]), trigger.kind).toEqual([expect.stringMatching(new RegExp(`'bay' trigger ${trigger.kind} names unknown \\w+ 'gone'`))]);
    }
  });

  it('accept targets that exist, and a floor only within its dungeon', () => {
    const { monsters, zones, world, encounters } = content.toSnapshot();
    const withDungeon = (s: ContentSnapshot) => {
      s.dungeons = [{ id: 'den', name: 'Den', floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: encounters[0].id, weight: 1 }] }] }];
    };
    const floor = (n: number) => scene({ triggers: [{ kind: 'dungeon_floor', dungeonId: 'den', floor: n }] });
    expect(problems([floor(1)], withDungeon)).toEqual([]);
    expect(problems([floor(2)], withDungeon)[0]).toContain('has 1');
    expect(problems([scene({ triggers: [
      { kind: 'meet_monster', monsterId: monsters[0].id }, { kind: 'enter_zone', zoneId: zones[0].id },
      { kind: 'enter_map', mapId: world.maps[0].id }, { kind: 'enter_room', roomId: world.tiles[0].id },
    ] })])).toEqual([]);
  });

  it('name an unknown portrait, but say nothing about hires a snapshot does not hold', () => {
    const cast = (['npc', 'monster', 'henchman'] as const).map(kind => ({ id: kind, name: kind, portrait: { kind, id: 'gone' } }));
    expect(problems([scene({ cast })])).toHaveLength(3);
    expect(problems([scene({ cast })], s => { delete s.henchmen; })).toHaveLength(2);
  });

  it('keep every tool working around a damaged live scene', async () => {
    const damaged = [{ id: 'bare' }, { id: 'holes', triggers: [null], cast: [null, {}], steps: [null, { kind: 'backdrop' }, { kind: 'backdrop', layers: [null, {}] }] }];
    await fs.writeFile(path.join(tmpDir, 'data', 'cutscenes.json'), JSON.stringify([...damaged, scene()]));
    await content.load();
    const id = await draft(undefined, true);
    expect((await call('GET', `/versions/${id}/content`)).status).toBe(200);
    expect((await call('GET', `/versions/${id}/diff`)).status).toBe(200);
    expect(JSON.stringify((await call('GET', `/versions/${id}/problems`)).body.problems)).toContain("Cutscene 'bare'");
    expect((await call('POST', `/versions/${id}/publish`)).status).toBe(400);
    expect((await call('GET', '/assets/coverage?kind=cutscene')).status).toBe(200);
    expect(await editor.deleteCutsceneStep(id, 'bare', 's1')).toMatchObject({ success: false, error: expect.stringContaining('is damaged') });
    expect(await editor.updateCutscene(id, 'bay', { name: 'Dawn' })).toMatchObject({ success: true });
    expect((await saved(id))?.map(c => c.id)).toEqual(['bare', 'holes', 'bay']);
  });

  it('report a damaged scene without failing', async () => {
    expect(problems([{ id: 'bad' }])[0]).toContain("Cutscene 'bad'");
    await expect(m.findContentAdvice({ ...content.toSnapshot(), cutscenes: [{ id: 'bad' }] } as never)).resolves.toEqual(expect.any(Array));
  });
});
