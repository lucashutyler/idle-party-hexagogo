import type { PictureCrop, SceneryColor, SceneryScatter, TileTypeLook } from '@idle-party-rpg/shared';
import type { BakeRoom } from './MapBaker';
import type { HexArt } from './mapHexArt';
import { hasArch, isRoof, onAvenue, paintAvenue, paintBuilding, paintWall, POMPERLY_ATLAS, wallType } from './pomperly';
import { DISTRICTS, paintDistrict, replacesScene } from './pomperlyDistricts';

/**
 * How maps were drawn before their looks became content. Used only for a type or map without content of its own, until every live
 * server has published some. Delete this file, pomperly.ts and pomperlyDistricts.ts then, and add nothing here.
 */

const LEGACY_CITY = 'pm_pomperly';

const surfaces = new Map([
  ['bl_tile_chalk_track', { texture: 'bl_tile_moor_grass', wash: '#e6d9bc78' }],
  ['lf_lane', { texture: 'lf_old_field', wash: '#e9ce9380' }],
  ['lw_tile_road', { texture: 'lw_tile_verge', wash: '#b57742a8' }],
  ['sm_tile_caravan_road', { texture: 'sm_tile_dune', wash: '#ffedc887' }],
  ['sm_tile_dune_track', { texture: 'sm_tile_dune', wash: '#ffedc887' }],
  ['wo_tile_snow_track', { texture: 'wo_tile_snowdrift', wash: '#d6f6ff8c' }],
  ['lf_towpath', { texture: 'lf_old_field', wash: '#d8b38280' }],
  ['pm_tile_processional', { texture: 'pm_tile_limestone', wash: '#fff1cc22' }],
  ['pm_tile_garden_lane', { texture: 'pm_tile_limestone', wash: '#cec68575' }],
  ['pm_tile_harbor_water', { texture: 'water', wash: '#28596b66' }],
  ['pm_tile_sluice_water', { texture: 'water', wash: '#236358b3' }],
  ['pm_tile_towpath', { texture: 'pm_tile_limestone', wash: '#bc926055' }],
  ['pm_tile_drain_walk', { texture: 'pm_tile_limestone', wash: '#53554a66' }],
  ['pm_tile_quay', { texture: 'pm_tile_limestone', wash: '#77778055' }],
  ['sm_tile_quay', { texture: 'sm_tile_salt_crust', wash: '#e5c49866' }],
  ['wo_tile_lake_shore', { texture: 'wo_tile_lake_ice', wash: '#e8faff77' }],
  ['sk_tile_pool_edge', { texture: 'sk_tile_tiled_floor', wash: '#65c5bb33' }],
  ['ut_tile_lip_path', { texture: 'ut_tile_bared_floor', wash: '#497d9755' }],
  ['gr_tile_pass_road', { texture: 'gr_tile_scree', wash: '#ffd69977' }],
  ['gr_tile_switchback_trail', { texture: 'gr_tile_scree', wash: '#eec39288' }],
  ['gr_tile_ridge_path', { texture: 'gr_tile_scree', wash: '#ddd7c475' }],
  ['ow_tile_stag_trail', { texture: 'ow_tile_bracken', wash: '#cc984d66' }],
  ['ow_tile_mountain_path', { texture: 'ow_tile_leaf_litter', wash: '#c7b39566' }],
  ['en_tile_pumice_path', { texture: 'en_tile_pumice_rock', wash: '#e6bdac66' }],
]);

