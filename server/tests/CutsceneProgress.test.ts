import { describe, expect, it, vi } from 'vitest';
import type { CutsceneDefinition } from '@idle-party-rpg/shared';
import { cutsceneIndexOf, dungeonFloorTarget } from '../src/game/cutscenes/CutsceneIndex.js';
import { CutsceneProgress, MAX_PENDING_CUTSCENES, MAX_REACHED_CUTSCENES, PENDING_CUTSCENE_MS } from '../src/game/cutscenes/CutsceneProgress.js';
import { HOUR, scene } from './cutsceneFixture.js';

const NOW = 1_800_000_000_000;
const once = (id: string) => scene(id, [{ kind: 'enter_room', roomId: id }]);
const hourly = (id: string) => scene(id, [{ kind: 'enter_room', roomId: id }], { repeat: { everyMinutes: 60 } });
const mapOf = (...scenes: CutsceneDefinition[]) => new Map(scenes.map(entry => [entry.id, entry]));
const FIRST = { first: () => true, again: true };
const AGAIN = { first: () => false, again: true };
const AWAY = { first: () => false, again: false };
const saved = (progress: CutsceneProgress, now = NOW) => CutsceneProgress.fromSave(JSON.parse(JSON.stringify(progress.toSave() ?? {})), now);

describe('reaching a scene', () => {
  it('queues it the first time and never again', () => {
    const progress = new CutsceneProgress();
    const a = once('a');
    expect(progress.reach(a, FIRST, mapOf(a), NOW)).toBe('queued');
    expect(progress.next(mapOf(a))).toEqual({ id: 'a', at: NOW });
    expect(progress.ack('a', NOW)).toBe(true);
    expect(progress.reach(a, FIRST, mapOf(a), NOW + 100 * HOUR)).toBeNull();
  });

  it('needs a first time, unless it repeats and the player is there', () => {
    const a = once('a');
    const r = hourly('r');
    expect(new CutsceneProgress().reach(a, AGAIN, mapOf(a), NOW)).toBeNull();
    expect(new CutsceneProgress().reach(r, AWAY, mapOf(r), NOW)).toBeNull();
    expect(new CutsceneProgress().reach(r, AGAIN, mapOf(r), NOW)).toBe('queued');
    expect(new CutsceneProgress().reach(r, { first: () => true, again: false }, mapOf(r), NOW)).toBe('queued');
  });

  it('asks whether it is the first time only when that decides', () => {
    const first = vi.fn(() => true);
    const progress = new CutsceneProgress();
    const a = once('a');
    progress.reach(a, { first, again: true }, mapOf(a), NOW);
    progress.reach(a, { first, again: true }, mapOf(a), NOW);
    expect(first).toHaveBeenCalledTimes(1);
  });

  it('repeats after its wait, keeps "watched" and has a new at', () => {
    const progress = new CutsceneProgress();
    const r = hourly('r');
    progress.reach(r, FIRST, mapOf(r), NOW);
    progress.ack('r', NOW);
    expect(progress.reach(r, AGAIN, mapOf(r), NOW + HOUR - 1)).toBeNull();
    expect(progress.reach(r, AGAIN, mapOf(r), NOW + HOUR)).toBe('queued');
    expect(progress.next(mapOf(r))).toEqual({ id: 'r', at: NOW + HOUR });
    expect(progress.list(mapOf(r))).toEqual([{ id: 'r', name: r.name, at: NOW + HOUR, watched: true }]);
  });

  it('leaves a repeat that still waits as it is', () => {
    const progress = new CutsceneProgress();
    const r = hourly('r');
    progress.reach(r, FIRST, mapOf(r), NOW);
    for (let i = 1; i < 10; i++) expect(progress.reach(r, AGAIN, mapOf(r), NOW + i * HOUR)).toBeNull();
    expect(progress.toSave()).toEqual({ reached: { r: { at: NOW } }, pending: ['r'] });
  });
});

