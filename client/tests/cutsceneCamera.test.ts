import { describe, expect, it } from 'vitest';
import { layerPlace } from '../src/cutscene/cutsceneCamera';

const PHONE = { w: 320, h: 568 };
const ART = { w: 1600, h: 900 };

function covers(stage: { w: number; h: number }, place: ReturnType<typeof layerPlace>): boolean {
  const e = 1e-6;
  return place.x <= e && place.y <= e && place.x + place.w * place.zoom >= stage.w - e && place.y + place.h * place.zoom >= stage.h - e;
}

describe('layerPlace', () => {
  it('covers the stage from its middle', () => {
    const place = layerPlace(PHONE, ART, { x: 50, y: 50, zoom: 1 });
    expect(place.h).toBeCloseTo(568);
    expect(place.x + place.w / 2).toBeCloseTo(160);
    expect(place.y).toBeCloseTo(0);
  });

  it('brings the focus point to the middle where the picture reaches', () => {
    const place = layerPlace(PHONE, ART, { x: 70, y: 50, zoom: 2 });
    expect(place.x + place.w * 2 * 0.7).toBeCloseTo(160);
  });

  it('never shows past an edge, at any depth', () => {
    for (const stage of [PHONE, { w: 1280, h: 800 }, { w: 844, h: 390 }]) {
      for (const x of [0, 50, 100]) for (const y of [0, 100]) for (const zoom of [1, 3]) for (const depth of [0, 0.5, 1]) {
        expect(covers(stage, layerPlace(stage, ART, { x, y, zoom }, depth))).toBe(true);
      }
    }
  });

  it('moves a far layer less, and the farthest not at all', () => {
    const still = layerPlace(PHONE, ART, { x: 50, y: 50, zoom: 1 });
    const near = layerPlace(PHONE, ART, { x: 60, y: 50, zoom: 1.5 });
    const far = layerPlace(PHONE, ART, { x: 60, y: 50, zoom: 1.5 }, 0.5);
    expect(far.zoom).toBeCloseTo(1.25);
    expect(Math.abs(far.x - still.x)).toBeLessThan(Math.abs(near.x - still.x));
    expect(layerPlace(PHONE, ART, { x: 60, y: 50, zoom: 1.5 }, 1)).toEqual(still);
  });
});
