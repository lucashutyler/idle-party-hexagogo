import { hasArch, isRoof, wallType } from './pomperly';
import { HEX_SIZE } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';
import { continuousSurface } from './mapSurfaces';

const localGround: Record<string, string> = {
  overworld: 'plains', pm_pomperly: 'pm_tile_limestone', lf_long_furrow: 'lf_lane',
  sq_squelch: 'sq_tile_mudflat', bl_blusters: 'bl_tile_chalk_track',
  ow_overdraft_wood: 'ow_tile_leaf_litter', gr_gristle: 'gr_tile_scree',
  ep_echo_pass: 'ep_tile_pass_cliff', sm_shimmer: 'sm_tile_caravan_road',
  wo_whiteout: 'wo_tile_snow_track', en_encore_isles: 'en_tile_ash_slope',
  ut_undertide: 'ut_tile_wet_sand', dg_the_dig: 'dg_tile_backfill',
  wf_windfall: 'wf_tile_sour_ground', sl_the_slates: 'sl_tile_leads',
  pf_pending_fair: 'pf_tile_shingle', sk_the_soak: 'sk_tile_cold_flags',
  ud_dead_letter_depot: 'ud_tile_parcel_heap', fr_the_fringe: 'fr_tile_trodden_grass',
  lw_long_way_round: 'lw_tile_road',
};

const shores = new Map<string, string[]>([
  ['beach', ['water']], ['en_tile_black_sand', ['en_tile_dusk_sea']],
  ['lf_towpath', ['water']], ['pm_tile_towpath', ['pm_tile_harbor_water']],
  ['pm_tile_quay', ['pm_tile_harbor_water']], ['pm_tile_drain_walk', ['pm_tile_sluice_water']],
  ['wo_tile_lake_shore', ['wo_tile_lake_ice']], ['sm_tile_quay', ['water']],
  ['sk_tile_pool_edge', ['sk_tile_scalding_water']], ['ut_tile_lip_path', ['ut_tile_trench_dark']],
]);

// Repeated illustrations get a regional bed instead of repeating an entire
// square scene. Stay on the same material even at a boundary with open land.
const features = new Map([
  ['lf_scarecrow_field', 'lf_wheat'], ['lf_haystack', 'lf_old_field'],
  ['lf_mill', 'lf_old_field'], ['sq_tile_stilt_house', 'sq_tile_black_water'],
  ['bl_tile_windmill', 'bl_tile_moor_grass'], ['bl_tile_standing_stone', 'bl_tile_moor_grass'],
  ['gr_tile_ledge_houses', 'gr_tile_granite'], ['gr_tile_checkpoint', 'gr_tile_high_pasture'],
  ['ep_tile_levy_tent', 'ep_tile_hedgewall'], ['ep_tile_registry', 'ep_tile_pass_cliff'],
  ['sm_tile_termite_tower', 'sm_tile_dune'], ['sm_tile_mound_street', 'sm_tile_caravan_road'],
  ['wo_tile_unseen_house', 'wo_tile_snowdrift'], ['wo_tile_oathberg', 'wo_tile_glacier'],
  ['en_tile_rim_house', 'en_tile_basalt'], ['en_tile_the_encore', 'en_tile_obsidian'],
  ['ut_tile_lantern_house', 'ut_tile_wet_rock'], ['ut_tile_quorum_seat', 'ut_tile_wet_sand'],
  ['dg_tile_deep_cut', 'dg_tile_backfill'], ['wf_tile_press_yard', 'wf_tile_sour_ground'],
  ['sl_tile_skylight', 'sl_tile_steep_slate'], ['sl_tile_stacks', 'sl_tile_steep_slate'],
  ['pf_tile_canvas', 'pf_tile_shingle_bank'], ['pf_tile_stall', 'pf_tile_shingle'],
  ['fr_tile_canvas', 'fr_tile_trodden_grass'], ['fr_tile_venue', 'fr_tile_trodden_grass'],
  ['lw_tile_outbuildings', 'lw_tile_fields'], ['lw_tile_inn_yard', 'lw_tile_road'],
  ['lw_tile_milestone', 'lw_tile_road'], ['lw_tile_lay_by', 'lw_tile_road'],
]);

export interface HexArt {
  ground: string;
  shore: number;
  landmark: boolean;
  feature?: boolean;
}

