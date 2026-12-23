import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemDefinition } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { startServer } from './transferServer.js';

const SCROLL: ItemDefinition = { id: 'test_scroll', name: 'Test Scroll', rarity: 'uncommon', value: 5, consumable: true, combatScroll: { kind: 'remove_dot' } };
const BAD_FIELDS = [{ combatScroll: 'reset_skill' }, { combatScroll: { kind: 'heal' } }, { combatScroll: { kind: 'remove_dot', all: true } }, { portal: true }, { rune: true }, { equipSlot: 'head' }];

let dir: string;
const originalCwd = process.cwd();
let server: Awaited<ReturnType<typeof startServer>>;
let mcp: typeof import('./mcpToolList.js');
let bundles: typeof import('../src/game/ContentBundle.js');
let client: Client;
let versionId: string;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('NODE_ENV', 'production');
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'scroll-'));
  server = await startServer(dir);
  mcp = await import('./mcpToolList.js');
  bundles = await import('../src/game/ContentBundle.js');
}, 60_000);
afterAll(async () => {
  await server.stop();
  vi.unstubAllEnvs();
  process.chdir(originalCwd);
  await fs.rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const { contentStore, versionStore } = server.loop;
  const { DraftEditor } = await import('../src/game/DraftEditor.js');
  client = await mcp.connectMcp({
    contentStore: () => contentStore, versionStore: () => versionStore, draftEditor: new DraftEditor(versionStore, () => contentStore),
    assetStore: server.assetStore, callerLabel: 'tester',
  });
  versionId = (await versionStore.createDraft('Draft', null, contentStore.toSnapshot() as ContentSnapshot)).id;
  await use('upsert_content', { type: 'items', versionId, entry: SCROLL });
});
afterEach(() => client.close());

const use = (name: string, args: Record<string, unknown> = {}) => mcp.callTool(client, name, args);
const upsert = (extra: object = {}) => use('upsert_content', { type: 'items', versionId, entry: { ...SCROLL, ...extra } });
const readBack = () => use('get_content', { type: 'items', id: SCROLL.id, versionId });
const snapshot = () => server.loop.versionStore.loadSnapshot(versionId);

describe('through the MCP server', () => {
  it('writes, reads back, changes, clears and deletes a scroll', async () => {
    expect(await readBack()).toMatchObject(SCROLL);
    await upsert({ combatScroll: { kind: 'reset_skill' } });
    expect(await readBack()).toMatchObject({ combatScroll: { kind: 'reset_skill' } });
    await upsert({ combatScroll: undefined });
    expect(await readBack()).not.toHaveProperty('combatScroll');
    expect(await use('delete_content', { type: 'items', versionId, id: SCROLL.id })).toMatchObject({ success: true });
  });

  it('refuses a wrong effect or a second use, alone and in bulk, and keeps the old one', async () => {
    for (const bad of BAD_FIELDS) {
      expect(await upsert(bad)).toMatchObject({ error: expect.stringMatching(/combat ?scroll/i) });
      expect(await use('upsert_content_bulk', { type: 'items', versionId, entries: [{ ...SCROLL, ...bad }] })).toMatchObject({ error: expect.stringMatching(/combat ?scroll/i) });
    }
    expect(await readBack()).toMatchObject(SCROLL);
  });

  it('documents the field with an example that saves as it stands', async () => {
    const { description } = await use('get_content_schema', { type: 'items' });
    const example = /e\.g\. (\{[^{}]*combatScroll:\{kind:'\w+'\}\})/.exec(description)![1];
    expect(await use('upsert_content', { type: 'items', versionId, entry: new Function(`return ${example}`)() })).toMatchObject({ success: true });
  });

  it('validate_draft reports a scroll that got past the editor', async () => {
    const problems = async () => (await use('validate_draft', { versionId })).problems.filter((line: string) => line.includes(SCROLL.id));
    expect(await problems()).toEqual([]);
    const content = await snapshot();
    Object.assign(content.items.find(i => i.id === SCROLL.id)!, { elixir: { durationMinutes: 5, bonuses: {} } });
    await server.loop.versionStore.saveSnapshot(versionId, content);
    expect(await problems()).toEqual([expect.stringContaining('elixir')]);
  });
});

it.each(['live', 'draft'])('saves and checks a scroll over REST in %s content', async where => {
  const query = where === 'draft' ? `?versionId=${versionId}` : '';
  const put = (extra: object) => server.call('PUT', `/items/${SCROLL.id}${query}`, { ...SCROLL, ...extra });
  expect((await put({})).body.items[SCROLL.id].combatScroll).toEqual(SCROLL.combatScroll);
  for (const bad of BAD_FIELDS) {
    expect((await put(bad)).status).toBe(400);
    expect((await server.call('POST', `/items/bulk${query}`, [{ ...SCROLL, ...bad }])).status).toBe(400);
  }
  expect((await server.call('DELETE', `/items/${SCROLL.id}${query}`)).status).toBe(200);
});

it('travels between servers, and a field the other side made up is refused', async () => {
  const version = server.loop.versionStore.get(versionId)!;
  const travel = async (combatScroll: unknown) => {
    const made = structuredClone(bundles.createBundle(version, await snapshot(), [], 'Test'));
    Object.assign(made.content.items.find(i => i.id === SCROLL.id)!, { combatScroll });
    return bundles.unpackBundle(await bundles.packBundle(made));
  };
  expect((await travel(SCROLL.combatScroll)).content.items.find(i => i.id === SCROLL.id)).toEqual(SCROLL);
  for (const bad of [{ kind: 'heal' }, true]) await expect(travel(bad)).rejects.toThrow('combatScroll');
});
