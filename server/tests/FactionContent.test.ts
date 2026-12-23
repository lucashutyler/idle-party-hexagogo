import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import express from 'express';
import type { RequestHandler } from 'express';
import fs from 'fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'os';
import path from 'path';
import { factionProblems, tableMonsterIds } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';

type Json = Record<string, any>;

let m: typeof import('../src/game/ContentStore.js') & typeof import('../src/game/VersionStore.js') & typeof import('../src/game/DraftEditor.js')
  & typeof import('../src/game/AssetStore.js') & typeof import('../src/admin/adminRoutes.js') & typeof import('./mcpToolList.js');
let tmpDir: string;
let originalCwd: string;
let content: InstanceType<typeof m.ContentStore>;
let versions: InstanceType<typeof m.VersionStore>;
let client: Client;
let server: Server;
let base: string;
let versionId: string;

const owls = (changes: Json = {}): Json => ({
  id: 'owls', name: 'Probe Owls', description: 'Hoot.', min: -100, max: 100, killFloor: -30, killCap: 40,
  tiers: [{ name: 'Low', at: -100 }, { name: 'Mid', at: 0 }, { name: 'High', at: 50 }], ...changes,
});
const TITLE = { id: 'early', kind: 'title', name: 'the Early' };
const monster = (reputation?: Json[]): Json => ({ id: 'probe_rat', name: 'Probe Rat', hp: 1, damage: 1, damageType: 'physical', xp: 1, goldMin: 0, goldMax: 0, ...(reputation && { reputation }) });
const quest = (changes: Json = {}): Json => ({
  id: 'probe_quest', name: 'Probe Quest', description: 'Go.', scope: 'party_shared', objectives: [{ kind: 'visit', tileId: content.getWorld().tiles[0].id }], rewards: [], ...changes,
});
const shop = (changes: Json = {}): Json => ({ id: 'probe_stall', name: 'Stall', inventory: [], ...changes });
const gate = (tier = 2, factionId = 'owls'): Json => ({ requiredReputation: { factionId, tier } });
const reward = (amount = 5, factionId = 'owls'): Json => ({ kind: 'reputation', factionId, amount });

const call = (name: string, args: Json = {}) => m.callTool(client, name, args);
const inDraft = (name: string, args: Json = {}) => call(name, { versionId, ...args });
const upsert = (type: string, entry: Json) => inDraft('upsert_content', { type, entry });
const read = (type = 'factions', id = 'owls') => inDraft('get_content', { type, id });
const remove = (type = 'factions', id = 'owls') => inDraft('delete_content', { type, id });
const save = async (type: string, entry: Json) => expect(await upsert(type, entry)).toMatchObject({ success: true });
const problems = async (): Promise<string> => (await inDraft('validate_draft')).problems.join('\n');
const advice = async (): Promise<string> => (await inDraft('validate_draft')).advice.join('\n');

async function rest(method: string, url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'factions-'));
  process.chdir(tmpDir);
  m = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'), ...await import('../src/game/DraftEditor.js'),
    ...await import('../src/game/AssetStore.js'), ...await import('../src/admin/adminRoutes.js'), ...await import('./mcpToolList.js'),
  };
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
  const assetStore = new m.AssetStore();
  const allow: RequestHandler = (req, _res, next) => { Object.assign(req, { adminPrincipal: { label: 'boss' } }); next(); };
  const app = express();
  app.use(express.json());
  app.use(m.createAdminRoutes({
    playerManager: () => ({ getOnlinePlayers: () => [] }), accountStore: { getAllAccounts: () => [] }, inviteListStore: {}, apiTokenStore: {}, mcpOAuthStore: {}, assetStore,
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    contentStore: () => content, versionStore: () => versions, rebuildGrid: () => 0, deployVersion: async () => ({ success: true }),
  } as never));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = await m.connectMcp({
    contentStore: () => content, versionStore: () => versions, assetStore, draftEditor: new m.DraftEditor(versions, () => content), callerLabel: 'tester',
  });
  versionId = (await versions.createDraft('Draft', null, content.toSnapshot())).id;
});
afterEach(async () => {
  await client.close();
  await new Promise(resolve => server.close(resolve));
});

