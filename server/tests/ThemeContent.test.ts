import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import express from 'express';
import type { RequestHandler } from 'express';
import fs from 'fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'os';
import path from 'path';
import * as shared from '@idle-party-rpg/shared';
import { MAX_THEMES, themeProblems } from '@idle-party-rpg/shared';
import type { ThemeSubmission } from '@idle-party-rpg/shared';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { testTheme } from './testTheme.js';

vi.mock('@idle-party-rpg/shared', async load => {
  const real = await load<typeof shared>();
  return { ...real, themeProblems: vi.fn(real.themeProblems) };
});

type Json = Record<string, any>;

let m: typeof import('../src/game/ContentStore.js') & typeof import('../src/game/VersionStore.js') & typeof import('../src/game/DraftEditor.js')
  & typeof import('../src/game/AssetStore.js') & typeof import('../src/admin/adminRoutes.js') & typeof import('../src/game/ContentDiff.js')
  & typeof import('../src/game/ContentLint.js') & typeof import('../src/themes/themeRoutes.js') & typeof import('../src/themes/ThemeSubmissionService.js')
  & typeof import('./mcpToolList.js');
let tmpDir: string;
let originalCwd: string;
let content: InstanceType<typeof m.ContentStore>;
let versions: InstanceType<typeof m.VersionStore>;
let submissions: InstanceType<typeof m.ThemeSubmissionService>;
let client: Client;
let server: Server;
let base: string;
const authors = new Set<string>();
const notified = vi.fn();
const setThemeAuthor = vi.fn(async (email: string) => email === 'a@example.com');

const { id: _id, ...design } = testTheme();

beforeAll(async () => {
  originalCwd = process.cwd();
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'themes-'));
  process.chdir(tmpDir);
  m = {
    ...await import('../src/game/ContentStore.js'), ...await import('../src/game/VersionStore.js'), ...await import('../src/game/DraftEditor.js'),
    ...await import('../src/game/AssetStore.js'), ...await import('../src/admin/adminRoutes.js'), ...await import('../src/game/ContentDiff.js'),
    ...await import('../src/game/ContentLint.js'), ...await import('../src/themes/themeRoutes.js'), ...await import('../src/themes/ThemeSubmissionService.js'),
    ...await import('./mcpToolList.js'),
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
  authors.clear();
  authors.add('Fern');
  notified.mockClear();
  submissions = new m.ThemeSubmissionService({ load: async () => [], save: async () => {} }, name => authors.has(name));
  const allow: RequestHandler = (req, _res, next) => { Object.assign(req, { adminPrincipal: { label: 'boss' } }); next(); };
  const app = express();
  app.use(express.json());
  app.use('/api/themes', m.createThemeRoutes(() => content));
  const assetStore = new m.AssetStore();
  app.use(m.createAdminRoutes({
    playerManager: () => ({ notifyThemeDecided: notified, getOnlinePlayers: () => [] }), accountStore: { setThemeAuthor, getAllAccounts: () => [] }, inviteListStore: {}, apiTokenStore: {}, mcpOAuthStore: {}, assetStore,
    adminAuth: { requireAdmin: allow, requireSuperAdmin: allow, requireSession: allow }, themeSubmissions: submissions,
    contentStore: () => content, versionStore: () => versions, rebuildGrid: () => 0, deployVersion: async () => ({ success: true }),
  } as never));
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = await m.connectMcp({
    contentStore: () => content, versionStore: () => versions, assetStore, draftEditor: new m.DraftEditor(versions, () => content), callerLabel: 'tester',
  });
});
afterEach(async () => {
  await client.close();
  await new Promise(resolve => server.close(resolve));
});

