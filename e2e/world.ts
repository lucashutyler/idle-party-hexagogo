import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { offsetToCube } from '../shared/src/hex/HexUtils';
import { DEFAULT_MAP_ID } from '../shared/src/hex/MapSchema';
import { guildBankDay } from '../shared/src/systems/GuildBankTypes';
import { guildWeekStart } from '../shared/src/systems/GuildScoreTypes';
import type { ArenaDefinition } from '../shared/src/systems/ArenaTypes';
import type { SeasonLadder } from '../shared/src/systems/SeasonTypes';
import { GAME_PORT } from './ports';

/** Made-up rooms, people and items for the test server only. */
export const ADMIN_EMAIL = 'admin@e2e.test';
export const PROJECTS = ['phone', 'phone-320', 'desktop'] as const;
const HERO_ROLES = ['screens', 'windows', 'sheet', 'cursor', 'view', 'shop', 'quests', 'craft', 'items', 'people', 'mate', 'trade', 'trader', 'guild', 'chat', 'settings', 'live', 'zoom', 'walker', 'alone', 'scene', 'gather', 'smith', 'runes', 'warden', 'veteran', 'reader', 'colours', 'elements', 'themes', 'author', 'mentor', 'novice', 'seeker', 'ally', 'stranger', 'crowded', 'visitor', 'busy', 'patron', 'pupil', 'seller', 'dandy', 'beau', 'admirer', 'envoy', 'clerk', 'herald', 'vendor', 'shopper', 'slayer', 'beaten', 'duelist', 'glower', 'onlooker', 'climber', 'laureate', 'scribe', 'patient', 'waver', 'watcher', 'poser', 'hasty', 'gambler', 'champion', 'squire', 'gladiator', 'myrmidon', 'lamplighter', 'delver', 'caver', 'torch', 'curator', 'diarist', 'penpal', 'hermit', 'lodger', 'drifter', 'tapster', 'wayfarer', 'courier', 'castellan', 'steward', 'vagrant', 'homebody', 'houseguest', 'joiner', 'footman'] as const;
export type HeroRole = typeof HERO_ROLES[number];
/** Their tests leave a mark that can't be made twice, so a retry gets a hero of its own. */
const ONE_USE_ROLES: readonly HeroRole[] = ['guild', 'quests', 'walker', 'scene', 'gather', 'runes', 'warden', 'reader', 'author', 'mentor', 'novice', 'seeker', 'ally', 'stranger', 'patron', 'pupil', 'seller', 'dandy', 'envoy', 'clerk', 'herald', 'vendor', 'shopper', 'slayer', 'beaten', 'laureate', 'scribe', 'patient', 'gambler', 'champion', 'squire', 'gladiator', 'myrmidon', 'lamplighter', 'delver', 'caver', 'torch', 'diarist', 'penpal', 'lodger', 'drifter', 'tapster', 'wayfarer', 'courier', 'castellan', 'steward', 'homebody', 'houseguest', 'joiner', 'footman'];

/** What the diarist did last week. The summary goes out as soon as the server starts. */
export const LAST_WEEK = { weekStart: guildWeekStart(guildWeekStart(Date.now()) - 1), monsters: 12_340, xp: 88_210, items: 312 };

/** One item of each rarity, the first five from the seed content. */
export const RARITY_SAMPLES = {
  janky: 'rusty_dagger', common: 'leather_vest', uncommon: 'iron_battleaxe', rare: 'magma_boots', heirloom: 'ancestral_blade', epic: 'e2e_epic', legendary: 'e2e_legendary',
};

/** As far from the standard look as a theme goes: a panel nearly as light as is allowed, and every choice changed. */
export const TEST_THEME = {
  id: 'e2e_ember', name: 'Test Ember', description: 'Warm and square.', credit: 'someone', corners: 'square', buttons: 'flat', chatSide: 'left',
  colors: { background: '#1a0508', panel: '#5a1414', text: '#ffffff', mutedText: '#f4dcd6', accent: '#ffd27a', action: '#e8862e' },
};

/** Scenery colors: of two rooms every hero has found, and of one nobody has. */
export const FOUND_COLOR = '#7a4fb0';
export const UNFOUND_COLOR = '#b04f7a';
export const UNFOUND_ROOM = { col: 4, row: 1 };

/** A fight against elements, found by the hero who starts there and by the vendor. */
const ELEMENT_ROOM = { col: 4, row: 3 };
export const ELEMENT_RING = 'e2e_ember_ring';
export const ELEMENT_WOLF = 'e2e_frost_wolf';

/** Worn by the mate alone: nobody else has the gem set in it. */
export const ENHANCED_VEST = 'leather_vest~u1~se2e_ruby';

/** What the vendor puts on the Market. */
export const MARKET_VEST = 'leather_vest~u2';

/** Where the visitor stands, beside the crowded room. These rooms are away from every other hero, who would find them by fighting nearby, and on the seed map, or a hero saved there starts in town. */
const OLD_ROAD = { col: 7, row: 2 };

/** A room with everything a room can have. */
const CROWDED_ROOM = { col: 8, row: 2 };
export const CROWDED_NAME = 'Old Dwarven Smelting Hall Crossroads';

/** A room with five buttons, as many as an ordinary busy room has. */
const BUSY_ROOM = { col: 10, row: 2 };
export const BUSY_NAME = 'Market Cross';

/** The only room with a shop that sells dyes and companions. */
const LOOKS_ROOM = { col: 6, row: 3 };
export const LOOKS_SHOP = 'The Painted Peddler';
/** The last stake is more than the hero can win in fights while the whole suite runs. */
export const DICE_TABLE = { stakes: [5, 50, 250, 100_000], dailyStakeLimit: 100_055, evenPays: 2, sevenPays: 5 };
export const COSMETICS = {
  dusk: { id: 'e2e_dusk', kind: 'dye', name: 'Harbor Dusk', description: 'Red going to gold.', colors: ['#7a1020', '#e0b040'] },
  hedgehog: { id: 'e2e_hedgehog', kind: 'companion', name: 'Hedgehog of the Old Road', description: 'It naps through every fight.', emoji: '🦔' },
  title: { id: 'e2e_title', kind: 'title', name: 'the Long Way Round the Harbor' },
  badge: { id: 'e2e_badge', kind: 'badge', name: 'First Ones Here', emoji: '🏅' },
  moss: { id: 'e2e_moss', kind: 'dye', name: 'Moss', colors: ['#3a5f2f'] },
  secret: { id: 'e2e_secret', kind: 'badge', name: 'Nobody Knows This One', emoji: '🗝️' },
} as const;

/** Known only to the lamplighter, far from everyone else and on the seed map. Fights there move a standing by one a win. */
const FACTION_ROOM = { col: 27, row: 9 };
export const FACTION_ROOM_NAME = 'Lamp Steps';
export const LAMP_SHOP = 'The Wick and Tallow';
export const FACTIONS = {
  lamps: {
    id: 'e2e_lamps', name: 'Keepers of the Long Lamps by the Harbor', description: 'They light the way in, whatever the weather.', icon: '🏮', min: -1_000, max: 30_000, killFloor: -200, killCap: 10_000,
    tiers: [{ name: 'Hunted', at: -1_000 }, { name: 'Stranger', at: 0 }, { name: 'Friend of the Lamps', at: 5_000 }, { name: 'Honored', at: 15_000, cosmeticId: 'e2e_title' }],
  },
  wreckers: {
    id: 'e2e_wreckers', name: 'The Wreckers', description: 'They would rather it stayed dark.', min: -3_000, max: 1_000, killFloor: -300, killCap: 300,
    tiers: [{ name: 'Marked', at: -3_000 }, { name: 'Nobody', at: 0 }, { name: 'Shipmate', at: 500 }],
  },
};
/** What the lamplighter starts with, far enough below the next rank that hours of fights don't reach it. The favour's reward does. */
const FACTION_STANDINGS = { [FACTIONS.lamps.id]: 2_100, [FACTIONS.wreckers.id]: -120 };
export const FAVOUR = { id: 'e2e_favour', name: 'Wicks for the Winter', reward: 3_000 };

/** Rooms of the timed bosses, too far apart for a win to uncover the next one, and found by nobody but the heroes who fight there: a player only hears of a boss whose room they know. */
export const BOSSES = {
  weak: { id: 'e2e_boss_weak', name: 'Tide Warden of the Forgotten Harbor', icon: '🌊', room: { col: 13, row: 1 }, roomName: 'Gull Point' },
  deadly: { id: 'e2e_boss_deadly', name: 'The Drowned Bell', room: { col: 16, row: 0 }, roomName: 'Bell Landing' },
  endless: { id: 'e2e_boss_endless', name: 'Old Stone Tortoise', room: { col: 18, row: 0 }, roomName: 'Tortoise Rest' },
  coming: { id: 'e2e_boss_coming', name: 'Moth of the Long Lamps', icon: '🦋', room: { col: 28, row: 0 }, roomName: 'Lamp Row' },
} as const;

