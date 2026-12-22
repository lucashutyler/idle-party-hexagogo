/** What is happening on the server right now, for the World Manager's Overview. Never sent to players. */

export const LIVE_ACTIVITIES = {
  dungeon: 'In a dungeon',
  travelling: 'Travelling',
  fighting: 'Fighting where they stand',
  waiting: 'Between fights',
} as const;
export type LiveActivity = keyof typeof LIVE_ACTIVITIES;

export interface LiveCount {
  id: string;
  label: string;
  /** Characters, by whether their player is connected. */
  online: number;
  offline: number;
}

export interface LiveOverview {
  /** Fights going on this moment, in rooms and dungeons. */
  battles: number;
  parties: number;
  /** Each party counts under the first that fits; `online` parties have a connected member. */
  activities: (LiveCount & { id: LiveActivity })[];
  zones: LiveCount[];
  /** The fullest rooms only. */
  rooms: LiveCount[];
  occupiedRooms: number;
  memoryMb: number;
  /** Longest the server was held up in the last full minute. Null until one has passed. */
  worstDelayMs: number | null;
}
