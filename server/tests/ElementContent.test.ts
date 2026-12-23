import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { RequestHandler } from 'express';
import fs from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { DAMAGE_TYPES } from '@idle-party-rpg/shared';
import type { ContentVersion } from '../src/game/VersionStore.js';

type Json = Record<string, any>;

let modules: typeof import('../src/game/ContentStore.js') & typeof import('../src/game/VersionStore.js') & typeof import('../src/game/DraftEditor.js')
  & typeof import('../src/game/AssetStore.js') & typeof import('../src/game/ContentBundle.js') & typeof import('../src/game/ContentLint.js')
  & typeof import('../src/admin/adminRoutes.js') & typeof import('./mcpToolList.js') & typeof import('../src/mcp/SimulationRunner.js');
let tmpDir: string;
let content: InstanceType<typeof modules.ContentStore>;
let versions: InstanceType<typeof modules.VersionStore>;
let client: Client;
let versionId: string;
let server: Server;
let base: string;
const originalCwd = process.cwd();

const WOLF: Json = {
  id: 'test_wolf', name: 'Test Wolf', hp: 50, damage: 5, damageType: 'cold', xp: 5, goldMin: 0, goldMax: 1,
  resistances: [{ damageType: 'magical', flatReduction: 2, percentReduction: 10 }, { damageType: 'fire', flatReduction: 0, percentReduction: -50 }],
  skills: [{ skillId: 'rot', value: 3, cooldown: 4, damageType: 'nature' }],
};
const CLOAK: Json = { id: 'test_cloak', name: 'Test Cloak', rarity: 'common', equipSlot: 'back', value: 1, coldResistPercent: 8, darkResistPercent: 3 };
const TONIC: Json = { id: 'test_tonic', name: 'Test Tonic', rarity: 'common', value: 1, consumable: true, elixir: { durationMinutes: 10, bonuses: { fireResistPercent: 10 } } };
const BOLT: Json = {
  id: 'test_bolt', name: 'Test Bolt', description: 'A bolt.', className: 'Mage', type: 'active', unlockLevel: null, sortOrder: 90,
  activeEffects: [{ kind: 'smite' }], charge: 5, recovery: 2, damageType: 'fire',
};
const SET: Json = { id: 'test_set', name: 'Test Set', itemIds: ['test_cloak'], breakpoints: [{ piecesRequired: 1, bonuses: { natureResistPercent: 5 } }] };
const HIRE: Json = { id: 'test_hire', name: 'Test Hire', className: 'Mage', level: 3, maxHp: 40, baseDamage: 5, damageType: 'dark', skillIds: ['test_bolt'], emoji: '*' };
const ENTRIES: [string, Json][] = [['monsters', WOLF], ['items', CLOAK], ['items', TONIC], ['skills', BOLT], ['sets', SET], ['henchmen', HIRE]];

const inDraft = (name: string, args: Json = {}) => modules.callTool(client, name, { versionId, ...args });
const upsert = (type: string, entry: Json) => inDraft('upsert_content', { type, entry });
const problems = async (): Promise<string> => (await inDraft('validate_draft')).problems.filter((p: string) => p.includes('test_')).join('\n');

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'elements-'));
  process.chdir(tmpDir);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  modules = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'), ...await import('../src/game/DraftEditor.js'),
    ...await import('../src/game/AssetStore.js'), ...await import('../src/game/ContentBundle.js'), ...await import('../src/game/ContentLint.js'),
    ...await import('../src/admin/adminRoutes.js'), ...await import('./mcpToolList.js'), ...await import('../src/mcp/SimulationRunner.js'),
  };
});
afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
  content = new modules.ContentStore();
  await content.load();
  versions = new modules.VersionStore();
  await versions.load();
  client = await modules.connectMcp({
    contentStore: () => content, versionStore: () => versions, assetStore: new modules.AssetStore(),
    draftEditor: new modules.DraftEditor(versions, () => content), callerLabel: 'tester', simulations: new modules.SimulationRunner(),
  });
  versionId = (await versions.createDraft('Draft', null, content.toSnapshot())).id;

  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use(modules.createAdminRoutes({
    playerManager: () => ({ getAllSessions: () => [] }), accountStore: {}, inviteListStore: {}, apiTokenStore: {}, mcpOAuthStore: {}, assetStore: {},
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    contentStore: () => content, versionStore: () => versions, rebuildGrid: () => 0, deployVersion: async () => ({ success: true }),
  } as unknown as Parameters<typeof modules.createAdminRoutes>[0]));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await client.close();
  await new Promise(resolve => server.close(resolve));
});

async function send(method: string, route: string, body: unknown): Promise<{ status: number; body: Json }> {
  const res = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() as Json };
}

