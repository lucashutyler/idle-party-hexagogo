import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { RequestHandler } from 'express';
import fs from 'fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'os';
import path from 'path';
import { DEFAULT_MAP_ID, MAX_LORE_PAGES } from '@idle-party-rpg/shared';
import type { LoreDefinition } from '@idle-party-rpg/shared';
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

const page = (changes: Partial<LoreDefinition> = {}): LoreDefinition => ({
  id: 'bay', title: 'The Bay', text: 'Quiet water.', triggers: [{ kind: 'monster', monsterId: content.toSnapshot().monsters[0].id }], ...changes,
});

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lore-'));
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

/** A draft of the live content; with `old`, one saved before lore existed. */
async function draft(edit: (snapshot: ContentSnapshot) => void = () => {}, old = false): Promise<string> {
  const snapshot = structuredClone(content.toSnapshot()) as ContentSnapshot;
  if (old) delete snapshot.lore;
  edit(snapshot);
  return (await versions.createDraft('Draft', null, snapshot)).id;
}

const saved = async (id: string) => (await versions.loadSnapshot(id)).lore;

describe('lore as content', () => {
  it('starts empty and survives a restart', async () => {
    expect(content.getAllLore()).toEqual({});
    await content.addOrUpdateLore(page());
    const again = new m.ContentStore();
    await again.load();
    expect(again.getAllLore()).toEqual({ bay: page() });
  });

  it('is kept by a snapshot without the key and cleared by an empty list', async () => {
    await content.addOrUpdateLore(page());
    const { lore, ...old } = content.toSnapshot();
    expect(lore).toEqual([page()]);
    await content.replaceAll(old);
    expect(content.getAllLore()).toEqual({ bay: page() });
    await content.replaceAll({ ...old, lore: [] });
    expect(content.getAllLore()).toEqual({});
  });
});

describe('over REST', () => {
  it('saves, exports and deletes a live page', async () => {
    expect((await call('PUT', '/lore/bay', page())).body).toEqual({ success: true, lore: { bay: page() } });
    expect((await call('GET', '/lore')).body).toEqual({ lore: { bay: page() } });
    expect((await call('GET', '/content')).body.lore).toEqual({ bay: page() });
    expect((await call('DELETE', '/lore/bay')).status).toBe(200);
    expect((await call('DELETE', '/lore/bay')).status).toBe(400);
  });

  it('refuses a broken page, live and in a draft', async () => {
    for (const query of ['', `?versionId=${await draft()}`]) {
      const { status, body } = await call('PUT', `/lore/bay${query}`, { ...page(), title: '', triggers: [] });
      expect(status).toBe(400);
      expect(body.problems).toHaveLength(2);
    }
    expect(content.getAllLore()).toEqual({});
  });

  it('refuses one page too many but still lets one be changed', async () => {
    await content.replaceAll({ ...content.toSnapshot(), lore: Array.from({ length: MAX_LORE_PAGES }, (_, i) => page({ id: `p${i}` })) });
    const id = await draft();
    for (const query of ['', `?versionId=${id}`]) {
      expect((await call('PUT', `/lore/extra${query}`, page())).body.error).toContain(String(MAX_LORE_PAGES));
      expect((await call('PUT', `/lore/p0${query}`, page({ title: 'Changed' }))).status).toBe(200);
    }
  });

  it('edits a draft without touching live content', async () => {
    const id = await draft();
    expect((await call('PUT', `/lore/bay?versionId=${id}`, page())).status).toBe(200);
    expect((await call('GET', `/versions/${id}/content`)).body.lore).toEqual({ bay: page() });
    expect(content.getAllLore()).toEqual({});
    expect((await call('DELETE', `/lore/bay?versionId=${id}`)).body.lore).toEqual({});
    expect((await call('DELETE', `/lore/bay?versionId=${id}`)).status).toBe(400);
  });
});

