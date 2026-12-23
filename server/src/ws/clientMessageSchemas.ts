import { z } from 'zod';
import { HOME_COLS, HOME_ROWS, HOME_VISITORS, MAX_HOME_PRICE, INN_AIMS, MAX_FINDER_DUNGEONS, MAX_INN_AIMS, MAX_PARTY_SIZE, MIN_FINDER_PARTY_SIZE } from '@idle-party-rpg/shared';
import { MAX_ACTION_ORDER_LENGTH, MAX_SELL_LINES, MAX_WAR_FIGHTERS } from '@idle-party-rpg/shared';
import type { ClientMessage } from '@idle-party-rpg/shared';

type ClientMessageType = ClientMessage['type'];

// Shape and size only: whether an action is allowed is each handler's own check, with its own wording.
const id = z.string().max(500).refine(value => !(value in Object.prototype), 'reserved word');
const playerName = z.string().max(500);
const shortText = z.string().max(500);
const longText = z.string().max(10_000);
const whole = z.int();
const routeWarnings = z.array(shortText).max(20).optional();
const offerItems = z.array(z.looseObject({ itemId: id, quantity: whole })).max(500);
const enhanceChoice = z.looseObject({
  targetKey: id,
  insertItemId: id.nullish(),
  socketIndex: whole.nullish(),
});

const INTERNAL_HOST = /(^|\.)(localhost|local|internal)$/;

function isPublicHttpsUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  const { protocol } = url;
  const hostname = url.hostname.replace(/\.$/, '');
  const isIpAddress = hostname.startsWith('[') || /^[\d.]+$/.test(hostname);
  return protocol === 'https:' && hostname.includes('.') && !isIpAddress && !INTERNAL_HOST.test(hostname);
}

const message = z.looseObject;
const empty = message({});
const homeCol = z.int().min(0).max(HOME_COLS.max - 1);
const homeRow = z.int().min(0).max(HOME_ROWS.max - 1);
const floorEdit = <T extends z.ZodRawShape>(more: T) => z.union([
  message({ ...more, op: z.literal('place'), itemId: id, col: homeCol, row: homeRow }),
  message({ ...more, op: z.literal('move'), col: homeCol, row: homeRow, toCol: homeCol, toRow: homeRow }),
  message({ ...more, op: z.literal('take'), col: homeCol, row: homeRow }),
  message({ ...more, op: z.literal('unstore'), itemId: id }),
]);
const withId = message({ id });
const worn = id.nullable().optional();
const withItem = message({ itemId: id });
const withQuest = message({ questId: id });
const withPlayer = message({ username: playerName });
const withGuild = message({ guildId: id });
const withParty = message({ partyId: id });