describe('elements over MCP', () => {
  it('saves and reads back every kind of entry that can hold one, and the draft stays clean', async () => {
    for (const [type, entry] of ENTRIES) {
      expect(await upsert(type, entry)).toMatchObject({ success: true });
      expect(await inDraft('get_content', { type, id: entry.id })).toMatchObject(entry);
    }
    expect(await problems()).toBe('');
  });

  it('gives an example of each that can be saved as it is', async () => {
    for (const [type, key] of [['monsters', 'example'], ['items', 'example'], ['items', 'elixirExample'], ['skills', 'example'], ['sets', 'example'], ['henchmen', 'example']]) {
      const example = (await modules.callTool(client, 'get_content_schema', { type }))[key];
      expect(example.id).toMatch(/^example_/);
      expect(JSON.stringify(example)).toMatch(/cold/);
      expect(await upsert(type, example)).toMatchObject({ success: true });
      expect(await inDraft('get_content', { type, id: example.id })).toMatchObject(example);
    }
    const found = (await inDraft('validate_draft')).problems as string[];
    expect(found.filter(p => p.includes('example_'))).toEqual([]);
  });

  it('names every damage type in the cheat sheets', async () => {
    for (const type of ['monsters', 'skills', 'henchmen']) {
      const { description } = await modules.callTool(client, 'get_content_schema', { type });
      for (const damageType of DAMAGE_TYPES) expect(description).toContain(`'${damageType}'`);
    }
  });

  it.each<[string, Json, RegExp]>([
    ['monsters', { ...WOLF, damageType: 'ice' }, /'test_wolf' damageType must be one of .*got ice/],
    ['monsters', { ...WOLF, resistances: [{ damageType: 'poison', flatReduction: 0, percentReduction: 5 }] }, /resistance 0 damageType/],
    ['monsters', { ...WOLF, skills: [{ skillId: 'rot', value: 3, cooldown: 4, damageType: 'shadow' }] }, /skill 0 damageType must be one of/],
    ['monsters', { ...WOLF, skills: [{ skillId: 'heal', value: 3, cooldown: 4, damageType: 'fire' }] }, /damageType does nothing/],
    ['items', { ...CLOAK, coldResistPercent: 41 }, /coldResistPercent must be a whole number from 0 to 40/],
    ['items', { ...CLOAK, coldResistPercent: -1 }, /coldResistPercent/],
    ['items', { ...TONIC, elixir: { durationMinutes: 10, bonuses: { fireResistPercent: 2.5 } } }, /elixir fireResistPercent/],
    ['henchmen', { ...HIRE, damageType: 'ice', skillIds: [] }, /'test_hire' damageType/],
  ])('has validate_draft point out a broken entry in %s', async (type, entry, message) => {
    await upsert(type, entry);
    expect(await problems()).toMatch(message);
  });

  it('checks sets, and refuses a skill whose type would do nothing', async () => {
    await upsert('items', CLOAK);
    await upsert('sets', { ...SET, breakpoints: [{ piecesRequired: 1, bonuses: { natureResistPercent: 50 } }] });
    expect(await problems()).toMatch(/breakpoint 0 natureResistPercent/);
    expect((await upsert('skills', { ...BOLT, damageType: 'ice' })).error).toContain('Unknown damage type');
    expect((await upsert('skills', { ...BOLT, activeEffects: [{ kind: 'cure_debuffs' }] })).error).toContain('does nothing');
  });

  it('advises on a high resistance and on two resistances to one type, without blocking', async () => {
    await upsert('items', { ...CLOAK, coldResistPercent: 16 });
    await upsert('monsters', { ...WOLF, resistances: [WOLF.resistances[1], WOLF.resistances[1]] });
    const advice = await modules.findContentAdvice(await versions.loadSnapshot(versionId) as never);
    expect(advice.find(a => a.rule === 'item-resist-high')?.ids).toEqual(['test_cloak']);
    expect(advice.find(a => a.rule === 'monster-resist-repeated')?.ids).toEqual(['test_wolf']);
    expect(await problems()).toBe('');
  });

  it('advises on a type that no weakness can add to, and says so in the cheat sheet', async () => {
    await upsert('skills', { ...BOLT, id: 'test_flat', activeEffects: [{ kind: 'damage_aoe_all', damagePerLevel: 2 }] });
    await upsert('skills', { ...BOLT, id: 'test_untyped', damageType: undefined, activeEffects: [{ kind: 'ignore_dr_single', damagePercent: 2 }] });
    await upsert('skills', BOLT);
    const advice = await modules.findContentAdvice(await versions.loadSnapshot(versionId) as never);
    expect(advice.find(a => a.rule === 'skill-type-ignores-resistances')?.ids).toEqual(['test_flat']);
    expect((await modules.callTool(client, 'get_content_schema', { type: 'skills' })).description).toContain('ignore_dr_single, and damage_aoe_all with damagePerLevel, ignore resistances');
  });

  it('fights with them in simulate_battle', async () => {
    await upsert('monsters', WOLF);
    await upsert('encounters', { id: 'test_pack', name: 'Test Pack', type: 'explicit', placements: [{ monsterId: 'test_wolf', gridPosition: 0 }] });
    const result = await inDraft('simulate_battle', { party: [{ className: 'Knight', level: 5 }], fight: { encounterId: 'test_pack' }, runs: 3 });
    expect(JSON.stringify(result)).toContain('cold damage');
  });
});