/** Worn by the glower alone. The second tier has no look, so the first one's stays. */
export const LOOK_SET = {
  id: 'e2e_rime', name: 'Test Rimeguard', itemIds: ['e2e_rime_helm', 'e2e_rime_mail'],
  breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 5 }, look: { effect: 'frost', color: '#8fd8ff', color2: '#ffffff', name: 'Breath of the Long Winter' } }, { piecesRequired: 2, bonuses: { flatHp: 15 } }],
};

/** The curator's: a shop and a set that get a picture, and a set that never does. */
export const GALLERY = {
  room: { col: 5, row: 3 }, ring: { id: 'e2e_gallery_ring', name: 'Test Gallery Ring' }, hat: { id: 'e2e_gallery_hat', name: 'Test Gallery Hat' },
  shop: { id: 'e2e_gallery', name: 'Curiosities of the Forgotten Harbor' },
  drawn: { id: 'e2e_gallery_drawn', name: 'Vestments of the Forgotten Harbormaster of Hatchetmill' },
  plain: { id: 'e2e_gallery_plain', name: 'Test Undrawn' },
};

/** A boss nobody beats, which bites whoever stands in front of it. The scribe carries the scrolls and fights it with the patient. */
const SCROLL_ROOM = { col: 11, row: 1 };
/** Enough health to outlast its bites for as long as a test takes. */
const SCROLL_ROBE = 'e2e_scribe_robe';
export const SCROLLS = {
  haste: { id: 'e2e_haste', name: 'Scroll of the Second Wind of the Harbor', combatScroll: { kind: 'reset_skill' } },
  clean: { id: 'e2e_clean', name: 'Clean Water Verse', combatScroll: { kind: 'remove_dot' } },
} as const;
/** A seed skill changed for those two, the only Bards: a new one would not be in their saved slots yet when the server starts. */
export const LONG_SKILL = { id: 'bard_dissonance', name: 'Blow of the Long Patience' };

/** Two dungeons that change every run, far from everyone else's rooms: one nobody gets to the end of, and one of three easy floors. */
export const ROGUELIKES = {
  long: { id: 'e2e_stair', name: 'The Ever-Shifting Stair Below the Old Harbor', room: { col: 20, row: -1 }, easyFloors: 3 },
  short: { id: 'e2e_cellars', name: 'The Wandering Cellars', room: { col: 24, row: -2 } },
} as const;
export const BOONS = [
  { id: 'fury', name: 'Fury of the Long-Forgotten Harbormaster', icon: '⚔️', description: 'He never did like visitors.', weight: 1, maxPicks: 3, target: { kind: 'party' }, bonuses: { damagePercent: 10 } },
  { id: 'bark', name: 'Oak Bark', icon: '🌳', weight: 1, maxPicks: 3, target: { kind: 'party' }, bonuses: { percentHp: 10, damageReductionMin: 1, damageReductionMax: 3 } },
  { id: 'oath', name: 'Shield Oath', icon: '🛡️', weight: 1, maxPicks: 3, target: { kind: 'class', className: 'Knight' }, bonuses: { flatHp: 25 } },
];

/** Pays no XP, and its only exit leads to a room nobody has found. */
const NO_XP_ROOM = { col: 9, row: 2 };
export const NO_XP_NAME = 'Old Mill';

/** Behind one of the crowded room's doors, and found by nobody. */
export const UNFOUND_CELLAR_NAME = 'Secret Cellar';
const UNFOUND_CELLAR = { col: 1, row: 3 };

/** The heroes' level is enough to mentor. */
const HERO_LEVEL = 12;
export const NOVICE_LEVEL = 4;
/** Only the hermit plays an Archer alone. */
export const SOLO_HELP = { archerPercent: 10 };
export const MENTORING = { mentorMinLevel: HERO_LEVEL, newcomerMaxLevel: 5, xpPercent: 10 };

/** Kills pay nothing, so what a guild has earned stays put while its heroes fight. */
export const GUILD_LEVELS = {
  killXp: {}, clearXp: 50, memberDailyCap: 2_000, levels: [{ xp: 1_000 }, { xp: 3_000, points: 2 }, { xp: 12_500 }],
  perks: [
    { id: 'shelves', name: 'Sturdier Shelves', description: 'The old shelves were about to give way.', icon: '📦', level: 2, cost: 2, effect: { kind: 'bank_slots', amount: 20 } },
    { id: 'calendar', name: 'The Quartermaster\'s Long Reckoning', description: 'Plan further ahead, with everyone\'s name on the wall and a nail for every evening of the season.', level: 2, cost: 1, effect: { kind: 'event_slots', amount: 5 } },
    { id: 'cellar', name: 'Deep Cellar', description: 'Dug under the shelves.', icon: '🕳️', level: 3, cost: 2, requires: ['shelves'], effect: { kind: 'bank_slots', amount: 100 } },
    { id: 'vault', name: 'Iron Vault', description: 'Nobody remembers who has the key.', icon: '🗝️', level: 4, cost: 1, requires: ['cellar'], effect: { kind: 'bank_slots', amount: 50 } },
    { id: 'e2e_moonlit', name: 'Moonlight on the Harbormasters\' Table', description: 'Silver light, and nobody knows from where.', icon: '🌙', level: 2, cost: 1, effect: { kind: 'hall_style' } },
    { id: 'e2e_embers', name: 'Embers', description: 'A fire that never quite goes out.', level: 2, cost: 1, effect: { kind: 'hall_style' } },
  ],
};
/** Level 3, with 3 points. */
const GUILD_XP = 4_250;
export const GUILD_XP_TODAY = 1_120;
/** Worth enough that each rate pays a different amount for it. */
export const CROWN = { id: 'e2e_crown', name: 'Crown of the Forgotten Harbormaster', value: 90 };
export const BAG_SALE_PERCENT = 25;
export const BUYBACK_PERCENT = 50;

const START = { col: 2, row: 2 };
const STORY_ROOM = { col: 1, row: 1 };
const HARVEST_ROOM = { col: 3, row: 2 };

/** Where the emote heroes are, and nobody else. On the seed map, like the rooms above. */
const EMOTE_ROOM = { col: 6, row: 2 };
export const EMOTE_ROOM_NAME = 'The Waving Field';
const ROOM_EMOTE_NAMES = ['Wave', 'Cheer', 'Bow', 'Shake your head', 'Hop', 'Spin', 'Pump a fist', 'Shrug and carry on', 'Applaud everyone', 'Yawn'];
const ROOM_EMOTE_MOTIONS = ['wave', 'cheer', 'bow', 'shake', 'hop', 'spin', 'pump', 'shake', 'cheer', 'bow'];
const ROOM_EMOTE_ICONS = ['👋', '🎉', '🙇', '🙅', '🐇', '🌀', '✊', '🤷', '👏', '🥱'];
export const ROOM_EMOTES = ROOM_EMOTE_NAMES.map((name, i) => ({ id: `e2e_emote_${i}`, name, icon: ROOM_EMOTE_ICONS[i], motion: ROOM_EMOTE_MOTIONS[i], uses: ['emote'], line: `does this: ${name.toLowerCase()}.`, order: i }));
export const POSES = {
  own: { id: 'e2e_flex', name: 'Flex', icon: '💪', motion: 'flex', uses: ['victory'], defaultFor: ['Knight'], classArt: ['Knight'], order: 1 },
  bow: { id: 'e2e_curtsey', name: 'Curtsey to the crowd', icon: '🙇', motion: 'bow', uses: ['victory'], order: 2 },
  spin: { id: 'e2e_twirl', name: 'Twirl', icon: '🌀', motion: 'spin', uses: ['victory'], order: 3 },
  jump: { id: 'e2e_jump', name: 'Jump for joy', icon: '🐇', motion: 'hop', uses: ['victory'], order: 4 },
};
/** An inn that is no town, away from every other hero. */
const INN_ROOM = { col: 30, row: 4 };
export const INN = { roomName: 'Harbour Square', name: 'The Lantern at the Drowned Harbour Steps' };
/** A guild hall and the room before it, away from every other hero. */
const HALL_ROOM = { col: 30, row: 7 };
const HALL_GATE = { col: 31, row: 7 };
export const HALL = { roomName: 'Hall of the Forgotten Harbormasters', gateName: 'Hall Steps' };
/** A room with a home to move into, away from every other hero. */
const HOME_ROOM = { col: 33, row: 2 };
export const HOMES = {
  roomName: 'Netmenders Row',
  plan: { id: 'e2e_boathouse', name: 'The Old Boathouse Behind the Ropewalk', description: 'One long room that still smells of tar.', kind: 'player', cols: 8, rows: 6, price: 120, blocked: [{ col: 0, row: 0 }] },
  table: { id: 'e2e_table', name: 'Driftwood Table', furnishing: { width: 2, height: 1 }, iconEmoji: '🪵' },
  stool: { id: 'e2e_stool', name: 'Rope Stool', furnishing: { width: 1, height: 1 }, iconEmoji: '🪑' },
};
/** Two floors for the guild hall. */
export const HALL_FLOORS = {
  boards: { id: 'e2e_boards', name: 'Worn Boards of the Old Harbour Office', description: 'They creak, but they hold.', kind: 'guild', cols: 8, rows: 6, price: 400, requiredLevel: 2, blocked: [{ col: 0, row: 0 }, { col: 1, row: 0 }] },
  marble: { id: 'e2e_marble', name: 'Marble', description: 'Cold and very loud.', kind: 'guild', cols: 5, rows: 4, price: 90_000 },
};
const SMITHY = { col: 1, row: 2 };
const EXPLORED = [START, { col: 1, row: 2 }, { col: 3, row: 2 }, { col: 2, row: 1 }, { col: 1, row: 1 }, { col: 3, row: 1 }];

