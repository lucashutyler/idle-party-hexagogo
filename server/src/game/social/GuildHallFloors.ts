import { MAX_HOME_PIECES, countPieces } from '@idle-party-rpg/shared';
import type { FurnishedFloor, GuildHallFloor, GuildHallFurnishing, HomeEdit, HomePlanDefinition, ItemDefinition, ServerGuildHallFloorMessage } from '@idle-party-rpg/shared';
import type { ContentStore } from '../ContentStore.js';
import { homeRooms, isFurniture, planOfKind } from '../HomeContent.js';
import { editFloor, settleHome } from '../HomeKeeping.js';
import type { PieceSource } from '../HomeKeeping.js';
import { renameMapKey } from '../UsernameKeyed.js';
import type { UsernameKeyed } from '../UsernameKeyed.js';
import { RequestLimiter } from './ChatRateLimiter.js';
import type { GuildBanks } from './GuildBank.js';
import type { GuildData } from './GuildStore.js';
import { ANOTHER_GUILD } from './GuildLevels.js';
import { NOT_IN_A_GUILD, RANK_REFUSALS } from './GuildSystem.js';
import type { GuildSystem } from './GuildSystem.js';

export const HALL_EDIT_LIMIT = { limit: 60, windowMs: 60_000 };

export const TOO_MANY_HALL_EDITS = "You've changed the guild hall a lot. Wait a minute.";
export const CANT_LOOK_AROUND = "You can't look around in that guild hall.";
const NO_FLOOR = 'Your guild hall has no floor yet.';
const STORED_TOO_FULL = `The guild hall already stores more than ${MAX_HOME_PIECES} pieces. Place some or put them in the guild bank first.`;

/** What guild hall floors ask of the game. */
export interface HallWorld {
  content: Pick<ContentStore, 'contentEpoch' | 'getWorld' | 'getTileType' | 'getHomePlan' | 'getItem'>;
  guilds: Pick<GuildSystem, 'getGuild' | 'getPlayerGuild' | 'allows' | 'record'>;
  banks: GuildBanks;
  levelOf(guild: GuildData): number;
  /** Id of the look the guild chose. */
  styleOf(guild: GuildData): string | undefined;
  /** The guild whose copy of a hall the player stands in, or ''. */
  hallOf(username: string): string;
  /** The room their party stands in. Undefined in a dungeon. */
  roomOf(username: string): string | undefined;
  spent(guild: GuildData, gold: number): void;
  push(username: string, message: ServerGuildHallFloorMessage): void;
  /** Sends the state to the guild's members, and to whoever stands in its hall. */
  refresh(guild: GuildData): void;
}

/** The floors guilds lay in their halls, and who is looking at one. See docs/architecture/social.md → Furnishing the guild hall. */
export class GuildHallFloors implements UsernameKeyed {
  /** Viewer to the guild whose hall they look at, and what they were sent. In memory only. */
  private readonly viewers = new Map<string, { guildId: string; sent: string }>();
  private readonly settled = new WeakMap<FurnishedFloor, number>();
  private readonly editLimits = new RequestLimiter(HALL_EDIT_LIMIT);

  constructor(private readonly world: HallWorld) {}

  rename(oldUsername: string, newUsername: string): void {
    renameMapKey(this.viewers, oldUsername, newUsername);
    this.editLimits.rename(oldUsername, newUsername);
  }

  /** Whether `username`, who stands in this guild's hall, finds something there to look at or to do. */
  hasFloorFor(username: string, guild: GuildData): boolean {
    if (this.planOf(guild)) return true;
    return this.mayFurnish(username, guild) && (this.plansAt(username, guild).length > 0 || guild.hall !== undefined);
  }

  /** Whether `username` can open their guild's hall from anywhere. */
  canFurnishFromAfar(username: string, guild: GuildData): boolean {
    return guild.hall !== undefined && this.mayFurnish(username, guild);
  }

