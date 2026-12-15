import { landscape } from './landscape';

const earth = 'museum crane cart tunnel fossil roots gold scaffold apple pear old ladder press basket mill cellar';
const coast = 'chimney dormer window gargoyle vane laundry cat attic wheel carousel candy tent booth fortune engine mirror';
const industry = 'bath boiler pool spa towels pipes pine geyser shelf slots sack boxes press coach door mail';
const country = 'marquee stage canopy kiosk red blue gold band wagon hay stone sign inn barn axle tunnel';

export const dig = landscape({
  sheet: 'earth', sprites: earth, door: 'tunnel',
  base: ['gr_tile_scree', '#362524a8', '#c89966'],
  terrain: {
    hillside: ['lw_tile_fields', '#77532a82'], backfill: ['ow_tile_leaf_litter', '#6e421da3'],
    root_mass: ['ow_tile_leaf_litter', '#46241ab8'], flooded: ['water', '#19555f70'],
    deep_cut: ['gr_tile_scree', '#211a1ed9', '#a77d56'], gallery: ['gr_tile_scree', '#3b2c27bc', 'deck'],
    museum: ['gr_tile_scree', '#76544192', '#ead9b2'], trench: ['gr_tile_scree', '#54392684', 'deck'],
  },
  glow: { gold: '#ffc63ac8' },
  features: [
    ['cart', 2.66, 2.17, 67], ['crane', 4.34, 3, 90], ['scaffold', 1.47, 5.94, 67],
    ['museum', 6.74, 2.32, 118], ['fossil', 8.23, 3.1, 73], ['cart', 6.37, 6.49, 57],
    ['scaffold', 10.06, 2.75, 84], ['gold', 9.26, 6.64, 63], ['fossil', 11.59, 7.87, 83],
    ['crane', 14.7, 2.49, 89], ['gold', 15.67, 6.7, 65], ['roots', 17.6, 6.53, 112],
    ['roots', 20.22, 3.3, 86], ['fossil', 19.73, 7.48, 74], ['gold', 12.7, 4.9, 46],
  ],
});

export const windfall = landscape({
  sheet: 'earth', sprites: earth, door: 'cellar',
  base: ['lw_tile_fields', '#55642688', '#d5b95f'],
  terrain: {
    hedge: ['hedge', '#30391280'], old_trees: ['ow_tile_bracken', '#8a5f2377'],
    bog_orchard: ['water', '#506022b6'], pomace_pond: ['water', '#83491bad'],
    press_yard: ['lw_tile_verge', '#b4853d6d', '#e0b27c'], grass_alley: ['lw_tile_fields', '#61a14044', '#bfd471'],
    sour_ground: ['lw_tile_verge', '#814915ab', '#ba873b'],
  },
  features: [
    ['apple', 1.91, 1.47, 104], ['apple', 4.62, 0.72, 76], ['pear', 7.93, 1.59, 117],
    ['old', 11.74, 1.1, 105], ['old', 14.46, 2.14, 107], ['ladder', 5.03, 3.61, 92],
    ['apple', 3.21, 3.76, 73], ['apple', 8.36, 3.42, 104], ['pear', 9.36, 4.39, 68],
    ['basket', 1.06, 4.99, 53], ['mill', 6.23, 6.17, 76], ['press', 8.15, 6.18, 80],
    ['basket', 9.37, 7.89, 51], ['ladder', 3.82, 6.93, 87], ['pear', 1.67, 8.44, 79],
    ['apple', 4.34, 9.33, 103], ['apple', 6.26, 8.56, 85], ['pear', 9.67, 9.25, 86],
    ['old', 12.2, 6.48, 82], ['old', 14.27, 9.84, 82], ['ladder', 11.17, 9.75, 75],
  ],
});

