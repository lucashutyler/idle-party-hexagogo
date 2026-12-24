import { randomUUID } from 'crypto';
import {
  BOON_CHOICE_MS, MAX_GOLD, MAX_STACK, addToPot, boonBonusesFor, describeBoon, isPotEmpty, potItemCount, potOf, rewardAppliesToClass, rollDungeonRewards,
  rollFloors, rollOffer, runFloors, tallyVotes,
} from '@idle-party-rpg/shared';
import type { DungeonDefinition, DungeonReward, DungeonRunState, RoguelikeRules, RoguelikeRunInfo, RoguelikeRunState, RunFloor, RunPot, SetBonuses } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';
import type { PlayerSession } from './PlayerSession.js';

export interface RoguelikeWorld {
  isOnline(username: string): boolean;
  /** The owner of the party `username` is in. */
  ownerOf(username: string): string | undefined;
  /** What a pot holds that its owner has no room for, or no session to take. */
  mail(username: string, from: string, contents: RunPot): void;
  /** These players' saves have to land together: each of them holds the whole run. */
  paid(usernames: readonly string[]): void;
}

const NO_WORLD: RoguelikeWorld = { isOnline: () => false, ownerOf: () => undefined, mail: () => {}, paid: () => {} };

/** Whether an offer waits for the players or has been settled already. */
export type OfferOutcome = 'open' | 'settled';

/** The drawn floors, boons and pots of roguelike runs. See docs/architecture/combat.md → Roguelike dungeons. */
export class RoguelikeRuns {
  private world = NO_WORLD;

  constructor(private readonly content: ContentStore, private readonly getSession: (username: string) => PlayerSession | undefined) {}

  setWorld(world: RoguelikeWorld): void {
    this.world = world;
  }

  /** What a new run starts with, or undefined for a dungeon with fixed floors. */
  start(dungeon: DungeonDefinition): RoguelikeRunState | undefined {
    if (!dungeon.roguelike) return undefined;
    return { id: randomUUID(), floors: rollFloors(this.drawable(dungeon.roguelike), Math.random), boonIds: [], pot: {} };
  }

  /** False while a band has no encounter left to draw. */
  isReady({ roguelike }: DungeonDefinition): boolean {
    return !roguelike || this.drawable(roguelike).bands.every(band => band.encounterTable.length > 0);
  }

  /** The floor a run is on, or undefined once content no longer has what it needs. */
  floorOf(run: DungeonRunState): RunFloor | undefined {
    const dungeon = this.content.getDungeon(run.dungeonId);
    if (!dungeon || !Number.isInteger(run.currentFloorIndex) || !dungeon.roguelike !== !run.roguelike) return undefined;
    const floor = runFloors(dungeon, run)[run.currentFloorIndex];
    const drawn = run.roguelike?.floors[run.currentFloorIndex]?.encounterId;
    return drawn !== undefined && !this.content.getEncounter(drawn) ? undefined : floor;
  }

  /** The floor whose fight was just won: known even when content has lost its encounter since. */
  floorFought(run: DungeonRunState): RunFloor | undefined {
    return runFloors(this.content.getDungeon(run.dungeonId) ?? { floors: [] }, run)[run.currentFloorIndex];
  }

  bonusesFor(run: DungeonRunState | undefined, className: string | null): SetBonuses | undefined {
    if (!run?.roguelike || !className) return undefined;
    return boonBonusesFor(className, run.roguelike.boonIds, this.content.getDungeon(run.dungeonId)?.roguelike);
  }

  /** `sources[i]` is the monster that dropped `items[i]`. */
  addWinnings(run: RoguelikeRunState, session: PlayerSession, gold: number, items: readonly string[], sources: readonly string[]): void {
    const known = items.flatMap((itemId, i) => {
      const def = this.content.getItem(itemId);
      return def ? [{ itemId, name: def.name, source: sources[i] }] : [];
    });
    addToPot(run, session.username, gold, known.map(({ itemId, source }) => ({ itemId, quantity: 1, monsterId: source })));
    const parts = [...(gold > 0 ? [`${gold} Gold`] : []), ...known.map(({ name }) => name)];
    if (parts.length > 0) session.addLogEntry(`Into the pot: ${parts.join(', ')}`, 'loot');
  }