  /** Opens the window. Returns why it was refused, or null. */
  open(username: string, guildId: string): string | null {
    const message = this.messageFor(username, guildId);
    if (!message) {
      this.viewers.delete(username);
      return CANT_LOOK_AROUND;
    }
    this.viewers.set(username, { guildId, sent: JSON.stringify(message) });
    this.world.push(username, message);
    return null;
  }

  /** The page for staff who only look: no window counts as open. */
  look(username: string, guildId: string): ServerGuildHallFloorMessage | string {
    return this.messageFor(username, guildId) ?? CANT_LOOK_AROUND;
  }

  leave(username: string): void {
    this.viewers.delete(username);
  }

  /** Needs the party in the guild's own hall, in a room with that floor. Returns why it was refused, or null. */
  lay(username: string, guildId: string, planId: string, seenPrice: number): string | null {
    const guild = this.furnishedBy(username, guildId);
    if (typeof guild === 'string') return guild;
    const plan = this.plansAt(username, guild).find(({ id }) => id === planId);
    if (!plan) return "That floor isn't here.";
    const hall = this.floorOf(guild);
    if (hall?.planId === planId) return 'Your guild hall already has that floor.';
    if (hall && countPieces(hall.stored) > MAX_HOME_PIECES) return STORED_TOO_FULL;
    if (this.world.levelOf(guild) < (plan.requiredLevel ?? 1)) return `Your guild needs level ${plan.requiredLevel} for this floor.`;
    if (plan.price !== seenPrice) {
      this.repaint();
      return 'The price has changed. Look again.';
    }
    if (plan.price > 0) {
      const missing = plan.price - this.world.banks.held(guild, null);
      if (missing > 0) return `The guild bank needs ${missing.toLocaleString('en-US')} more gold.`;
      const move = { itemId: null, amount: plan.price };
      const refusal = this.world.banks.withdrawRefusal(guild, username, move);
      if (refusal) return refusal;
      this.world.banks.withdraw(guild, username, move, 'to_hall');
      this.world.spent(guild, plan.price);
    }
    const next = hall ?? { planId, placed: [], stored: [] };
    next.planId = planId;
    guild.hall = next;
    this.settle(next);
    this.world.guilds.record(guild, { kind: 'hall', actor: username, detail: plan.name, ...(plan.price > 0 ? { gold: plan.price } : {}) });
    this.changed(guild);
    return null;
  }

  /** Works from anywhere. Returns why it was refused, or null. */
  edit(username: string, guildId: string, edit: HomeEdit): string | null {
    const guild = this.furnishedBy(username, guildId);
    if (typeof guild === 'string') return guild;
    const hall = this.floorOf(guild);
    if (!hall) return NO_FLOOR;
    if (!this.editLimits.allows(username)) return TOO_MANY_HALL_EDITS;
    this.editLimits.take(username);
    const refusal = editFloor(hall, this.planOf(guild), edit, this.itemOf, this.bankOf(username, guild));
    if (refusal === null) this.changed(guild);
    return refusal;
  }

  /** Sends every open window what has changed in it, and closes those whose player can't look around any more. */
  repaint(): void {
    for (const [username, viewer] of [...this.viewers]) {
      const message = this.messageFor(username, viewer.guildId);
      if (!message) {
        this.viewers.delete(username);
        this.world.push(username, { type: 'guild_hall_floor', hall: null });
        continue;
      }
      const sent = JSON.stringify(message);
      if (sent === viewer.sent) continue;
      viewer.sent = sent;
      this.world.push(username, message);
    }
  }

  private changed(guild: GuildData): void {
    this.world.refresh(guild);
    this.repaint();
  }

  private readonly itemOf = (id: string): ItemDefinition | undefined => this.world.content.getItem(id);