const HERO_ROOMS: Partial<Record<HeroRole, { col: number; row: number }>> = { curator: GALLERY.room, scene: STORY_ROOM, gather: HARVEST_ROOM, smith: SMITHY, elements: ELEMENT_ROOM, crowded: CROWDED_ROOM, visitor: OLD_ROAD, busy: BUSY_ROOM, dandy: LOOKS_ROOM, beau: LOOKS_ROOM, admirer: LOOKS_ROOM, slayer: BOSSES.weak.room, beaten: BOSSES.deadly.room, duelist: BOSSES.endless.room, glower: LOOKS_ROOM, onlooker: LOOKS_ROOM, scribe: SCROLL_ROOM, patient: SCROLL_ROOM, waver: EMOTE_ROOM, watcher: EMOTE_ROOM, poser: EMOTE_ROOM, hasty: EMOTE_ROOM, gambler: LOOKS_ROOM, lamplighter: FACTION_ROOM, delver: ROGUELIKES.long.room, caver: ROGUELIKES.short.room, torch: ROGUELIKES.short.room, lodger: INN_ROOM, drifter: INN_ROOM, tapster: INN_ROOM, wayfarer: INN_ROOM, castellan: HALL_GATE, vagrant: HALL_GATE, steward: HALL_ROOM, homebody: HOME_ROOM, houseguest: HOME_ROOM, joiner: HALL_ROOM, footman: HALL_ROOM };
const EXTRA_ROOMS: Partial<Record<HeroRole, { col: number; row: number }[]>> = { curator: [GALLERY.room], elements: [ELEMENT_ROOM], vendor: [ELEMENT_ROOM], crowded: [CROWDED_ROOM], visitor: [OLD_ROAD, CROWDED_ROOM, NO_XP_ROOM], busy: [BUSY_ROOM], dandy: [LOOKS_ROOM], beau: [LOOKS_ROOM], admirer: [LOOKS_ROOM], slayer: [BOSSES.weak.room], beaten: [BOSSES.deadly.room], duelist: [BOSSES.endless.room, BOSSES.coming.room], glower: [LOOKS_ROOM], onlooker: [LOOKS_ROOM], scribe: [SCROLL_ROOM], patient: [SCROLL_ROOM], waver: [EMOTE_ROOM], watcher: [EMOTE_ROOM], poser: [EMOTE_ROOM], hasty: [EMOTE_ROOM], gambler: [LOOKS_ROOM], lamplighter: [FACTION_ROOM], delver: [ROGUELIKES.long.room], caver: [ROGUELIKES.short.room], torch: [ROGUELIKES.short.room], lodger: [INN_ROOM], drifter: [INN_ROOM], tapster: [INN_ROOM], wayfarer: [INN_ROOM], castellan: [HALL_GATE, HALL_ROOM], vagrant: [HALL_GATE, HALL_ROOM], steward: [HALL_GATE, HALL_ROOM], homebody: [HOME_ROOM], houseguest: [HOME_ROOM], joiner: [HALL_GATE, HALL_ROOM], footman: [HALL_GATE, HALL_ROOM] };

/** Three dungeons for three players, one for each project, so that nobody is matched with another project's heroes. Only the finder's heroes have found them. */
export const FINDER_DUNGEONS = [
  { id: 'e2e_vault_1', name: 'The Vault of the Forgotten Harbormaster', room: { col: 4, row: 2 } },
  { id: 'e2e_vault_2', name: 'The Drowned Archive', room: { col: 5, row: 2 } },
  { id: 'e2e_vault_3', name: 'The Salt Mine', room: { col: 5, row: 1 } },
];
const FINDER_ROLES: readonly HeroRole[] = ['seeker', 'ally', 'stranger'];

export function finderDungeon(project: string): typeof FINDER_DUNGEONS[number] {
  return FINDER_DUNGEONS[PROJECTS.findIndex(name => name === project)];
}

function roomOf(role: HeroRole, project: string): { col: number; row: number } {
  if (role === 'ally' || role === 'stranger') return finderDungeon(project).room;
  return HERO_ROOMS[role] ?? START;
}

function foundRooms(role: HeroRole): { col: number; row: number }[] {
  if (FINDER_ROLES.includes(role)) return [...EXPLORED, ...FINDER_DUNGEONS.map(({ room }) => room)];
  return [...EXPLORED, ...(EXTRA_ROOMS[role] ?? [])];
}

export function heroName(role: HeroRole, project: string, retry = 0): string {
  const again = retry > 0 && ONE_USE_ROLES.includes(role) ? '_again' : '';
  return `${role}_${PROJECTS.findIndex(name => name === project)}${again}`;
}

export function heroEmail(name: string): string {
  return `${name}@e2e.test`;
}

function cubeKey(room: { col: number; row: number }): string {
  const { q, r, s } = offsetToCube(room);
  return `${q},${r},${s}`;
}

