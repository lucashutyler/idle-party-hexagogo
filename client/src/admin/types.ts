import type {
  ChatRefusalCount,
  MonsterDefinition,
  ItemDefinition,
  ZoneDefinition,
  EncounterDefinition,
  WorldData,
  SetDefinition,
  ShopDefinition,
  HenchmanDefinition,
  TileTypeDefinition,
  RecipeDefinition,
  NpcDefinition,
  QuestDefinition,
  DungeonDefinition,
  SkillDefinition,
  SkillSlot,
  ContentNeeds,
  DesignNote,
  BossSchedule,
  WorldEventDefinition,
  MapSceneryDefinition,
  CutsceneDefinition,
  LoreDefinition,
  ThemeDefinition,
  CosmeticDefinition,
  SeasonDefinition,
  ArenaDefinition,
  FactionDefinition,
  HomePlanDefinition,
  EmoteDefinition,
  GameRules,
  WorldPlacesCount,
} from '@idle-party-rpg/shared';

export interface OverviewData {
  onlinePlayers: number;
  totalSessions: number;
  totalConnections: number;
  totalAccounts: number;
  uptime: number;
  openReports: number;
  /** Groups of accounts sharing a device that nobody has looked at. */
  sharedDevicesToReview: number;
  themesWaiting: number;
  places?: WorldPlacesCount;
}

export interface SessionRecord {
  deviceToken: string;
  ip: string;
  userAgent: string;
  timestamp: string;
}

/** Mirrors server/src/auth/AdminRoles.ts. */
export type AdminRole = 'admin' | 'superadmin';

/** GET /api/admin/me — who the dashboard is signed in as. */
export interface AdminMe {
  email: string;
  username: string | null;
  role: AdminRole;
  isSuperAdmin: boolean;
  via: 'session' | 'token';
}

/** An API token as the dashboard sees it. The secret itself is only ever shown once, at creation. */
export interface ApiTokenData {
  id: string;
  label: string;
  prefix: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  expired: boolean;
  /** Set on a limited token. */
  scope?: string;
}

/** An MCP client an admin approved through the OAuth consent page. */
export interface OAuthGrantData {
  id: string;
  clientName: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
}

export interface AccountData {
  email: string;
  username: string | null;
  verified: boolean;
  createdAt: string;
  lastActiveAt: string | null;
  isOnline: boolean;
  className: string | null;
  level: number | null;
  /** In another world. Class and level are from when they left. */
  away: boolean;
  deactivated: boolean;
  hasReactivationRequest: boolean;
  reactivationRequest: string | null;
  sessionHistory: SessionRecord[];
  /** Granted admin role, or null. Suspended admins keep their grant until it's cleared. */
  role: AdminRole | null;
  /** True when the role comes from ADMIN_EMAILS and can't be edited here. */
  roleLocked: boolean;
  chatRefusals: ChatRefusalCount | null;
  /** The player whose invite link they came by. */
  invitedBy: string | null;
  /** May send interface themes in. */
  themeAuthor: boolean;
}

export type AccountSortColumn = 'username' | 'email' | 'status' | 'level' | 'class' | 'created' | 'lastActive';
export type SortDirection = 'asc' | 'desc';

export interface InviteListData {
  inviteOnly: boolean;
  emails: string[];
}

export interface ContentData {
  monsters: Record<string, MonsterDefinition>;
  items: Record<string, ItemDefinition>;
  zones: Record<string, ZoneDefinition>;
  encounters: Record<string, EncounterDefinition>;
  sets: Record<string, SetDefinition>;
  shops: Record<string, ShopDefinition>;
  henchmen: Record<string, HenchmanDefinition>;
  tileTypes: Record<string, TileTypeDefinition>;
  recipes: Record<string, RecipeDefinition>;
  npcs: Record<string, NpcDefinition>;
  quests: Record<string, QuestDefinition>;
  dungeons: Record<string, DungeonDefinition>;
  skills: Record<string, SkillDefinition>;
  skillSlotSchedules: Record<string, SkillSlot[]>;
  designNotes: Record<string, DesignNote>;
  worldEvents: Record<string, WorldEventDefinition>;
  bossSchedules: Record<string, BossSchedule>;
  mapScenery: Record<string, MapSceneryDefinition>;
  cutscenes: Record<string, CutsceneDefinition>;
  lore: Record<string, LoreDefinition>;
  themes: Record<string, ThemeDefinition>;
  cosmetics: Record<string, CosmeticDefinition>;
  seasons: Record<string, SeasonDefinition>;
  arenas: Record<string, ArenaDefinition>;
  factions: Record<string, FactionDefinition>;
  homePlans: Record<string, HomePlanDefinition>;
  emotes: Record<string, EmoteDefinition>;
  gameRules: GameRules;
  world: WorldData;
}