describe('the queue', () => {
  const scenes = mapOf(once('a'), once('b'), once('c'), once('d'), hourly('r'));

  it('keeps what waits: the newcomer goes to the Codex', () => {
    const progress = new CutsceneProgress();
    const results = ['a', 'b', 'c', 'd'].map(id => progress.reach(scenes.get(id)!, FIRST, scenes, NOW));
    expect(MAX_PENDING_CUTSCENES).toBe(3);
    expect(results).toEqual(['queued', 'queued', 'queued', 'unplayed']);
    expect(progress.toSave()!.pending).toEqual(['a', 'b', 'c']);
    expect(progress.list(scenes)).toHaveLength(4);
  });

  it('never gives a repeat the place of another scene', () => {
    const progress = new CutsceneProgress();
    progress.reach(scenes.get('r')!, FIRST, scenes, NOW);
    progress.ack('r', NOW);
    for (const id of ['a', 'b', 'c']) progress.reach(scenes.get(id)!, FIRST, scenes, NOW);
    expect(progress.reach(scenes.get('r')!, AGAIN, scenes, NOW + HOUR)).toBe('repeat');
    expect(progress.toSave()!.pending).toEqual(['a', 'b', 'c']);
  });

  it('drops what waited more than a week, and names only the ones never watched', () => {
    const progress = new CutsceneProgress();
    progress.reach(scenes.get('r')!, FIRST, scenes, NOW - HOUR);
    progress.ack('r', NOW - HOUR);
    progress.reach(scenes.get('r')!, AGAIN, scenes, NOW);
    progress.reach(scenes.get('a')!, FIRST, scenes, NOW);
    progress.reach(scenes.get('b')!, FIRST, scenes, NOW + 1);
    expect(progress.expire(NOW + PENDING_CUTSCENE_MS)).toEqual([]);
    expect(progress.expire(NOW + PENDING_CUTSCENE_MS + 1)).toEqual(['a']);
    expect(progress.toSave()!.pending).toEqual(['b']);
    expect(progress.hasReached('a')).toBe(true);
  });

  it('skips a scene that left content, brings it back with it, and lets it make way', () => {
    const progress = new CutsceneProgress();
    for (const id of ['a', 'b', 'c']) progress.reach(scenes.get(id)!, FIRST, scenes, NOW);
    const without = new Map([...scenes].filter(([id]) => id !== 'a'));
    expect(progress.next(without)!.id).toBe('b');
    expect(progress.list(without).map(entry => entry.id)).toEqual(['c', 'b']);
    expect(progress.next(scenes)!.id).toBe('a');
    expect(progress.reach(scenes.get('d')!, FIRST, without, NOW)).toBe('queued');
    expect(progress.toSave()!.pending).toEqual(['b', 'c', 'd']);
  });

  it('is emptied and stays empty while scenes don\'t play on their own', () => {
    const progress = new CutsceneProgress();
    progress.reach(scenes.get('a')!, FIRST, scenes, NOW);
    expect(progress.setAutoPlay(false)).toEqual(['a']);
    expect(progress.reach(scenes.get('b')!, FIRST, scenes, NOW)).toBe('unplayed');
    expect(progress.next(scenes)).toBeUndefined();
    expect(saved(progress).autoPlays).toBe(false);
    expect(progress.setAutoPlay(true)).toEqual([]);
    expect(progress.next(scenes)).toBeUndefined();
  });
});

describe('an ack', () => {
  it('counts for one showing only', () => {
    const r = hourly('r');
    const progress = new CutsceneProgress();
    progress.reach(r, FIRST, mapOf(r), NOW);
    expect(progress.ack('r', NOW - 1)).toBe(false);
    expect(progress.ack('other', NOW)).toBe(false);
    expect(progress.ack('r', NOW)).toBe(true);
    expect(progress.ack('r', NOW)).toBe(false);
    progress.reach(r, AGAIN, mapOf(r), NOW + HOUR);
    expect(progress.ack('r', NOW)).toBe(false);
    expect(progress.next(mapOf(r))).toBeDefined();
  });

  it('works for a scene that is not waiting, as when watched from the Codex', () => {
    const a = once('a');
    const progress = new CutsceneProgress();
    progress.setAutoPlay(false);
    progress.reach(a, FIRST, mapOf(a), NOW);
    const before = progress.revision;
    expect(progress.ack('a', NOW)).toBe(true);
    expect(progress.revision).toBeGreaterThan(before);
    expect(progress.list(mapOf(a))[0].watched).toBe(true);
  });
});

