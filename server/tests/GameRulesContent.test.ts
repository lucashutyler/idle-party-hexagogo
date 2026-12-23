import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type { RequestHandler } from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCHEMA_TOPICS } from '../src/mcp/tools/readTools.js';
import type { McpToolDeps } from '../src/mcp/tools/McpToolDeps.js';
import { GUILD_LEVELS, perk } from './guildLevelsFixture.js';

// The stores resolve their folders when first imported, so each import follows the chdir.
let modules: {
  ContentStore: typeof import('../src/game/ContentStore.js').ContentStore;
  VersionStore: typeof import('../src/game/VersionStore.js').VersionStore;
  DraftEditor: typeof import('../src/game/DraftEditor.js').DraftEditor;
  createAdminRoutes: typeof import('../src/admin/adminRoutes.js').createAdminRoutes;
  callTool: typeof import('./mcpToolList.js').callTool;
  connectMcp: typeof import('./mcpToolList.js').connectMcp;
  diffSnapshots: typeof import('../src/game/ContentDiff.js').diffSnapshots;
  findContentAdvice: typeof import('../src/game/ContentLint.js').findContentAdvice;
  findContentIssues: typeof import('../src/game/ContentValidation.js').findContentIssues;
  loadForChecks: typeof import('../src/game/VersionChecks.js').loadForChecks;
};
let originalCwd: string;
let tmpDir: string;
let deps: McpToolDeps;
let versionId: string;
let server: Server;
let base: string;

const RULES = { mentorMinLevel: 30, newcomerMaxLevel: 10, xpPercent: 10 };
const OFF = { mentoring: null, economy: null, guildLevels: null, soloHelp: null };

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'game-rules-'));
  process.chdir(tmpDir);
  modules = {
    ...(await import('../src/game/ContentStore.js')),
    ...(await import('../src/game/VersionStore.js')),
    ...(await import('../src/game/DraftEditor.js')),
    ...(await import('../src/admin/adminRoutes.js')),
    ...(await import('./mcpToolList.js')),
    ...(await import('../src/game/ContentValidation.js')),
    ...(await import('../src/game/ContentLint.js')),
    ...(await import('../src/game/ContentDiff.js')),
    ...(await import('../src/game/VersionChecks.js')),
  };
});

afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tmpDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

beforeEach(async () => {
  await fs.rm(path.join(tmpDir, 'data'), { recursive: true, force: true });
  const contentStore = new modules.ContentStore();
  await contentStore.load();
  const versionStore = new modules.VersionStore();
  await versionStore.load();
  const draftEditor = new modules.DraftEditor(versionStore, () => contentStore);
  deps = { contentStore: () => contentStore, versionStore: () => versionStore, draftEditor, callerLabel: 'test' } as unknown as McpToolDeps;
  versionId = (await versionStore.createDraft('Rules', null, contentStore.toSnapshot())).id;

  const allow: RequestHandler = (_req, _res, next) => next();
  const app = express();
  app.use(express.json());
  app.use(modules.createAdminRoutes({
    playerManager: () => ({}), accountStore: {}, inviteListStore: {}, apiTokenStore: {}, mcpOAuthStore: {}, assetStore: {},
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow },
    contentStore: () => contentStore, versionStore: () => versionStore, rebuildGrid: () => 0, deployVersion: async () => ({ success: true }),
  } as unknown as Parameters<typeof modules.createAdminRoutes>[0]));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise(resolve => server.close(resolve));
});

async function call(name: string, args: Record<string, unknown>): Promise<Record<string, any>> {
  const client = await modules.connectMcp(deps);
  const { rejected, ...answer } = await modules.callTool(client, name, args);
  await client.close();
  return rejected === undefined ? answer : { error: rejected };
}