/** Players and an admin the server finds on its first start. */
export function writePlayers(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true });
  const createdAt = new Date().toISOString();
  const account = (email: string, username: string, extra = {}) => ({ email, username, verified: true, createdAt, lastActiveAt: null, ...extra });
  const accounts: Record<string, unknown> = { [ADMIN_EMAIL]: account(ADMIN_EMAIL, 'e2e_admin', { role: 'superadmin' }) };
  for (const project of PROJECTS) {
    for (const [role, retry] of HERO_ROLES.flatMap(role => (ONE_USE_ROLES.includes(role) ? [[role, 0], [role, 1]] : [[role, 0]]) as [HeroRole, number][])) {
      const username = heroName(role, project, retry);
      accounts[heroEmail(username)] = account(heroEmail(username), username, role === 'author' ? { themeAuthor: true } : ARENA_ROLES.includes(role) ? { lastActiveAt: createdAt } : {});
      const pair = role === 'people' || role === 'mate' ? 'party' : role === 'mentor' || role === 'novice' ? `mentoring_${retry}` : role === 'scribe' || role === 'patient' ? `scrolls_${retry}` : role === 'waver' || role === 'watcher' ? 'waving' : role === 'champion' || role === 'squire' ? `arena_${retry}` : role === 'gladiator' || role === 'myrmidon' ? `arena_team_${retry}` : role === 'caver' || role === 'torch' ? `caving_${retry}` : null;
      const owner = role === 'people' || role === 'mentor' || role === 'scribe' || role === 'waver' || role === 'champion' || role === 'gladiator' || role === 'caver';
      writeFileSync(path.join(dataDir, `${username}.json`), JSON.stringify({
        username,
        battleCount: 0,
        combatLog: [],
        unlockedKeys: foundRooms(role).map(cubeKey),
        position: roomOf(role, project),
        target: null,
        movementQueue: [],
        partyAutoRun: false,
        ...(role === 'dandy' ? { cosmetics: { owned: [COSMETICS.moss.id, COSMETICS.title.id, COSMETICS.badge.id] } } : {}),
        ...(role === 'beau' ? { cosmetics: { owned: [COSMETICS.dusk.id, COSMETICS.hedgehog.id, COSMETICS.title.id, COSMETICS.badge.id], dye: COSMETICS.dusk.id, companion: COSMETICS.hedgehog.id, title: COSMETICS.title.id, badge: COSMETICS.badge.id } } : {}),
        ...(role === 'glower' ? { cosmetics: { owned: [COSMETICS.dusk.id, COSMETICS.hedgehog.id], dye: COSMETICS.dusk.id, companion: COSMETICS.hedgehog.id } } : {}),
        ...(role === 'elements' || role === 'scribe' || role === 'patient' ? { combatPrefs: { autoRetreatBelowPct: 0 } } : {}),
        ...(role === 'diarist' ? { weekStats: { current: { weekStart: guildWeekStart(Date.now()), monsters: 0, xp: 0, items: 0 }, ready: LAST_WEEK }, notificationPreferences: { events: { weekly_stats: ['in_app', 'email'] }, channelDisabled: {} } } : {}),
        ...(role === 'homebody' || role === 'houseguest' ? { friends: [heroName(role === 'homebody' ? 'houseguest' : 'homebody', project, retry)] } : {}),
        ...(role === 'lamplighter' ? { reputation: FACTION_STANDINGS } : {}),
        character: {
          ...(role === 'scribe' || role === 'patient' ? { skillLoadout: { equippedSkills: [null, LONG_SKILL.id] } } : {}),
          className: role === 'ally' ? 'Priest' : role === 'stranger' || role === 'hermit' ? 'Archer' : role === 'scribe' || role === 'patient' ? 'Bard' : 'Knight', level: role === 'novice' ? NOVICE_LEVEL : HERO_LEVEL, xp: 0, gold: 500, equipment: role === 'glower' ? { head: 'e2e_rime_helm', chest: 'e2e_rime_mail' } : role === 'scribe' || role === 'patient' ? { chest: SCROLL_ROBE } : { head: 'janky_helmet', ...(role === 'elements' ? { ring: ELEMENT_RING } : role === 'mate' ? { chest: ENHANCED_VEST } : {}) },
          inventory: role === 'colours'
            ? Object.fromEntries(Object.values(RARITY_SAMPLES).map(id => [id, 2]))
            : role === 'elements' ? { [ELEMENT_RING]: 1, tarnished_ring: 1 } : { mangy_pelt: 30, leather_vest: 2, rusty_dagger: 1, tarnished_ring: 1, ...(role === 'reader' ? { cracked_idol: 1 } : {}), ...(role === 'seller' ? { [CROWN.id]: 4 } : {}), ...(role === 'homebody' ? { [HOMES.table.id]: 1, [HOMES.stool.id]: 2 } : {}), ...(role === 'vendor' ? { [MARKET_VEST]: 1 } : {}), ...(role === 'curator' ? { [GALLERY.ring.id]: 1, [GALLERY.hat.id]: 1 } : {}), ...(role === 'scribe' ? { [SCROLLS.haste.id]: 3, [SCROLLS.clean.id]: 2 } : {}), ...(role === 'runes' ? { 'e2e_rune~te2e-no-such-room': 1 } : {}) },
        },
        ...(role === 'veteran' ? { guildId: 'e2e_veterans' } : role === 'patron' || role === 'pupil' ? { guildId: patronGuild(project, retry).id } : role === 'castellan' || role === 'steward' ? { guildId: hallGuild(project, retry).id } : role === 'joiner' || role === 'footman' ? { guildId: carverGuild(project, retry).id } : role === 'envoy' || role === 'clerk' || role === 'herald' ? { guildId: allianceGuild(role === 'herald' ? 'Heralds' : 'Envoys', project, retry).id } : {}),
        ...(pair ? { partyId: `${pair}_${project}`, partyRole: owner ? 'owner' : role === 'patient' ? 'leader' : 'member', partyGridPosition: owner ? 4 : 1 } : {}),
      }));
    }
  }
  writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify(accounts));
  writeOldBattle(dataDir);
  writeSeasons(dataDir);
  writeArenas(dataDir);
}

export function patronGuild(project: string, retry: number): { id: string; name: string } {
  const place = PROJECTS.findIndex(name => name === project);
  return { id: `e2e_patrons_${place}_${retry}`, name: `Patrons ${place} ${retry}` };
}

function patronGuilds(now: number): unknown[] {
  return PROJECTS.flatMap(project => [0, 1].map((retry) => {
    const [patron, pupil] = (['patron', 'pupil'] as const).map(role => heroName(role, project, retry));
    return {
      info: { ...patronGuild(project, retry), leaderUsername: patron, createdAt: now },
      members: [{ username: patron, joinedAt: now, role: 'leader' }, { username: pupil, joinedAt: now, role: 'member' }],
      level: { xp: GUILD_XP, today: { day: guildBankDay(now), members: [{ username: patron, xp: GUILD_XP_TODAY }] } },
    };
  }));
}

/** Level 3, with both looks for its hall bought. */
export function hallGuild(project: string, retry: number): { id: string; name: string; tag: string } {
  const place = PROJECTS.findIndex(name => name === project);
  return { id: `e2e_keepers_${place}_${retry}`, name: `Keepers ${place} ${retry}`, tag: `K${place}${retry}` };
}

function hallGuilds(now: number): unknown[] {
  return PROJECTS.flatMap(project => [0, 1].map((retry) => {
    const [castellan, steward] = (['castellan', 'steward'] as const).map(role => heroName(role, project, retry));
    return {
      info: { ...hallGuild(project, retry), leaderUsername: castellan, createdAt: now },
      members: [{ username: castellan, joinedAt: now, role: 'leader' }, { username: steward, joinedAt: now, role: 'member' }],
      level: { xp: GUILD_XP }, perks: ['e2e_moonlit', 'e2e_embers'],
    };
  }));
}

/** Level 3, with furniture and gold in its bank, and a look for its hall. */
export function carverGuild(project: string, retry: number): { id: string; name: string } {
  const place = PROJECTS.findIndex(name => name === project);
  return { id: `e2e_carvers_${place}_${retry}`, name: `Carvers ${place} ${retry}` };
}

function carverGuilds(now: number): unknown[] {
  return PROJECTS.flatMap(project => [0, 1].map((retry) => {
    const [joiner, footman] = (['joiner', 'footman'] as const).map(role => heroName(role, project, retry));
    return {
      info: { ...carverGuild(project, retry), leaderUsername: joiner, createdAt: now },
      members: [{ username: joiner, joinedAt: now, role: 'leader' }, { username: footman, joinedAt: now, role: 'member' }],
      level: { xp: GUILD_XP }, perks: ['e2e_embers'], hallStyle: 'e2e_embers',
      bank: { rev: 1, gold: 1_500, items: [{ itemId: HOMES.table.id, quantity: 2 }, { itemId: HOMES.stool.id, quantity: 4 }], log: [] },
    };
  }));
}

/** Two guilds that can ally: a leader and a member in one, a leader in the other. */
export function allianceGuild(name: 'Envoys' | 'Heralds', project: string, retry: number): { id: string; name: string; tag: string } {
  const place = PROJECTS.findIndex(p => p === project);
  return { id: `e2e_${name.toLowerCase()}_${place}_${retry}`, name: `${name} ${place} ${retry}`, tag: `${name[0]}${place}${retry}` };
}

function allianceGuilds(now: number): unknown[] {
  return PROJECTS.flatMap(project => [0, 1].flatMap((retry) => {
    const guild = (name: 'Envoys' | 'Heralds', roles: HeroRole[]) => {
      const [leader, ...others] = roles.map(role => heroName(role, project, retry));
      return {
        info: { ...allianceGuild(name, project, retry), leaderUsername: leader, createdAt: now },
        members: [{ username: leader, joinedAt: now, role: 'leader' }, ...others.map(username => ({ username, joinedAt: now, role: 'member' }))],
      };
    };
    return [guild('Envoys', ['envoy', 'clerk']), guild('Heralds', ['herald'])];
  }));
}

const SEASON_LADDERS = {
  heroes: {
    id: 'heroes', name: 'Wanderers of Every Road', board: { kind: 'player_xp', minLevel: 1, maxLevel: 999 },
    rewards: [{ toRank: 1, cosmeticIds: [COSMETICS.title.id, COSMETICS.badge.id] }, { toRank: 10, cosmeticIds: [COSMETICS.badge.id] }],
  },
  guilds: { id: 'guilds', name: 'Guild Halls', board: { kind: 'guild_xp' }, rewards: [{ toRank: 3, cosmeticIds: [COSMETICS.badge.id] }] },
  delvers: { id: 'delvers', name: 'Delvers', board: { kind: 'guild_clears' }, rewards: [] },
} satisfies Record<string, SeasonLadder>;
export const SEASON = { name: 'Season of the Long Lamps Along the Harbor', description: 'Light as many as you can before the tide turns.' };
export const PAST_SEASONS = ['Season of Thaw', 'Season of Old Nets'];
/** Far more than anyone earns while the tests run, so places stay put. */
const SEASON_STEP = 100_000;

