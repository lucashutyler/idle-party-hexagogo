import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { ThemeDefinition, ThemeDesign, ThemeSubmission } from '@idle-party-rpg/shared';
import {
  BLOCKED_THEME_TEXT, DECIDED_THEME_KEEP_MS, NOT_AN_AUTHOR, NOT_WAITING, THEMES_PER_DAY, TOO_MANY_TODAY, TOO_MANY_WAITING, ThemeSubmissionService,
} from '../src/themes/ThemeSubmissionService.js';
import { JsonThemeSubmissionStore } from '../src/themes/ThemeSubmissionStore.js';
import { testTheme } from './testTheme.js';

const { id: _id, ...design } = testTheme();
let dir: string;
let file: string;
let now: number;
let authors: Set<string>;
let service: ThemeSubmissionService;

const make = () => new ThemeSubmissionService(new JsonThemeSubmissionStore(file), name => authors.has(name), () => now);
const submit = (author = 'Fern', theme: unknown = design, showName = true) => service.handle(author, { type: 'submit_theme', theme: theme as ThemeDesign, showName });
const first = (): ThemeSubmission => service.list()[0];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'theme-submissions-'));
  file = path.join(dir, 'submissions.json');
  now = 1_800_000_000_000;
  authors = new Set(['Fern', 'Mira']);
  service = make();
  await service.load();
});
afterEach(async () => {
  vi.restoreAllMocks();
  // A rename is saved in the background and may still be writing here.
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
});

