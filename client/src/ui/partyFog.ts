import { getHexCorners } from '@idle-party-rpg/shared';
import type { PixelCoord, ServerStateMessage, WorldTileDefinition } from '@idle-party-rpg/shared';

export const PARTY_FOG_ICON = '▨';
export const PARTY_FOG_DETAIL = 'Not explored by your whole party';
export const PARTY_FOG_NOTE = 'Not everyone in your party has explored this room, so the party wins a fight before walking in.';
export const AUTO_RUN_FOG_HINT = 'Autorun waits: not everyone in your party has explored the next room. Win this fight to walk on.';

const CORNERS = getHexCorners();

export function sameRoomIds(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((id, i) => id === b[i]);
}

/** One closed hexagon per room centre, as an SVG path; adjacent hexes share edges, so a fill shows no seams. */
export function partyFogPath(centres: readonly PixelCoord[]): string {
  return centres.map(({ x, y }) => {
    const points = CORNERS.map(c => `${(x + c.x).toFixed(1)} ${(y + c.y).toFixed(1)}`);
    return `M${points.join('L')}Z`;
  }).join('');
}

/** Whether the party's next step is into a room only some of its members have explored. */
export function nextStepInPartyFog(
  state: Pick<ServerStateMessage, 'party' | 'partyFog' | 'currentMapId'>,
  getTileOn: (mapId: string, col: number, row: number) => Pick<WorldTileDefinition, 'id'> | undefined,
): boolean {
  const next = state.party.path?.[0];
  if (!next || !state.partyFog?.length) return false;
  const id = getTileOn(state.currentMapId, next.col, next.row)?.id;
  return !!id && state.partyFog.includes(id);
}