describe('a draft saved before lore existed', () => {
  it('shows the live pages and starts from them on its first edit', async () => {
    await content.addOrUpdateLore(page());
    const id = await draft(undefined, true);
    expect((await call('GET', `/versions/${id}/content`)).body.lore).toEqual({ bay: page() });
    await call('PUT', `/lore/two?versionId=${id}`, page());
    expect((await saved(id))?.map(p => p.id)).toEqual(['bay', 'two']);
  });

  it('points room triggers at its own id for the same place', async () => {
    const [room, other] = content.getWorld().tiles;
    const live = page({ triggers: [{ kind: 'room', roomId: room.id }, { kind: 'room', roomId: other.id }] });
    await content.addOrUpdateLore(live);
    const id = await draft(s => { s.world.tiles.find(t => t.id === room.id)!.id = 'own-id'; }, true);
    const shown = (await call('GET', `/versions/${id}/content`)).body.lore.bay as LoreDefinition;
    expect(shown.triggers).toEqual([{ kind: 'room', roomId: 'own-id' }, { kind: 'room', roomId: other.id }]);
    expect((await call('GET', `/versions/${id}/problems`)).body.problems).toEqual([]);
    expect((await call('GET', `/versions/${id}/diff`)).body.sections).toEqual([]);
    expect(content.getLore('bay')).toEqual(live);
  });

  it('takes the live pages in for a text replace only when one changes, leaving cutscenes out', async () => {
    await content.addOrUpdateLore(page({ title: 'Probe Harbor' }));
    const id = await draft(s => { delete s.cutscenes; }, true);
    const input = { find: 'Probe Harbor', replace: 'Calm Bay', types: ['lore', 'cutscenes'] as const };
    expect(await editor.replaceText(id, { ...input, find: 'Nowhere', dryRun: false })).toMatchObject({ totalMatches: 0 });
    expect(await saved(id)).toBeUndefined();
    expect(await editor.replaceText(id, { ...input, dryRun: false })).toMatchObject({ applied: true });
    expect((await saved(id))?.[0].title).toBe('Calm Bay');
    expect((await versions.loadSnapshot(id)).cutscenes).toBeUndefined();
    expect(content.getLore('bay')?.title).toBe('Probe Harbor');
  });

  it('is left alone by a zone merge, which no page can name', async () => {
    await content.addOrUpdateLore(page());
    const id = await draft(s => {
      for (const [i, zone] of ['z_one', 'z_two'].entries()) {
        s.zones.push({ id: zone, displayName: zone, levelRange: [1, 2], encounterTable: [{ encounterId: s.encounters![0].id, weight: 1 }] });
        s.world.tiles.push({ id: `r_${zone}`, mapId: DEFAULT_MAP_ID, col: 90 + i, row: 90, type: 'plains', zone, name: zone });
      }
    }, true);
    expect(await editor.mergeZones(id, { into: { id: 'z_two' }, from: ['z_one'] })).toMatchObject({ success: true });
    expect(await saved(id)).toBeUndefined();
  });
});

describe('content checks', () => {
  const problems = (lore: unknown[]): string[] => m.findContentProblems({ ...content.toSnapshot(), lore } as ContentSnapshot);

  it('name each trigger target that does not exist', () => {
    const triggers: LoreDefinition['triggers'] = [
      { kind: 'room', roomId: 'gone' }, { kind: 'monster', monsterId: 'gone' }, { kind: 'item', itemId: 'gone' }, { kind: 'quest', questId: 'gone' }, { kind: 'dungeon', dungeonId: 'gone' },
    ];
    for (const trigger of triggers) expect(problems([page({ triggers: [trigger] })])).toEqual([`Lore page 'bay' trigger names unknown ${trigger.kind} 'gone'.`]);
  });

  it('accept targets that exist', () => {
    const { monsters, items, world } = content.toSnapshot();
    expect(problems([page({ triggers: [{ kind: 'monster', monsterId: monsters[0].id }, { kind: 'item', itemId: items[0].id }, { kind: 'room', roomId: world.tiles[0].id }] })])).toEqual([]);
  });

  it('keep every tool working around a damaged live page', async () => {
    await fs.mkdir(path.join(tmpDir, 'data', 'lore'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'data', 'lore', 'pages.json'), JSON.stringify([{ id: 'bare' }, { id: 'holes', triggers: [null, {}] }, page()]));
    await content.load();
    const id = await draft(undefined, true);
    expect((await call('GET', `/versions/${id}/content`)).status).toBe(200);
    expect((await call('GET', `/versions/${id}/diff`)).status).toBe(200);
    expect(JSON.stringify((await call('GET', `/versions/${id}/problems`)).body.problems)).toContain("Lore page 'bare'");
    expect((await call('POST', `/versions/${id}/publish`)).status).toBe(400);
    expect((await call('GET', '/assets/coverage?kind=lore')).status).toBe(200);
    await expect(m.findContentAdvice(content.toSnapshot() as ContentSnapshot)).resolves.toEqual(expect.any(Array));
    expect((await call('PUT', `/lore/two?versionId=${id}`, page())).status).toBe(200);
  });
});