describe('saving', () => {
  it('round-trips, and writes nothing for a player without scenes', () => {
    const scenes = mapOf(once('a'), once('__proto__x'));
    const progress = new CutsceneProgress();
    expect(progress.toSave()).toBeUndefined();
    for (const entry of scenes.values()) progress.reach(entry, FIRST, scenes, NOW);
    progress.ack('a', NOW);
    expect(saved(progress).toSave()).toEqual(progress.toSave());
  });

  it.each([null, 7, 'x', [], { reached: 5, pending: 5 }, { reached: { a: null, b: { at: 'x' }, '': { at: 1 }, ['l'.repeat(101)]: { at: 1 } }, pending: ['a', null, {}] }])(
    'survives %j', raw => {
      expect(CutsceneProgress.fromSave(raw, NOW).toSave()).toBeUndefined();
    });

  it('drops waiting scenes that were never reached or come twice, and times in the future', () => {
    const raw = { reached: { a: { at: NOW + HOUR }, b: { at: 1, watched: 'yes' } }, pending: ['a', 'a', 'ghost', 'b'] };
    expect(CutsceneProgress.fromSave(raw, NOW).toSave()).toEqual({ reached: { a: { at: NOW }, b: { at: 1 } }, pending: ['a', 'b'] });
  });

  it('at the cap forgets deleted scenes first, then takes no new one', () => {
    const live = mapOf(...Array.from({ length: MAX_REACHED_CUTSCENES }, (_, i) => once(`s${i}`)), once('new'));
    const full = () => CutsceneProgress.fromSave({ reached: Object.fromEntries([...live.keys()].slice(0, MAX_REACHED_CUTSCENES).map(id => [id, { at: 1 }])) }, NOW);
    expect(full().reach(live.get('new')!, FIRST, live, NOW)).toBeNull();
    const fewer = new Map([...live].filter(([id]) => id !== 's0'));
    const progress = full();
    expect(progress.reach(live.get('new')!, FIRST, fewer, NOW)).toBe('queued');
    expect(progress.hasReached('s0')).toBe(false);
    expect(progress.hasReached('s1')).toBe(true);
  });
});

describe('the index', () => {
  const contentOf = (...scenes: unknown[]) => ({ contentEpoch: 1, getAllCutscenes: vi.fn(() => Object.fromEntries(scenes.map((entry, i) => [i, entry]))) as never });

  it('is built once per content epoch and lists a scene once per moment', () => {
    const twice = scene('twice', [{ kind: 'dungeon_floor', dungeonId: 'cave', floor: 2 }, { kind: 'dungeon_floor', dungeonId: 'cave', floor: 2 }, { kind: 'reach_level', level: 5 }]);
    const content = contentOf(twice);
    const index = cutsceneIndexOf(content);
    expect(cutsceneIndexOf(content)).toBe(index);
    expect(content.getAllCutscenes).toHaveBeenCalledTimes(1);
    expect(index.moments.get('dungeon_floor')!.get(dungeonFloorTarget('cave', 2))).toEqual([twice]);
    expect(index.moments.get('reach_level')!.get('5')).toEqual([twice]);
    content.contentEpoch++;
    expect(cutsceneIndexOf(content)).not.toBe(index);
  });

  it('leaves out a scene that fails its checks', () => {
    const fine = scene('fine', []);
    expect([...cutsceneIndexOf(contentOf({ id: 'bad', triggers: null }, null, { ...fine, id: 'typo', extra: 1 }, fine)).scenes.keys()]).toEqual(['fine']);
  });
});