/** A season under way that isn't in content, two that are over, and a prize the server still owes the laureates when it starts. */
function writeSeasons(dataDir: string): void {
  const [now, day] = [Date.now(), 86_400_000];
  const [startsAt, endsAt] = [now - 40 * day, now + 12.2 * day];
  const { heroes, guilds, delvers } = SEASON_LADDERS;
  const place = (name: string) => (name.startsWith('laureate') ? 3 : name.startsWith('climber') ? 1 : 2);
  const names = PROJECTS.flatMap(project => HERO_ROLES.map(role => heroName(role, project))).sort((a, b) => place(b) - place(a));
  const past = (name: string, end: number, rows: object[], rest = {}) => ({
    occurrence: `e2e_${end}@${end}`, name, startsAt: end - 80 * day, endsAt: end, plannedEnd: end, ladders: [{ id: heroes.id, name: heroes.name, board: heroes.board, rows }], ...rest,
  });
  const laureates = PROJECTS.flatMap(project => [0, 1].map(retry => heroName('laureate', project, retry)));
  mkdirSync(path.join(dataDir, 'season-standings'), { recursive: true });
  writeFileSync(path.join(dataDir, 'season-standings', 'standings.json'), JSON.stringify({
    current: {
      occurrence: `e2e_lamps@${startsAt}`, startsAt, endsAt,
      definition: {
        id: 'e2e_lamps', ...SEASON, icon: '🏮', ladders: [heroes, guilds, delvers],
        schedule: { kind: 'once', startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() },
      },
      players: Object.fromEntries(names.map((name, i) => [name, { xp: (names.length - i) * SEASON_STEP, level: 12 }])),
      guilds: { e2e_veterans: { xp: 50 * SEASON_STEP, clears: 1 }, [patronGuild('phone', 0).id]: { xp: 40 * SEASON_STEP, clears: 0 } },
    },
    past: [
      past(PAST_SEASONS[0], startsAt, [...laureates.map(username => ({ rank: 1, username, score: 4_200 })), { rank: 7, username: 'gone_hero', score: 12 }], {
        owed: laureates.map(username => ({ username, cosmeticIds: [COSMETICS.badge.id], places: [{ ladder: heroes.name, rank: 1 }] })),
      }),
      past(PAST_SEASONS[1], startsAt - 90 * day, []),
    ],
  }));
}

const ARENA_ROLES: readonly HeroRole[] = ['champion', 'squire', 'gladiator', 'myrmidon'];
const HOUR_MS = 3_600_000;
/** Its rounds fall at midnight UTC, so none is fought while the tests run. */
export const ARENA = {
  id: 'e2e_arena', name: 'The Ring of the Forgotten Harbor', description: 'Two against two, on the old quay, whatever the weather.', icon: '⚔️', teamSize: 2, minLevel: 5, roundMinutes: 1440,
} satisfies ArenaDefinition;
export const CLOSED_ARENA = { id: 'e2e_arena_closed', name: 'The Drained Cistern', description: 'Under repair.', teamSize: 5, maxSameClass: 1, minLevel: 10, maxLevel: 20, roundMinutes: 60, closed: true } satisfies ArenaDefinition;
export const CUPS = { running: 'The Lantern Knockout', open: 'The Long Night of the Harbormasters' };
const runningCup = (now: number): NonNullable<ArenaDefinition['tournaments']>[number] => ({
  id: 'lantern', name: CUPS.running, maxTeams: 8, roundMinutes: 60,
  schedule: { kind: 'once', startsAt: new Date(now - 2 * HOUR_MS).toISOString(), endsAt: new Date(now - HOUR_MS).toISOString() },
  rewards: [{ toPlace: 1, cosmeticIds: [COSMETICS.title.id, COSMETICS.badge.id] }, { toPlace: 4, cosmeticIds: [COSMETICS.badge.id] }],
});

/** Six teams with a match behind them. The first round of their tournament is due when the server starts, so it is really fought; the next one comes an hour later. */
function writeArenas(dataDir: string): void {
  const now = Date.now();
  const rest = { arenaId: ARENA.id, since: now, recentOpponents: [], opponents: [], satOutAt: now };
  const teams = PROJECTS.flatMap((project, i) => [0, 1].map((retry) => {
    const [captain, mate] = (['gladiator', 'myrmidon'] as const).map(role => heroName(role, project, retry));
    return {
      ...rest, id: `a${i}${retry}`, captain, accepted: [captain, mate], status: 'active', members: [{ username: captain, gridPosition: 5 }, { username: mate, gridPosition: 3 }],
      rating: 1_120 - 30 * (2 * i + retry), wins: 3, losses: 1, draws: retry,
    };
  }));
  const gone = { ...rest, id: 'b0', captain: 'gone_duelist', accepted: [], status: 'withdrawn', members: [{ username: 'gone_duelist', gridPosition: 5 }, { username: 'gone_second', gridPosition: 0 }], rating: 980, wins: 0, losses: 6, draws: 0 };
  const matches = teams.map(({ id }, i) => ({ id: `c${i}`, arenaId: ARENA.id, at: now - 24 * HOUR_MS, a: gone.id, b: id, winner: 'b', ratingChange: -14, hasLog: true }));
  mkdirSync(path.join(dataDir, 'arena', 'matches'), { recursive: true });
  writeFileSync(path.join(dataDir, 'arena', 'arena.json'), JSON.stringify({
    teams: [...teams, gone], matches, rounds: {}, resets: {},
    tournaments: [{ id: 'e2e_run', arena: ARENA, tournament: runningCup(now), closesAt: now, nextRoundAt: now, entrants: teams.map(({ id }) => id), rounds: [], state: 'open' }],
  }));
  teams.forEach(({ members: [captain, mate] }, i) => writeFileSync(path.join(dataDir, 'arena', 'matches', `c${i}.json`), JSON.stringify({
    id: `c${i}`, arenaId: ARENA.id, at: matches[i].at, winner: 'b', reason: 'time', durationMs: 180_000, cut: true,
    a: [{ username: 'gone_duelist', className: 'Mage', level: 14, gridPosition: 5 }, { username: 'gone_second', className: 'Priest', level: 12, gridPosition: 0 }],
    b: [{ ...captain, className: 'Knight', level: 12 }, { ...mate, className: 'Knight', level: 12 }],
    log: [
      { kind: 'damage', text: `${captain.username} hits gone_duelist for 40 physical damage` },
      { kind: 'heal', text: 'gone_second heals gone_duelist for 12 HP' },
      { kind: 'other', text: 'Sudden death! Every hit grows stronger.' },
    ],
  })));
}

/** The veterans' guild won a battle for a guild room today, against a guild that is gone. */
function writeOldBattle(dataDir: string): void {
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const veterans = { guildId: 'e2e_veterans', name: 'Old Veterans', tag: 'OLD' };
  const rivals = { guildId: 'e2e_rivals', name: 'Lost Rivals', tag: 'LOST' };
  const members = PROJECTS.map((project, i) => ({ username: heroName('veteran', project), joinedAt: now, role: i === 0 ? 'leader' : 'member' }));
  const [{ username: hero }] = members;
  const battleId = `${day}-e2e-1`;
  const match = { round: null, a: veterans, b: rivals, winnerId: veterans.guildId };
  mkdirSync(path.join(dataDir, 'guild-war', 'battles'), { recursive: true });
  writeFileSync(path.join(dataDir, 'guilds.json'), JSON.stringify([{
    info: { id: veterans.guildId, name: veterans.name, tag: veterans.tag, leaderUsername: hero, createdAt: now }, members,
  }, ...patronGuilds(now), ...allianceGuilds(now), ...hallGuilds(now), ...carverGuilds(now)]));
  writeFileSync(path.join(dataDir, 'guild-war', 'state.json'), JSON.stringify({
    nextAt: null, lastDay: day, seed: 'e2e', owners: [], nextId: 2,
    standings: [{ guild: veterans, daysHeld: 3, mostRooms: 1 }, { guild: rivals, daysHeld: 2, mostRooms: 1 }],
    history: [{ id: 1, day, roomId: 'e2e_gone', from: rivals, to: veterans, matches: [{ ...match, battleId }] }],
  }));
  writeFileSync(path.join(dataDir, 'guild-war', 'battles', `${battleId}.json`), JSON.stringify({
    ...match, id: battleId, day, reason: 'wipe', durationMs: 42_000,
    a: { guild: veterans, fighters: members.map(({ username }, i) => ({ username, position: i * 3 + 2, className: 'Knight', level: 12 })) },
    b: { guild: rivals, fighters: [{ username: 'rival_mage', position: 0, className: 'Mage', level: 14 }] },
    log: [
      { kind: 'damage', text: `${hero} hits rival_mage for 40 physical damage` },
      { kind: 'damage', text: `rival_mage uses Fireball on ${hero} for 33 magical damage` },
      { kind: 'heal', text: `${hero} heals ${hero} for 12 HP` },
      { kind: 'skill', text: `${hero} attacks rival_mage in confusion!` },
      { kind: 'other', text: 'Sudden death! Every hit grows stronger.' },
    ],
  }));
}

