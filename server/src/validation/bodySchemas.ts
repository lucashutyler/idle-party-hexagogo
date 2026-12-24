import { z } from 'zod';

const text = z.string().max(500);
const longText = z.string().max(20_000);
const id = z.string().max(500).refine(value => !(value in Object.prototype), 'That id is a reserved word.');
const part = z.looseObject({});
const parts = z.array(part).nullish();
const number = z.number();

/** A definition from the World Manager. Its handler says which fields are missing; this only refuses the wrong kind of value. */
const content = (fields: z.ZodRawShape = {}) => z.looseObject({ id: id.nullish(), name: text.nullish(), ...fields });

const monster = content({
  hp: number.nullish(), damage: number.nullish(), xp: number.nullish(), goldMin: number.nullish(), goldMax: number.nullish(), drops: parts, reputation: parts,
});
const item = content({ grantedSkillIds: z.array(id).nullish() });
const room = z.looseObject({ mapId: id.nullish(), col: number.nullish(), row: number.nullish() });

export const ADMIN_BODIES: Readonly<Record<string, z.ZodType>> = {
  'PUT /accounts/:email/role': z.looseObject({ role: text.nullish() }),
  'PUT /accounts/:email/theme-author': z.looseObject({ allowed: z.boolean().nullish() }),
  'POST /theme-submissions/:id/accept': z.looseObject({ versionId: text.nullish() }),
  'POST /theme-submissions/:id/decline': z.looseObject({ reason: longText.nullish() }),
  'POST /api-tokens': z.looseObject({ label: text.nullish(), scope: text.nullish(), expiresAt: text.nullish() }),
  'POST /invite-list': z.looseObject({ email: text.nullish() }),
  'PUT /world-places': z.looseObject({ playerCap: number.nullish(), activeDays: number.optional() }),
  'POST /reports/:id/clear-guild-text': z.looseObject({ field: text.nullish(), text: longText.nullish() }),
  'POST /reports/:id/remove-guild-event': z.looseObject({ eventId: id.nullish() }),
  'POST /reports/:id/resolve': z.looseObject({ outcome: text.nullish(), note: longText.optional() }),
  'POST /gifts/preview': z.looseObject({ audience: part.nullish(), contents: part.nullish() }),
  'POST /gifts': z.looseObject({ previewId: text.nullish(), confirmation: text.nullish() }),
  'POST /gift-codes': z.looseObject({
    label: text.nullish(), kind: text.nullish(), code: text.nullish(), uses: number.nullish(), count: number.nullish(),
    contents: part.nullish(), startsAt: number.nullish(), expiresAt: number.nullish(),
  }),
  'POST /broadcasts/preview': part,
  'POST /broadcasts': z.looseObject({ previewId: text.nullish() }),
  'POST /views': z.looseObject({ username: text.nullish() }),
  'POST /master-reset': z.looseObject({ confirmation: text.nullish() }),
  'POST /worlds/guests/send-home': z.looseObject({ name: text.nullish(), refuse: z.boolean().optional() }),
  'POST /worlds/guests/allow': z.looseObject({ name: text.nullish() }),
  'POST /worlds/away/call-back': z.looseObject({ name: text.nullish() }),
  'POST /worlds/away/end': z.looseObject({ name: text.nullish() }),
  'POST /players/:username/class': z.looseObject({ className: text.nullish() }),

  'PUT /world/tile': room.extend({
    type: text.nullish(), zone: id.nullish(), name: text.nullish(), encounterTable: parts,
    shopId: id.nullish(), npcId: id.nullish(), dungeonId: id.nullish(), requiredItemId: id.nullish(),
    harvest: z.union([z.literal('none'), part]).nullish(),
  }),
  'DELETE /world/tile': room,
  'POST /world/edits': z.looseObject({ edit: part.nullish(), force: z.boolean().optional() }),
  'PUT /world/start-tile': room,
  'PUT /world/guild-war': part,
  'PUT /game-rules': part,
  'POST /world/map': content({
    startTile: z.looseObject({ col: number, row: number }).nullish(),
    worldPosition: z.looseObject({ col: number, row: number }).nullish(),
    parentMapId: id.nullish(),
  }),
  'DELETE /world/map': z.looseObject({ id: id.nullish() }),

  'PUT /monsters/:id': monster,
  'POST /monsters/bulk': z.array(monster),
  'PUT /items/:id': item,
  'POST /items/bulk': z.array(item),
  'PUT /sets/:id': content({ itemIds: z.array(id).nullish(), breakpoints: parts, bonuses: part.nullish() }),
  'PUT /shops/:id': content({ inventory: parts, henchmanIds: z.array(id).nullish(), requiredReputation: part.nullish() }),
  'PUT /henchmen/:id': content({ className: text.nullish(), skillIds: z.array(id).nullish() }),
  'PUT /recipes/:id': content({ ingredients: parts, result: part.nullish(), enhance: part.nullish() }),
  'PUT /npcs/:id': content({ emoji: text.nullish(), greeting: longText.nullish(), questIds: z.array(id).nullish() }),
  'PUT /world-events/:id': content({ description: longText.nullish(), icon: text.nullish(), schedule: part.nullish(), modifiers: part.nullish(), announce: z.boolean().nullish() }),
  'PUT /boss-schedules/:id': content({
    description: longText.nullish(), icon: text.nullish(), tileId: id.nullish(), encounterId: id.nullish(), schedule: part.nullish(),
    announceMinutes: number.nullish(), rewardXp: number.nullish(), rewardGold: number.nullish(), rewards: parts,
  }),
  'PUT /map-scenery/:id': content({ sheet: part.nullish(), shadow: part.nullish(), keepArt: part.nullish(), usualGround: id.nullish(), tints: parts, styles: parts, placed: parts, features: parts }),
  'PUT /cutscenes/:id': content({ triggers: parts, cast: parts, steps: parts, repeat: part.nullish() }),
  'PUT /lore/:id': content({ title: text.nullish(), text: longText.nullish(), series: text.nullish(), order: number.nullish(), icon: text.nullish(), triggers: parts }),
  'PUT /cosmetics/:id': content({ kind: text.nullish(), description: text.nullish(), emoji: text.nullish(), colors: z.array(text).nullish() }),
  'PUT /seasons/:id': content({ description: longText.nullish(), icon: text.nullish(), schedule: part.nullish(), ladders: parts }),
  'PUT /arenas/:id': content({
    description: longText.nullish(), icon: text.nullish(), teamSize: number.nullish(), maxSameClass: number.nullish(), minLevel: number.nullish(), maxLevel: number.nullish(),
    roundMinutes: number.nullish(), rules: part.nullish(), tournaments: parts, closed: z.boolean().nullish(),
  }),
  'PUT /factions/:id': content({
    description: longText.nullish(), icon: text.nullish(), tiers: parts, min: number.nullish(), max: number.nullish(), killFloor: number.nullish(), killCap: number.nullish(), opposes: parts,
  }),
  'PUT /home-plans/:id': content({ description: longText.nullish(), kind: text.nullish(), cols: number.nullish(), rows: number.nullish(), price: number.nullish(), requiredLevel: number.nullish(), blocked: parts }),
  'POST /season-status/end': z.looseObject({ occurrence: text.nullish(), award: z.boolean().nullish() }),
  'PUT /emotes/:id': content({
    icon: text.nullish(), motion: text.nullish(), uses: z.array(text).nullish(), line: text.nullish(), order: number.nullish(),
    defaultFor: z.array(text).nullish(), classArt: z.array(text).nullish(),
  }),
  'PUT /themes/:id': content({ description: text.nullish(), credit: text.nullish(), colors: part.nullish(), corners: text.nullish(), buttons: text.nullish(), chatSide: text.nullish() }),
  'PUT /quests/:id': content({ scope: text.nullish(), objectives: parts, rewards: parts, requiredReputation: part.nullish() }),
  'PUT /dungeons/:id': content({ floors: parts, roguelike: part.nullish() }),
  'PUT /zones/:id': content({ displayName: text.nullish(), levelRange: z.array(number).nullish(), encounterTable: parts }),
  'PUT /encounters/:id': content({ type: text.nullish(), placements: parts }),
  'PUT /tile-types/:id': content({
    icon: text.nullish(), color: text.nullish(), traversable: z.boolean().nullish(), requiredItemId: id.nullish(), look: part.nullish(), harvest: part.nullish(),
    guildHall: z.boolean().nullish(),
  }),
  'PUT /skills/:id': content(),
  'PUT /skill-slots/:className': z.looseObject({ slots: parts }),

  'POST /versions': z.looseObject({ name: text.nullish(), fromVersionId: id.nullish() }),
  'PUT /versions/:id': z.looseObject({ name: text.nullish() }),
  'POST /versions/:id/remove-broken-links': z.looseObject({ type: text.optional(), id: id.optional() }),
  'POST /linked-server/import': z.looseObject({ versionId: id.nullish() }),
  'POST /linked-server/artwork': z.looseObject({ held: z.boolean().nullish() }),
  'POST /versions/:id/schedule': z.looseObject({ runAt: text.nullish() }),
  'PUT /shared-devices': z.looseObject({ emails: z.array(text).nullish(), status: text.nullish(), note: longText.optional() }),
  'PUT /analytics/tutorial-quest': z.looseObject({ questId: id.nullish() }),
};

