import { beforeEach, describe, expect, it } from 'vitest';
import type { WorldEdit, WorldTileDefinition } from '@idle-party-rpg/shared';
import { MapHistory } from '../src/admin/map/mapHistory';
import { cellKey, cellsInRect, cellsOnLine, floodZone, planBrush } from '../src/admin/map/mapFill';
import type { RoomBrush } from '../src/admin/map/mapFill';
import { MAP_LAYERS, loadMapLayers, saveMapLayers, zoneColors } from '../src/admin/map/mapLayers';
import { conflictQuestion } from '../src/admin/map/worldEditApi';

const rename = (from: string, to: string, id = 'a'): WorldEdit => ({ updates: [{ ids: [id], before: { name: from }, after: { name: to } }] });

describe('MapHistory', () => {
  let history: MapHistory;
  beforeEach(() => { history = new MapHistory(); });

  it('joins quick autosaves of one field into a single step', () => {
    history.record('Edit', rename('A', 'Ab'), { mergeKey: 'a:name', now: 0 });
    history.record('Edit', rename('Ab', 'Abc'), { mergeKey: 'a:name', now: 1500 });
    expect(history.nextUndo!.edit).toEqual(rename('A', 'Abc'));
    history.settleUndo(rename('Abc', 'A'));
    expect(history.nextUndo).toBeNull();
    expect(history.nextRedo!.edit).toEqual(rename('A', 'Abc'));
  });

  it('keeps steps apart after a pause, for another field, or when they do not follow on', () => {
    history.record('1', rename('A', 'B'), { mergeKey: 'a:name', now: 0 });
    history.record('2', rename('B', 'C'), { mergeKey: 'a:name', now: 5000 });
    history.record('3', rename('X', 'D'), { mergeKey: 'a:name', now: 5100 });
    history.record('4', rename('D', 'E', 'b'), { mergeKey: 'b:name', now: 5200 });
    const labels: string[] = [];
    while (history.nextUndo) { labels.push(history.nextUndo.label); history.settleUndo(null); }
    expect(labels).toEqual(['4', '3', '2', '1']);
  });

  it('drops a step that ends where it began', () => {
    history.record('1', rename('A', 'B'), { mergeKey: 'a:name', now: 0 });
    history.record('1', rename('B', 'A'), { mergeKey: 'a:name', now: 100 });
    expect(history.nextUndo).toBeNull();
  });

  it('forgets redo steps after a new edit', () => {
    history.record('1', rename('A', 'B'));
    history.settleUndo(rename('B', 'A'));
    expect(history.nextRedo).not.toBeNull();
    history.record('2', rename('A', 'C'));
    expect(history.nextRedo).toBeNull();
  });
});

const room = (col: number, row: number, zone: string, extra: Partial<WorldTileDefinition> = {}): WorldTileDefinition =>
  ({ id: `${col}:${row}`, mapId: 'main', col, row, type: 'plains', zone, name: `R${col}-${row}`, ...extra });
const asMap = (rooms: WorldTileDefinition[]) => new Map(rooms.map(r => [cellKey(r), r]));
const brush = (extra: Partial<RoomBrush> = {}): RoomBrush => ({ type: null, zone: null, encounters: 'keep', encounterTable: [], ...extra });