describe('elements over REST', () => {
  it.each(['', 'draft'])('saves entries and refuses broken ones (%s)', async where => {
    const query = where ? `?versionId=${versionId}` : '';
    for (const [type, entry] of ENTRIES) {
      const { status, body } = await send('PUT', `/${type}/${entry.id}${query}`, entry);
      expect([status, body.error]).toEqual([200, undefined]);
      expect(body[type][entry.id]).toMatchObject(entry);
    }
    const refused = async (type: string, entry: Json) => {
      const { status, body } = await send('PUT', `/${type}/${entry.id}${query}`, entry);
      expect(status).toBe(400);
      return body.error;
    };
    expect(await refused('monsters', { ...WOLF, damageType: 'ice' })).toContain('damageType must be one of');
    expect(await refused('monsters', { ...WOLF, resistances: [null] })).toContain('resistance 0');
    expect(await refused('items', { ...CLOAK, darkResistPercent: 41 })).toContain('darkResistPercent');
    expect(await refused('items', { ...TONIC, elixir: { durationMinutes: 1, bonuses: { fireResistPercent: 'x' } } })).toContain('elixir fireResistPercent');
    expect(await refused('sets', { ...SET, breakpoints: [{ piecesRequired: 1, bonuses: { natureResistPercent: 41 } }] })).toContain('natureResistPercent');
    const look = { effect: 'frost', color: '#8fd8ff' };
    expect(await refused('sets', { ...SET, breakpoints: [{ piecesRequired: 1, bonuses: {}, look: { ...look, color: 'red' } }] })).toContain('tier for 1 worn: look.color');
    expect(await refused('sets', { ...SET, look })).toContain('look belongs on a tier');
    expect(await refused('henchmen', { ...HIRE, damageType: 'ice' })).toContain('damageType');
    expect(await refused('skills', { ...BOLT, damageType: 'ice' })).toContain('Unknown damage type');
  });

  it('checks bulk imports', async () => {
    expect((await send('POST', '/monsters/bulk', [WOLF, { ...WOLF, id: 'test_two', damageType: 'ice' }])).body.errors.join()).toContain('index 1');
    expect((await send('POST', '/items/bulk', [{ ...CLOAK, coldResistPercent: 99 }])).body.errors.join()).toContain('coldResistPercent');
    expect((await send('POST', '/items/bulk', [CLOAK])).status).toBe(200);
  });
});

describe('elements in saved and moved content', () => {
  it('survive a restart and an export to another server', async () => {
    for (const [type, entry] of ENTRIES) await send('PUT', `/${type}/${entry.id}`, entry);
    const reloaded = new modules.ContentStore();
    await reloaded.load();
    const snapshot = reloaded.toSnapshot() as unknown as Record<string, Json[]>;
    const version = { id: 'v', name: 'V', status: 'published', isActive: true, createdAt: '', createdFrom: null, publishedAt: null } as ContentVersion;
    const { content: moved, warnings } = await modules.unpackBundle(await modules.packBundle(modules.createBundle(version, reloaded.toSnapshot(), [], 'Test')));
    expect(warnings).toEqual([]);
    for (const [type, entry] of ENTRIES) {
      expect(snapshot[type].find(e => e.id === entry.id)).toMatchObject(entry);
      expect((moved as unknown as Record<string, Json[]>)[type].find(e => e.id === entry.id)).toMatchObject(entry);
    }
  });

  it('refuses to import an unknown damage type', async () => {
    const snapshot = structuredClone(content.toSnapshot());
    snapshot.monsters[0].damageType = 'ice' as never;
    const version = { id: 'v', name: 'V', status: 'published', isActive: true, createdAt: '', createdFrom: null, publishedAt: null } as ContentVersion;
    await expect(modules.packBundle(modules.createBundle(version, snapshot, [], 'Test')).then(modules.unpackBundle)).rejects.toThrow('damageType');
  });

  it('load content without them exactly as it was', async () => {
    const before = content.toSnapshot();
    const reloaded = new modules.ContentStore();
    await reloaded.load();
    const after = reloaded.toSnapshot();
    for (const type of ['monsters', 'items', 'sets', 'skills', 'henchmen'] as const) expect(after[type]).toEqual(before[type]);
    expect(JSON.stringify(after)).not.toMatch(/(fire|cold|nature|dark)Resist/);
    for (const skill of Object.values(reloaded.getAllSkills())) expect(skill).not.toHaveProperty('damageType');
  });
});