describe('factions over MCP', () => {
  it('starts with none, since the code ships none', () => {
    expect(content.toSnapshot().factions).toEqual([]);
  });

  it('creates, lists, reads, replaces and deletes one in a draft, leaving live content alone', async () => {
    await save('factions', owls({ icon: '🦉' }));
    expect(await inDraft('list_content', { type: 'factions' })).toMatchObject({ count: 1, entries: [{ id: 'owls' }] });
    await save('factions', owls({ name: 'Renamed' }));
    expect(await read()).toEqual(expect.objectContaining(owls({ name: 'Renamed' })));
    expect(await read()).not.toHaveProperty('icon');
    expect(await call('list_content', { type: 'factions' })).toMatchObject({ count: 0 });
    expect(await remove()).toMatchObject({ success: true, totalOfType: 0 });
    expect((await remove()).error).toContain('not found');
    expect((await upsert('factions', owls({ mood: 1 }))).error).toMatch(/owls.*mood/);
  });

  it('keeps every new field of a monster, a quest and a shop', async () => {
    await save('factions', owls());
    await save('cosmetics', { id: 'moss', kind: 'dye', name: 'Moss', colors: ['#446633'] });
    const itemId = Object.keys(content.getAllItems())[0];
    const full = shop({
      ...gate(1), inventory: [{ itemId, price: 1, ...gate() }], cosmetics: [{ cosmeticId: 'moss', price: 1, ...gate() }],
      diceTable: { stakes: [5], dailyStakeLimit: 5, evenPays: 2, sevenPays: 5, ...gate() },
    });
    for (const [type, entry] of [['monsters', monster([{ factionId: 'owls', amount: -2 }])], ['quests', quest({ ...gate(), rewards: [reward(60)] })], ['shops', full]] as const) {
      await save(type, entry);
      expect(await read(type, entry.id)).toEqual(expect.objectContaining(entry));
    }
    expect(await problems()).toBe('');
    await save('monsters', monster());
    expect(await read('monsters', 'probe_rat')).not.toHaveProperty('reputation');
  });

  it('refuses malformed fields where they are written', async () => {
    expect((await upsert('monsters', monster([{ factionId: 'owls', amount: 0 }]))).error).toContain('amount');
    expect((await upsert('quests', quest({ rewards: [reward(0.5)] }))).error).toContain('amount');
    expect((await upsert('quests', quest({ requiredReputation: 5 }))).error).toContain('requiredReputation');
    expect((await upsert('shops', shop({ requiredReputation: { factionId: 'owls' } }))).error).toContain('requiredReputation');
  });

  it('reports every link that leads nowhere, and what can be cleared is', async () => {
    await save('factions', owls({ opposes: [{ factionId: 'gone', percent: 5 }], tiers: [{ name: 'Low', at: -100 }, { name: 'High', at: 50, cosmeticId: 'lost' }] }));
    await save('monsters', monster([{ factionId: 'gone', amount: 1 }]));
    await save('quests', quest({ ...gate(), rewards: [reward(5, 'gone')] }));
    await save('shops', shop(gate(0, 'gone')));
    const found = await problems();
    for (const part of [/owls.*rival|owls.*opposes.*gone/, /owls.*lost/, /probe_rat.*gone/, /probe_quest.*tier 2/, /probe_quest.*gone/, /probe_stall.*gone/]) expect(found).toMatch(part);
    const cleared = await rest('POST', `/versions/${versionId}/remove-broken-links`, {});
    expect(cleared.status).toBe(200);
    expect((await problems()).split('\n')).toHaveLength(2);
  });

  it('refuses a title that is none, and a gate that would hold up the main story', async () => {
    await save('cosmetics', { id: 'moss', kind: 'dye', name: 'Moss', colors: ['#446633'] });
    await save('factions', owls({ tiers: [{ name: 'Low', at: -100 }, { name: 'High', at: 50, cosmeticId: 'moss' }] }));
    expect(await problems()).toMatch(/moss.*only a title/);
    await save('factions', owls());
    await save('quests', quest(gate()));
    expect(await problems()).toBe('');
    await save('quests', quest({ id: 'story', name: 'Progress: Probe', prerequisiteQuestIds: ['probe_quest'] }));
    expect(await problems()).toMatch(/probe_quest.*main story/);
    await save('quests', quest());
    await save('quests', quest({ id: 'story', name: 'Progress: Probe', ...gate() }));
    expect(await problems()).toMatch(/story.*main story/);
  });

  it('refuses a gate that a room, a door or a kind of room waits for', async () => {
    const [{ id: roomId, mapId, col, row, type, zone, name }] = content.getWorld().tiles;
    const room = { mapId, col, row, type, zone, name };
    const wait = { entryRequirements: { requiredQuestIds: ['later'] } };
    const saveRoom = async (changes: Json) => expect(await inDraft('upsert_tiles', { tiles: [{ ...room, ...changes }] })).toMatchObject({ success: true });
    const tileType = content.getTileType(type)!;
    await save('factions', owls());
    await save('quests', quest(gate()));
    await save('quests', quest({ id: 'later', prerequisiteQuestIds: ['probe_quest'] }));
    expect(await problems()).toBe('');
    await saveRoom(wait);
    expect(await problems()).toContain(`Quest 'probe_quest' requiredReputation would keep parties out of room "${name}"`);
    await saveRoom({ transitions: [{ mapId, tileId: roomId, ...wait }] });
    expect(await problems()).toContain(`a door in room "${name}"`);
    await saveRoom({});
    expect(await problems()).toBe('');
    await save('tileTypes', { ...tileType, ...wait });
    expect(await problems()).toContain(`rooms of the type "${tileType.name}"`);
  });

  it('clears an unknown title in a draft saved before cosmetics existed, and gives it none of the live ones', async () => {
    await content.addOrUpdateCosmetic(TITLE as never);
    const { cosmetics: _none, ...old } = content.toSnapshot();
    versionId = (await versions.createDraft('Old', null, old as ContentSnapshot)).id;
    await save('factions', owls({ tiers: [{ name: 'Low', at: -100 }, { name: 'High', at: 50, cosmeticId: 'early' }, { name: 'Top', at: 60, cosmeticId: 'lost' }] }));
    expect(await problems()).toContain('lost');
    expect((await rest('POST', `/versions/${versionId}/remove-broken-links`, {})).body).toMatchObject({ success: true, removed: 1 });
    expect(await problems()).toBe('');
    expect((await read()).tiers).toEqual([{ name: 'Low', at: -100 }, { name: 'High', at: 50, cosmeticId: 'early' }, { name: 'Top', at: 60 }]);
    expect(await versions.loadSnapshot(versionId)).not.toHaveProperty('cosmetics');
  });

  it('keeps a faction that is named from being deleted, and its title too', async () => {
    await save('cosmetics', TITLE);
    await save('factions', owls({ tiers: [{ name: 'Low', at: -100 }, { name: 'High', at: 50, cosmeticId: 'early' }] }));
    expect((await remove('cosmetics', 'early')).error).toContain('Probe Owls');
    expect((await upsert('cosmetics', { id: 'early', kind: 'badge', name: 'Early', emoji: '🏅' })).error).toContain('Probe Owls');
    const users: [string, Json, Json][] = [
      ['monsters', monster([{ factionId: 'owls', amount: 1 }]), monster()], ['quests', quest({ rewards: [reward()] }), quest()], ['quests', quest(gate(1)), quest()],
      ['shops', shop({ inventory: [{ itemId: Object.keys(content.getAllItems())[0], price: 1, ...gate(1) }] }), shop()],
      ['factions', owls({ id: 'rats', name: 'Rats', opposes: [{ factionId: 'owls', percent: 1 }] }), owls({ id: 'rats', name: 'Rats' })],
    ];
    for (const [type, naming, plain] of users) {
      await save(type, naming);
      expect((await remove()).error).toContain('Cannot delete');
      await save(type, plain);
    }
    expect(await remove()).toMatchObject({ success: true });
  });

  it('advises about a faction nothing changes, and gates nothing can open', async () => {
    await save('factions', owls());
    expect(await advice()).toMatch(/Factions no quest or monster.*owls/i);
    await save('shops', shop(gate()));
    expect(await advice()).toContain('probe_stall');
    const [encounter] = Object.values(content.getAllEncounters());
    const [foughtId] = tableMonsterIds([{ encounterId: encounter.id, weight: 1 }], content.getAllMonsters(), { [encounter.id]: encounter });
    await save('monsters', { ...content.getMonster(foughtId), reputation: [{ factionId: 'owls', amount: 1 }] });
    expect(await advice()).not.toMatch(/Factions no quest or monster/);
    expect(await advice()).toMatch(/more standing.*probe_stall/);
    await save('factions', owls({ killCap: 50 }));
    expect(await advice()).not.toMatch(/more standing.*probe_stall/);
  });

  it('describes itself with an example that can be saved, and names the fields of the others', async () => {
    const { example, description } = await call('get_content_schema', { type: 'factions' });
    expect(factionProblems(example)).toEqual([]);
    for (const field of Object.keys(example)) expect(description).toContain(field);
    await save('factions', example);
    for (const [type, field] of [['monsters', 'reputation'], ['quests', 'requiredReputation'], ['quests', 'reputation'], ['shops', 'requiredReputation']]) {
      expect((await call('get_content_schema', { type })).description).toContain(field);
    }
  });

  it('replaces text in names, texts and tiers, and refuses a name that gets too long', async () => {
    await save('factions', owls({ description: 'Probe Owls hoot.' }));
    const replace = (find: string, by: string, dryRun: boolean) => inDraft('replace_text', { find, replace: by, types: ['factions'], dryRun });
    expect((await replace('Probe Owls', 'x'.repeat(50), false)).error).toContain('would fail validation');
    expect(await replace('Probe Owls', 'Herons', false)).toMatchObject({ applied: true, totalMatches: 2 });
    expect(await replace('High', 'Best', false)).toMatchObject({ applied: true, totalMatches: 1 });
    expect(await read()).toMatchObject({ name: 'Herons', tiers: [{ name: 'Low' }, { name: 'Mid' }, { name: 'Best' }] });
  });

  it('starts from the live ones in a draft saved before factions existed, and goes live with a deploy', async () => {
    await content.addOrUpdateFaction(owls() as never);
    expect((await call('get_overview')).counts.factions).toBe(1);
    const { factions: _none, ...old } = content.toSnapshot();
    versionId = (await versions.createDraft('Old', null, old as ContentSnapshot)).id;
    await save('shops', shop(gate()));
    expect(await problems()).toBe('');
    expect((await remove()).error).toContain('Stall');
    await content.replaceAll(await versions.loadSnapshot(versionId));
    expect(content.getFaction('owls')).toEqual(owls());
    await save('factions', owls({ id: 'rats' }));
    await content.replaceAll(await versions.loadSnapshot(versionId));
    const reloaded = new m.ContentStore();
    await reloaded.load();
    expect(Object.keys(reloaded.getAllFactions())).toEqual(['owls', 'rats']);
  });
});

