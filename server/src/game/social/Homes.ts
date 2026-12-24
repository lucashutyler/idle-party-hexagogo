import { DEFAULT_HOME_VISITORS, MAX_HOME_PIECES, countPieces } from '@idle-party-rpg/shared';
import type {
  HomeEdit, HomeHereRow, HomePlanDefinition, HomeState, HomeVisitors, ItemDefinition, OwnHome, PlayerProfileMessage, ServerHomeInvitedMessage, ServerHomeViewMessage,
  ServerHomesMessage, ServerStateMessage, WorldTileDefinition,
} from '@idle-party-rpg/shared';
import type { ContentStore } from '../ContentStore.js';
import { homeRooms, planOfKind } from '../HomeContent.js';
import type { PlayerSaveData } from '../GameStateStore.js';
import { editFloor, readHome, settleHome } from '../HomeKeeping.js';
import type { PieceSource } from '../HomeKeeping.js';
import type { PlayerSession } from '../PlayerSession.js';
import { renameInSet, renameMapKey, renamed } from '../UsernameKeyed.js';
import type { UsernameKeyed } from '../UsernameKeyed.js';
import { RequestLimiter } from './ChatRateLimiter.js';

export const HOME_EDIT_LIMIT = { limit: 60, windowMs: 60_000 };
export const HOME_VISIT_LIMIT = { limit: 20, windowMs: 60_000 };
export const HOME_INVITE_LIMIT = { limit: 10, windowMs: 10 * 60_000 };

export const CANT_VISIT = "You can't visit that home.";
export const CANT_INVITE = "You can't invite them to your home.";
export const TOO_MANY_HOME_EDITS = "You've changed your home a lot. Wait a minute.";
export const TOO_MANY_HOME_VISITS = "You've visited a lot of homes. Wait a minute.";
export const TOO_MANY_HOME_INVITES = "You've sent a lot of invites. Try again in a few minutes.";
const NO_HOME = "You don't have a home yet.";
const STORED_TOO_FULL = `Your home already stores more than ${MAX_HOME_PIECES} pieces. Place some or put them in your bags first.`;

function tryTake(limits: RequestLimiter, username: string): boolean {
  if (!limits.allows(username)) return false;
  limits.take(username);
  return true;
}

type HomeSession = Pick<PlayerSession,
  'getHome' | 'setHome' | 'hasCharacter' | 'getLevel' | 'getClassName' | 'getGold' | 'deductGold' | 'takeFromBank' | 'giveToHome' | 'getInventoryCount' | 'addLogEntry' | 'isTileIdUnlocked'>;

/** What homes ask of the game. */
export interface HomeWorld {
  content: Pick<ContentStore, 'contentEpoch' | 'getWorld' | 'getTileType' | 'getHomePlan' | 'getItem'>;
  session(username: string): HomeSession | undefined;
  /** The frozen save of an owner in another world. */
  awaySave?(username: string): Readonly<PlayerSaveData> | undefined;
  /** The room their party stands in. Undefined in a dungeon. */
  roomOf(username: string): string | undefined;
  isOnline(username: string): boolean;
  friendsAndGuildmates(username: string): Iterable<string>;
  ties(a: string, b: string): { isFriend: boolean; isGuildmate: boolean };
  /** Either way. */
  isBlocked(a: string, b: string): boolean;
  /** In another world. */
  isAway?(username: string): boolean;
  hasUnreadInvite(username: string, from: string): boolean;
  invite(username: string, from: string, room: WorldTileDefinition | undefined): void;
  push(username: string, message: ServerHomesMessage | ServerHomeViewMessage | ServerHomeInvitedMessage): void;
  refresh(username: string): void;
}

/** Player homes and who is looking around in them. See docs/architecture/social.md → Homes. */
export class Homes implements UsernameKeyed {
  /** Visitor to the owner, and who they were last shown inside. In memory only. */
  private readonly visits = new Map<string, { owner: string; inside: string }>();
  /** Players with the homes window open, who hear of each change to their own home. */
  private readonly watching = new Set<string>();
  private readonly settled = new WeakMap<HomeState, number>();
  /** What visitors see of a home in a frozen save, which stays as it is. */
  private readonly awayCopies = new WeakMap<HomeState, HomeState>();
  private seenEpoch: number;
  private readonly editLimits = new RequestLimiter(HOME_EDIT_LIMIT);
  private readonly visitLimits = new RequestLimiter(HOME_VISIT_LIMIT);
  private readonly inviteLimits = new RequestLimiter(HOME_INVITE_LIMIT);

