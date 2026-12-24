/** Player analytics: what is recorded, the client's wire format and the report. See docs/architecture/analytics.md. */

export const ANALYTICS_VIEWS = {
  login: 'Sign in',
  'login:code': 'Sign in: check your email',
  'login:full': 'Sign in: turned away, the world is full',
  username: 'Choose a username',
  'username:full': 'Choose a username: turned away, the world is full',
  'class-select': 'Choose a class',
  offline: 'Offline',
  away: 'Character is in another world',
  visit: 'Arriving from another world',
  suspended: 'Suspended',
  combat: 'Battle',
  map: 'Map',
  'items:gear': 'Hero: Gear',
  'items:skills': 'Hero: Skills',
  'items:stats': 'Hero: Stats',
  'items:factions': 'Hero: Factions',
  'craft:all': 'Craft: All',
  'craft:craftable': 'Craft: Craftable',
  'craft:commissions': 'Craft: Commissions',
  'social:party': 'Party',
  'social:people': 'People',
  'social:guild': 'Guild',
  settings: 'Settings',
  arena: 'Arena',
  arena_match: 'Arena: match log',
  bestiary: 'Bestiary',
  boon_choice: 'Battle: choose a boon',
  chat: 'Chat',
  codex: 'Codex',
  combat_scroll: 'Battle: use a scroll',
  cutscene: 'Cutscene',
  dungeon_entry: 'Dungeon entry',
  dungeon_finder: 'Dungeon finder',
  dungeon_group: 'Dungeon group',
  dungeon_result: 'Dungeon result',
  dungeon_run: 'Battle: roguelike run',
  enhance: 'Enhance picker',
  friend_invites: 'Invite a friend',
  gift: 'Send a gift',
  gift_code: 'Redeem a code',
  guild_achievements: 'Guild achievements',
  guild_alliance: 'Guild alliance',
  guild_bank: 'Guild bank',
  guild_finder: 'Guild finder',
  guild_hall_floor: 'Look around in a guild hall',
  guild_hall_look: 'Guild hall look',
  guild_log: 'Guild log',
  guild_manage: 'Manage guild',
  guild_progress: 'Guild level and perks',
  guild_war: 'Guild rooms',
  guild_war_battle: 'Guild rooms: battle log',
  guild_war_team: 'Guild rooms: pick a team',
  help: 'Help',
  home: 'Homes',
  inn: 'Inn notice board',
  item: 'Item details',
  leaderboard: 'Leaderboard',
  loadouts: 'Loadouts',
  look: 'Look',
  lock: 'Locked room',
  map_list: 'Map list',
  market: 'Market',
  market_sell: 'Market: list something',
  map_search: 'Map search',
  monster: 'Monster details',
  notification_settings: 'Notification settings',
  notifications: 'Notifications',
  npc: 'NPC conversation',
  options: 'Player options',
  patch_notes: 'Patch notes',
  player_menu: 'Player menu',
  player_profile: 'Player profile',
  privacy: 'Privacy settings',
  quest_log: 'Quest log',
  recap: 'Welcome-back recap',
  room: 'Room view',
  shop: 'Shop',
  skill_picker: 'Skill picker',
  theme_editor: 'Theme editor',
  themes: 'Themes',
  trade: 'Trade',
  world: 'World view',
  waypoints: 'Waypoints',
  world_gate: 'World gate',
} as const;

function hasKey(table: object, value: unknown): boolean {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(table, value);
}

export type AnalyticsView = keyof typeof ANALYTICS_VIEWS;

export function isAnalyticsView(value: unknown): value is AnalyticsView {
  return hasKey(ANALYTICS_VIEWS, value);
}