async function call(method: string, url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

/** A draft of the live content; with `old`, one saved before themes existed. */
async function draft(edit: (snapshot: ContentSnapshot) => void = () => {}, old = false): Promise<string> {
  const snapshot = structuredClone(content.toSnapshot()) as ContentSnapshot;
  if (old) delete snapshot.themes;
  edit(snapshot);
  return (await versions.createDraft('Draft', null, snapshot)).id;
}
const saved = async (id: string) => (await versions.loadSnapshot(id)).themes;

describe('themes as content', () => {
  it('a new world has none, and saved ones load again', async () => {
    expect(content.getAllThemes()).toEqual({});
    await content.addOrUpdateTheme(testTheme());
    const again = new m.ContentStore();
    await again.load();
    expect(again.getAllThemes()).toEqual({ moss: testTheme() });
  });

  it('starts without the file, as on a server that never had it', async () => {
    await content.addOrUpdateTheme(testTheme());
    await fs.rm(path.join('data', 'themes.json'));
    const again = new m.ContentStore();
    await again.load();
    expect(again.getAllThemes()).toEqual({});
  });

  it('a version without the key keeps live themes, and an empty list clears them', async () => {
    await content.addOrUpdateTheme(testTheme());
    const { themes, ...old } = content.toSnapshot();
    expect(themes).toEqual([testTheme()]);
    expect(m.asDeployed(old, content.toSnapshot()).themes).toEqual([testTheme()]);
    await content.replaceAll(old);
    expect(content.getAllThemes()).toEqual({ moss: testTheme() });
    await content.replaceAll({ ...old, themes: [] });
    expect(content.getAllThemes()).toEqual({});
  });

  it('is edited over REST, live and in a draft', async () => {
    expect((await call('PUT', '/themes/moss', testTheme({ id: 'other' }))).body).toEqual({ success: true, themes: { moss: testTheme() } });
    expect((await call('GET', '/themes')).body).toEqual({ themes: { moss: testTheme() } });
    expect((await call('GET', '/content')).body.themes).toEqual({ moss: testTheme() });
    const id = await draft();
    expect((await call('PUT', `/themes/fern?versionId=${id}`, testTheme())).status).toBe(200);
    expect(Object.keys((await call('GET', `/versions/${id}/content`)).body.themes)).toEqual(['moss', 'fern']);
    expect(Object.keys(content.getAllThemes())).toEqual(['moss']);
    expect(Object.keys((await call('DELETE', `/themes/moss?versionId=${id}`)).body.themes)).toEqual(['fern']);
    expect((await call('DELETE', '/themes/moss')).body.themes).toEqual({});
    expect((await call('DELETE', '/themes/moss')).status).toBe(400);
  });

  it('refuses a theme with more than colours in it, live and in a draft', async () => {
    const id = await draft();
    for (const query of ['', `?versionId=${id}`]) {
      const { status, body } = await call('PUT', `/themes/moss${query}`, { ...testTheme(), css: '*{display:none}', corners: 'pointy' });
      expect(status).toBe(400);
      expect(body.problems).toEqual(["Unknown field 'css'.", 'corners must be one of round, soft, square.']);
    }
    expect(content.getAllThemes()).toEqual({});
  });

  it('stops at the most themes a world can have, but still lets one be changed', async () => {
    const full = { ...content.toSnapshot(), themes: Array.from({ length: MAX_THEMES }, (_, i) => testTheme({ id: `t${i}` })) };
    await content.replaceAll(full);
    const id = await draft();
    for (const query of ['', `?versionId=${id}`]) {
      expect((await call('PUT', `/themes/extra${query}`, testTheme())).body.error).toContain(String(MAX_THEMES));
      expect((await call('PUT', `/themes/t0${query}`, testTheme({ name: 'Changed' }))).status).toBe(200);
    }
  });

  it('an old draft shows live themes, and editing one brings the rest along', async () => {
    await content.addOrUpdateTheme(testTheme());
    const id = await draft(() => {}, true);
    expect((await call('GET', `/versions/${id}/content`)).body.themes).toEqual({ moss: testTheme() });
    await call('PUT', `/themes/fern?versionId=${id}`, testTheme());
    expect((await saved(id))?.map(t => t.id)).toEqual(['moss', 'fern']);
  });

  it('gives everyone the live themes, leaving out a damaged one', async () => {
    await fs.writeFile(path.join('data', 'themes.json'), JSON.stringify([{ id: 'bad' }, { ...testTheme({ id: 'dirty' }), css: 'x' }, testTheme()]));
    content = new m.ContentStore();
    await content.load();
    expect((await call('GET', '/api/themes')).body).toEqual({ themes: [testTheme()] });
    const problems = JSON.stringify((await call('GET', `/versions/${await draft()}/problems`)).body.problems);
    expect(problems).toContain("Theme 'bad'");
    expect(problems).toContain("Unknown field 'css'");
  });

  it('checks an old draft with the live themes it would keep', async () => {
    await content.addOrUpdateTheme({ ...testTheme(), css: 'x' } as never);
    const problem = "Theme 'moss': Unknown field 'css'.";
    const old = await draft(() => {}, true);
    expect((await call('GET', `/versions/${old}/problems`)).body.problems).toContainEqual(expect.objectContaining({ message: problem }));
    expect((await m.callTool(client, 'validate_draft', { versionId: old })).problems).toContain(problem);
    const cleared = await draft(s => { s.themes = []; });
    expect((await call('GET', `/versions/${cleared}/problems`)).body.problems).not.toContainEqual(expect.objectContaining({ message: problem }));
  });

  it('checks each theme once, however often they are asked for, and again after an edit', async () => {
    await content.addOrUpdateTheme(testTheme());
    const get = async () => (await call('GET', '/api/themes')).body.themes;
    const checked = vi.mocked(shared.themeProblems);
    await get();
    checked.mockClear();
    expect(await get()).toEqual([testTheme()]);
    expect(checked).not.toHaveBeenCalled();
    await content.addOrUpdateTheme(testTheme({ name: 'Changed' }));
    expect(await get()).toEqual([testTheme({ name: 'Changed' })]);
    expect(checked).toHaveBeenCalledTimes(1);
    await content.addOrUpdateTheme({ ...testTheme(), css: 'x' } as never);
    expect(await get()).toEqual([]);
    await content.replaceAll({ ...content.toSnapshot(), themes: [testTheme({ id: 'next' })] });
    expect(await get()).toEqual([testTheme({ id: 'next' })]);
    await content.deleteTheme('next');
    expect(await get()).toEqual([]);
  });

  it('points out two themes with nearly the same colours', async () => {
    const near = testTheme({ id: 'near', colors: { ...testTheme().colors, panel: '#183220' } });
    const far = testTheme({ id: 'far', colors: { ...testTheme().colors, action: '#b04fd0' } });
    const advice = await m.findContentAdvice({ ...content.toSnapshot(), themes: [testTheme(), near, far] });
    expect(advice.find(a => a.rule === 'theme-lookalike')).toMatchObject({ type: 'themes', ids: ['moss', 'near'] });
  });
});

describe('themes over MCP', () => {
  it('creates, lists, reads, replaces, checks and deletes a theme in a draft, leaving live content alone', async () => {
    const versionId = await draft();
    const inDraft = (name: string, args: Json = {}) => m.callTool(client, name, { versionId, ...args });
    expect(await inDraft('upsert_content', { type: 'themes', entry: testTheme() })).toMatchObject({ success: true });
    expect(await inDraft('list_content', { type: 'themes' })).toMatchObject({ count: 1, entries: [{ id: 'moss', label: 'Moss' }] });
    expect(await inDraft('get_content', { type: 'themes', id: 'moss' })).toEqual(testTheme());
    expect(await inDraft('upsert_content', { type: 'themes', entry: testTheme({ name: 'Deep Moss' }) })).toMatchObject({ success: true });
    expect(await inDraft('get_content', { type: 'themes', id: 'moss' })).toMatchObject({ name: 'Deep Moss' });
    expect((await inDraft('upsert_content', { type: 'themes', entry: { ...testTheme(), font: 'x' } })).error).toContain("'font'");
    expect((await inDraft('upsert_content', { type: 'themes', entry: testTheme({ colors: { ...testTheme().colors, text: '#333333' } }) })).error).toContain('text is too faint');
    expect((await inDraft('upsert_content_bulk', { type: 'themes', entries: [testTheme({ id: 'two' }), { id: 'three' }] })).error).toContain("'three'");
    expect(await inDraft('list_content', { type: 'themes' })).toMatchObject({ count: 1 });
    expect((await inDraft('validate_draft')).problems.filter((p: string) => p.startsWith('Theme'))).toEqual([]);
    expect(await inDraft('delete_content', { type: 'themes', id: 'moss' })).toMatchObject({ success: true, totalOfType: 0 });
    expect((await inDraft('delete_content', { type: 'themes', id: 'moss' })).error).toContain('not found');
    expect(content.getAllThemes()).toEqual({});
  });

  it('reports damaged themes, reads live ones and gives an example that works', async () => {
    const versionId = await draft(s => { s.themes = [{ ...testTheme(), css: 'x' } as never]; });
    expect((await m.callTool(client, 'validate_draft', { versionId })).problems).toContain("Theme 'moss': Unknown field 'css'.");
    await content.addOrUpdateTheme(testTheme());
    expect(await m.callTool(client, 'get_content', { type: 'themes', id: 'moss' })).toEqual(testTheme());
    const overview = await m.callTool(client, 'get_overview');
    expect(overview.counts.themes).toBe(1);
    expect(overview.restApi.themeSubmissions).toContain('/theme-submissions');
    const schema = await m.callTool(client, 'get_content_schema', { type: 'themes' });
    expect(themeProblems(schema.example)).toEqual([]);
    for (const field of ['id', 'name', 'description', 'credit', 'corners', 'buttons', 'chatSide', ...Object.keys(testTheme().colors)]) expect(schema.description).toContain(field);
  });

  it('replaces words in names and descriptions, copying live themes into an old draft only when one changes', async () => {
    await content.addOrUpdateTheme(testTheme());
    const versionId = await draft(() => {}, true);
    const replace = (find: string, to: string) => m.callTool(client, 'replace_text', { versionId, find, replace: to, types: ['themes'], dryRun: false });
    expect(await replace('Nowhere', 'x')).toMatchObject({ totalMatches: 0 });
    expect(await saved(versionId)).toBeUndefined();
    expect((await replace('Moss', 'M'.repeat(40))).error).toContain('at most 30');
    expect(await replace('Green', 'Leafy')).toMatchObject({ totalMatches: 1 });
    expect((await saved(versionId))?.[0].description).toBe('Leafy and calm.');
    expect(content.getAllThemes().moss.description).toBe('Green and calm.');
  });
});

describe('answering a theme a player sent in', () => {
  const send = async (showName = true): Promise<ThemeSubmission> => {
    expect((await submissions.handle('Fern', { type: 'submit_theme', theme: design, showName })).error).toBeUndefined();
    return submissions.list()[0];
  };

  it('adds it to a draft under a new id, never live, and tells the author once', async () => {
    const { id } = await send();
    const versionId = await draft();
    const accepted = await call('POST', `/theme-submissions/${id}/accept`, { versionId });
    expect(accepted.body.themeId).toMatch(/^player-[0-9a-f]{8}$/);
    expect(await saved(versionId)).toEqual([{ ...design, id: accepted.body.themeId, credit: 'Fern' }]);
    expect(content.getAllThemes()).toEqual({});
    expect((await call('GET', '/theme-submissions')).body.submissions[0]).toMatchObject({ status: 'accepted', decision: { by: 'boss', themeId: accepted.body.themeId } });
    expect((await call('POST', `/theme-submissions/${id}/accept`, { versionId })).status).toBe(409);
    expect((await call('POST', `/theme-submissions/${id}/decline`, { reason: 'No.' })).status).toBe(409);
    expect(notified).toHaveBeenCalledTimes(1);
    expect(notified.mock.calls[0][0]).toBe('Fern');
  });

  it('adds an accepted theme to another draft when the first is lost, without telling the author again', async () => {
    const { id } = await send();
    const lost = await draft();
    const accept = (versionId: string) => call('POST', `/theme-submissions/${id}/accept`, { versionId });
    const { themeId } = (await accept(lost)).body;
    const next = await draft();
    expect((await accept(next)).body).toEqual({ success: true, themeId });
    expect(await saved(next)).toEqual([{ ...design, id: themeId, credit: 'Fern' }]);
    expect(notified).toHaveBeenCalledTimes(1);
    await call('PUT', `/themes/${themeId}?versionId=${next}`, testTheme({ name: 'Edited by staff' }));
    expect(await accept(next)).toMatchObject({ status: 409, body: { error: 'That draft already has this theme.' } });
    expect((await saved(next))?.[0].name).toBe('Edited by staff');
  });

  it('counts the ones waiting on the overview', async () => {
    const waiting = async () => (await call('GET', '/overview')).body.themesWaiting;
    expect(await waiting()).toBe(0);
    const { id } = await send();
    expect(await waiting()).toBe(1);
    await call('POST', `/theme-submissions/${id}/decline`, { reason: 'No.' });
    expect(await waiting()).toBe(0);
  });

  it('names the author only when they asked for it', async () => {
    const { id } = await send(false);
    const versionId = await draft();
    await call('POST', `/theme-submissions/${id}/accept`, { versionId });
    expect((await saved(versionId))?.[0].credit).toBeUndefined();
  });

  it('refuses a published version, a missing one and none, and leaves the theme waiting', async () => {
    const { id } = await send();
    const published = await draft();
    await versions.publish(published);
    const accept = (body: Json) => call('POST', `/theme-submissions/${id}/accept`, body);
    expect((await accept({ versionId: published })).status).toBe(400);
    expect((await accept({ versionId: 'gone' })).status).toBe(404);
    expect((await accept({})).status).toBe(400);
    expect(submissions.list()[0].status).toBe('waiting');
    expect(notified).not.toHaveBeenCalled();
  });

  it('declines with a reason the author is sent', async () => {
    const { id } = await send();
    expect((await call('POST', `/theme-submissions/${id}/decline`, { reason: ' ' })).status).toBe(400);
    expect((await call('POST', `/theme-submissions/${id}/decline`, { reason: 'x'.repeat(301) })).status).toBe(400);
    expect((await call('POST', `/theme-submissions/${id}/decline`, { reason: 'Too close to Moss.' })).status).toBe(200);
    expect(notified.mock.calls[0][2]).toContain('Too close to Moss.');
    expect((await call('DELETE', `/theme-submissions/${id}`)).status).toBe(200);
    expect((await call('DELETE', `/theme-submissions/${id}`)).status).toBe(404);
  });

  it('lets staff turn sending on and off', async () => {
    expect((await call('PUT', '/accounts/A%40example.com/theme-author', { allowed: true })).body).toMatchObject({ themeAuthor: true });
    expect(setThemeAuthor).toHaveBeenLastCalledWith('a@example.com', true);
    expect((await call('PUT', '/accounts/b%40example.com/theme-author', { allowed: false })).status).toBe(404);
    expect((await call('PUT', '/accounts/a%40example.com/theme-author', {})).status).toBe(400);
  });
});