  addFloorRewards(run: RoguelikeRunState, usernames: Iterable<string>, rewards: readonly DungeonReward[]): void {
    for (const username of usernames) {
      const session = this.getSession(username);
      if (!session) continue;
      const drops = rollDungeonRewards(rewards.filter(reward => rewardAppliesToClass(reward, session.getClassName())))
        .filter(({ itemId, quantity }) => quantity > 0 && this.content.getItem(itemId));
      addToPot(run, username, 0, drops);
      if (drops.length > 0) session.addLogEntry(`Into the pot: ${drops.map(drop => this.label(drop.itemId, drop.quantity)).join(', ')}`, 'loot');
    }
  }

  /** The choice after a floor. A single boon left is taken at once, and with nobody online the choice is made for them. */
  offer(run: DungeonRunState, members: ReadonlySet<string>): OfferOutcome {
    const { roguelike } = run;
    const rules = this.content.getDungeon(run.dungeonId)?.roguelike;
    if (!roguelike || !rules) return 'settled';
    const classes = [...members].flatMap(username => this.getSession(username)?.getClassName() ?? []);
    const boonIds = rollOffer(rules, roguelike.boonIds, classes, Math.random);
    if (boonIds.length === 0) return 'settled';
    roguelike.offer = { id: randomUUID(), boonIds, endsAt: Date.now() + BOON_CHOICE_MS, votes: {} };
    if (boonIds.length > 1 && [...members].some(username => this.world.isOnline(username))) return 'open';
    this.settleOffer(run, members);
    return 'settled';
  }

  /** False when the vote changes nothing: another offer, no such option, or the same vote again. */
  vote(run: DungeonRunState | undefined, username: string, offerId: string, boonId: string): boolean {
    const offer = run?.roguelike?.offer;
    if (!offer || offer.id !== offerId || !offer.boonIds.includes(boonId)) return false;
    if (Object.prototype.hasOwnProperty.call(offer.votes, username) && offer.votes[username] === boonId) return false;
    offer.votes[username] = boonId;
    return true;
  }

  /** With nobody online the clock decides, so one lost connection doesn't cost a lone player the choice. */
  everyoneVoted(run: DungeonRunState | undefined, members: ReadonlySet<string>): boolean {
    const offer = run?.roguelike?.offer;
    if (!offer) return false;
    const online = [...members].filter(username => this.world.isOnline(username));
    return online.length > 0 && online.every(username => Object.prototype.hasOwnProperty.call(offer.votes, username));
  }

  settleOffer(run: DungeonRunState | undefined, members: ReadonlySet<string>): void {
    const roguelike = run?.roguelike;
    const offer = roguelike?.offer;
    if (!run || !roguelike || !offer) return;
    roguelike.offer = undefined;
    const [anyMember] = members;
    const taken = tallyVotes(offer, anyMember === undefined ? undefined : this.world.ownerOf(anyMember));
    const boon = this.content.getDungeon(run.dungeonId)?.roguelike?.boons.find(b => b.id === taken);
    if (!boon) return;
    roguelike.boonIds.push(boon.id);
    for (const username of members) this.getSession(username)?.addLogEntry(`Boon taken: ${boon.name}. ${describeBoon(boon)}`, 'notice');
  }