/** WebSocket message types counted as player actions. A refused request counts too. */
export const ANALYTICS_ACTIONS = {
  move: 'Travel to a room',
  stop_travel: 'Stop travelling',
  visit_world: 'Visit another world',
  leave_visit: 'Return from another world',
  run: 'Run from a fight',
  set_auto_run: 'Change auto-run',
  enter_dungeon: 'Enter a dungeon',
  leave_dungeon: 'Leave a dungeon',
  vote_boon: 'Choose a boon in a dungeon',
  join_dungeon_finder: 'Look for a dungeon group',
  answer_dungeon_offer: 'Answer a dungeon group',
  enter_transition: 'Use a door',
  equip_skill: 'Equip a skill',
  unequip_skill: 'Unequip a skill',
  set_action_order: 'Reorder skills',
  equip_item: 'Equip an item',
  unequip_item: 'Unequip an item',
  save_loadout: 'Save a loadout',
  apply_loadout: 'Use a loadout',
  destroy_items: 'Destroy items',
  shop_buy: 'Buy from a shop',
  buy_cosmetic: 'Buy a dye or companion',
  play_dice: 'Roll the dice',
  set_cosmetics: 'Change their look',
  use_emote: 'Use an emote',
  set_victory_pose: 'Pick a victory pose',
  shop_sell: 'Sell to a shop',
  shop_sell_many: 'Sell several items at once',
  salvage_items: 'Salvage items',
  learn_recipe: 'Learn a recipe',
  bind_town: 'Bind to a town',
  use_portal: 'Use a town portal or teleport rune',
  use_waypoint: 'Travel by waypoint',
  recall: 'Return to town',
  harvest: 'Harvest in a room',
  craft_queue: 'Craft an item',
  artisan_order: 'Order from an artisan',
  commission_request: 'Commission a player',
  market_list: 'List something on the Market',
  market_buy: 'Buy from the Market',
  market_cancel: 'Take something off the Market',
  set_potion_belt: 'Set the potion belt',
  drink_elixir: 'Drink an elixir',
  use_combat_scroll: 'Use a combat scroll',
  accept_quest: 'Accept a quest',
  abandon_quest: 'Abandon a quest',
  turn_in_quest: 'Turn in a quest',
  set_combat_prefs: 'Change auto-retreat',
  view_player: 'View a player',
  go_to_player: 'Go to a player',
  send_friend_request: 'Send a friend request',
  accept_friend_request: 'Accept a friend request',
  create_friend_invite: 'Make an invite link',
  revoke_friend_invite: 'Take back an invite link',
  create_guild: 'Create a guild',
  accept_guild_invite: 'Join a guild',
  apply_guild: 'Apply to a guild',
  set_guild_info: 'Edit guild message or description',
  set_guild_rank: 'Change a guild rank',
  guild_bank_deposit: 'Put something in the guild bank',
  guild_bank_withdraw: 'Take something from the guild bank',
  create_guild_event: 'Plan a guild event',
  answer_guild_event: 'Answer a guild event',
  buy_guild_perk: 'Buy a guild perk',
  set_guild_hall_style: 'Change the look of the guild hall',
  set_guild_war_ready: 'Turn Fight for my guild on or off',
  set_guild_war_team: 'Pick a team for a guild room',
  arena_propose: 'Sign a party up for an arena',
  arena_answer: 'Answer an arena team',
  arena_withdraw: 'Withdraw an arena team',
  arena_enter_tournament: 'Enter an arena tournament',
  invite_party: 'Invite to a party',
  accept_party_invite: 'Accept a party invite',
  request_party_join: 'Ask to join a party',
  post_inn_notice: 'Put up a notice at an inn',
  remove_inn_notice: 'Take down their inn notice',
  lay_guild_hall_floor: 'Lay a floor in the guild hall',
  edit_guild_hall: 'Rearrange the guild hall',
  claim_home: 'Move into a home',
  edit_home: 'Rearrange their home',
  set_home_visitors: 'Choose who may visit their home',
  visit_home: 'Visit a home',
  invite_to_home: 'Invite someone to their home',
  leave_party: 'Leave a party',
  set_party_grid_position: 'Move on the party grid',
  hire_henchman: 'Hire a henchman',
  dismiss_henchman: 'Dismiss a henchman',
  send_chat: 'Send a chat message',
  react_chat: 'React to a chat message',
  answer_message_request: 'Answer a message request',
  report_player: 'Report a player',
} as const;

export type AnalyticsAction = keyof typeof ANALYTICS_ACTIONS;

export function isAnalyticsAction(value: unknown): value is AnalyticsAction {
  return hasKey(ANALYTICS_ACTIONS, value);
}

