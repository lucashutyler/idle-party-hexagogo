import { HEX_SIZE } from '@idle-party-rpg/shared';

// These labels describe rooms, not the edges a player can move through.
// Keep the family resemblance to nearby terrain but lighten the open ground.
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

export function groundTexture(type: string): string {
  return surfaces.get(type)?.texture ?? type;
}

// Only textures without a focal object can cross cell boundaries.
const terrain = new Set([
  'hedge', 'water', 'beach', 'plains',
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

export function continuousSurface(type: string): boolean {
  return surfaces.has(type) || terrain.has(type);
}

// Square source art sometimes includes waves, props or scenery. Sample just
// the material here. Shore detail is painted from actual neighbors later.
const patches = new Map<string, [number, number, number, number]>([
  ['lw_tile_fields', [22, 60, 118, 85]],
  ['ep_tile_pass_road', [56, 61, 128, 110]],
  ['ep_tile_parade_ground', [45, 39, 148, 152]],
  ['wo_tile_hollow', [75, 37, 123, 114]],
  ['ud_tile_storage_aisle', [85, 110, 98, 90]],
  ['sq_tile_duckboard', [128, 32, 58, 57]],
  ['sk_tile_duckboards', [106, 146, 93, 65]],
  ['beach', [74, 128, 94, 67]],
  ['en_tile_black_sand', [2, 93, 118, 94]],
  ['hedge', [5, 63, 236, 108]],
  ['lw_tile_verge', [2, 158, 112, 72]],
  ['ow_tile_leaf_litter', [100, 70, 70, 105]],
  ['pm_tile_market_garden', [102, 84, 120, 154]],
  ['pm_tile_limestone', [96, 0, 158, 247]],
]);

const organic = new Set([
  'water', 'hedge', 'beach', 'plains', 'lw_tile_fields', 'lf_wheat', 'lf_hedgerow', 'sq_tile_reedbed',
  'ow_tile_fern', 'ow_tile_treetops', 'ow_tile_oak_canopy', 'ow_tile_bracken',
  'gr_tile_scree', 'sm_tile_dune', 'wo_tile_snowdrift', 'bl_tile_heather',
  'wf_tile_hedge', 'lw_tile_hedgerow', 'lw_tile_hedgewall', 'pf_tile_shingle',
]);

type Crop = [x: number, y: number, width: number, height: number];

const fields = new WeakMap<HTMLImageElement, Map<string, HTMLCanvasElement>>();

// Wrap the last strip onto the first with a soft fade on each axis.
// This keeps wind, waves and shadows facing the same way across repeats.
function seamless(img: HTMLImageElement, crop: Crop | undefined): CanvasImageSource {
  const key = String(crop);
  const crops = fields.get(img) ?? new Map<string, HTMLCanvasElement>();
  fields.set(img, crops);
  const cached = crops.get(key);
  if (cached) return cached;
  const tile = document.createElement('canvas');
  const strip = document.createElement('canvas');
  const size = 256, overlap = 48, period = size - overlap;
  tile.width = tile.height = strip.width = strip.height = size;
  const base = tile.getContext('2d'), edge = strip.getContext('2d');
  if (!base || !edge) return img;
  if (crop) base.drawImage(img, ...crop, 0, 0, size, size);
  else base.drawImage(img, 0, 0, size, size);
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    edge.globalCompositeOperation = 'source-over';
    edge.clearRect(0, 0, size, size);
    edge.drawImage(tile, -dx * period, -dy * period);
    const fade = edge.createLinearGradient(0, 0, dx * overlap, dy * overlap);
    fade.addColorStop(0, '#fff');
    fade.addColorStop(1, 'transparent');
    edge.globalCompositeOperation = 'destination-in';
    edge.fillStyle = fade;
    edge.fillRect(0, 0, size, size);
    base.drawImage(strip, 0, 0);
  }
  strip.width = strip.height = period;
  edge.drawImage(tile, 0, 0);
  crops.set(key, strip);
  return strip;
}

function layTiles(ctx: CanvasRenderingContext2D, field: CanvasImageSource, side: number, u: number, v: number): void {
  const radius = HEX_SIZE + 1;
  for (let i = Math.floor((u - radius) / side); i * side <= u + radius; i++) {
    for (let j = Math.floor((v - radius) / side); j * side <= v + radius; j++) {
      ctx.drawImage(field, i * side - u - .25, j * side - v - .25, side + .5, side + .5);
    }
  }
}

/** Any picture laid without seams. `crop` is in shares of the picture. */
export function paintPicture(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number,
  crop?: Crop, wash?: string): void {
  const { naturalWidth: w, naturalHeight: h } = img;
  const field = seamless(img, crop && [crop[0] * w, crop[1] * h, crop[2] * w, crop[3] * h]);
  layTiles(ctx, field, HEX_SIZE * (crop ? 2 : 3.5), x, y);
  if (!wash) return;
  const radius = HEX_SIZE + 1;
  ctx.fillStyle = wash;
  ctx.fillRect(-radius, -radius, 2 * radius, 2 * radius);
}

export function paintField(ctx: CanvasRenderingContext2D, img: HTMLImageElement, type: string,
  x: number, y: number, rand: () => number): void {
  const ground = groundTexture(type);
  const radius = HEX_SIZE + 1;
  const field = seamless(img, patches.get(ground));
  const side = HEX_SIZE * (patches.has(ground) ? 2 : 3.5);
  layTiles(ctx, field, side, x, y);
  // Mix a second world-aligned scale into repetitive natural textures.
  // Stagger the axes so the highlights don't repeat on a square grid.
  if (organic.has(ground)) {
    const angle = .52;
    const c = Math.cos(angle), s = Math.sin(angle);
    ctx.save();
    ctx.rotate(angle);
    ctx.globalAlpha = .41;
    layTiles(ctx, field, side * .73, x * c + y * s, y * c - x * s);
    ctx.restore();
  }
  if (ground === 'beach') {
    for (let i = 0; i < 45; i++) {
      ctx.fillStyle = i % 2 ? '#fdf4dcaa' : '#93592755';
      ctx.fillRect(rand() * 80 - 40, rand() * 70 - 35, .5 + rand(), .6);
    }
    // A sparse shell or seaweed detail from the original beach art.
    if (rand() < .28) {
      const shell = rand() < .55;
      ctx.save();
      ctx.translate(rand() * 32 - 16, rand() * 28 - 14);
      ctx.rotate(rand() * 6);
      ctx.beginPath();
      ctx.arc(0, 0, 5, 0, 2 * Math.PI);
      ctx.clip();
      if (shell) ctx.drawImage(img, 191, 178, 40, 40, -5, -5, 10, 10);
      else ctx.drawImage(img, 29, 76, 56, 56, -5, -5, 10, 10);
      ctx.restore();
    }
  }
  if (exposedMoor(ground)) moorLight(ctx, ground, rand);
  const surface = surfaces.get(type);
  if (!surface) return;
  ctx.fillStyle = surface.wash;
  ctx.fillRect(-radius, -radius, 2 * radius, 2 * radius);
  for (let i = 0; i < 110; i++) {
    ctx.fillStyle = i % 2 ? '#fff9e475' : '#413c392e';
    ctx.fillRect(rand() * 80 - 40, rand() * 70 - 35, .6 + rand() * 2, .4 + rand());
  }
}

export function exposedMoor(type: string): boolean {
  return type === 'bl_tile_moor_grass' || type === 'bl_tile_heather' || type === 'bl_tile_hedge_bank'
    || type === 'bl_tile_standing_stone' || type === 'bl_tile_hat_hedge';
}

/** Keep the painted detail under cool storm light. Grass and streaks share a prevailing wind. */
export function moorLight(ctx: CanvasRenderingContext2D, type: string, rand: () => number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'color';
  ctx.fillStyle = type === 'bl_tile_heather' ? '#847592ac' : '#788595ce';
  ctx.fillRect(-40, -40, 80, 80);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#21354c38';
  ctx.fillRect(-40, -40, 80, 80);
  if (type === 'bl_tile_moor_grass' || type === 'bl_tile_heather') {
    for (let i = 0; i < 14; i++) {
      const x = rand() * 60 - 34, y = rand() * 56 - 28, len = 8 + rand() * 25;
      ctx.fillStyle = i % 3 ? '#f9dfb636' : '#daf6ff70';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + len * .55, y - 1, x + len, y - len * .28);
      ctx.quadraticCurveTo(x + len * .55, y - 2.6, x, y);
      ctx.fill();
    }
  }
  ctx.restore();
}
