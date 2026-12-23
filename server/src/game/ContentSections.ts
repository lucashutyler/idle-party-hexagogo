import type { ContentSnapshot } from './VersionStore.js';

/** Every part of a `ContentSnapshot`, with the world split into rooms, maps, guild war settings and the rest. */
export type ContentSection = Exclude<keyof ContentSnapshot, 'world'> | 'rooms' | 'maps' | 'world' | 'guildWar';

/** Typed so a new snapshot key fails to compile until it is listed. */
export const CONTENT_SECTION_LABELS: Record<ContentSection, string> = {
  rooms: 'Rooms',
  maps: 'Maps',
  world: 'World settings',
  guildWar: 'Guild war settings',
  zones: 'Zones',
  tileTypes: 'Room types',
  encounters: 'Encounters',
  monsters: 'Monsters',
  items: 'Items',
  sets: 'Item sets',
  recipes: 'Recipes',
  shops: 'Shops',
  henchmen: 'Henchmen',
  npcs: 'NPCs',
  quests: 'Quests',
  dungeons: 'Dungeons',
  skills: 'Skills',
  skillSlotSchedules: 'Skill slots',
  worldEvents: 'World events',
  bossSchedules: 'Timed bosses',
  mapScenery: 'Map scenery',
  cutscenes: 'Cutscenes',
  lore: 'Lore',
  themes: 'Themes',
  cosmetics: 'Cosmetics',
  seasons: 'Seasons',
  arenas: 'Arenas',
  factions: 'Factions',
  homePlans: 'Home plans',
  emotes: 'Emotes',
  gameRules: 'Game rules',
  designNotes: 'Design notes',
};

export const CONTENT_SECTIONS = Object.keys(CONTENT_SECTION_LABELS) as ContentSection[];

export function isContentSection(value: unknown): value is ContentSection {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CONTENT_SECTION_LABELS, value);
}