  constructor(private readonly world: HomeWorld) {
    this.seenEpoch = world.content.contentEpoch;
  }

  rename(oldUsername: string, newUsername: string): void {
    renameMapKey(this.visits, oldUsername, newUsername);
    for (const [visitor, { owner }] of this.visits) this.visits.set(visitor, { owner: renamed(owner, oldUsername, newUsername), inside: '' });
    renameInSet(this.watching, oldUsername, newUsername);
    for (const limits of [this.editLimits, this.visitLimits, this.inviteLimits]) limits.rename(oldUsername, newUsername);
  }

  /** For the state: what the player's own home is called. */
  ownHome(username: string): ServerStateMessage['home'] {
    const home = this.homeOf(username);
    if (!home) return undefined;
    const name = this.planOf(home)?.name;
    return name === undefined ? {} : { name };
  }

  /** Opens the window: what is here, and the player's own home. */
  open(username: string): ServerHomesMessage {
    this.watching.add(username);
    this.showWhoIsInside();
    return this.page(username);
  }

  /** The page for staff who only look: no window counts as open. */
  look(username: string): ServerHomesMessage {
    return this.page(username);
  }

  /** The window was closed: ends a visit too. */
  leave(username: string): void {
    this.watching.delete(username);
    this.endVisit(username, false);
    this.showWhoIsInside();
  }

  /** Returns why it was refused, or null. */
  claim(username: string, planId: string, seenPrice: number): string | null {
    const session = this.world.session(username);
    if (!session?.hasCharacter()) return 'Pick a class first.';
    const plan = this.plansAt(username).find(({ id }) => id === planId);
    if (!plan) return "That home isn't here.";
    const home = this.homeOf(username);
    if (home?.planId === planId) return 'You already live here.';
    if (home && countPieces(home.stored) > MAX_HOME_PIECES) return STORED_TOO_FULL;
    if (session.getLevel() < (plan.requiredLevel ?? 1)) return `You need level ${plan.requiredLevel} to live here.`;
    if (plan.price !== seenPrice) {
      this.repaint(username);
      return 'The price has changed. Look again.';
    }
    if (plan.price > 0 && !session.deductGold(plan.price, 'gold_homes')) return `You need ${(plan.price - session.getGold()).toLocaleString('en-US')} more gold.`;
    const next = home ?? { planId, placed: [], stored: [], visitors: DEFAULT_HOME_VISITORS };
    next.planId = planId;
    session.setHome(next);
    this.settle(next);
    session.addLogEntry(`You moved into ${plan.name}.`, 'unlock');
    this.checkVisits();
    this.changed(username);
    return null;
  }

  /** Works from anywhere. Returns why it was refused, or null. */
  edit(username: string, edit: HomeEdit): string | null {
    const session = this.world.session(username);
    const home = this.homeOf(username);
    if (!session || !home) return NO_HOME;
    if (!tryTake(this.editLimits, username)) return TOO_MANY_HOME_EDITS;
    const refusal = editFloor(home, this.planOf(home), edit, id => this.world.content.getItem(id), this.bagsOf(session));
    if (refusal === null) this.changed(username);
    return refusal;
  }

  setVisitors(username: string, visitors: HomeVisitors): string | null {
    const home = this.homeOf(username);
    if (!home) return NO_HOME;
    if (home.visitors === visitors) return null;
    home.visitors = visitors;
    this.checkVisits();
    this.repaint(username);
    return null;
  }

  visit(username: string, owner: string): string | null {
    if (!tryTake(this.visitLimits, username)) return TOO_MANY_HOME_VISITS;
    if (!this.canVisit(username, owner)) return CANT_VISIT;
    const before = this.visits.get(username)?.owner;
    this.visits.set(username, { owner, inside: '' });
    if (before !== undefined && before !== owner) this.repaint(before);
    this.repaint(owner);
    this.showWhoIsInside();
    return null;
  }