/** The new-player path, in order. Reaching a step implies every step before it. */
export const ANALYTICS_FUNNEL = {
  opened: 'Opened the game',
  asked_sign_in: 'Asked for a sign-in email',
  signed_in: 'Signed in',
  named: 'Chose a username',
  class_chosen: 'Chose a class',
  first_kill: 'Beat a monster',
  level_2: 'Reached level 2',
  level_3: 'Reached level 3',
  level_5: 'Reached level 5',
  level_10: 'Reached level 10',
} as const;

/** Things a player may do in any order, or never. */
export const ANALYTICS_MILESTONES = {
  moved: 'Travelled to a room',
  quest_accepted: 'Accepted a quest',
  quest_done: 'Finished a quest',
  equipped: 'Equipped an item',
  skill_set: 'Equipped a skill',
  shopped: 'Used a shop',
  crafted: 'Crafted or ordered an item',
  hired: 'Hired a henchman',
  dungeon: 'Entered a dungeon',
  chatted: 'Sent a chat message',
  partied: 'Partied with another player',
  guilded: 'Joined a guild',
  /** Reached by turning in the quest marked in content or chosen in the Analytics tab; left out of the report without one. */
  tutorial_done: 'Finished the tutorial',
} as const;

export type AnalyticsFunnelStep = keyof typeof ANALYTICS_FUNNEL;
export type AnalyticsMilestone = keyof typeof ANALYTICS_MILESTONES;
export type AnalyticsStep = AnalyticsFunnelStep | AnalyticsMilestone;

export type AnalyticsDevice = 'phone' | 'tablet' | 'desktop';

export type AnalyticsEvent =
  /** `back`: a window closed and uncovered this view, so it isn't a new visit to it. */
  | { kind: 'view'; view: AnalyticsView; back?: true }
  | { kind: 'time'; view: AnalyticsView; ms: number };

/** The arrival source of a browser that opened a player's invite link. */
export const FRIEND_INVITE_SOURCE = 'friend-invite';

export interface AnalyticsBatch {
  visitId: string;
  device: AnalyticsDevice;
  /** `FRIEND_INVITE_SOURCE`, `utm_source`, or the host of the page that linked here. */
  source?: string;
  events: AnalyticsEvent[];
}

export const ANALYTICS_MAX_EVENTS = 100;
/** Longest stretch one `time` event may carry; the client reports more often than this. */
export const ANALYTICS_MAX_STRETCH_MS = 90_000;
/** A gap this long ends a visit. */
export const ANALYTICS_VISIT_GAP_MS = 30 * 60_000;

export const ANALYTICS_RANGES = [7, 30, 90] as const;
export type AnalyticsRange = typeof ANALYTICS_RANGES[number];

export interface AnalyticsCount {
  id: string;
  label: string;
  count: number;
}

export interface AnalyticsStepCount extends AnalyticsCount {
  /** Median time from first being seen, among the `timed` people whose step has a recorded time. */
  medianMs: number | null;
  timed: number;
}

/** Narrows the return rates, splits and breaks to some players. */
export interface AnalyticsPlayerFilter {
  className?: string;
  device?: AnalyticsDevice;
  source?: string;
  /** A level band's label. */
  levels?: string;
  partied?: boolean;
  guilded?: boolean;
  /** Signed up through another player's invite link. */
  invited?: boolean;
}

export interface AnalyticsSplitRow {
  id: string;
  label: string;
  players: number;
  returns: AnalyticsReturnRate[];
}

export interface AnalyticsSplit {
  id: string;
  label: string;
  rows: AnalyticsSplitRow[];
}

/** How often players take days off. Every player, new or not. */
export interface AnalyticsBreaks {
  /** Players here in the range, by days played per week. */
  daysPerWeek: AnalyticsCount[];
  /** Days between one day played and the next, for every break of a day or more. */
  lengths: AnalyticsCount[];
  typicalDays: number | null;
  /** Times a player stayed away this many days or more, and how many of those times they came back. */
  comebacks: { days: number; away: number; returned: number }[];
}

export interface AnalyticsDay {
  /** UTC, `YYYY-MM-DD`. */
  day: string;
  visitors: number;
  players: number;
  newAccounts: number;
  visits: number;
  medianVisitMs: number | null;
}

