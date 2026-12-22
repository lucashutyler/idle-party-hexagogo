/** A combat grid. Cells are numbered row by row: `pos = row * cols + col`. */
export interface GridShape {
  cols: number;
  rows: number;
}

/** The party's grid, always, and the monsters' unless their fight says otherwise. */
export const PARTY_GRID: Readonly<GridShape> = { cols: 3, rows: 3 };

/** The widest and deepest a monster grid can be. A phone can't draw more. */
export const MAX_GRID_SIDE = 5;

export function isGridShape(value: unknown): value is GridShape {
  if (typeof value !== 'object' || value === null) return false;
  const { cols, rows } = value as Partial<GridShape>;
  return [cols, rows].every(side => Number.isInteger(side) && side! >= 1 && side! <= MAX_GRID_SIDE);
}

/** The shape monsters fight on, or undefined for the usual 3x3: also when the shape is missing or can't be used. */
export function monsterGridOf(value: unknown): GridShape | undefined {
  if (!isGridShape(value) || (value.cols === PARTY_GRID.cols && value.rows === PARTY_GRID.rows)) return undefined;
  return { cols: value.cols, rows: value.rows };
}

export function gridCells({ cols, rows }: GridShape): number {
  return cols * rows;
}

export function gridShapeText({ cols, rows }: GridShape): string {
  return `${cols} wide by ${rows} tall`;
}

/** The row of a `toRows`-high grid that faces `row` of a `fromRows`-high one. */
export function facingRow(row: number, fromRows: number, toRows: number): number {
  if (fromRows === toRows) return row;
  return Math.floor(((2 * row + 1) * toRows) / (2 * fromRows));
}