const terrain = new Set([
  'pm_tile_limestone', 'lf_wheat', 'lf_hedgerow', 'lf_old_field',
  'lf_flax_field', 'lf_furrow', 'lf_elm', 'sq_tile_black_water',
  'sq_tile_reedbed', 'sq_tile_peat_bank', 'sq_tile_dredge_spoil', 'sq_tile_mudflat',
  'sq_tile_peat_cut', 'sq_tile_pond', 'bl_tile_moor_grass', 'bl_tile_heather',
  'bl_tile_hat_hedge', 'bl_tile_dead_calm', 'bl_tile_barn_floor', 'ow_tile_fern',
  'ow_tile_oak_canopy', 'ow_tile_treetops', 'ow_tile_bracken', 'gr_tile_granite',
  'gr_tile_scree', 'gr_tile_high_pasture', 'ep_tile_pass_cliff', 'ep_tile_hedgewall',
  'sm_tile_dune', 'sm_tile_salt_crust', 'sm_tile_cave_wall', 'sm_tile_mirage_water',
  'sm_tile_fused_glass', 'sm_tile_date_grove', 'wo_tile_glacier', 'wo_tile_snowdrift',
  'wo_tile_ice_cliff', 'wo_tile_lake_ice', 'wo_tile_blue_ice', 'wo_tile_frozen_oath',
  'wo_tile_ice_cave', 'en_tile_dusk_sea', 'en_tile_basalt', 'en_tile_obsidian',
  'en_tile_pumice_rock', 'en_tile_ash_slope', 'en_tile_black_sand', 'en_tile_lava',
  'en_tile_soda_crust', 'en_tile_soda_lake', 'ut_tile_wet_rock', 'ut_tile_trench_dark',
  'ut_tile_kelp_forest', 'ut_tile_bared_floor', 'ut_tile_wet_sand', 'ut_tile_tide_pool',
  'ut_tile_mussel_bed', 'ut_tile_crown_gold', 'dg_tile_hillside', 'dg_tile_rock',
  'dg_tile_root_mass', 'dg_tile_backfill', 'wf_tile_apple_trees', 'wf_tile_old_trees',
  'wf_tile_sour_ground', 'wf_tile_hedge', 'wf_tile_bog_orchard', 'wf_tile_pomace_pond',
  'sl_tile_long_drop', 'sl_tile_leads', 'pf_tile_breakers', 'pf_tile_sea',
  'pf_tile_shingle_bank', 'pf_tile_shingle', 'sk_tile_scalding_water', 'sk_tile_snowbank',
  'sk_tile_deep_mud', 'sk_tile_tiled_floor', 'sk_tile_cold_flags', 'ud_tile_parcel_heap',
  'ud_tile_postbags', 'fr_tile_harbour', 'fr_tile_crag', 'fr_tile_trodden_grass',
  'fr_tile_quarry_face', 'fr_tile_quarry_floor', 'lw_tile_ditch', 'lw_tile_hedgerow',
  'sq_tile_duckboard', 'sk_tile_duckboards',
  'lw_tile_hedgewall', 'lw_tile_fields', 'sl_tile_steep_slate', 'sk_tile_mountainside',
  'pm_tile_market_garden', 'ut_tile_firstfoot_cliffs', 'ut_tile_wreck_timber',
  'ud_tile_depot_wall', 'ud_tile_racks', 'ud_tile_pigeonholes', 'sk_tile_tiled_wall',
  'sk_tile_pipework', 'pf_tile_machinery', 'wf_tile_ladder_stack', 'ow_tile_tall_trunk',
  'ow_tile_great_trunk', 'fr_tile_back_walls', 'sq_tile_stacks', 'sm_tile_glass_cave',
  'ep_tile_pass_road', 'ep_tile_parade_ground', 'wo_tile_hollow', 'ud_tile_storage_aisle',
  'lw_tile_verge', 'ow_tile_leaf_litter',
]);

/** In pixels of a 256 px picture. */
const patches = new Map<string, PictureCrop>([
  ['lw_tile_fields', [22, 60, 118, 85]],
  ['ep_tile_pass_road', [56, 61, 128, 110]],
  ['ep_tile_parade_ground', [45, 39, 148, 152]],
  ['wo_tile_hollow', [75, 37, 123, 114]],
  ['ud_tile_storage_aisle', [85, 110, 98, 90]],
  ['sq_tile_duckboard', [128, 32, 58, 57]],
  ['sk_tile_duckboards', [106, 146, 93, 65]],
  ['en_tile_black_sand', [2, 93, 118, 94]],
  ['lw_tile_verge', [2, 158, 112, 72]],
  ['ow_tile_leaf_litter', [100, 70, 70, 105]],
  ['pm_tile_market_garden', [102, 84, 120, 154]],
  ['pm_tile_limestone', [96, 0, 158, 247]],
]);

const organic = new Set([
  'lw_tile_fields', 'lf_wheat', 'lf_hedgerow', 'sq_tile_reedbed',
  'ow_tile_fern', 'ow_tile_treetops', 'ow_tile_oak_canopy', 'ow_tile_bracken',
  'gr_tile_scree', 'sm_tile_dune', 'wo_tile_snowdrift', 'bl_tile_heather',
  'wf_tile_hedge', 'lw_tile_hedgerow', 'lw_tile_hedgewall', 'pf_tile_shingle',
]);

const shores = new Map<string, string[]>([
  ['en_tile_black_sand', ['en_tile_dusk_sea']],
  ['lf_towpath', ['water']], ['pm_tile_towpath', ['pm_tile_harbor_water']],
  ['pm_tile_quay', ['pm_tile_harbor_water']], ['pm_tile_drain_walk', ['pm_tile_sluice_water']],
  ['wo_tile_lake_shore', ['wo_tile_lake_ice']], ['sm_tile_quay', ['water']],
  ['sk_tile_pool_edge', ['sk_tile_scalding_water']], ['ut_tile_lip_path', ['ut_tile_trench_dark']],
]);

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

const waterTints = new Map([
  ['overworld', '#0aa8a747'], ['pm_pomperly', '#28596b66'],
  ['lf_long_furrow', '#527c52a8'], ['sq_squelch', '#243a30cc'],
  ['bl_blusters', '#4c5766a8'], ['ow_overdraft_wood', '#1a403b99'],
  ['ep_echo_pass', '#69578366'], ['sm_shimmer', '#2cc7a873'],
]);