  /** Friends and guildmates who may come in. */
  invite(username: string, target: string): string | null {
    const home = this.homeOf(username);
    if (!home) return NO_HOME;
    const { isFriend, isGuildmate } = this.world.ties(username, target);
    if (username === target || (!isFriend && !isGuildmate) || !this.admits(target, username)) return CANT_INVITE;
    if (this.world.isAway?.(target)) return `${target} is away. Try again when they're back.`;
    if (!tryTake(this.inviteLimits, username)) return TOO_MANY_HOME_INVITES;
    if (!this.world.hasUnreadInvite(target, username)) this.world.invite(target, username, this.addressFor(target, home, this.world.roomOf(username)));
    this.world.push(username, { type: 'home_invited', username: target });
    return null;
  }

  /** For `owner`'s profile, when their home lets the viewer in. */
  profileOf(viewer: string, owner: string): PlayerProfileMessage['home'] {
    const home = viewer === owner ? undefined : this.homeOf(owner);
    if (!home || !this.admits(viewer, owner)) return undefined;
    if (this.canVisit(viewer, owner)) return { here: true };
    const room = this.addressFor(viewer, home);
    return room && { roomId: room.id };
  }

  /** The player left the game, or their last connection closed. */
  gone(username: string): void {
    this.leave(username);
    this.checkVisits();
  }

  /** Ends every visit that wouldn't be let in now, and tells the others who came or went. */
  checkVisits(): void {
    for (const [visitor, { owner }] of [...this.visits]) if (!this.canVisit(visitor, owner)) this.endVisit(visitor, true);
    this.showWhoIsInside();
  }

  tick(): void {
    this.checkVisits();
    if (this.seenEpoch === this.world.content.contentEpoch) return;
    this.seenEpoch = this.world.content.contentEpoch;
    for (const owner of new Set([...[...this.visits.values()].map(({ owner }) => owner), ...this.watching])) this.repaint(owner);
  }

  private bagsOf(session: HomeSession): PieceSource {
    const itemOf = (id: string) => this.world.content.getItem(id);
    return {
      place: 'home',
      takeOne: itemId => session.giveToHome(itemId),
      putBack: (itemId, most) => {
        let taken = 0;
        while (itemOf(itemId) && taken < most && session.takeFromBank(itemId, 1)) taken++;
        return taken;
      },
      noRoomFor: itemId => {
        const item = itemOf(itemId);
        return item ? `Your bags have no room for another ${item.name}.` : "That isn't in the game right now.";
      },
      storedTooFull: STORED_TOO_FULL,
    };
  }

  private homeOf(username: string): HomeState | undefined {
    const session = this.world.session(username);
    const home = session ? session.getHome() : this.awayHomeOf(username);
    if (home && this.settled.get(home) !== this.world.content.contentEpoch) this.settle(home);
    return home;
  }

  private awayHomeOf(username: string): HomeState | undefined {
    const frozen = this.world.awaySave?.(username)?.home;
    if (!frozen) return undefined;
    const copy = this.awayCopies.get(frozen) ?? readHome(frozen, username);
    if (copy) this.awayCopies.set(frozen, copy);
    return copy;
  }

  private settle(home: HomeState): void {
    const { content } = this.world;
    settleHome(home, this.planOf(home), id => content.getItem(id));
    this.settled.set(home, content.contentEpoch);
  }

  private planOf({ planId }: HomeState): HomePlanDefinition | undefined {
    return planOfKind(this.world.content, planId, 'player');
  }

  private plansAt(username: string): readonly HomePlanDefinition[] {
    const roomId = this.world.roomOf(username);
    return (roomId !== undefined && homeRooms(this.world.content).plansIn.get(roomId)) || [];
  }

  /** Where the home is for `username`: `preferred` if it is one of its rooms, else one they have found. */
  private addressFor(username: string, { planId }: HomeState, preferred = this.world.roomOf(username)): WorldTileDefinition | undefined {
    const session = this.world.session(username);
    const rooms = (homeRooms(this.world.content).roomsOf.get(planId) ?? []).filter(({ id }) => session?.isTileIdUnlocked(id));
    return rooms.find(({ id }) => id === preferred) ?? rooms[0];
  }

  /** Whether the owner's setting and any block let the viewer in, wherever both are. */
  private admits(viewer: string, owner: string): boolean {
    const home = this.homeOf(owner);
    if (!home || !homeRooms(this.world.content).roomsOf.has(home.planId) || this.world.isBlocked(viewer, owner)) return false;
    if (home.visitors === 'nobody') return false;
    if (home.visitors === 'everyone') return true;
    const { isFriend, isGuildmate } = this.world.ties(viewer, owner);
    return isFriend || (home.visitors === 'known' && isGuildmate);
  }

