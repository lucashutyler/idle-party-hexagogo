export const MAP_LAYERS = [
  { id: 'types', label: 'Tile types', title: 'Colour rooms by tile type and cross out impassable ones', on: true },
  { id: 'art', label: 'Artwork', title: 'Draw rooms with their real map artwork. Needs Tile types on', on: true },
  { id: 'zones', label: 'Zones', title: 'Zone borders. With Tile types off, rooms are coloured by zone', on: true },
  { id: 'encounters', label: 'Encounters', title: 'Rooms with their own encounter table', on: false },
  { id: 'shops', label: 'Shops', title: 'Rooms with a shop', on: false },
  { id: 'npcs', label: 'NPCs', title: 'Rooms with an NPC', on: true },
  { id: 'dungeons', label: 'Dungeons', title: 'Rooms with a dungeon entrance', on: false },
  { id: 'transitions', label: 'Transitions', title: 'Rooms linked to other rooms', on: true },
  { id: 'waypoints', label: 'Waypoints', title: 'Rooms players can fast travel to', on: true },
  { id: 'inns', label: 'Inns', title: 'Rooms with an inn: a notice board for finding a party, which all inns share, and a place players can make their town', on: true },
  { id: 'worldGates', label: 'World gates', title: 'Rooms where players can visit linked worlds', on: true },
  { id: 'homes', label: 'Homes', title: 'Rooms with homes players can move into', on: true },
  { id: 'harvest', label: 'Harvest', title: 'Rooms with a harvest node of their own, and 🚫 where a room turns its type\'s node off', on: false },
  { id: 'guildRooms', label: 'Guild rooms', title: 'Rooms guilds fight over', on: true },
  { id: 'gates', label: 'Entry requirements', title: 'Rooms that need an item, level or quest to enter', on: false },
  { id: 'wipes', label: 'Lost fights', title: 'Colour rooms by the share of real fights lost there, from Analytics. Hover a room for its numbers', on: false },
] as const;

export type MapLayerId = (typeof MAP_LAYERS)[number]['id'];

const STORAGE_KEY = 'adminMapLayers';

export function loadMapLayers(): Set<MapLayerId> {
  let saved: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') saved = parsed as Record<string, unknown>;
  } catch { /* unreadable: use the defaults */ }
  return new Set(MAP_LAYERS
    .filter(l => (typeof saved[l.id] === 'boolean' ? saved[l.id] : l.on))
    .map(l => l.id));
}

export function saveMapLayers(layers: ReadonlySet<MapLayerId>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(MAP_LAYERS.map(l => [l.id, layers.has(l.id)]))));
  } catch { /* storage blocked: the choice lasts until reload */ }
}

const GOLDEN_ANGLE = 137.508;

/** A colour per zone id, the same whatever order the rooms come in. */
export function zoneColors(zoneIds: Iterable<string>): Map<string, string> {
  const sorted = Array.from(new Set(zoneIds)).sort();
  return new Map(sorted.map((id, i) =>
    [id, `hsl(${Math.round(i * GOLDEN_ANGLE) % 360}, 58%, ${i % 2 === 0 ? 42 : 58}%)`]));
}
