import { cubeDistance, cubeToOffset, createCube, harvestLoot, isRoomGateEmpty, offsetToCube, toRoomRequirements, zoneMapConflict } from '@idle-party-rpg/shared';
import type { OffsetCoord, WorldTileDefinition } from '@idle-party-rpg/shared';
import type { ContentData } from '../types';
import { escapeHtml, escapeValue } from '../api';
import { MAX_NEW_ROOMS, cellKey } from './mapFill';

type CopiedFields = Pick<WorldTileDefinition, 'name' | 'type' | 'zone' | 'encounterTable' | 'entryRequirements' | 'effects' | 'harvest' | 'defendable'>;

/** Rooms as cube steps from the middle one: odd columns sit lower, so column and row steps would bend the shape. */
export interface CopiedRooms {
  rooms: { q: number; r: number; fields: CopiedFields }[];
}

export interface PastePlan {
  creates: WorldTileDefinition[];
  /** Spots that already hold a room. */
  taken: number;
  /** Why nothing can be pasted, if it can't. */
  problem: string | null;
}

/** What is copied leaves out ids, shops, NPCs, dungeons, inns, world gates, homes and links to other rooms: each belongs to one room. */
export function copyRooms(rooms: readonly WorldTileDefinition[]): CopiedRooms | null {
  if (rooms.length === 0) return null;
  const cubes = rooms.map(offsetToCube);
  const mean = (axis: 'q' | 'r') => cubes.reduce((sum, c) => sum + c[axis], 0) / cubes.length;
  const [q, r] = [mean('q'), mean('r')];
  const center = { q, r, s: -q - r };
  const middle = cubes.reduce((best, c) => (cubeDistance(c, center) < cubeDistance(best, center) ? c : best));
  return {
    rooms: rooms.map((room, i) => {
      const fields: CopiedFields = { name: room.name, type: room.type, zone: room.zone };
      if (room.encounterTable?.length) fields.encounterTable = structuredClone(room.encounterTable);
      const gate = toRoomRequirements(room.entryRequirements, room.requiredItemId);
      if (gate && !isRoomGateEmpty(gate)) fields.entryRequirements = structuredClone(gate);
      if (room.effects) fields.effects = structuredClone(room.effects);
      if (room.harvest) fields.harvest = structuredClone(room.harvest);
      if (room.defendable) fields.defendable = structuredClone(room.defendable);
      return { q: cubes[i].q - middle.q, r: cubes[i].r - middle.r, fields };
    }),
  };
}

export function pasteCells(copied: CopiedRooms, at: OffsetCoord): OffsetCoord[] {
  const base = offsetToCube(at);
  return copied.rooms.map(({ q, r }) => cubeToOffset(createCube(base.q + q, base.r + r)));
}

/** Zones that rooms on this map may use. */
export function zonesForMap(content: ContentData, mapId: string): { id: string; displayName: string }[] {
  return Object.values(content.zones).filter(zone => !zoneMapConflict(content.world.tiles, { mapId, zone: zone.id }));
}

/** Whether every copied room could keep its own zone on this map. */
export function canKeepZones(copied: CopiedRooms, content: ContentData, mapId: string): boolean {
  const allowed = new Set(zonesForMap(content, mapId).map(zone => zone.id));
  return copied.rooms.every(room => allowed.has(room.fields.zone));
}

function missingFrom(copied: CopiedRooms, content: ContentData): string | null {
  for (const { fields } of copied.rooms) {
    if (!content.tileTypes[fields.type]) return `the room type "${fields.type}"`;
    const encounter = fields.encounterTable?.find(entry => !content.encounters[entry.encounterId]);
    if (encounter) return `the encounter "${encounter.encounterId}"`;
    const { requiredItemId, requiredQuestIds = [] } = fields.entryRequirements ?? {};
    if (requiredItemId && !content.items[requiredItemId]) return `the item "${requiredItemId}"`;
    const reward = fields.defendable?.items?.find(entry => !content.items[entry.itemId]);
    if (reward) return `the item "${reward.itemId}"`;
    const quest = requiredQuestIds.find(id => !content.quests[id]);
    if (quest) return `the quest "${quest}"`;
    const targets = Array.isArray(fields.effects) ? fields.effects.map(effect => effect.target) : [];
    const monster = targets.flatMap(target => (target.kind === 'monster_ids' ? target.monsterIds : [])).find(id => !content.monsters[id]);
    if (monster) return `the monster "${monster}"`;
    const loot = harvestLoot(fields).find(({ itemId }) => !content.items[itemId]);
    if (loot) return `the item "${loot.itemId}"`;
  }
  return null;
}

/** The rooms a paste would add. `zone` null keeps each room's own. */
export function planPaste(copied: CopiedRooms, at: OffsetCoord, mapId: string, zone: string | null, content: ContentData): PastePlan {
  const occupied = new Set(content.world.tiles.filter(tile => tile.mapId === mapId).map(cellKey));
  const cells = pasteCells(copied, at);
  const creates = copied.rooms.flatMap(({ fields }, i) => (occupied.has(cellKey(cells[i])) ? [] : [{
    ...structuredClone(fields), id: '', mapId, ...cells[i], zone: zone ?? fields.zone,
  }]));
  const missing = missingFrom(copied, content);
  let problem: string | null = null;
  if (missing) problem = `This version doesn't have ${missing}, which the copied rooms use.`;
  else if (zone === null && !canKeepZones(copied, content, mapId)) problem = 'Choose a zone for the pasted rooms.';
  else if (creates.length === 0) problem = 'Every spot there already has a room.';
  else if (creates.length > MAX_NEW_ROOMS) problem = `At most ${MAX_NEW_ROOMS} new rooms at once.`;
  return { creates, taken: cells.length - creates.length, problem };
}

/** The strip shown while a paste follows the pointer. */
export function pasteBannerHtml(copied: CopiedRooms, zone: string | null, content: ContentData, mapId: string): string {
  const keep = canKeepZones(copied, content, mapId);
  const options = zonesForMap(content, mapId)
    .map(z => `<option value="${escapeValue(z.id)}"${z.id === zone ? ' selected' : ''}>${escapeHtml(z.displayName)}</option>`).join('');
  return `
    <span>Click the map to place ${copied.rooms.length} room${copied.rooms.length === 1 ? '' : 's'}. On a touch screen, tap to move them, then press Place.</span>
    <label>Zone <select id="map-paste-zone"><option value="">${keep ? "Keep each room's zone" : 'Choose a zone'}</option>${options}</select></label>
    <span id="map-paste-status" role="status"></span>
    <button class="admin-btn admin-btn-sm admin-btn-primary" id="map-paste-place" type="button">Place</button>
    <button class="admin-btn admin-btn-sm" id="map-paste-cancel" type="button">Cancel</button>`;
}

export function pasteStatus(plan: PastePlan): string {
  if (plan.problem) return plan.problem;
  return plan.taken > 0 ? `${plan.taken} of ${plan.taken + plan.creates.length} spots already have a room.` : '';
}