const GRIT: SceneryScatter = {
  shape: 'dash', count: 110, box: [80, 70], width: [0.6, 2.6], height: [0.4, 1.4], colors: ['#413c392e', '#fff9e475'],
};
const STREAKS: [SceneryColor, SceneryColor] = ['#f9dfb636', '#daf6ff70'];
const stormLight = (tint: SceneryColor, streaks?: [SceneryColor, SceneryColor]): TileTypeLook['light'] =>
  ({ tint, shade: '#21354c38', ...(streaks ? { streaks } : {}) });
const lights = new Map([
  ['bl_tile_moor_grass', stormLight('#788595ce', STREAKS)], ['bl_tile_heather', stormLight('#847592ac', STREAKS)],
  ['bl_tile_hedge_bank', stormLight('#788595ce')], ['bl_tile_hat_hedge', stormLight('#788595ce')],
]);

function fieldLook(type: string): TileTypeLook {
  const surface = surfaces.get(type);
  const patch = patches.get(type);
  const light = lights.get(type);
  const shore = shores.get(type);
  const isBlackSand = type === 'en_tile_black_sand';
  return {
    as: 'field',
    ...(surface ? { ground: surface.texture, wash: surface.wash, specks: GRIT } : {}),
    ...(patch ? { crop: patch.map(side => side / 256) as PictureCrop } : {}),
    ...(organic.has(type) ? { mixed: true } : {}),
    ...(light ? { light } : {}),
    ...(shore ? { shore: { types: shore, ...(isBlackSand ? { color: '#785078', surf: true } : {}) } } : {}),
  };
}

const oldLooks = new Map<string, TileTypeLook>([
  ...[...surfaces.keys(), ...terrain].map((type): [string, TileTypeLook] => [type, fieldLook(type)]),
  ...[...features].map(([type, ground]): [string, TileTypeLook] => [type, { as: 'stamp', ground, varied: true }]),
  ['bl_tile_hedge_bank', { light: lights.get('bl_tile_hedge_bank') }],
  ['gr_tile_snow_peak', { varied: true }],
  ['ow_tile_root_bridge', { turn: 'along' }],
  ['ow_tile_rope_bridge', { turn: 'along' }],
  ['sq_tile_duckboard', { ...fieldLook('sq_tile_duckboard'), turn: 'across' }],
  ['sk_tile_duckboards', { ...fieldLook('sk_tile_duckboards'), turn: 'across' }],
  ['pm_tile_plinth', { as: 'stamp', ground: 'pm_tile_limestone', size: 64 }],
]);
const landmark: TileTypeLook = { as: 'stamp' };

export function legacyLookOf(type: string): TileTypeLook | undefined {
  return oldLooks.get(type) ?? (type.startsWith('bm_tile_') ? landmark : undefined);
}

/** What a landmark stands on when nothing beside it says so. */
export function legacyGroundOf(mapId: string | undefined): string | undefined {
  return localGround[mapId ?? ''];
}

export function legacyWaterTint({ type, mapId }: BakeRoom): SceneryColor | undefined {
  return type === 'water' ? waterTints.get(mapId ?? '') : undefined;
}

export function isLegacyQuay(a: BakeRoom, b: BakeRoom): boolean {
  return isLegacyCity(a.mapId) && [a, b].some(room => room.type === 'pm_tile_harbor_water');
}

export function isLegacyCity(mapId: string | undefined): boolean {
  return mapId === LEGACY_CITY;
}

/** Whether a map is drawn in part by what is in this file, so that content scenery changes even rooms it doesn't style. */
export function hasLegacyScenery(mapId: string | undefined): boolean {
  return isLegacyCity(mapId) || waterTints.has(mapId ?? '');
}

/** Rooms of the old city that stood on other ground than their type says. */
export function legacyCityArt(room: BakeRoom): Omit<HexArt, 'shore'> | undefined {
  if (!isLegacyCity(room.mapId)) return undefined;
  if (room.type === 'pm_tile_gilded_seat') return { ground: 'pm_tile_drain_walk', landmark: true };
  if (isRoof(room.type)) return { ground: 'pm_tile_limestone', landmark: true };
  if (wallType(room.type)) return { ground: 'pm_tile_drain_walk', landmark: hasArch(room), feature: true };
  if (room.type === 'pm_tile_manhole' || room.type === 'pm_tile_plinth' || room.type === 'pm_tile_market_garden') {
    return { ground: 'pm_tile_limestone', landmark: true };
  }
  return undefined;
}

/** Paints a room of the old city between its ground and its own picture. */
export function paintLegacyStreet(ctx: CanvasRenderingContext2D, room: BakeRoom, rand: () => number): void {
  if (wallType(room.type)) paintWall(ctx, room, rand);
  if (onAvenue(room)) paintAvenue(ctx);
}

export { DISTRICTS, POMPERLY_ATLAS, isRoof, paintBuilding, paintDistrict, replacesScene };