export const slates = landscape({
  sheet: 'roof-fair', sprites: coast, door: 'attic',
  base: ['sl_tile_leads', '#37325485', '#b4acc0'],
  terrain: {
    long_drop: ['sl_tile_long_drop', '#0f1124de'], steep_slate: ['sl_tile_leads', '#24253bb7'],
    skylight: ['sl_tile_leads', '#1f355080'], stacks: ['sl_tile_leads', '#6833219d'],
    lilac_roofs: ['sl_tile_leads', '#7349979e'], gutter: ['sl_tile_leads', '#2350619c', '#70a9bb'],
    drying_green: ['lw_tile_fields', '#57632cb2', '#c9c589'],
  },
  features: [
    ['window', 3.38, 2.08, 62], ['chimney', 5.82, 1.54, 93], ['cat', 8.03, 1.72, 85],
    ['window', 10.05, 2.02, 58], ['gargoyle', 13.37, 2.19, 78], ['window', 15.02, 1.7, 52],
    ['vane', 1.23, 4.29, 92], ['window', 1.14, 6.04, 65], ['chimney', 6.62, 3.77, 80],
    ['window', 10.14, 4.99, 55], ['cat', 7.31, 5.67, 73], ['vane', 14.65, 4.55, 74],
    ['laundry', 4.84, 7.64, 92], ['chimney', 6.12, 9.74, 89], ['gargoyle', 2.14, 9.79, 74],
    ['dormer', 9.58, 8.96, 83], ['dormer', 11.54, 9.4, 96], ['window', 14.05, 9.96, 64],
  ],
});

export const fair = landscape({
  sheet: 'roof-fair', sprites: coast, door: 'mirror',
  base: ['pf_tile_shingle_bank', '#c0865e47', '#e5cfa1'],
  terrain: {
    sea: ['water', '#2f638a88'], breakers: ['water', '#87cad877'], boards: ['pf_tile_shingle_bank', '#98644177', 'deck'],
    machinery: ['gr_tile_scree', '#5838328d'], canvas: ['pf_tile_shingle_bank', '#b452487c'],
    sawdust: ['pf_tile_shingle_bank', '#f9bc4390', '#fecf79'],
  },
  features: [
    ['booth', 2.27, 5.83, 66], ['candy', 5.84, 3.36, 77], ['tent', 7.14, 3.53, 115],
    ['candy', 7.83, 6.67, 83], ['fortune', 9.33, 3.58, 85], ['booth', 10.04, 5.99, 57],
    ['wheel', 11.87, 3.81, 153], ['engine', 11.32, 6.71, 81], ['carousel', 13.74, 6.09, 112],
    ['booth', 15.12, 3.46, 66], ['tent', 17.11, 3.44, 109], ['fortune', 16.58, 7.07, 91],
    ['candy', 18.16, 6.68, 61],
  ],
});

export const soak = landscape({
  sheet: 'spa-post', sprites: industry, door: 'spa',
  base: ['gr_tile_scree', '#3c444d98', '#ecd8bb'],
  terrain: {
    tiled_wall: ['sk_tile_tiled_wall', '#88634f83'], tiled_floor: ['sk_tile_tiled_floor', '#dfcb9545'],
    deep_mud: ['sk_tile_deep_mud', '#64382179'], duckboards: ['sk_tile_deep_mud', '#76452596', 'deck'],
    pipework: ['gr_tile_scree', '#7a3d22b6'], steam_room: ['sk_tile_tiled_floor', '#c7906891', '#e2b47a'],
    scalding_water: ['water', '#19b5bc92'], pool_edge: ['water', '#52c9c673', '#ddc6a1'],
    snowbank: ['wo_tile_snowdrift', '#eaf9ff74'], cold_flags: ['sk_tile_cold_flags', '#cadbeb69', '#bddfea'],
  },
  glow: { pool: '#62fffaba', boiler: '#ffb45399' },
  features: [
    ['bath', 2.42, 5.07, 119], ['towels', 5.97, 6.67, 64], ['towels', 1.78, 8.62, 57],
    ['geyser', 8.01, 5.04, 85], ['geyser', 10.27, 8.7, 81], ['boiler', 12.72, 4.02, 116],
    ['pipes', 15.34, 5.23, 91], ['pipes', 13.21, 6.93, 76], ['boiler', 12.01, 9.79, 96],
    ['pool', 18.97, 2.11, 102], ['pool', 18.05, 6.09, 113], ['pine', 22.73, 1.67, 92],
    ['pine', 24.74, 4.26, 91], ['pine', 21.66, 6.21, 77],
  ],
});