async function rest(method: string, route: string, body?: unknown): Promise<{ status: number; body: Record<string, any> }> {
  const res = await fetch(`${base}${route}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() as Record<string, any> };
}

const live = () => deps.contentStore();
const draft = () => deps.versionStore().loadSnapshot(versionId);

/** A version saved before game rules existed. */
async function oldDraft(): Promise<string> {
  const { gameRules: _gameRules, ...snapshot } = live().toSnapshot();
  return (await deps.versionStore().createDraft('Old', null, snapshot)).id;
}

describe('a new world', () => {
  it('has every section off and says so in each version', async () => {
    expect(live().toSnapshot().gameRules).toEqual(OFF);
    expect(await call('get_game_rules', {})).toEqual({ versionId: null, gameRules: OFF });
    expect(modules.findContentIssues(await draft()).filter(issue => issue.type === 'gameRules')).toEqual([]);
  });
});

describe('over MCP', () => {
  it('are turned on, changed field by field and turned off in the draft alone', async () => {
    expect(await call('set_game_rules', { versionId, patch: { mentoring: RULES } })).toEqual({ success: true, gameRules: { ...OFF, mentoring: RULES } });
    expect(await call('set_game_rules', { versionId, patch: { mentoring: { xpPercent: 15 } } })).toMatchObject({ gameRules: { mentoring: { ...RULES, xpPercent: 15 } } });
    expect(await call('get_game_rules', { versionId })).toEqual({ versionId, gameRules: { ...OFF, mentoring: { ...RULES, xpPercent: 15 } } });
    expect(await call('validate_draft', { versionId })).not.toHaveProperty('error');
    expect(live().getGameRules()).toEqual(OFF);
    await call('set_game_rules', { versionId, patch: { mentoring: null } });
    expect((await draft()).gameRules).toEqual(OFF);
  });

  it.each([
    { taxes: {} }, { taxes: null }, { mentoring: { ...RULES, bonus: 1 } }, { mentoring: { ...RULES, xpPercent: 26 } }, { mentoring: { xpPercent: 5 } }, { mentoring: { ...RULES, mentorMinLevel: 12 } },
    { economy: { bagSalePercent: 0 } }, { economy: { bagSalePercent: 101 } }, { economy: {} }, { economy: { bagSalePercent: 25, tax: 1 } },
    { soloHelp: {} }, { soloHelp: { archerPercent: 0 } }, { soloHelp: { archerPercent: 76 } }, { soloHelp: { archerPercent: 2.5 } }, { soloHelp: { wizardPercent: 10 } },
  ])('refuses %j and changes nothing', async patch => {
    expect(await call('set_game_rules', { versionId, patch })).toHaveProperty('error');
    expect((await draft()).gameRules).toEqual(OFF);
  });

  it('describes every section, and its examples work', async () => {
    expect(SCHEMA_TOPICS).toContain('gameRules');
    const schema = await call('get_content_schema', { type: 'gameRules' });
    expect(Object.keys(schema.sections)).toEqual(Object.keys(live().getGameRules()));
    expect(Object.keys(schema.sections.mentoring.fields)).toEqual(Object.keys(RULES));
    expect(Object.keys(schema.sections.guildLevels.fields)).toEqual(Object.keys(GUILD_LEVELS));
    expect(Object.keys(schema.sections.soloHelp.fields)).toEqual(['knightPercent', 'archerPercent', 'priestPercent', 'magePercent', 'bardPercent']);
    expect(Object.keys(schema.sections.economy.fields)).toEqual(['bagSalePercent', 'marketFeePercent', 'marketHours', 'marketMaxListings']);
    expect(schema.sections.soloHelp.description).toMatch(/guild battles.*winPct.*medianMs.*91%/);
    expect(Object.keys(schema.examples)).toContain('soloHelp');
    for (const [name, example] of Object.entries<Record<string, unknown>>(schema.examples)) {
      expect(await call('set_game_rules', { ...example, versionId }), name).toMatchObject({ success: true });
    }
  });

  it('change one section and leave the other', async () => {
    await call('set_game_rules', { versionId, patch: { mentoring: RULES } });
    expect(await call('set_game_rules', { versionId, patch: { economy: { bagSalePercent: 25 } } })).toMatchObject({ gameRules: { mentoring: RULES, economy: { bagSalePercent: 25 } } });
    await call('set_game_rules', { versionId, patch: { mentoring: null } });
    expect((await draft()).gameRules).toEqual({ ...OFF, economy: { bagSalePercent: 25 } });
  });

  it('answers for a version that isn\'t there', async () => {
    expect(await call('get_game_rules', { versionId: 'nope' })).toHaveProperty('error');
    expect(await call('set_game_rules', { versionId: 'nope', patch: {} })).toHaveProperty('error');
  });
});

describe('guild levels', () => {
  const set = (guildLevels: unknown, id = versionId) => call('set_game_rules', { versionId: id, patch: { guildLevels } });
  const inDraft = async () => (await draft()).gameRules!.guildLevels;

  it('are set, changed one field at a time and turned off over MCP', async () => {
    expect(await set(GUILD_LEVELS)).toMatchObject({ success: true, gameRules: { mentoring: null, guildLevels: GUILD_LEVELS } });
    expect(await set({ memberDailyCap: 500, perks: [perk('bank')] })).toMatchObject({ success: true });
    expect(await inDraft()).toEqual({ ...GUILD_LEVELS, memberDailyCap: 500, perks: [perk('bank')] });
    expect(await call('validate_draft', { versionId })).toMatchObject({ problems: [] });
    expect(live().getGameRules()).toEqual(OFF);
    expect(await set(null)).toMatchObject({ gameRules: OFF });
  });

  it.each([
    { clearXp: 5 }, { ...GUILD_LEVELS, partyXp: 5 }, { ...GUILD_LEVELS, levels: [{ xp: 5 }, { xp: 5 }] }, { ...GUILD_LEVELS, perks: [perk('a', { requires: ['a'] })] },
    { ...GUILD_LEVELS, perks: [perk('a', { effect: { kind: 'loot', amount: 1 } as never })] }, { ...GUILD_LEVELS, killXp: { giant: 5 } },
  ])('refuse %j and change nothing', async guildLevels => {
    expect(await set(guildLevels)).toHaveProperty('error');
    expect(await rest('PUT', `/game-rules?versionId=${versionId}`, { guildLevels })).toMatchObject({ status: 400 });
    expect((await draft()).gameRules).toEqual(OFF);
  });

  it('go live over REST, survive a restart and an old version, and go with null', async () => {
    expect(await rest('PUT', '/game-rules', { guildLevels: GUILD_LEVELS })).toMatchObject({ status: 200, body: { gameRules: { guildLevels: GUILD_LEVELS } } });
    const again = new modules.ContentStore();
    await again.load();
    expect(again.getGameRules()).toEqual({ ...OFF, guildLevels: GUILD_LEVELS });
    await live().replaceAll(await deps.versionStore().loadSnapshot(await oldDraft()));
    expect(live().getGameRules().guildLevels).toEqual(GUILD_LEVELS);
    await live().replaceAll(await draft());
    expect(live().getGameRules()).toEqual(OFF);
  });

  it('have their perks\' text replaced, in an old draft too', async () => {
    await live().setGameRules({ guildLevels: GUILD_LEVELS });
    const id = await oldDraft();
    const swap = (replace: string, dryRun = false) => call('replace_text', { versionId: id, find: 'Perk vault', replace, types: ['guildPerks'], dryRun });
    expect(await swap('Deep vault', true)).toMatchObject({ totalMatches: 1, applied: false });
    expect((await deps.versionStore().loadSnapshot(id)).gameRules?.guildLevels).toBeUndefined();
    expect(await swap('x'.repeat(41))).toHaveProperty('error');
    expect(await swap('Deep vault')).toMatchObject({ applied: true, changes: [{ type: 'guildPerks', id: 'vault', field: 'name' }] });
    expect((await deps.versionStore().loadSnapshot(id)).gameRules!.guildLevels!.perks[2].name).toBe('Deep vault');
    expect(live().getGameRules().guildLevels).toEqual(GUILD_LEVELS);
  });

  it('get advice on perks that can\'t all be bought or do less than they say', async () => {
    const advice = async (perks: unknown[]) => (await modules.findContentAdvice({ ...(await draft()), gameRules: { guildLevels: { ...GUILD_LEVELS, perks } } as never }))
      .filter(a => a.type === 'gameRules').map(({ rule, ids }) => [rule, ids]);
    expect(await advice([perk('a')])).toEqual([]);
    expect(await advice([perk('a', { cost: 5 })])).toEqual([['guild-perks-points', ['a']]]);
    expect(await advice([perk('a', { level: 3 }), perk('b', { requires: ['a'] })])).toEqual([['guild-perk-level', ['b']]]);
    const big = ['a', 'b', 'c'].map(id => perk(id, { effect: { kind: 'bank_slots', amount: 100 } }));
    expect(await advice(big)).toEqual([['guild-perks-limit', ['a', 'b', 'c']]]);
  });

  it('are compared, and checked in a draft however they got there', async () => {
    const before = await draft();
    await set(GUILD_LEVELS);
    expect(JSON.stringify(modules.diffSnapshots(before, await draft()))).toContain('Guild levels');
    const issues = modules.findContentIssues({ ...before, gameRules: { guildLevels: { ...GUILD_LEVELS, clearXp: -1 } } });
    expect(issues.filter(issue => issue.type === 'gameRules')).toMatchObject([{ id: 'guildLevels', message: expect.stringContaining('clearXp') }]);
  });
});

describe('over REST', () => {
  it('are read and changed, live and in a draft, and come with both exports', async () => {
    expect(await rest('PUT', `/game-rules?versionId=${versionId}`, { mentoring: RULES })).toMatchObject({ status: 200, body: { gameRules: { mentoring: RULES } } });
    expect((await rest('GET', '/game-rules')).body).toEqual({ gameRules: OFF });
    expect((await rest('GET', `/versions/${versionId}/content`)).body.gameRules).toEqual({ ...OFF, mentoring: RULES });
    expect(await rest('PUT', '/game-rules', { mentoring: { ...RULES, xpPercent: 5 } })).toMatchObject({ status: 200 });
    expect((await rest('GET', '/content')).body.gameRules).toEqual({ ...OFF, mentoring: { ...RULES, xpPercent: 5 } });
    expect(await rest('PUT', '/game-rules', { mentoring: { xpPercent: 0 } })).toMatchObject({ status: 400, body: { error: expect.stringContaining('xpPercent') } });
    expect(await rest('PUT', '/game-rules', [])).toMatchObject({ status: 400 });
  });
});

describe('shop prices', () => {
  const store = (extra: Record<string, unknown>) => ({ id: 'store', name: 'Store', inventory: [{ itemId: 'rope' }], ...extra });
  const shopProblems = async () => modules.findContentIssues(await draft()).filter(issue => issue.type === 'shops' && issue.id === 'store').map(issue => issue.message);

  it('are authored over MCP as its example shows, and checked', async () => {
    const { example } = await call('get_content_schema', { type: 'shops' });
    expect(await call('upsert_content', { versionId, type: 'shops', entry: example })).toMatchObject({ success: true });
    expect((await draft()).shops).toContainEqual(example);
    expect(await call('upsert_content', { versionId, type: 'shops', entry: store({}) })).toMatchObject({ error: expect.stringContaining('markupPercent') });
    expect(await call('upsert_content', { versionId, type: 'shops', entry: store({ markupPercent: 50 }) })).toHaveProperty('error');
    expect(await shopProblems()).toEqual([]);
    const snapshot = await draft();
    snapshot.shops!.push(store({ buybackPercent: 900 }));
    expect(modules.findContentIssues(snapshot).filter(issue => issue.id === 'store').map(issue => issue.message)).toEqual(expect.arrayContaining([
      expect.stringContaining('buybackPercent'), expect.stringContaining('no price'),
    ]));
  });

  it('are authored over REST, live and in a draft', async () => {
    const good = store({ markupPercent: 400, buybackPercent: 40 });
    for (const query of ['', `?versionId=${versionId}`]) {
      expect(await rest('PUT', `/shops/store${query}`, good)).toMatchObject({ status: 200, body: { shops: { store: good } } });
      expect(await rest('PUT', `/shops/store${query}`, store({}))).toMatchObject({ status: 400 });
    }
    expect(live().getShop('store')).toEqual(good);
  });
});

describe('saving and deploying', () => {
  it('survive a restart', async () => {
    await live().setGameRules({ mentoring: RULES });
    const again = new modules.ContentStore();
    await again.load();
    expect(again.getGameRules()).toEqual({ ...OFF, mentoring: RULES });
  });

  it('keep the live ones when an old version is deployed, and clear them for null', async () => {
    await live().setGameRules({ mentoring: RULES });
    const old = await deps.versionStore().loadSnapshot(await oldDraft());
    await live().replaceAll(old);
    expect(live().getGameRules()).toEqual({ ...OFF, mentoring: RULES });
    await live().replaceAll({ ...old, gameRules: OFF });
    expect(live().getGameRules()).toEqual(OFF);
  });

  it('read and edit an old draft on top of the live ones', async () => {
    await live().setGameRules({ mentoring: RULES });
    const id = await oldDraft();
    expect(await call('get_game_rules', { versionId: id })).toMatchObject({ gameRules: { mentoring: RULES } });
    await call('set_game_rules', { versionId: id, patch: {} });
    expect((await deps.versionStore().loadSnapshot(id)).gameRules).toEqual({});
    await call('set_game_rules', { versionId: id, patch: { mentoring: { xpPercent: 20 } } });
    expect((await deps.versionStore().loadSnapshot(id)).gameRules).toEqual({ mentoring: { ...RULES, xpPercent: 20 } });
  });

  it('price sales for the advice on a draft that says nothing of them', async () => {
    const id = (await deps.versionStore().createDraft('Old', null, { ...(await deps.versionStore().loadSnapshot(await oldDraft())),
      items: [{ id: 'vase', name: 'Vase', rarity: 'common', value: 100 }], shops: [{ id: 'stall', name: 'Stall', inventory: [{ itemId: 'vase', price: 50 }] }] } as never)).id;
    const belowValue = async () => JSON.stringify(await call('validate_draft', { versionId: id })).includes('sells back for');
    expect(await belowValue()).toBe(true);
    await live().setGameRules({ economy: { bagSalePercent: 25 } });
    expect((await deps.versionStore().loadSnapshot(id)).gameRules).toBeUndefined();
    expect(await belowValue()).toBe(false);
  });

  it('of a newer build stay on disk after a rollback, block no publish and can be cleared', async () => {
    const file = path.join(tmpDir, 'data', 'game-rules.json');
    const onDisk = async () => JSON.parse(await fs.readFile(file, 'utf8'));
    await live().setGameRules({ mentoring: RULES });
    await fs.writeFile(file, JSON.stringify({ mentoring: RULES, taxes: { rate: 5 } }));
    await live().load();
    expect(live().toSnapshot().gameRules).toEqual({ ...OFF, mentoring: RULES });
    const ruleProblems = async (id: string) => modules.findContentIssues(await modules.loadForChecks(deps.versionStore(), id, live())).filter(issue => issue.type === 'gameRules');
    expect(await ruleProblems(versionId)).toEqual([]);
    expect(await ruleProblems(await oldDraft())).toEqual([]);
    await live().replaceAll(await draft());
    expect(await onDisk()).toEqual({ ...OFF, taxes: { rate: 5 } });

    const newer = (await deps.versionStore().createDraft('Newer', null, { ...(await draft()), gameRules: { taxes: { rate: 6 } } as never })).id;
    expect(await ruleProblems(newer)).toMatchObject([{ id: 'taxes' }]);
    expect(await call('set_game_rules', { versionId: newer, patch: { taxes: { rate: 7 } } })).toHaveProperty('error');
    expect(await call('set_game_rules', { versionId: newer, patch: { taxes: null } })).toMatchObject({ success: true });
    expect(await ruleProblems(newer)).toEqual([]);

    expect(await rest('PUT', '/game-rules', { taxes: null })).toMatchObject({ status: 200 });
    expect(await onDisk()).toEqual({ ...OFF, taxes: null });
  });

  it('help lone fighters class by class, and say when no monster has a level to help against', async () => {
    expect(await call('set_game_rules', { versionId, patch: { soloHelp: { archerPercent: 10, magePercent: 25 } } })).toEqual({ success: true, gameRules: { ...OFF, soloHelp: { archerPercent: 10, magePercent: 25 } } });
    expect(await call('set_game_rules', { versionId, patch: { soloHelp: { magePercent: null, bardPercent: 50 } } })).toMatchObject({ gameRules: { soloHelp: { archerPercent: 10, bardPercent: 50 } } });
    const advice = async (level?: number, tier?: 'boss') => {
      const snapshot = await draft();
      const monsters = snapshot.monsters.map(({ level: _level, ...m }) => ({ ...m, level, tier }));
      return (await modules.findContentAdvice({ ...snapshot, monsters } as typeof snapshot)).filter(a => a.rule === 'solo-help-no-levels').map(a => a.ids);
    };
    expect([await advice(), await advice(5, 'boss'), await advice(5)]).toEqual([[['soloHelp']], [['soloHelp']], []]);
    await live().replaceAll(await draft());
    expect(live().getGameRules().soloHelp).toEqual({ archerPercent: 10, bardPercent: 50 });
    await call('set_game_rules', { versionId, patch: { soloHelp: null } });
    expect(await advice()).toEqual([]);
    await live().replaceAll(await draft());
    expect(live().getGameRules()).toEqual(OFF);
  });

  it('are checked wherever they came from', async () => {
    const snapshot = { ...(await draft()), gameRules: { mentoring: { ...RULES, xpPercent: 90 }, taxes: {} } as never };
    expect(modules.findContentIssues(snapshot).filter(issue => issue.type === 'gameRules')).toMatchObject([{ id: 'mentoring' }, { id: 'taxes' }]);
  });
});
