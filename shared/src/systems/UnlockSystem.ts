import { HexTile } from '../hex/HexTile.js';
import { HexGrid } from '../hex/HexGrid.js';

/**
 * Tracks which tiles have been unlocked by the player.
 * Players can only move to unlocked tiles.
 * Winning a battle on a tile unlocks adjacent tiles.
 *
 * Keys are tile GUIDs (WorldTileDefinition.id), not cube coordinates.
 */
export class UnlockSystem {
  private unlockedKeys: Set<string> = new Set();
  /** Found, but never stood in. */
  private unentered: Set<string> = new Set();
  /** Stood in before being found, as on a trip through fog. In memory only. */
  private enteredUnfound: Set<string> = new Set();
  private grid: HexGrid;

  // Event when tiles are unlocked
  onTilesUnlocked?: (tiles: HexTile[]) => void;

  constructor(grid: HexGrid, startTile: HexTile) {
    this.grid = grid;

    // Unlock the starting tile and its neighbors
    this.unlockTile(startTile);
    this.unlockAdjacentTiles(startTile);
  }

  /**
   * Restore an UnlockSystem from a previously saved set of tile IDs. `unentered` ids that aren't among them are dropped.
   */
  static fromKeys(grid: HexGrid, keys: string[], unentered: readonly string[] = []): UnlockSystem {
    // Use Object.create to skip the constructor's auto-unlock logic
    const instance = Object.create(UnlockSystem.prototype) as UnlockSystem;
    instance.grid = grid;
    instance.unlockedKeys = new Set(keys);
    instance.unentered = new Set(unentered.filter(id => instance.unlockedKeys.has(id)));
    instance.enteredUnfound = new Set();
    return instance;
  }

  /** Look neighbours up on another map from now on; everything found so far stays. */
  useGrid(grid: HexGrid): void {
    this.grid = grid;
  }

  /** The player stands in the room. True the first time. */
  enterRoom(id: string): boolean {
    if (this.unlockedKeys.has(id)) return this.unentered.delete(id);
    if (this.enteredUnfound.has(id)) return false;
    this.enteredUnfound.add(id);
    return true;
  }

  getUnenteredKeys(): string[] {
    return [...this.unentered];
  }

  *enteredIds(): Generator<string> {
    for (const id of this.unlockedKeys) if (!this.unentered.has(id)) yield id;
    yield* this.enteredUnfound;
  }

  /**
   * Check if a tile is unlocked.
   */
  isUnlocked(tile: HexTile): boolean {
    return this.unlockedKeys.has(tile.id);
  }

  /**
   * Check if a tile is unlocked by its ID.
   */
  isUnlockedByKey(key: string): boolean {
    return this.unlockedKeys.has(key);
  }

  /**
   * Unlock a specific tile.
   */
  unlockTile(tile: HexTile): boolean {
    if (this.unlockedKeys.has(tile.id)) {
      return false; // Already unlocked
    }
    this.add(tile.id);
    return true;
  }

  /**
   * Unlock all traversable adjacent tiles to the given tile, or those `opens` picks.
   * Returns the list of newly unlocked tiles.
   */
  unlockAdjacentTiles(tile: HexTile, opens: (neighbor: HexTile) => boolean = () => true): HexTile[] {
    const neighbors = this.grid.getAllNeighbors(tile.coord);
    const newlyUnlocked: HexTile[] = [];

    for (const neighbor of neighbors) {
      if (neighbor.isTraversable && !this.unlockedKeys.has(neighbor.id) && opens(neighbor)) {
        this.add(neighbor.id);
        newlyUnlocked.push(neighbor);
      }
    }

    if (newlyUnlocked.length > 0) {
      this.onTilesUnlocked?.(newlyUnlocked);
    }

    return newlyUnlocked;
  }

  /**
   * Force-unlock a tile (no event, idempotent). Used for relocation after deploy.
   */
  forceUnlock(tile: HexTile): void {
    this.add(tile.id);
  }

  /**
   * Get all unlocked tiles.
   */
  getUnlockedTiles(): HexTile[] {
    const tiles: HexTile[] = [];
    for (const key of this.unlockedKeys) {
      const tile = this.grid.getTileById(key);
      if (tile) {
        tiles.push(tile);
      }
    }
    return tiles;
  }

  /**
   * Get all unlocked tile IDs.
   */
  getUnlockedKeys(): string[] {
    return Array.from(this.unlockedKeys);
  }

  /**
   * Get count of unlocked tiles.
   */
  get unlockedCount(): number {
    return this.unlockedKeys.size;
  }

  private add(id: string): void {
    if (this.unlockedKeys.has(id)) return;
    this.unlockedKeys.add(id);
    if (!this.enteredUnfound.delete(id)) this.unentered.add(id);
  }
}