export const depot = landscape({
  sheet: 'spa-post', sprites: industry, door: 'door',
  base: ['ow_tile_leaf_litter', '#572b19ad', '#daae75'],
  terrain: {
    depot_wall: ['gr_tile_scree', '#331e24d1'], front_doors: ['ow_tile_leaf_litter', '#77341aab'],
    loading_dock: ['ow_tile_leaf_litter', '#5430189a', 'deck'], postbags: ['ow_tile_leaf_litter', '#7148239a'],
  },
  accents: { staff_door: ['mail', 42] },
  features: [
    ['boxes', 1.92, 6.48, 73], ['press', 4.52, 6.34, 107], ['boxes', 5.77, 9.85, 85],
    ['sack', 2.27, 9.82, 72], ['shelf', 7.84, 6.26, 88], ['shelf', 11.22, 6.6, 87],
    ['boxes', 8.18, 8.08, 58], ['shelf', 9.86, 8.23, 74], ['slots', 11.32, 8.34, 67],
    ['shelf', 8.67, 10.12, 78], ['shelf', 11.14, 10.11, 81], ['door', 13.92, 6.72, 83],
    ['door', 16.88, 6.85, 83], ['coach', 15.08, 9.68, 126], ['mail', 17.06, 9.69, 72],
    ['sack', 18.73, 6.63, 74], ['sack', 21.09, 6.75, 91], ['boxes', 20.76, 9.79, 83],
    ['sack', 22.03, 8.61, 60], ['slots', 23.39, 6.52, 92], ['slots', 25.77, 6.5, 96],
    ['slots', 24.02, 10.11, 75], ['coach', 26.57, 9.84, 103],
  ],
});

export const fringe = landscape({
  sheet: 'festival-road', sprites: country, door: r => r.col === 13 ? 'gold' : r.row === 8 ? 'blue' : 'red',
  base: ['fr_tile_trodden_grass', '#64512f6c', '#dfbe87'],
  terrain: {
    harbour: ['water', '#422e7396'], deck: ['water', '#30255691', 'deck'],
    crag: ['gr_tile_scree', '#4a465f83'], back_walls: ['gr_tile_scree', '#723721ac'],
    quarry_face: ['gr_tile_scree', '#46395697'], quarry_floor: ['gr_tile_scree', '#4e414882', '#ab9ba0'],
    canvas: ['fr_tile_trodden_grass', '#9c57577e'],
  },
  features: [
    ['marquee', 2.14, 1.07, 111], ['kiosk', 4.29, 1.14, 69], ['canopy', 7.09, 0.74, 101],
    ['stage', 2.24, 3.16, 85], ['kiosk', 0.51, 5.95, 63], ['band', 5.56, 3.51, 72],
    ['marquee', 6.63, 5.06, 107], ['canopy', 8.68, 6.11, 93], ['stage', 5.99, 8.8, 79],
    ['band', 11.33, 7.28, 62], ['kiosk', 11.51, 2.19, 56],
  ],
});

export const longWay = landscape({
  sheet: 'festival-road', sprites: country, door: 'tunnel',
  base: ['lw_tile_fields', '#b3954555', '#dbb37d'],
  terrain: {
    ditch: ['water', '#536637a1'], hedgerow: ['hedge', '#4a551742'], hedgewall: ['hedge', '#304c2179'],
    outbuildings: ['lw_tile_verge', '#94663b96'], depot_wall: ['gr_tile_scree', '#6d504884'],
    detour: ['lw_tile_verge', '#73562b70', '#bc8955'], inn_yard: ['lw_tile_verge', '#813c2354', '#dfa572'],
  },
  accents: { milestone: ['stone', 35] },
  features: [
    ['barn', 3.9, 1.26, 96], ['inn', 5.88, 1.3, 97], ['hay', 7.39, 3.15, 75],
    ['sign', 2.49, 5.34, 52], ['axle', 5.77, 5.22, 51], ['hay', 9.04, 3.67, 90],
    ['sign', 10.73, 5.85, 59], ['wagon', 14.01, 6.33, 82], ['axle', 15.49, 8.26, 52],
    ['sign', 16.39, 9.89, 54], ['wagon', 18.57, 7.59, 80], ['hay', 20.83, 9.63, 89],
    ['barn', 24.91, 5.63, 92], ['wagon', 26.04, 7.13, 89],
  ],
});