  private bankOf(username: string, guild: GuildData): PieceSource {
    const { banks } = this.world;
    const move = (itemId: string, amount: number) => ({ itemId, amount, itemName: this.itemOf(itemId)?.name ?? itemId });
    return {
      place: 'guild hall',
      takeOne: itemId => {
        if (banks.held(guild, itemId) < 1) return "That isn't in the guild bank any more.";
        banks.furnish(guild, username, move(itemId, 1));
        return null;
      },
      putBack: (itemId, most) => {
        const amount = Math.min(most, banks.roomFor(guild, itemId));
        if (amount > 0) banks.deposit(guild, username, move(itemId, amount), 'from_hall');
        return amount;
      },
      noRoomFor: itemId => banks.depositRefusal(guild, move(itemId, 1)) ?? 'The guild bank is full.',
      storedTooFull: STORED_TOO_FULL,
    };
  }

  private furnishedBy(username: string, guildId: string): GuildData | string {
    const guild = this.world.guilds.getPlayerGuild(username);
    if (!guild) return NOT_IN_A_GUILD;
    if (guild.info.id !== guildId) return ANOTHER_GUILD;
    return this.mayFurnish(username, guild) ? guild : RANK_REFUSALS.hall;
  }

  private mayFurnish(username: string, guild: GuildData): boolean {
    return this.world.guilds.getPlayerGuild(username) === guild && this.world.guilds.allows(guild, username, 'hall');
  }

  private plansAt(username: string, guild: GuildData): readonly HomePlanDefinition[] {
    const roomId = this.world.hallOf(username) === guild.info.id ? this.world.roomOf(username) : undefined;
    return (roomId !== undefined && homeRooms(this.world.content).hallPlansIn.get(roomId)) || [];
  }

  private floorOf(guild: GuildData): FurnishedFloor | undefined {
    if (guild.hall && this.settled.get(guild.hall) !== this.world.content.contentEpoch) this.settle(guild.hall);
    return guild.hall;
  }

  private settle(hall: FurnishedFloor): void {
    settleHome(hall, planOfKind(this.world.content, hall.planId, 'guild'), this.itemOf);
    this.settled.set(hall, this.world.content.contentEpoch);
  }

  private planOf({ hall }: GuildData): HomePlanDefinition | undefined {
    return hall && planOfKind(this.world.content, hall.planId, 'guild');
  }

  /** Null when the player may not look around there. */
  private messageFor(username: string, guildId: string): ServerGuildHallFloorMessage | null {
    const guild = this.world.guilds.getGuild(guildId);
    if (!guild) return null;
    const isThere = this.world.hallOf(username) === guildId;
    if (isThere ? !this.hasFloorFor(username, guild) : !this.canFurnishFromAfar(username, guild)) return null;
    const hall = this.floorOf(guild);
    const furnish = this.mayFurnish(username, guild) ? this.furnishing(username, guild, hall) : undefined;
    const plan = this.planOf(guild);
    const styleId = this.world.styleOf(guild);
    const floor: GuildHallFloor = {
      guildId, guildName: guild.info.name, placed: hall?.placed ?? [],
      ...(styleId ? { styleId } : {}),
      ...(plan ? { plan: { id: plan.id, name: plan.name, cols: plan.cols, rows: plan.rows, ...(plan.blocked ? { blocked: plan.blocked } : {}) } } : {}),
      ...(furnish ? { furnish } : {}),
    };
    const shown = [...floor.placed, ...furnish?.stored ?? [], ...furnish?.bank ?? []].map(({ itemId }) => itemId);
    return { type: 'guild_hall_floor', hall: floor, itemDefinitions: Object.fromEntries([...new Set(shown)].flatMap(id => (this.itemOf(id) ? [[id, this.itemOf(id)!]] : []))) };
  }

  private furnishing(username: string, guild: GuildData, hall: FurnishedFloor | undefined): GuildHallFurnishing {
    return {
      stored: hall?.stored ?? [],
      bank: (guild.bank?.items ?? []).filter(({ itemId }) => {
        const item = this.itemOf(itemId);
        return item !== undefined && isFurniture(item);
      }),
      plans: [...this.plansAt(username, guild)],
      ...(hall ? { laid: true } : {}),
      bankGold: this.world.banks.held(guild, null),
      goldLeft: this.world.banks.leftToday(guild, username).gold,
      guildLevel: this.world.levelOf(guild),
    };
  }
}