const ROOMS = [
  { ...START, type: 'plains', zone: 'hatchetmill', name: 'Town Square', shopId: 'e2e_shop', npcId: 'e2e_npc' },
  { ...STORY_ROOM, type: 'plains', zone: 'hatchetmill', name: 'Story Corner', npcId: 'e2e_teller' },
  { ...ELEMENT_ROOM, type: 'plains', zone: 'darkwood', name: 'Overgrown Trail', encounterTable: [{ encounterId: ELEMENT_WOLF, weight: 1 }] },
  {
    ...HARVEST_ROOM, type: 'plains', zone: 'hatchetmill', name: 'Mill Pond',
    harvest: { name: 'Reeds by the old mill pond', icon: '🌾', verb: 'Gather', waitMinutes: 90, loot: [{ itemId: 'mangy_pelt', chance: 1, minQty: 2, maxQty: 2 }] },
  },
  { col: 2, row: 1, type: 'town', zone: 'hatchetmill', name: "Healer's Hut", entryRequirements: { minLevel: 90 } },
  { col: 3, row: 1, type: 'plains', zone: 'hatchetmill', name: 'Old Watchtower', defendable: { gold: 250, items: [{ itemId: 'leather_vest', quantity: 1, chance: 0.5 }], to: 'bank' } },
  { ...SMITHY, type: 'e2e_forge', zone: 'hatchetmill', name: 'Ember Row' },
  // Nobody has found this one, so nothing may give its name or that guilds fight over it.
  { ...UNFOUND_ROOM, type: 'forest', zone: 'hatchetmill', name: 'Mossy Clearing', entryRequirements: { minLevel: 90 }, defendable: { gold: 999, to: 'bank' } },
];

async function putBosses(put: (route: string, body: unknown) => Promise<unknown>): Promise<void> {
  const HOUR = 60 * 60_000;
  const now = Date.now();
  const fights = { weak: { hp: 30, damage: 1 }, deadly: { hp: 900_000, damage: 90_000 }, endless: { hp: 90_000_000, damage: 1, attackInterval: 36_000 } };
  for (const [kind, stats] of Object.entries(fights)) {
    const id = `e2e_boss_${kind}`;
    await put(`monsters/${id}`, { id, name: 'Test Boss', ...stats, damageType: 'physical', xp: 0, goldMin: 1, goldMax: 1, level: 12, tier: 'boss' });
    await put(`encounters/${id}`, { id, name: `Test Boss ${kind}`, type: 'explicit', placements: [{ monsterId: id, gridPosition: 4 }] });
  }
  for (const [kind, { id, name, room, roomName, ...rest }] of Object.entries(BOSSES)) {
    const { world } = await put('world/tile', { ...room, type: 'plains', zone: 'hatchetmill', name: roomName }) as { world: { tiles: { id: string; col: number; row: number }[] } };
    const startsAt = kind === 'coming' ? now + HOUR - 60_000 : now - 60_000;
    await put(`boss-schedules/${id}`, {
      id, name, ...rest, description: 'It comes up with the tide, and goes back down with it.', tileId: world.tiles.find(tile => tile.col === room.col && tile.row === room.row)!.id,
      encounterId: kind === 'coming' ? 'e2e_boss_weak' : id, schedule: { kind: 'once', startsAt: new Date(startsAt).toISOString(), endsAt: new Date(now + 5 * HOUR).toISOString() },
      announceMinutes: 60, rewardGold: 777,
    });
  }
}

async function putRoguelikes(put: (route: string, body: unknown) => Promise<unknown>): Promise<void> {
  await put('monsters/e2e_mite', { id: 'e2e_mite', name: 'Cellar Mite', hp: 12, damage: 1, damageType: 'physical', xp: 3, goldMin: 620, goldMax: 620, level: 1 });
  await put('encounters/e2e_mite', { id: 'e2e_mite', name: 'Test Mite', type: 'explicit', placements: [{ monsterId: 'e2e_mite', gridPosition: 4 }] });
  await put('monsters/e2e_slug', { id: 'e2e_slug', name: 'Stair Slug', hp: 180, damage: 1, damageType: 'physical', xp: 3, goldMin: 1, goldMax: 1, level: 1 });
  await put('encounters/e2e_slug', { id: 'e2e_slug', name: 'Test Slug', type: 'explicit', placements: [{ monsterId: 'e2e_slug', gridPosition: 4 }] });
  const { long, short } = ROGUELIKES;
  const gridShape = { cols: 3, rows: 3 };
  const easy = { gridShape, encounterTable: [{ encounterId: 'e2e_mite', weight: 1 }], rewards: [{ itemId: 'leather_vest', chance: 1 }] };
  const twists = [{ name: 'Fog off the Water', weight: 1, effects: [{ target: { kind: 'party' }, speedPercent: -5 }] }];
  await put(`dungeons/${long.id}`, {
    id: long.id, name: long.name, description: 'Nobody has drawn the same map of it twice.', floors: [],
    roguelike: {
      floorCount: 12, boons: BOONS,
      bands: [{ ...easy, fromFloor: 1, toFloor: 2, twists, twistChance: 1 }, { ...easy, fromFloor: 3, toFloor: long.easyFloors, encounterTable: [{ encounterId: 'e2e_slug', weight: 1 }], twists, twistChance: 1 }, { gridShape, fromFloor: long.easyFloors + 1, toFloor: 12, isBoss: true, encounterTable: [{ encounterId: 'e2e_boss_deadly', weight: 1 }] }],
    },
  });
  await put(`dungeons/${short.id}`, { id: short.id, name: short.name, floors: [], roguelike: { floorCount: 3, boons: BOONS, bands: [{ ...easy, fromFloor: 1, toFloor: 3 }] } });
  for (const { id, name, room } of [long, short]) {
    await put('world/tile', { ...room, type: 'plains', zone: 'dev_approach', name: `Way to ${name}`, dungeonId: id, encounterTable: [{ encounterId: 'e2e_husk', weight: 1 }] });
  }
}