  private canVisit(viewer: string, owner: string): boolean {
    if (viewer === owner || !this.world.isOnline(viewer) || !this.world.session(viewer)?.hasCharacter()) return false;
    const planId = this.homeOf(owner)?.planId;
    return this.plansAt(viewer).some(({ id }) => id === planId) && this.admits(viewer, owner);
  }

  /** Who `reader` can see in the home, the owner included when they are in its window and at its room. */
  private inside(owner: string, reader: string): string[] {
    const people = [...this.visits].flatMap(([visitor, visit]) => (visit.owner === owner ? [visitor] : []));
    const planId = this.world.session(owner)?.getHome()?.planId;
    if (this.watching.has(owner) && !this.visits.has(owner) && this.plansAt(owner).some(({ id }) => id === planId)) people.unshift(owner);
    return people.filter(name => name !== reader && !this.world.isBlocked(name, reader));
  }

  private endVisit(username: string, tell: boolean): void {
    const owner = this.visits.get(username)?.owner;
    if (owner === undefined) return;
    this.visits.delete(username);
    if (tell) this.world.push(username, { type: 'home_view', view: null });
    this.repaint(owner);
  }

  private changed(username: string): void {
    this.world.refresh(username);
    this.repaint(username);
  }

  private repaint(owner: string): void {
    if (this.watching.has(owner)) this.world.push(owner, this.page(owner));
    this.repaintVisitors(owner);
  }

  /** An owner comes and goes without a visit: repaints the visitors whose list of people is out of date. */
  private showWhoIsInside(): void {
    const outdated = [...this.visits].filter(([visitor, { owner, inside }]) => inside !== this.inside(owner, visitor).join());
    for (const owner of new Set(outdated.map(([, visit]) => visit.owner))) this.repaintVisitors(owner);
  }

  private repaintVisitors(owner: string): void {
    const home = this.homeOf(owner);
    const plan = home && this.planOf(home);
    if (!home || !plan) return;
    const { id, name, cols, rows, blocked } = plan;
    for (const [visitor, visit] of this.visits) {
      if (visit.owner !== owner) continue;
      const inside = this.inside(owner, visitor);
      visit.inside = inside.join();
      this.world.push(visitor, {
        type: 'home_view',
        view: { owner, plan: { id, name, cols, rows, ...(blocked ? { blocked } : {}) }, placed: home.placed, inside },
        itemDefinitions: this.definitions(home.placed.map(({ itemId }) => itemId)),
      });
    }
  }

  private page(username: string): ServerHomesMessage {
    const home = this.homeOf(username);
    return {
      type: 'homes',
      plans: [...this.plansAt(username)],
      homes: this.homesHere(username),
      ...(home ? { mine: this.ownView(username, home) } : {}),
      itemDefinitions: this.definitions([...home?.placed ?? [], ...home?.stored ?? []].map(({ itemId }) => itemId)),
    };
  }

  private ownView(username: string, home: HomeState): OwnHome {
    const plan = this.planOf(home);
    const room = this.addressFor(username, home);
    return {
      ...(plan ? { plan } : {}),
      placed: home.placed,
      stored: home.stored,
      visitors: home.visitors,
      inside: this.inside(username, username),
      ...(plan && !homeRooms(this.world.content).roomsOf.has(plan.id) ? { nowhere: true } : {}),
      ...(room ? { roomId: room.id } : {}),
      ...(room && room.id === this.world.roomOf(username) ? { here: true } : {}),
    };
  }

  private homesHere(username: string): HomeHereRow[] {
    return [...new Set(this.world.friendsAndGuildmates(username))].filter(owner => this.canVisit(username, owner)).sort((a, b) => a.localeCompare(b)).map(owner => {
      const session = this.world.session(owner);
      const character = this.world.awaySave?.(owner)?.character;
      const className = session ? session.getClassName() : character?.className;
      return { username: owner, ...(className ? { className } : {}), level: session?.getLevel() ?? character?.level ?? 1, planName: this.planOf(this.homeOf(owner)!)!.name };
    });
  }

  private definitions(itemIds: readonly string[]): Record<string, ItemDefinition> {
    return Object.fromEntries([...new Set(itemIds)].flatMap(id => {
      const item = this.world.content.getItem(id);
      return item ? [[id, item]] : [];
    }));
  }
}
