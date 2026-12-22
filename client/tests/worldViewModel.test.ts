import { describe, expect, it } from 'vitest';
import type { WorldTileDefinition } from '@idle-party-rpg/shared';
import { landShape } from '../src/ui/worldViewModel';

const room = (col: number, row: number, type = 'grass') => ({ col, row, type }) as WorldTileDefinition;
const colorOf = (type: string) => `#${type}`;

describe('landShape', () => {
  it('fits every hex inside the box, however large the map', () => {
    const rooms = Array.from({ length: 900 }, (_, i) => room(i % 45, Math.floor(i / 45)));
    const { byColor, hexRadius } = landShape(rooms, colorOf, 132, 84);
    for (const { x, y } of byColor.get('#grass')!) {
      expect(x - hexRadius).toBeGreaterThanOrEqual(-0.01);
      expect(x + hexRadius).toBeLessThanOrEqual(132.01);
      expect(y - hexRadius).toBeGreaterThanOrEqual(-0.01);
      expect(y + hexRadius).toBeLessThanOrEqual(84.01);
    }
  });

  it('draws a small map in the middle at a bounded size, one group for each colour', () => {
    const { byColor, hexRadius } = landShape([room(3, 3), room(3, 4, 'sand')], colorOf, 132, 84);
    expect([...byColor.keys()]).toEqual(['#grass', '#sand']);
    expect(hexRadius).toBeLessThanOrEqual(9);
    expect(byColor.get('#grass')![0].x).toBeCloseTo(66);
  });

  it('draws nothing for a map with no found room', () => {
    expect(landShape([], colorOf, 132, 84).byColor.size).toBe(0);
  });
});