describe('ThemeSubmissionService', () => {
  it('keeps a theme from an author, shows it to them alone, and has it after a restart', async () => {
    const reply = await submit();
    expect(reply).toMatchObject({ type: 'theme_submissions', canSubmit: true, submissions: [{ theme: design, showName: true, status: 'waiting' }] });
    expect(reply.error).toBeUndefined();
    expect((await service.handle('Mira', { type: 'request_theme_submissions' })).submissions).toEqual([]);
    service = make();
    await service.load();
    expect(first()).toMatchObject({ author: 'Fern', theme: design });
  });

  it('refuses a player staff did not choose, but keeps what waits when the choice is taken back', async () => {
    expect(await submit('Stranger')).toMatchObject({ canSubmit: false, error: NOT_AN_AUTHOR, submissions: [] });
    await submit();
    authors.clear();
    expect(await service.handle('Fern', { type: 'request_theme_submissions' })).toMatchObject({ canSubmit: false, submissions: [{ status: 'waiting' }] });
  });

  it.each([
    [{ ...design, id: 'moss' }, "'id'"], [{ ...design, credit: 'Boss' }, "'credit'"], [{ ...design, css: 'x' }, "'css'"],
    [{ ...design, colors: { ...design.colors, panel: 'url(x)' } }, 'colors.panel'],
  ])('refuses fields the player may not set', async (theme, message) => {
    expect((await submit('Fern', theme)).error).toContain(message);
    expect(service.list()).toEqual([]);
  });

  it('checks the name and the description for words that can\'t be used', async () => {
    expect((await submit('Fern', { ...design, name: 'nazi' })).error).toBe(BLOCKED_THEME_TEXT);
    expect((await submit('Fern', { ...design, description: 'a nazi theme' })).error).toBe(BLOCKED_THEME_TEXT);
  });

  it('limits how many wait and how many come in a day, also after withdrawing and restarting', async () => {
    for (let i = 0; i < 3; i++) await submit();
    expect((await submit()).error).toBe(TOO_MANY_WAITING);
    for (let i = 3; i < THEMES_PER_DAY; i++) {
      await service.handle('Fern', { type: 'withdraw_theme', id: service.list().find(s => s.status === 'waiting')!.id });
      expect((await submit()).error).toBeUndefined();
    }
    await service.handle('Fern', { type: 'withdraw_theme', id: first().id });
    service = make();
    await service.load();
    expect((await submit()).error).toBe(TOO_MANY_TODAY);
    expect((await submit('Mira')).error).toBeUndefined();
    now += 24 * 60 * 60_000 + 1;
    expect((await submit()).error).toBeUndefined();
  });

  it('lets only the author withdraw, and only while it waits', async () => {
    await submit();
    const withdraw = (name: string) => service.handle(name, { type: 'withdraw_theme', id: first().id });
    expect((await withdraw('Mira')).error).toBe(NOT_WAITING);
    expect(await withdraw('Fern')).toMatchObject({ submissions: [{ status: 'withdrawn' }] });
    expect((await withdraw('Fern')).error).toBe(NOT_WAITING);
  });

  it('is accepted once, and can\'t be withdrawn, declined or deleted while the draft is being written', async () => {
    await submit();
    const { id } = first();
    let finish = (_: null): void => {};
    const accepting = service.accept(id, 'boss', () => new Promise(resolve => { finish = resolve; }));
    expect(await service.accept(id, 'boss', async () => null)).toMatchObject({ success: false, status: 409 });
    expect(await service.decline(id, 'boss', 'No.')).toMatchObject({ success: false, status: 409 });
    expect((await service.handle('Fern', { type: 'withdraw_theme', id })).error).toBe(NOT_WAITING);
    expect(await service.remove(id)).toBe(false);
    finish(null);
    expect(await accepting).toMatchObject({ success: true });
    expect(first().status).toBe('accepted');
  });

  it('stays waiting when saving fails, and a retry uses the same theme id', async () => {
    await submit();
    const { id } = first();
    const ids: string[] = [];
    const write = async (theme: { id: string }) => { ids.push(theme.id); return null; };
    vi.spyOn(JsonThemeSubmissionStore.prototype, 'save').mockRejectedValueOnce(new Error('disk full'));
    await expect(service.accept(id, 'boss', write)).rejects.toThrow('disk full');
    expect(first()).toMatchObject({ status: 'waiting' });
    expect(await service.accept(id, 'boss', write)).toMatchObject({ success: true });
    expect(ids[0]).toBe(ids[1]);
  });

  it('keeps a submission it could not delete, so deleting can be tried again', async () => {
    await submit();
    now += 1;
    await submit('Mira');
    const before = service.list();
    vi.spyOn(JsonThemeSubmissionStore.prototype, 'save').mockRejectedValueOnce(new Error('disk full'));
    await expect(service.remove(before[1].id)).rejects.toThrow('disk full');
    expect(service.list()).toEqual(before);
    expect(await service.remove(before[1].id)).toBe(true);
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toHaveLength(1);
  });

  it('tries again to delete old ones when saving failed', async () => {
    await submit();
    await service.decline(first().id, 'boss', 'No.');
    now += DECIDED_THEME_KEEP_MS + 1;
    vi.spyOn(JsonThemeSubmissionStore.prototype, 'save').mockRejectedValueOnce(new Error('disk full'));
    await expect(service.prune()).rejects.toThrow('disk full');
    await service.prune();
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual([]);
  });

  it('writes an accepted theme again under the same id, keeping the first answer', async () => {
    await submit();
    const { id } = first();
    const written: [string, boolean][] = [];
    const write = async (theme: { id: string }, again: boolean) => { written.push([theme.id, again]); return null; };
    expect(await service.accept(id, 'boss', write)).toMatchObject({ again: false });
    const { decision } = structuredClone(first());
    now += 1000;
    expect(await service.accept(id, 'other', write)).toMatchObject({ success: true, again: true });
    expect(written).toEqual([[decision!.themeId, false], [decision!.themeId, true]]);
    expect(first()).toMatchObject({ status: 'accepted', decision });
    expect(service.waitingCount).toBe(0);
  });

  it('tells the player when a theme could not be stored', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(JsonThemeSubmissionStore.prototype, 'save').mockRejectedValueOnce(new Error('disk full'));
    expect((await submit()).error).toContain('try again');
    expect(service.list()).toEqual([]);
  });

  it('shows the author why, but not who, and deletes answered themes after 90 days', async () => {
    await submit();
    await submit('Mira');
    await service.decline(service.list().find(s => s.author === 'Fern')!.id, 'boss', 'Too dark.');
    const [own] = (await service.handle('Fern', { type: 'request_theme_submissions' })).submissions;
    expect(own).toMatchObject({ status: 'declined', reason: 'Too dark.' });
    expect(JSON.stringify(own)).not.toContain('boss');
    now += DECIDED_THEME_KEEP_MS + 1;
    await service.prune();
    expect(service.list().map(s => s.author)).toEqual(['Mira']);
  });

  it('follows a renamed player', async () => {
    await submit();
    service.rename('Fern', 'Willow');
    expect(first().author).toBe('Willow');
    await vi.waitFor(async () => expect(JSON.parse(await fs.readFile(file, 'utf8'))[0].author).toBe('Willow'));
  });

  it('counts what was sent under the old name, and frees that name', async () => {
    authors.add('Willow');
    for (let i = 0; i < 3; i++) await submit();
    service.rename('Fern', 'Willow');
    expect((await submit('Willow')).error).toBe(TOO_MANY_WAITING);
    expect(await submit('Fern')).not.toHaveProperty('error');
  });

  it('answers under the new name when the rename comes while a theme is being stored', async () => {
    authors.add('Willow');
    let name = 'Fern';
    const reply = service.handle(() => name, { type: 'submit_theme', theme: design, showName: true });
    service.rename('Fern', name = 'Willow');
    expect(await reply).toMatchObject({ canSubmit: true, submissions: [{ theme: design }] });
  });

  it('keeps the credit a theme was accepted with, but the answer goes to the new name', async () => {
    await submit();
    const written: ThemeDefinition[] = [];
    const result = await service.accept(first().id, 'boss', async (theme) => {
      written.push(theme);
      service.rename('Fern', 'Willow');
      return null;
    });
    expect(written.map(theme => theme.credit)).toEqual(['Fern']);
    expect(result).toMatchObject({ success: true, submission: { author: 'Willow', status: 'accepted' } });
  });

  it('keeps a rename in memory when it could not be stored, and stores it with the next change', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await submit();
    vi.spyOn(JsonThemeSubmissionStore.prototype, 'save').mockRejectedValueOnce(new Error('disk full'));
    service.rename('Fern', 'Willow');
    await submit('Mira');
    expect(logged).toHaveBeenCalledOnce();
    expect(JSON.parse(await fs.readFile(file, 'utf8')).map((s: ThemeSubmission) => s.author)).toEqual(['Willow', 'Mira']);
  });

  it.each([
    ['one by one', () => service.remove(first().id)],
    ['when their time is up', () => service.prune()],
  ])('gives a renamed player back what could not be deleted %s', async (_how, drop) => {
    await submit();
    await service.decline(first().id, 'boss', 'No.');
    now += DECIDED_THEME_KEEP_MS + 1;
    vi.spyOn(JsonThemeSubmissionStore.prototype, 'save').mockRejectedValueOnce(new Error('disk full'));
    const dropped = drop();
    service.rename('Fern', 'Willow');
    await expect(dropped).rejects.toThrow('disk full');
    expect(service.list().map(s => s.author)).toEqual(['Willow']);
    await vi.waitFor(async () => expect(JSON.parse(await fs.readFile(file, 'utf8')).map((s: ThemeSubmission) => s.author)).toEqual(['Willow']));
  });

  it('moves a damaged file aside and starts empty', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await fs.writeFile(file, '{oops');
    service = make();
    await service.load();
    expect(service.list()).toEqual([]);
    expect((await fs.readdir(dir)).filter(name => name !== 'submissions.json')).toHaveLength(1);
  });
});
