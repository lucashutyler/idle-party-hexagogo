/** How many players a world takes in. Set in the World Manager; not content. See docs/architecture/auth.md → When the world is full. */
export interface WorldSettings {
  /** `null`: no limit. */
  playerCap: number | null;
  /** How recently a character must have been in the game to hold a place. */
  activeDays: number;
}

export const DEFAULT_WORLD_SETTINGS: Readonly<WorldSettings> = { playerCap: 1000, activeDays: 30 };

export const WORLD_SETTING_LIMITS = {
  playerCap: { min: 1, max: 100_000 },
  activeDays: { min: 1, max: 365 },
} as const;

export interface WorldPlacesCount {
  taken: number;
  /** Every character that isn't suspended, however long ago it was played. */
  characters: number;
  cap: number | null;
  full: boolean;
}

/** Answer of `GET /api/admin/world-places`. */
export interface WorldPlacesReport extends WorldPlacesCount {
  settings: WorldSettings;
  inviteOnly: boolean;
}

/** Why these settings can't be used, or null. */
export function worldSettingsProblem({ playerCap, activeDays }: WorldSettings): string | null {
  const { playerCap: cap, activeDays: days } = WORLD_SETTING_LIMITS;
  if (playerCap !== null && !isWholeIn(playerCap, cap)) return `The most players must be a whole number from ${cap.min} to ${cap.max}, or empty for no limit.`;
  if (!isWholeIn(activeDays, days)) return `The number of days must be a whole number from ${days.min} to ${days.max}.`;
  return null;
}

function isWholeIn(value: unknown, { min, max }: { min: number; max: number }): boolean {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}
