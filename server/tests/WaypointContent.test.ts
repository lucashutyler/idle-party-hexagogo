import { describe, expect, it } from 'vitest';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import { findContentInfo, findContentProblems } from '../src/game/ContentValidation.js';
import type { ContentSnapshot } from '../src/game/VersionStore.js';
import { fakeWorldMeta } from './testGrids.js';

const TYPES = [
  { id: 'plains', name: 'Plains', icon: '', color: '#0f0', traversable: true },
  { id: 'cliff', name: 'Cliff', icon: '', color: '#555', traversable: false },
];

function snapshot(...rooms: Partial<WorldTileDefinition>[]): ContentSnapshot {
  const meta = fakeWorldMeta();
  return {
    monsters: [], zones: [], encounters: [], skills: [], recipes: [], items: [], tileTypes: TYPES,
    world: {
      startTile: { col: 0, row: 0 },
      ...meta,
      tiles: rooms.map((room, col) => ({ id: `r${col}`, mapId: meta.defaultMapId, col, row: 0, type: 'plains', zone: 'z', name: `Room ${col}`, ...room })),
    },
  } as unknown as ContentSnapshot;
}

const problems = (...rooms: Partial<WorldTileDefinition>[]) => findContentProblems(snapshot(...rooms)).filter(p => /waypoint/i.test(p));
const info = (...rooms: Partial<WorldTileDefinition>[]) => findContentInfo(snapshot(...rooms)).filter(p => /waypoint/i.test(p));

describe('waypoint validation', () => {
  it('accepts a world without any and ones with whole costs', () => {
    expect(problems({})).toEqual([]);
    expect(problems({ waypoint: { cost: 0 } }, { waypoint: { cost: 25 } })).toEqual([]);
    expect(info({})).toEqual([]);
    expect(info({ waypoint: { cost: 0 } }, { waypoint: { cost: 25 } })).toEqual([]);
  });

  it.each([-1, 2.5, '5', undefined, 1_000_001])('calls a cost of %s a problem', cost => {
    expect(problems({ waypoint: { cost } as never })[0]).toMatch(/whole number/);
  });

  it('refuses one nobody can walk into', () => {
    expect(problems({ type: 'cliff', waypoint: { cost: 0 } })[0]).toMatch(/can't be walked into/);
  });

  it('points out a lone waypoint and one the start room does not lead to', () => {
    expect(info({ waypoint: { cost: 0 } })[0]).toMatch(/only waypoint/);
    expect(info({ waypoint: { cost: 0 } }, { type: 'cliff' }, { waypoint: { cost: 0 } })).toEqual([expect.stringMatching(/Room 2.*can't be reached/)]);
  });
});