export function hexArt(room: BakeRoom): HexArt {
  const water = shores.get(room.type);
  let shore = 0;
  if (water) room.neighbors.forEach((n, d) => {
    if (n && water.includes(n.type)) shore |= 1 << d;
  });
  if (room.mapId === 'pm_pomperly') {
    if (room.type === 'pm_tile_gilded_seat') return { ground: 'pm_tile_drain_walk', shore, landmark: true };
    if (isRoof(room.type)) return { ground: 'pm_tile_limestone', shore, landmark: true };
    if (wallType(room.type)) return { ground: 'pm_tile_drain_walk', shore, landmark: hasArch(room), feature: true };
    if (room.type === 'pm_tile_manhole' || room.type === 'pm_tile_plinth' || room.type === 'pm_tile_market_garden') {
      return { ground: 'pm_tile_limestone', shore, landmark: true };
    }
  }
  const bed = features.get(room.type);
  if (bed) return { ground: bed, shore, landmark: true, feature: true };
  const landmark = room.type === 'dungeon' || room.type.startsWith('bm_tile_');
  if (!landmark) return { ground: room.type, shore, landmark };
  const votes = new Map<string, number>();
  for (const n of room.neighbors) {
    if (!n?.traversable || !continuousSurface(n.type)) continue;
    votes.set(n.type, (votes.get(n.type) ?? 0) + 1);
  }
  const ground = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0]
    ?? localGround[room.mapId ?? ''] ?? 'plains';
  return { ground, shore, landmark };
}

// Flat-top hexes. Angle zero points to the right corner, while neighbor
// zero lies across the lower-right edge. Only edge effects rotate.
export function paintShore(ctx: CanvasRenderingContext2D, mask: number, type: string, rand: () => number): void {
  const beach = type === 'beach' || type === 'en_tile_black_sand';
  const edge = HEX_SIZE * Math.sqrt(3) / 2;
  const depth = beach ? 10 : 4;
  for (let d = 0; d < 6; d++) {
    if (!(mask & (1 << d))) continue;
    ctx.save();
    ctx.rotate((1 - d * 2) * Math.PI / 6);
    const fade = ctx.createLinearGradient(edge - depth * 1.6, 0, edge, 0);
    fade.addColorStop(0, '#56778000');
    fade.addColorStop(.5, '#71c0c78c');
    fade.addColorStop(1, type === 'en_tile_black_sand' ? '#785078' : '#368cb5');
    ctx.fillStyle = fade;
    ctx.fillRect(edge - depth * 1.6, -30, depth * 1.6 + 2, 60);
    if (beach) {
      const phase = rand() * Math.PI * 2;
      for (let band = 0; band < 2; band++) {
        ctx.beginPath();
        for (let y = -26; y <= 26; y++) {
          const x = edge - 7 + band * 4 + 1.3 * Math.sin(y * .3 + phase) + rand();
          ctx.lineTo(x, y);
        }
        ctx.strokeStyle = band ? '#fff9' : '#fffdf1db';
        ctx.lineWidth = band ? .6 : 1.3;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

/** Feather the original square into a small upright vignette. Cached by the baker. */
export function landmarkStamp(img: HTMLImageElement, dungeon: boolean): HTMLCanvasElement {
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 128;
  const ctx = stamp.getContext('2d');
  if (!ctx) return stamp;
  ctx.drawImage(img, 0, 0, 128, 128);
  ctx.globalCompositeOperation = 'destination-in';
  const fade = ctx.createRadialGradient(64, 64, dungeon ? 43 : 38, 64, 64, 64);
  fade.addColorStop(0, '#fff');
  fade.addColorStop(1, 'transparent');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 128, 128);
  return stamp;
}

const waterTints = new Map([
  ['overworld', '#0aa8a747'], ['pm_pomperly', '#28596b66'],
  ['lf_long_furrow', '#527c52a8'], ['sq_squelch', '#243a30cc'],
  ['bl_blusters', '#4c5766a8'], ['ow_overdraft_wood', '#1a403b99'],
  ['ep_echo_pass', '#69578366'], ['sm_shimmer', '#2cc7a873'],
]);

export function waterTint(mapId: string): string | undefined {
  return waterTints.get(mapId);
}

// Rotate only material whose visual axis is known. Never infer a single
// crossing at a branch, and never rotate an upright landmark.
export function crossingRotation(room: BakeRoom): number {
  const deck = room.type === 'sq_tile_duckboard' || room.type === 'sk_tile_duckboards';
  const bridge = room.type === 'ow_tile_root_bridge' || room.type === 'ow_tile_rope_bridge';
  if (!deck && !bridge) return 0;
  const open = room.neighbors.map((n, i) => n?.traversable ? i : -1).filter(i => i >= 0);
  if (open.length !== 2 || open[1] - open[0] !== 3) return 0;
  const angle = (1 - open[0] * 2) * Math.PI / 6;
  return deck ? angle + Math.PI / 2 : angle;
}