/** Routes that change something but read nothing from a JSON body. */
export const ADMIN_ROUTES_WITHOUT_BODY: readonly string[] = [
  'DELETE /api-tokens/:id', 'DELETE /oauth-grants/:id', 'DELETE /invite-list/:email',
  'POST /players/:username/deactivate', 'POST /players/:username/reactivate', 'POST /gifts/:id/continue', 'POST /gift-codes/:id/off', 'POST /market/:id/return',
  'DELETE /monsters/:id', 'DELETE /items/:id', 'DELETE /sets/:id', 'DELETE /shops/:id', 'DELETE /henchmen/:id', 'DELETE /recipes/:id',
  'DELETE /npcs/:id', 'DELETE /world-events/:id', 'DELETE /boss-schedules/:id', 'DELETE /map-scenery/:id', 'DELETE /cutscenes/:id', 'DELETE /lore/:id', 'DELETE /themes/:id', 'DELETE /cosmetics/:id', 'DELETE /seasons/:id', 'DELETE /arenas/:id', 'DELETE /factions/:id', 'DELETE /home-plans/:id', 'DELETE /emotes/:id', 'DELETE /theme-submissions/:id', 'DELETE /quests/:id', 'DELETE /dungeons/:id', 'DELETE /zones/:id', 'DELETE /encounters/:id',
  'DELETE /tile-types/:id', 'DELETE /skills/:id', 'DELETE /versions/:id', 'DELETE /deploy-schedule/:id',
  'POST /tile-types/seed', 'POST /skills/seed', 'POST /versions/:id/publish', 'POST /versions/:id/deploy',
  'POST /versions/import',
  'POST /items/:id/artwork', 'DELETE /items/:id/artwork', 'POST /artwork/:kind/:id', 'DELETE /artwork/:kind/:id',
  'POST /assets/:kind/:id', 'DELETE /assets/:kind/:id',
];

export const REDEEM_GIFT_CODE_BODY = z.looseObject({ code: text });

export const AUTH_BODIES = {
  login: z.looseObject({ email: text, inviteCode: text.nullish() }),
  invite: z.looseObject({ code: text }),
  approve: z.looseObject({ token: text }),
  loginCode: z.looseObject({ loginId: text, code: text }),
  username: z.looseObject({ username: text, inviteCode: text.nullish() }),
  appeal: z.looseObject({ email: text, text: longText }),
  visit: z.looseObject({ pass: text, enter: z.boolean() }),
  recall: z.looseObject({ force: z.boolean().optional() }),
};