export interface ContentVersion {
  id: string;
  name: string;
  status: 'draft' | 'published';
  isActive: boolean;
  createdAt: string;
  createdFrom: string | null;
  publishedAt: string | null;
  needs?: ContentNeeds;
  importedFrom?: string;
}

export type TabId =
  | 'overview'
  | 'analytics'
  | 'accounts'
  | 'reports'
  | 'gifts'
  | 'broadcast'
  | 'market'
  | 'invite-list'
  | 'monsters'
  | 'items'
  | 'sets'
  | 'shops'
  | 'henchmen'
  | 'recipes'
  | 'npcs'
  | 'quests'
  | 'zones'
  | 'encounters'
  | 'tile-types'
  | 'dungeons'
  | 'world-events'
  | 'boss-schedules'
  | 'guild-war'
  | 'game-rules'
  | 'cutscenes'
  | 'lore'
  | 'themes'
  | 'worlds'
  | 'cosmetics'
  | 'seasons'
  | 'arenas'
  | 'factions'
  | 'home-plans'
  | 'emotes'
  | 'simulator'
  | 'maps'
  | 'map'
  | 'versions'
  | 'skills'
  | 'xp-table'
  | 'api-tokens';

export interface TabDef {
  id: TabId;
  label: string;
  icon: string;
  /** Renders in the sidebar's utility cluster at the bottom, alongside UI Size and Refresh. */
  footer?: boolean;
}

export const TABS: TabDef[] = [
  { id: 'overview',   label: 'Overview',   icon: '≡' },
  { id: 'analytics',  label: 'Analytics',  icon: '◔' },
  { id: 'accounts',   label: 'Accounts',   icon: '⌂' },
  { id: 'reports',    label: 'Reports',    icon: '⚑' },
  { id: 'gifts',      label: 'Gifts',      icon: '♥' },
  { id: 'broadcast',  label: 'Broadcast',  icon: '◉' },
  { id: 'market',     label: 'Market',     icon: '⇄' },
  { id: 'invite-list', label: 'New players', icon: '✉' },
  { id: 'worlds',     label: 'Worlds',     icon: '⇆' },
  { id: 'monsters',   label: 'Monsters',   icon: '☠' },
  { id: 'items',      label: 'Items',      icon: '❖' },
  { id: 'sets',       label: 'Sets',       icon: '✦' },
  { id: 'shops',      label: 'Shops',      icon: '¤' },
  { id: 'henchmen',   label: 'Henchmen',   icon: '♟' },
  { id: 'recipes',    label: 'Recipes',    icon: '⚒' },
  { id: 'npcs',       label: 'NPCs',       icon: '☺' },
  { id: 'quests',     label: 'Quests',     icon: '!' },
  { id: 'zones',      label: 'Zones',      icon: '○' },
  { id: 'encounters', label: 'Encounters', icon: '⚔' },
  { id: 'tile-types', label: 'Tile Types', icon: '■' },
  { id: 'dungeons',   label: 'Dungeons',   icon: '⛬' },
  { id: 'world-events', label: 'World Events', icon: '☾' },
  { id: 'boss-schedules', label: 'Timed Bosses', icon: '♛' },
  { id: 'guild-war',  label: 'Guild War',  icon: '⚐' },
  { id: 'game-rules', label: 'Game Rules', icon: '§' },
  { id: 'cutscenes',  label: 'Cutscenes',  icon: '▷' },
  { id: 'lore',       label: 'Lore',       icon: '¶' },
  { id: 'themes',     label: 'Themes',     icon: '◐' },
  { id: 'cosmetics',  label: 'Cosmetics',  icon: '✿' },
  { id: 'seasons',    label: 'Seasons',    icon: '⌛' },
  { id: 'arenas',     label: 'Arenas',     icon: '⚔' },
  { id: 'factions',   label: 'Factions',   icon: '🏳️' },
  { id: 'home-plans', label: 'Homes',      icon: '⌂' },
  { id: 'emotes',     label: 'Emotes',     icon: '☻' },
  { id: 'simulator',  label: 'Simulator',  icon: '⚖' },
  { id: 'maps',       label: 'Maps',       icon: '▤' },
  { id: 'map',        label: 'Map Editor', icon: '⌖' },
  { id: 'versions',   label: 'Versions',   icon: '⧉' },
  { id: 'skills',     label: 'Skills',     icon: '✥' },
  { id: 'xp-table',   label: 'XP Table',   icon: '✨' },
  { id: 'api-tokens', label: 'API Tokens', icon: '⚿', footer: true },
];

export type UiSize = 'small' | 'medium' | 'large' | 'xlarge';
