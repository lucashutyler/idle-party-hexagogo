const LEVEL_BANDS: readonly (readonly [number, number])[] = [[1, 1], [2, 4], [5, 9], [10, 14], [15, 19], [20, 29], [30, 39], [40, 49], [50, Infinity]];

export const LEVEL_BAND_LABELS: readonly string[] = LEVEL_BANDS.map(([min, max]) => (max === Infinity ? `${min}+` : min === max ? `${min}` : `${min}-${max}`));

/** The band's label; anything below level 1 counts as level 1. */
export function levelBand(level: number): string {
  const index = LEVEL_BANDS.findIndex(([, max]) => level <= max);
  return LEVEL_BAND_LABELS[index < 0 ? LEVEL_BANDS.length - 1 : index];
}