  /** Pays each member's share, and hands `credit` what reached their bags or mailbox. */
  pay(run: RoguelikeRunState, members: ReadonlySet<string>, from: string, credit: (username: string, pot: RunPot) => void = () => {}): void {
    for (const username of members) {
      const pot = potOf(run, username);
      delete run.pot[username];
      if (isPotEmpty(pot)) continue;
      const session = this.getSession(username);
      const items = Object.entries(pot.items).filter(([itemId]) => this.content.getItem(itemId));
      if (!session?.hasCharacter()) {
        this.world.mail(username, from, { gold: pot.gold, items: Object.fromEntries(items) });
        continue;
      }
      const goldFits = Math.min(pot.gold, Math.max(0, MAX_GOLD - session.getGold()));
      session.grantRewardGold(goldFits);
      const overflow: RunPot = { gold: pot.gold - goldFits, items: {} };
      for (const [itemId, quantity] of items) {
        const fits = Math.min(quantity, Math.max(0, MAX_STACK - session.getInventoryCount(itemId)));
        for (let i = 0; i < fits; i++) session.grantRewardItem(itemId);
        for (const [monsterId, counts] of Object.entries(pot.drops ?? {})) session.noteDrops(monsterId, itemId, counts[itemId] ?? 0);
        if (quantity > fits) {
          overflow.items[itemId] = quantity - fits;
          session.noteRewardMailed(itemId, quantity - fits);
        }
      }
      const won = [...(pot.gold > 0 ? [`+${pot.gold} Gold`] : []), ...items.map(([itemId, quantity]) => this.label(itemId, quantity))];
      if (won.length > 0) session.addLogEntry(`The pot from ${from} is yours: ${won.join(', ')}`, 'loot');
      if (!isPotEmpty(overflow)) {
        this.world.mail(username, from, overflow);
        session.addLogEntry('You can\'t carry all of it. The rest is in your mailbox.', 'notice');
      }
      credit(username, { gold: pot.gold, items: Object.fromEntries(items) });
    }
    this.world.paid([...members]);
  }

  hasPot(run: RoguelikeRunState | undefined, username: string): boolean {
    return !!run && !isPotEmpty(potOf(run, username));
  }

  /** Empties the pots of a run that was lost or left, telling each member who had something in one. */
  lose(run: RoguelikeRunState | undefined, members: Iterable<string>): Map<string, RunPot> {
    const lost = new Map<string, RunPot>();
    if (!run) return lost;
    for (const username of members) {
      const pot = potOf(run, username);
      if (isPotEmpty(pot)) continue;
      lost.set(username, pot);
      const count = potItemCount(pot);
      const parts = [...(pot.gold > 0 ? [`${pot.gold} Gold`] : []), ...(count > 0 ? [`${count} item${count === 1 ? '' : 's'}`] : [])];
      this.getSession(username)?.addLogEntry(`The pot is lost: ${parts.join(' and ')}.`, 'defeat');
    }
    run.pot = {};
    return lost;
  }

  infoFor(run: DungeonRunState, viewer: string): RoguelikeRunInfo | undefined {
    const { roguelike } = run;
    if (!roguelike) return undefined;
    const { offer, boonIds } = roguelike;
    const pot = potOf(roguelike, viewer);
    const twist = roguelike.floors[run.currentFloorIndex]?.twist;
    const votes = Object.entries(offer?.votes ?? {});
    const mine = votes.find(([username]) => username === viewer)?.[1];
    return {
      boons: [...new Set(boonIds)].map(id => ({ id, count: boonIds.filter(taken => taken === id).length })),
      ...(twist ? { twist } : {}),
      ...(offer ? {
        offer: {
          id: offer.id,
          boonIds: offer.boonIds,
          msLeft: Math.max(0, offer.endsAt - Date.now()),
          votes: Object.fromEntries(offer.boonIds.map(id => [id, votes.filter(([, vote]) => vote === id).length])),
          ...(mine !== undefined ? { mine } : {}),
        },
      } : {}),
      pot: { gold: pot.gold, itemCount: potItemCount(pot) },
    };
  }

  private drawable(rules: RoguelikeRules): RoguelikeRules {
    const bands = rules.bands.map(band => ({ ...band, encounterTable: band.encounterTable.filter(({ encounterId }) => this.content.getEncounter(encounterId)) }));
    return { ...rules, bands };
  }

  private label(itemId: string, quantity: number): string {
    const name = this.content.getItem(itemId)?.name ?? itemId;
    return quantity > 1 ? `${name} x${quantity}` : name;
  }
}