export interface AnalyticsViewRow {
  view: string;
  label: string;
  opens: number;
  people: number;
  /** Median time per visit that included it. */
  medianMs: number;
  /** Visits that ended here. */
  exits: number;
}

export interface AnalyticsActionRow extends AnalyticsCount {
  people: number;
}

export interface AnalyticsReturnRate {
  /** Came back this many days after the first day, or later. */
  days: number;
  /** New players whose first day is long enough ago to tell. */
  eligible: number;
  returned: number;
}

export interface AnalyticsCohort {
  /** Monday of the week, UTC. */
  week: string;
  size: number;
  returns: AnalyticsReturnRate[];
}

/** People with the game open by hour of the week, counted from Monday 00:00 UTC. Divide by `samples` for an average hour. */
export interface AnalyticsHours {
  /** How often each hour came round in the range while recording. */
  samples: number[];
  /** Different people each hour, added up. */
  everyone: number[];
  /** Those of them first seen in the range. */
  newPeople: number[];
}

/** New players in the range, and how many of them left. */
export interface AnalyticsLeftRow {
  id: string;
  label: string;
  players: number;
  left: number;
}

export interface AnalyticsPathCell {
  count: number;
  /** Everyone in the column; for a return, those whose day has passed. */
  of: number;
  /** Median time from first being seen. Null for returns, which are only known by the day. */
  medianMs: number | null;
}

/** One step of the new-player path, side by side. */
export interface AnalyticsPathRow {
  id: string;
  label: string;
  everyone: AnalyticsPathCell;
  /** Joined through a friend's invite. */
  invited: AnalyticsPathCell;
  /** Everyone else with a username; without one nobody can tell. */
  others: AnalyticsPathCell;
}

export interface AnalyticsReport {
  rangeDays: AnalyticsRange;
  from: string;
  to: string;
  /** When recording began; nobody seen before it counts as new. */
  trackingSince: string;
  includesStaff: boolean;
  totals: {
    visitors: number;
    players: number;
    newPeople: number;
    newAccounts: number;
    visits: number;
    medianVisitMs: number | null;
  };
  daily: AnalyticsDay[];
  /** New people in the range. */
  funnel: AnalyticsStepCount[];
  /** New people in the range who signed in. */
  firstSessions: AnalyticsPathRow[];
  /** Of the new people who chose a class. */
  milestones: AnalyticsStepCount[];
  milestoneBase: number;
  /** New people in the range who have not been back for `quietDays`. */
  quiet: {
    quietDays: number;
    total: number;
    lastViews: AnalyticsCount[];
    furthestSteps: AnalyticsCount[];
    levels: AnalyticsCount[];
    /** By whether they ever partied or joined a guild. */
    social: AnalyticsLeftRow[];
  };
  hours: AnalyticsHours;
  views: AnalyticsViewRow[];
  unopenedViews: string[];
  actions: AnalyticsActionRow[];
  devices: AnalyticsCount[];
  sources: AnalyticsCount[];
  /** What the return rates, cohorts, splits and breaks are narrowed to, and the choices there are. */
  filter: AnalyticsPlayerFilter;
  filterOptions: { classes: AnalyticsCount[]; devices: AnalyticsCount[]; sources: AnalyticsCount[]; levels: AnalyticsCount[] };
  splits: AnalyticsSplit[];
  breaks: AnalyticsBreaks;
  /** The quest that finishes the tutorial: the one staff chose, else the one marked in content. */
  tutorialQuestId: string | null;
  /** The staff choice alone. */
  chosenTutorialQuestId: string | null;
  /** The live quest marked `endsTutorial`, which invites follow whatever staff chose. */
  contentTutorialQuest: { id: string; name: string } | null;
  /** Every new player since recording began, whatever the range. */
  returnRates: AnalyticsReturnRate[];
  cohorts: AnalyticsCohort[];
  /** Every character right now, whatever the range. */
  levels: AnalyticsCount[];
  classes: AnalyticsCount[];
  classLevels: { id: string; label: string; levels: AnalyticsCount[] }[];
}