describe('fill tools', () => {
  const rooms = asMap([
    room(0, 0, 'a'), room(1, 0, 'a'), room(2, 0, 'b'), room(3, 0, 'a'), room(0, 1, 'a', { shopId: 's' }),
  ]);

  it('fills connected rooms of one zone only', () => {
    expect(floodZone(rooms, { col: 0, row: 0 }).sort()).toEqual(['0,0', '0,1', '1,0']);
    expect(floodZone(rooms, { col: 9, row: 9 })).toEqual([]);
  });

  it('takes a rectangle from any corner, with empty spots only when asked', () => {
    expect(cellsInRect(rooms, { col: 2, row: 1 }, { col: 1, row: 0 }, false)).toEqual(['1,0', '2,0']);
    expect(cellsInRect(rooms, { col: 2, row: 1 }, { col: 1, row: 0 }, true)).toEqual(['1,0', '1,1', '2,0', '2,1']);
    expect(cellsInRect(rooms, { col: 0, row: 0 }, { col: 500, row: 500 }, true)).toBeNull();
  });

  it('leaves no gap in a fast stroke', () => {
    const cells = cellsOnLine({ col: -2, row: 0 }, { col: 4, row: 3 });
    expect(cells[0]).toBe('-2,0');
    expect(cells[cells.length - 1]).toBe('4,3');
    expect(new Set(cells).size).toBe(cells.length);
    expect(cellsOnLine({ col: 1, row: 1 }, { col: 1, row: 1 })).toEqual(['1,1']);
  });

  it('plans only the fields the brush sets, on rooms they change', () => {
    const plan = planBrush(rooms, ['0,0', '2,0', '0,1'], brush({ zone: 'b' }), 'main');
    expect(plan).toMatchObject({ changed: 2, added: 0, problem: null });
    expect(plan.edit).toEqual({ updates: [{ ids: ['0:0', '0:1'], before: { zone: 'a' }, after: { zone: 'b' } }] });
    expect(planBrush(rooms, ['0,0'], brush(), 'main').changed).toBe(0);
    expect(planBrush(rooms, ['0,0'], brush({ encounters: 'own' }), 'main').changed).toBe(0);
  });

  it('sets and clears encounter tables', () => {
    const table = [{ encounterId: 'wolves', weight: 1 }];
    const own = planBrush(rooms, ['0,0'], brush({ encounters: 'own', encounterTable: table }), 'main');
    expect(own.edit.updates).toEqual([{ ids: ['0:0'], before: { encounterTable: null }, after: { encounterTable: table } }]);
    const withTable = asMap([room(0, 0, 'a', { encounterTable: table })]);
    expect(planBrush(withTable, ['0,0'], brush({ encounters: 'zone' }), 'main').edit.updates)
      .toEqual([{ ids: ['0:0'], before: { encounterTable: table }, after: { encounterTable: null } }]);
  });

  it('adds rooms in empty spots only with a type and a zone', () => {
    expect(planBrush(rooms, ['5,5'], brush({ type: 'forest' }), 'main').problem).toContain('type and a zone');
    const plan = planBrush(rooms, ['5,5'], brush({ type: 'forest', zone: 'b' }), 'main');
    expect(plan).toMatchObject({ added: 1, problem: null });
    expect(plan.edit.creates).toEqual([{ id: '', mapId: 'main', col: 5, row: 5, type: 'forest', zone: 'b', name: 'New Room' }]);
    const many = Array.from({ length: 501 }, (_, i) => `${i},50`);
    expect(planBrush(rooms, many, brush({ type: 'forest', zone: 'b' }), 'main').problem).toContain('500');
  });
});

describe('map layers', () => {
  beforeEach(() => localStorage.clear());

  it('starts from the defaults, remembers choices and survives bad storage', () => {
    const defaults = MAP_LAYERS.filter(l => l.on).map(l => l.id);
    expect([...loadMapLayers()]).toEqual(defaults);
    saveMapLayers(new Set(['shops']));
    expect([...loadMapLayers()]).toEqual(['shops']);
    localStorage.setItem('adminMapLayers', '{oops');
    expect([...loadMapLayers()]).toEqual(defaults);
    localStorage.setItem('adminMapLayers', '{"shops":"yes"}');
    expect([...loadMapLayers()]).toEqual(defaults);
  });

  it('gives each zone its own colour whatever the order', () => {
    const colors = zoneColors(['b', 'a', 'c', 'a']);
    expect(new Set(colors.values()).size).toBe(3);
    expect(zoneColors(['c', 'b', 'a'])).toEqual(colors);
  });
});

it('names a few conflicting rooms and counts the rest', () => {
  const conflicts = Array.from({ length: 8 }, (_, i) => ({ name: `R${i}`, mapId: 'main', col: i, row: 0, reason: 'changed' as const }));
  const text = conflictQuestion(conflicts);
  expect(text).toContain('R5 (5, 0): changed');
  expect(text).not.toContain('R6');
  expect(text).toContain('and 2 more');
});