describe('factions over REST', () => {
  it('saves, exports and deletes live ones', async () => {
    expect(await rest('PUT', '/factions/owls', owls())).toMatchObject({ status: 200, body: { factions: { owls: owls() } } });
    expect((await rest('GET', '/factions')).body).toEqual({ factions: { owls: owls() } });
    expect((await rest('GET', '/content')).body.factions).toEqual({ owls: owls() });
    expect(await rest('DELETE', '/factions/owls')).toMatchObject({ status: 200, body: { factions: {} } });
    expect((await rest('DELETE', '/factions/owls')).status).toBe(400);
  });

  it('works on a draft, and exports it', async () => {
    expect((await rest('PUT', `/factions/owls?versionId=${versionId}`, owls())).status).toBe(200);
    expect((await rest('GET', `/versions/${versionId}/content`)).body.factions).toEqual({ owls: owls() });
    expect(content.getAllFactions()).toEqual({});
    expect((await rest('DELETE', `/factions/owls?versionId=${versionId}`)).body.factions).toEqual({});
  });

  it('checks live saves against the rest of the content', async () => {
    const refused = async (url: string, body: Json, reason: string) => {
      const reply = await rest('PUT', url, body);
      expect([reply.status, reply.body.error]).toEqual([400, expect.stringContaining(reason)]);
    };
    await refused('/factions/owls', owls({ opposes: [{ factionId: 'gone', percent: 5 }] }), 'gone');
    await refused('/factions/owls', owls({ tiers: [{ name: 'Low', at: -100 }, { name: 'High', at: 50, cosmeticId: 'gone' }] }), 'gone');
    await refused('/monsters/probe_rat', monster([{ factionId: 'owls', amount: 1 }]), 'owls');
    await refused('/quests/probe_quest', quest({ rewards: [reward()] }), 'owls');
    await refused('/shops/probe_stall', shop(gate()), 'owls');
    await rest('PUT', '/factions/owls', owls());
    await refused('/quests/probe_quest', quest({ name: 'Progress: Probe', ...gate() }), 'main story');
    for (const [url, body] of [['/monsters/probe_rat', monster([{ factionId: 'owls', amount: 1 }])], ['/quests/probe_quest', quest({ ...gate(), rewards: [reward()] })], ['/shops/probe_stall', shop(gate())]] as const) {
      expect((await rest('PUT', url, body)).status).toBe(200);
    }
    await refused('/quests/story', quest({ id: 'story', name: 'Progress: Probe', prerequisiteQuestIds: ['probe_quest'] }), 'main story');
    await refused('/factions/owls', owls({ tiers: [{ name: 'Low', at: -100 }, { name: 'Mid', at: 0 }] }), 'tier 2');
    const { mapId, col, row, type, zone, name } = content.getWorld().tiles[0];
    const room = { mapId, col, row, type, zone, name };
    const wait = { entryRequirements: { requiredQuestIds: ['probe_quest'] } };
    await refused('/world/tile', { ...room, ...wait }, 'Standing never locks rooms');
    await refused(`/tile-types/${type}`, { ...content.getTileType(type), ...wait }, 'Standing never locks rooms');
    await rest('PUT', '/quests/probe_quest', quest());
    expect((await rest('PUT', '/world/tile', { ...room, ...wait })).status).toBe(200);
    await refused('/quests/probe_quest', quest(gate()), `room "${name}"`);
    await rest('PUT', '/quests/earlier', quest({ id: 'earlier', ...gate() }));
    await refused('/quests/probe_quest', quest({ prerequisiteQuestIds: ['earlier'] }), 'leads to quest \'earlier\'');
    for (const id of ['probe_quest', 'earlier']) await rest('PUT', `/quests/${id}`, quest({ id, ...(id === 'earlier' && gate()) }));
    expect((await rest('DELETE', '/factions/owls')).body.error).toContain('Cannot delete');
  });
});