const SCHEMAS = {
  move: z.union([message({ tileId: id, accept: routeWarnings }), message({ col: whole, row: whole, accept: routeWarnings })]),
  stop_travel: empty,
  run: empty,
  set_auto_run: message({ enabled: z.boolean() }),
  inspect_lock: message({ target: z.looseObject({ kind: shortText, tileId: id, fromTileId: id.optional() }) }),
  enter_transition: message({ tileId: id }),
  enter_dungeon: message({ col: whole, row: whole, dungeonId: id }),
  leave_dungeon: empty,
  go_to_player: message({ username: playerName, pickUp: z.boolean().optional(), accept: routeWarnings }),
  use_portal: withItem,
  use_waypoint: message({ roomId: id }),
  recall: empty,
  harvest: empty,
  challenge_boss: empty,
  bind_town: empty,

  request_state: empty,
  combat_view: message({ visible: z.boolean() }),
  presence: message({ visible: z.boolean() }),
  request_forecast: message({ target: z.looseObject({ kind: shortText, tileId: id.optional(), dungeonId: id.optional() }) }),
  request_bestiary: empty,
  request_codex: empty,
  set_combat_prefs: message({ autoRetreatBelowPct: whole }),
  ack_recap: withId,
  ack_dungeon_result: withId,
  request_cutscene: message({ cutsceneId: id }),
  request_lore: message({ loreId: id }),
  ack_cutscene: message({ cutsceneId: id, at: z.number(), left: z.literal(true).optional() }),
  npc_talked: message({ npcId: id }),
  set_cutscene_autoplay: message({ enabled: z.boolean() }),
  reset_xp_rate: empty,

  set_class: message({ className: shortText }),
  equip_skill: message({ skillId: id, slotIndex: whole }),
  unequip_skill: message({ slotIndex: whole }),
  set_action_order: message({ actionOrder: z.array(id).max(MAX_ACTION_ORDER_LENGTH) }),
  equip_item: withItem,
  equip_item_force_destroy: withItem,
  unequip_item: message({ slot: shortText }),
  destroy_items: message({ itemId: id, count: whole }),
  save_loadout: message({ name: shortText }),
  update_loadout: withId,
  rename_loadout: message({ id, name: shortText }),
  delete_loadout: withId,
  apply_loadout: withId,

  shop_buy: message({ itemId: id, seenPrice: z.number().optional() }),
  buy_cosmetic: message({ cosmeticId: id, seenPrice: z.number() }),
  play_dice: message({ stake: whole, bet: shortText, seenPays: z.number() }),
  set_cosmetics: message({ dye: worn, companion: worn, title: worn, badge: worn }),
  use_emote: message({ emoteId: id }),
  set_victory_pose: message({ emoteId: id.nullable() }),
  shop_sell: message({ itemId: id, quantity: whole, seenPercent: whole.optional() }),
  shop_sell_many: message({ lines: z.array(z.looseObject({ itemId: id, quantity: whole })).max(MAX_SELL_LINES * 2), seenPercent: whole.optional() }),
  salvage_items: message({ itemId: id, quantity: whole }),
  learn_recipe: withItem,
  craft_queue: message({ recipeId: id, choice: enhanceChoice.nullish(), destinationTileId: id.optional() }),
  craft_cancel: message({ index: whole }),
  artisan_order: message({ recipeId: id, choice: enhanceChoice }),
  set_potion_belt: message({ slot: whole, itemId: id.nullable() }),
  drink_elixir: withItem,
  vote_boon: message({ offerId: id, boonId: id }),
  use_combat_scroll: message({ battleId: whole, itemId: id, targetPos: whole, skillId: id.optional() }),
  commission_request: message({ crafter: playerName, recipeId: id, choice: enhanceChoice, tipGold: z.number().optional() }),
  commission_respond: message({ id, accept: z.boolean() }),
  commission_withdraw: withId,
  request_market: message({
    view: shortText,
    query: z.looseObject({
      text: shortText.optional(), itemId: id.optional(), kind: shortText.optional(), rarity: shortText.optional(),
      usable: z.boolean().optional(), sort: shortText.optional(), page: whole.optional(),
    }).optional(),
  }),
  market_list: message({ itemId: id, quantity: whole, price: whole, feePercent: whole.optional(), hours: whole.optional() }),
  market_buy: message({ listingId: id, price: whole }),
  market_cancel: message({ listingId: id }),

  accept_quest: withQuest,
  turn_in_quest: withQuest,
  abandon_quest: withQuest,
  quest_screen_opened: message({ screen: shortText }),

  view_player: withPlayer,
  send_friend_request: withPlayer,
  accept_friend_request: withPlayer,
  decline_friend_request: withPlayer,
  revoke_friend_request: withPlayer,
  remove_friend: withPlayer,
  request_friend_invites: empty,
  create_friend_invite: empty,
  revoke_friend_invite: withId,
  block_user: message({ username: playerName, level: shortText }),
  unblock_user: withPlayer,
  submit_theme: message({ theme: message({}), showName: z.boolean() }),
  withdraw_theme: withId,
  request_theme_submissions: empty,
  report_player: message({ username: playerName, reason: shortText, details: longText }),

  create_guild: message({ name: shortText, tag: shortText.optional() }),
  leave_guild: empty,
  invite_guild: withPlayer,
  accept_guild_invite: withGuild,
  decline_guild_invite: withGuild,
  kick_guild_member: withPlayer,
  set_guild_rank: message({ username: playerName, rank: shortText }),
  transfer_guild_leadership: withPlayer,
  set_guild_info: message({ motd: longText.optional(), description: longText.optional() }),
  set_guild_tag: message({ tag: shortText }),
  set_guild_permissions: message({ permissions: z.record(shortText, z.array(shortText).max(100)), joinRank: shortText }),
  request_guild_log: empty,
  request_guild_list: message({
    query: z.looseObject({
      search: shortText.optional(), size: shortText.optional(), activity: shortText.optional(), focus: shortText.optional(), page: whole.optional(),
    }),
  }),
  request_guild_leaderboard: empty,
  request_season: empty,
  request_arenas: empty,
  arena_propose: message({ arenaId: id }),
  arena_answer: message({ teamId: id, accept: z.boolean() }),
  arena_withdraw: message({ teamId: id }),
  arena_use_positions: message({ teamId: id }),
  arena_enter_tournament: message({ arenaId: id, tournamentId: id, teamId: id }),
  request_arena_match: message({ matchId: id }),
  request_dungeon_records: message({ dungeonId: id.optional() }),
  set_guild_listing: message({ listed: z.boolean(), focus: shortText.nullish() }),
  apply_guild: withGuild,
  withdraw_guild_application: withGuild,
  answer_guild_application: message({ username: playerName, accept: z.boolean() }),
  mute_guild_member: message({ username: playerName, minutes: whole.nullable() }),
  unmute_guild_member: withPlayer,
  delete_guild_message: message({ messageId: id }),
  request_guild_bank: message({ guildId: id, log: z.boolean().optional() }),
  guild_bank_deposit: message({ guildId: id, itemId: id.nullable(), amount: whole }),
  guild_bank_withdraw: message({ guildId: id, itemId: id.nullable(), amount: whole }),
  set_guild_bank_limits: message({ limits: z.record(shortText, z.looseObject({ items: whole.nullable(), gold: whole.nullable() })) }),
  create_guild_event: message({ title: shortText, dungeonId: id.optional(), startsAt: z.number() }),
  cancel_guild_event: withId,
  answer_guild_event: message({ id, answer: shortText }),
  request_guild_achievements: empty,
  request_guild_progress: withGuild,
  buy_guild_perk: message({ guildId: id, perkId: id, cost: whole }),
  set_guild_hall_style: message({ guildId: id, perkId: id.nullable() }),
  offer_guild_alliance: message({ target: shortText }),
  answer_guild_alliance: message({ guildId: id, accept: z.boolean() }),
  withdraw_guild_alliance: withGuild,
  end_guild_alliance: message({ allianceId: id }),
  request_guild_war: empty,
  set_guild_war_ready: message({ ready: z.boolean() }),
  set_guild_war_team: message({ roomId: id, fighters: z.array(z.looseObject({ username: playerName, position: whole.min(0).max(8) })).max(MAX_WAR_FIGHTERS) }),
  request_guild_war_history: message({ roomId: id.optional(), before: whole.optional() }),

  send_chat: message({ channelType: shortText, channelId: playerName, text: longText }),
  sync_chat: message({ sinceId: id.nullish() }),
  react_chat: message({ messageId: id, emoji: shortText, on: z.boolean() }),
  set_privacy: message({ privacy: z.looseObject({}) }),
  answer_message_request: message({ username: playerName, accept: z.boolean() }),
  request_player_locations: empty,
  set_chat_preferences: message({ sendChannel: shortText, dmTarget: playerName.nullish() }),
  set_chat_seen: message({ seenAt: z.number() }),
  set_chat_focus: message({ channelType: shortText.nullish(), channelId: playerName.nullish() }),

  create_party: empty,
  invite_party: withPlayer,
  accept_party_invite: withParty,
  decline_party_invite: withParty,
  revoke_party_invite: withPlayer,
  stop_party_trip: empty,
  request_party_join: withPlayer,
  join_dungeon_finder: message({ dungeonIds: z.array(id).min(1).max(MAX_FINDER_DUNGEONS), minSize: whole.min(MIN_FINDER_PARTY_SIZE).max(MAX_PARTY_SIZE).optional() }),
  leave_dungeon_finder: empty,
  request_inn_board: empty,
  post_inn_notice: message({ aims: z.array(z.enum(INN_AIMS)).min(1).max(MAX_INN_AIMS).refine(aims => new Set(aims).size === aims.length, 'repeated aim') }),
  remove_inn_notice: empty,
  request_homes: empty,
  leave_home: empty,
  claim_home: message({ planId: id, seenPrice: z.int().min(0).max(MAX_HOME_PRICE) }),
  edit_home: floorEdit({}),
  request_guild_hall_floor: withGuild,
  lay_guild_hall_floor: message({ guildId: id, planId: id, seenPrice: z.int().min(0).max(MAX_HOME_PRICE) }),
  edit_guild_hall: floorEdit({ guildId: id }),
  leave_guild_hall_floor: empty,
  set_home_visitors: message({ visitors: z.enum(HOME_VISITORS) }),
  visit_home: message({ owner: playerName }),
  invite_to_home: withPlayer,
  answer_dungeon_offer: message({ groupId: id, accept: z.boolean() }),
  ready_dungeon_group: message({ groupId: id, ready: z.boolean() }),
  withdraw_party_join_request: empty,
  accept_party_join_request: message({ username: playerName, pickUp: z.boolean().optional() }),
  decline_party_join_request: withPlayer,
  set_party_auto_accept: message({ autoAccept: z.looseObject({}) }),
  set_mentor: message({ enabled: z.boolean() }),
  leave_party: empty,
  kick_party_member: withPlayer,
  set_party_grid_position: message({ position: whole, henchmanInstanceId: id.nullish() }),
  promote_party_leader: withPlayer,
  demote_party_member: withPlayer,
  transfer_party_ownership: withPlayer,
  hire_henchman: message({ henchmanId: id, replaceInstanceId: id.nullish() }),
  dismiss_henchman: message({ instanceId: id }),

  propose_trade: message({ targetUsername: playerName, items: offerItems, gold: whole.optional() }),
  counter_trade: message({ tradeId: id, items: offerItems, gold: whole.optional() }),
  // A client without the nonce gets the handler's "review the updated offer" answer.
  confirm_trade: message({ tradeId: id, nonce: shortText.nullish(), gold: z.looseObject({ give: whole, get: whole }).optional() }),
  cancel_trade: message({ tradeId: id }),
  send_gift: message({ targetUsername: playerName, itemId: id.optional(), quantity: whole.optional(), gold: whole.optional() }),
  accept_gift: message({ entryId: id }),
  deny_gift: message({ entryId: id, discard: z.boolean().optional() }),

  mark_notification_read: withId,
  mark_all_notifications_read: empty,
  dismiss_notification: withId,
  clear_all_notifications: empty,
  set_notification_preferences: message({ preferences: z.looseObject({}) }),
  // The server posts to this address, so it must be a push service's and not something inside our network.
  register_push_subscription: message({
    subscription: z.looseObject({
      endpoint: z.string().max(2_000).refine(isPublicHttpsUrl, 'not a push service address'),
      keys: z.looseObject({ p256dh: shortText, auth: shortText }),
    }),
  }),
  unregister_push_subscription: message({ endpoint: z.string().max(2_000) }),

  request_worlds: empty,
  visit_world: message({ worldId: id }),
  leave_visit: empty,
} satisfies Record<ClientMessageType, z.ZodType>;

const BY_TYPE: ReadonlyMap<string, z.ZodType> = new Map(Object.entries(SCHEMAS));

export const CLIENT_MESSAGE_TYPES: readonly string[] = [...BY_TYPE.keys()];

/** What is wrong with a decoded message, or null when a handler may read it. */
export function clientMessageProblem(msg: unknown): string | null {
  if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) return 'not an object';
  const { type } = msg as { type?: unknown };
  if (typeof type !== 'string') return 'no type';
  const schema = BY_TYPE.get(type);
  if (!schema) return `unknown type ${type.slice(0, 60)}`;
  const parsed = schema.safeParse(msg);
  return parsed.success ? null : `${type}: ${describeIssue(parsed.error)}`;
}

export function describeIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  const path = issue.path.join('.');
  return path ? `${path}: ${issue.message}` : issue.message;
}