export async function writeContent(): Promise<void> {
  const base = `http://localhost:${GAME_PORT}`;
  const headers = { 'content-type': 'application/json' };
  const login = await fetch(`${base}/auth/login`, { method: 'POST', headers, body: JSON.stringify({ email: ADMIN_EMAIL }) });
  const { token } = await login.json() as { token: string };
  const verified = await fetch(`${base}/auth/verify?token=${token}`);
  const cookie = verified.headers.getSetCookie().map(line => line.split(';')[0]).join('; ');
  const put = async (route: string, body: unknown): Promise<unknown> => {
    const res = await fetch(`${base}/api/admin/${route}`, { method: 'PUT', headers: { ...headers, cookie }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Test content ${route}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  for (const rarity of ['epic', 'legendary'] as const) {
    const id = RARITY_SAMPLES[rarity];
    await put(`items/${id}`, { id, name: `Test ${rarity} ring`, rarity, equipSlot: 'ring', value: 5 });
  }
  await put('items/e2e_rime_helm', { id: 'e2e_rime_helm', name: 'Test Rime Helm', rarity: 'rare', equipSlot: 'head', value: 5 });
  await put('items/e2e_rime_mail', { id: 'e2e_rime_mail', name: 'Test Rime Mail', rarity: 'rare', equipSlot: 'chest', value: 5 });
  await put(`sets/${LOOK_SET.id}`, LOOK_SET);
  await put(`items/${GALLERY.ring.id}`, { ...GALLERY.ring, rarity: 'rare', equipSlot: 'ring', value: 5 });
  await put(`items/${GALLERY.hat.id}`, { ...GALLERY.hat, rarity: 'rare', equipSlot: 'head', value: 5 });
  for (const [set, item] of [[GALLERY.drawn, GALLERY.ring], [GALLERY.plain, GALLERY.hat]]) await put(`sets/${set.id}`, { ...set, itemIds: [item.id], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 5 } }] });
  await put(`shops/${GALLERY.shop.id}`, { ...GALLERY.shop, inventory: [{ itemId: 'waterskin', price: 5 }] });
  await put('world/tile', { ...GALLERY.room, type: 'plains', zone: 'hatchetmill', name: 'Gallery Row', shopId: GALLERY.shop.id });
  await put('items/e2e_ruby', { id: 'e2e_ruby', name: 'Test Ruby', rarity: 'rare', socketable: true, bonusAttackMin: 1, bonusAttackMax: 1 });
  await put('skills/e2e_embers', {
    id: 'e2e_embers', name: 'Test Embers', description: 'Hits leave a small fire.', className: 'Knight', type: 'passive', unlockLevel: null, sortOrder: 99,
    damageType: 'fire', passiveEffects: [{ kind: 'dot_on_auto', dotPercent: 0.1 }],
  });
  await put(`items/${ELEMENT_RING}`, {
    id: ELEMENT_RING, name: 'Test Ember Ring', rarity: 'rare', equipSlot: 'ring', fireResistPercent: 10, natureResistPercent: 4, grantedSkillIds: ['e2e_embers'],
  });
  await put(`monsters/${ELEMENT_WOLF}`, {
    id: ELEMENT_WOLF, name: 'Dark Frost Wolf', hp: 220, damage: 2, damageType: 'cold', xp: 1, goldMin: 1, goldMax: 1, level: 12,
    resistances: [
      { damageType: 'magical', flatReduction: 0, percentReduction: 20 },
      { damageType: 'fire', flatReduction: 0, percentReduction: -50 },
      { damageType: 'nature', flatReduction: 0, percentReduction: 0 },
    ],
    skills: [{ skillId: 'fireball', value: 3, cooldown: 3, castTime: 0, damageType: 'dark' }],
  });
  await put(`encounters/${ELEMENT_WOLF}`, { id: ELEMENT_WOLF, name: 'Test Wolf', type: 'random', roomMax: 1, monsterPool: [{ monsterId: ELEMENT_WOLF, min: 1, max: 1 }] });
  await put('monsters/e2e_husk', { id: 'e2e_husk', name: 'Straw Husk', hp: 20, damage: 1, damageType: 'physical', xp: 0, goldMin: 1, goldMax: 1, level: 1 });
  await put('encounters/e2e_husk', { id: 'e2e_husk', name: 'Test Husk', type: 'random', roomMax: 1, monsterPool: [{ monsterId: 'e2e_husk', min: 1, max: 1 }] });
  for (const scroll of Object.values(SCROLLS)) await put(`items/${scroll.id}`, { ...scroll, rarity: 'uncommon', value: 40, consumable: true, iconEmoji: '📜' });
  await put(`items/${SCROLL_ROBE}`, { id: SCROLL_ROBE, name: 'Test Robe', rarity: 'common', equipSlot: 'chest' });
  await put(`sets/${SCROLL_ROBE}`, { id: SCROLL_ROBE, name: 'Test Robes', itemIds: [SCROLL_ROBE], breakpoints: [{ piecesRequired: 1, bonuses: { flatHp: 50_000 } }] });
  await put(`skills/${LONG_SKILL.id}`, { ...LONG_SKILL, description: 'Takes its time.', className: 'Bard', type: 'active', unlockLevel: 1, sortOrder: 98, cooldown: 600, activeEffects: [{ kind: 'damage_percent', damagePercent: 1 }] });
  await put('monsters/e2e_viper', {
    id: 'e2e_viper', name: 'Reef Viper', hp: 90_000_000, damage: 1, damageType: 'physical', xp: 0, goldMin: 1, goldMax: 1, level: 12, tier: 'boss', attackInterval: 3,
    skills: [{ skillId: 'plague', value: 1, cooldown: 2 }],
  });
  await put('encounters/e2e_viper', { id: 'e2e_viper', name: 'Test Viper', type: 'explicit', placements: [{ monsterId: 'e2e_viper', gridPosition: 4 }] });
  await put(`items/${CROWN.id}`, { ...CROWN, rarity: 'common' });
  await put('shops/e2e_shop', { id: 'e2e_shop', name: 'Test Shop', markupPercent: 2000, buybackPercent: BUYBACK_PERCENT, inventory: [{ itemId: 'leather_vest', price: 5 }, { itemId: 'waterskin' }, { itemId: 'iron_battleaxe', price: 99999 }] });
  const quest = { scope: 'solo', rewards: [{ kind: 'gold', amount: 5 }] };
  await put('quests/e2e_pelts', { ...quest, id: 'e2e_pelts', name: 'Pelts for the Tanner', description: 'Bring pelts.', objectives: [{ kind: 'collect', itemId: 'mangy_pelt', count: 99 }] });
  await put('npcs/e2e_npc', { id: 'e2e_npc', name: 'Test Tanner', emoji: '🧔', greeting: 'Hello there.', questIds: ['e2e_pelts'] });
  await put('npcs/e2e_teller', { id: 'e2e_teller', name: 'Test Teller', emoji: '🧙', greeting: 'Sit down.' });
  await put(`themes/${TEST_THEME.id}`, TEST_THEME);
  await put('game-rules', { mentoring: MENTORING, economy: { bagSalePercent: BAG_SALE_PERCENT }, guildLevels: GUILD_LEVELS, soloHelp: SOLO_HELP });
  await put('tile-types/e2e_forge', { id: 'e2e_forge', name: 'Old Dwarven Smelting Hall', icon: '🔥', color: '#883300', traversable: true });
  await put('recipes/e2e_vest', {
    id: 'e2e_vest', name: 'Vest from the Forge', durationSeconds: 600, ingredients: [{ itemId: 'mangy_pelt', quantity: 1 }], result: { itemId: 'leather_vest', quantity: 1 },
    stationTypeIds: ['e2e_forge', 'town'],
  });
  await put('items/e2e_rune', { id: 'e2e_rune', name: 'Teleport Rune', rarity: 'uncommon', value: 25, consumable: true, rune: true, iconEmoji: '🌀' });
  await put('recipes/e2e_carve', { id: 'e2e_carve', name: 'Carve a Teleport Rune', durationSeconds: 1, ingredients: [{ itemId: 'mangy_pelt', quantity: 1 }], result: { itemId: 'e2e_rune', quantity: 1 } });
  for (const floor of Object.values(HALL_FLOORS)) await put(`home-plans/${floor.id}`, floor);
  await put('tile-types/e2e_hall', { id: 'e2e_hall', name: 'Guild hall', icon: '🏛️', color: '#556688', traversable: true, guildHall: true });
  for (const [room, type, name] of [[HALL_ROOM, 'e2e_hall', HALL.roomName], [HALL_GATE, 'plains', HALL.gateName]] as const) {
    await put('world/tile', { ...room, type, zone: 'hatchetmill', name, encounterTable: [{ encounterId: 'e2e_husk', weight: 1 }], ...(type === 'plains' ? {} : { entryRequirements: { minGuildLevel: 2 }, homePlanIds: Object.values(HALL_FLOORS).map(({ id }) => id) }) });
  }
  for (const room of ROOMS) await put('world/tile', room);
  await put('dungeons/e2e_vault', {
    id: 'e2e_vault', name: 'Test Vault', floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: ELEMENT_WOLF, weight: 1 }] }],
  });
  const { world } = await put('world/tile', { ...UNFOUND_CELLAR, type: 'forest', zone: 'hatchetmill', name: UNFOUND_CELLAR_NAME }) as { world: { tiles: { id: string; col: number; row: number }[] } };
  const doorTo = ({ col, row }: { col: number; row: number }) => ({ mapId: DEFAULT_MAP_ID, tileId: world.tiles.find(tile => tile.col === col && tile.row === row)!.id });
  await put('world/tile', {
    ...CROWDED_ROOM, type: 'e2e_forge', zone: 'hatchetmill', name: CROWDED_NAME, npcId: 'e2e_npc', shopId: 'e2e_shop', dungeonId: 'e2e_vault', waypoint: { cost: 0 },
    harvest: { name: 'Iron vein', icon: '⛏️', verb: 'Mine', waitMinutes: 90, loot: [{ itemId: 'mangy_pelt', chance: 1 }] },
    transitions: [doorTo(UNFOUND_CELLAR), doorTo(START)],
    effects: [{ name: 'Choking Smoke', target: { kind: 'party' }, speedPercent: -5 }],
    defendable: { gold: 250, to: 'bank' },
  });
  await put('world/tile', { ...OLD_ROAD, type: 'plains', zone: 'hatchetmill', name: 'Old Road' });
  await put('world/tile', {
    ...BUSY_ROOM, type: 'plains', zone: 'hatchetmill', name: BUSY_NAME, npcId: 'e2e_npc', shopId: 'e2e_shop', dungeonId: 'e2e_vault', waypoint: { cost: 0 },
    transitions: [doorTo(START)],
  });
  for (const cosmetic of Object.values(COSMETICS)) await put(`cosmetics/${cosmetic.id}`, cosmetic);
  const now = Date.now();
  await put(`arenas/${ARENA.id}`, {
    ...ARENA,
    tournaments: [runningCup(now), {
      id: 'long_night', name: CUPS.open, maxTeams: 4, roundMinutes: 30, rewards: [{ toPlace: 1, cosmeticIds: [COSMETICS.title.id] }],
      schedule: { kind: 'once', startsAt: new Date(now - HOUR_MS).toISOString(), endsAt: new Date(now + 5 * HOUR_MS).toISOString() },
    }],
  });
  await put(`arenas/${CLOSED_ARENA.id}`, CLOSED_ARENA);
  for (const emote of [...ROOM_EMOTES, ...Object.values(POSES)]) await put(`emotes/${emote.id}`, emote);
  await put('world/tile', { ...INN_ROOM, type: 'plains', zone: 'hatchetmill', name: INN.roomName, inn: { open: true, name: INN.name } });
  for (const piece of [HOMES.table, HOMES.stool]) await put(`items/${piece.id}`, { ...piece, rarity: 'common', value: 10 });
  await put(`home-plans/${HOMES.plan.id}`, HOMES.plan);
  await put('world/tile', { ...HOME_ROOM, type: 'plains', zone: 'hatchetmill', name: HOMES.roomName, homePlanIds: [HOMES.plan.id] });
  await put('world/tile', { ...EMOTE_ROOM, type: 'plains', zone: 'hatchetmill', name: EMOTE_ROOM_NAME });
  await put('shops/e2e_looks', { id: 'e2e_looks', name: LOOKS_SHOP, inventory: [{ itemId: 'waterskin', price: 5 }], cosmetics: [{ cosmeticId: COSMETICS.dusk.id, price: 9_999 }, { cosmeticId: COSMETICS.hedgehog.id, price: 40 }], diceTable: DICE_TABLE });
  await put('world/tile', { ...LOOKS_ROOM, type: 'plains', zone: 'hatchetmill', name: 'Peddler\'s Bend', shopId: 'e2e_looks' });
  await put(`factions/${FACTIONS.wreckers.id}`, FACTIONS.wreckers);
  await put(`factions/${FACTIONS.lamps.id}`, { ...FACTIONS.lamps, opposes: [{ factionId: FACTIONS.wreckers.id, percent: 50 }] });
  const friend = { factionId: FACTIONS.lamps.id, tier: 2 };
  const honored = { factionId: FACTIONS.lamps.id, tier: 3 };
  await put('monsters/e2e_wrecker', {
    id: 'e2e_wrecker', name: 'Wrecker with a Shuttered Lantern', hp: 20, damage: 1, damageType: 'physical', xp: 0, goldMin: 1, goldMax: 1, level: 1, reputation: [{ factionId: FACTIONS.lamps.id, amount: 1 }],
  });
  await put('encounters/e2e_wrecker', { id: 'e2e_wrecker', name: 'Test Wrecker', type: 'random', roomMax: 1, monsterPool: [{ monsterId: 'e2e_wrecker', min: 1, max: 1 }] });
  await put('shops/e2e_wicks', {
    id: 'e2e_wicks', name: LAMP_SHOP, inventory: [{ itemId: 'waterskin', price: 5 }, { itemId: 'leather_vest', price: 7, requiredReputation: friend }, { itemId: 'magma_boots', price: 9, requiredReputation: honored }],
    cosmetics: [{ cosmeticId: COSMETICS.moss.id, price: 12, requiredReputation: friend }], diceTable: { ...DICE_TABLE, requiredReputation: honored },
  });
  await put(`quests/${FAVOUR.id}`, {
    ...quest, id: FAVOUR.id, name: FAVOUR.name, description: 'The nights are long, and pelts burn well enough.', objectives: [{ kind: 'collect', itemId: 'mangy_pelt', count: 2 }],
    rewards: [{ kind: 'reputation', factionId: FACTIONS.lamps.id, amount: FAVOUR.reward }],
  });
  await put('quests/e2e_trusted', { ...quest, id: 'e2e_trusted', name: 'The Far Lamp', description: 'Only for friends.', objectives: [{ kind: 'collect', itemId: 'mangy_pelt', count: 99 }], requiredReputation: friend });
  await put('npcs/e2e_keeper', { id: 'e2e_keeper', name: 'Test Keeper', emoji: '🧓', greeting: 'Mind the step.', questIds: [FAVOUR.id, 'e2e_trusted'] });
  await put('world/tile', { ...FACTION_ROOM, type: 'plains', zone: 'hatchetmill', name: FACTION_ROOM_NAME, shopId: 'e2e_wicks', npcId: 'e2e_keeper', encounterTable: [{ encounterId: 'e2e_wrecker', weight: 1 }] });
  await put('world/tile', { ...SCROLL_ROOM, type: 'plains', zone: 'hatchetmill', name: 'Viper Shallows', encounterTable: [{ encounterId: 'e2e_viper', weight: 1 }] });
  await put('world/tile', { ...NO_XP_ROOM, type: 'plains', zone: 'hatchetmill', name: NO_XP_NAME, encounterTable: [{ encounterId: 'e2e_husk', weight: 1 }], transitions: [doorTo(UNFOUND_CELLAR)] });
  for (const { id, name, room } of FINDER_DUNGEONS) {
    await put(`dungeons/${id}`, {
      id, name, entryRequirements: { minLevel: 5, maxPartySize: 3 },
      floors: [{ floorNumber: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: ELEMENT_WOLF, weight: 1 }] }],
    });
    await put('world/tile', { ...room, type: 'forest', zone: 'darkwood', name: `Way to ${name}`, dungeonId: id });
  }
  await putBosses(put);
  await putRoguelikes(put);
  const harbor = { series: 'The Quiet Harbor' };
  await put('lore/e2e_lore_1', {
    ...harbor, id: 'e2e_lore_1', order: 1, title: 'The Night the Bells Stopped Ringing Over the Water', triggers: [{ kind: 'item', itemId: 'cracked_idol' }],
    text: `Nobody in the harbor will say who cut the ropes.\n\n${'The bells are still down there, and on calm nights the nets come up ringing. '.repeat(12)}\n\nNobody mends the nets now.`,
  });
  await put('lore/e2e_lore_2', { ...harbor, id: 'e2e_lore_2', order: 2, icon: '💧', title: 'Fresh Water', text: 'The well went dry the same week.', triggers: [{ kind: 'item', itemId: 'waterskin' }] });
  await put('lore/e2e_lore_3', { ...harbor, id: 'e2e_lore_3', order: 3, title: 'Who Cut the Ropes', text: 'It was the harbormaster.', triggers: [{ kind: 'item', itemId: 'ancestral_blade' }] });
  await put('lore/e2e_lore_4', { id: 'e2e_lore_4', series: 'HarborLedger'.repeat(5), title: 'A Ledger', text: 'Ropes, two. Bells, none.', triggers: [{ kind: 'item', itemId: 'waterskin' }] });
  const halfADayAway = new Date(Date.now() + 12 * 60 * 60_000).toISOString().slice(11, 16);
  await put('world/guild-war', { battleTime: halfADayAway, minMemberHours: 0, minGuildMembers: 1, minFighterLevel: 1 });
  const coloredRooms = [START, STORY_ROOM].map(({ col, row }) => [col, row]);
  await put(`map-scenery/${DEFAULT_MAP_ID}`, {
    styles: [
      { where: { rooms: coloredRooms }, over: [{ kind: 'fill', color: FOUND_COLOR }] },
      { where: { rooms: [[UNFOUND_ROOM.col, UNFOUND_ROOM.row]] }, over: [{ kind: 'fill', color: UNFOUND_COLOR }] },
    ],
  });
  await put('cutscenes/e2e_tale', {
    id: 'e2e_tale', name: 'The Old Tale', triggers: [{ kind: 'npc_talk', npcId: 'e2e_teller' }],
    cast: [{ id: 'teller', name: 'Test Teller', portrait: { kind: 'npc', id: 'e2e_teller' } }, { id: 'you', name: 'You', portrait: { kind: 'player' } }],
    steps: [
      { id: 's1', kind: 'backdrop', layers: [{ art: { kind: 'zone', id: 'hatchetmill' } }] },
      { id: 's2', kind: 'enter', actorId: 'teller', at: 'left' },
      { id: 's3', kind: 'enter', actorId: 'you', at: 'right' },
      { id: 's4', kind: 'say', actorId: 'teller', text: 'Long ago, {player}, this town had no name, and the road ran past it without a single house to stop at.' },
      { id: 's5', kind: 'say', actorId: 'you', text: 'What changed?' },
    ],
  });
}
