import { factionTierAt, netReputation, reputationRefusal, shopStandingRefusal, standingWith } from '@idle-party-rpg/shared';
import type { AwayStanding, FactionDefinition, FactionOf, FactionUnlock, PricedShop, ReputationChange, ReputationContext, ReputationRequirement, ServerStateMessage, Standings } from '@idle-party-rpg/shared';
import type { WorldCache } from '../network/WorldCache';
import { escapeHtml } from './ItemIcon';
import { setHtml } from './render';

export type FactionCatalog = Pick<WorldCache, 'getFaction' | 'contentGeneration'>;
type StandingState = Pick<ServerStateMessage, 'character'>;

const NAMES_SHOWN = 6;
const DEFAULT_ICON = '🏳️';
const n = (value: number): string => value.toLocaleString('en-US');

function list(names: readonly string[], more: (count: number) => string): string {
  const shown = names.slice(0, NAMES_SHOWN);
  const rest = names.length - shown.length;
  return shown.join(', ') + (rest > 0 ? ` and ${more(rest)}` : '');
}

/** The factions that know this player, by name. */
export function knownFactions(standings: Standings | undefined, factionOf: FactionOf): FactionDefinition[] {
  return Object.keys(standings ?? {})
    .map(factionOf)
    .filter((faction): faction is FactionDefinition => !!faction)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** What a tier opens, one line for each kind of thing. */
export function unlockLines(unlocks: readonly FactionUnlock[], tier: number): string[] {
  const here = unlocks.filter(unlock => unlock.tier === tier);
  const named = (kind: FactionUnlock['kind']) => here.filter(unlock => unlock.kind === kind).map(({ name }) => name);
  const quests = named('quest');
  const goods = new Map<string, string[]>();
  for (const { kind, name, shop } of here) if (kind === 'goods' && shop) goods.set(shop, [...goods.get(shop) ?? [], name]);
  return [
    ...named('title').map(name => `Title: ${name}`),
    ...(quests.length > 0 ? [`${quests.length === 1 ? 'Quest' : 'Quests'}: ${list(quests, count => `${count} more`)}`] : []),
    ...named('shop').map(name => `Buying at ${name}`),
    ...[...goods].map(([shop, names]) => `At ${shop}: ${list(names, count => `${count} more`)}`),
    ...named('dice').map(name => `The dice table at ${name}`),
  ];
}

export function standingText(standing: number): string {
  return `Standing ${n(standing)}${standing < 0 ? ', below zero' : ''}`;
}

export function toNextText(faction: FactionDefinition, standing: number): string {
  const next = faction.tiers[factionTierAt(faction, standing) + 1];
  return next ? `${n(next.at - standing)} more for ${next.name}` : 'The highest rank';
}

/** How far a standing is through its tier, from 0 to 1. */
export function tierProgress(faction: FactionDefinition, standing: number): number {
  const tier = factionTierAt(faction, standing);
  const { at } = faction.tiers[tier];
  const next = faction.tiers[tier + 1];
  return next ? Math.min(1, Math.max(0, (standing - at) / (next.at - at))) : 1;
}

function fightLimitText({ killCap, max }: FactionDefinition, standing: number): string {
  if (killCap >= max || standing >= max) return '';
  if (killCap === 0) return 'Fights can\'t raise it above 0. Quests can.';
  return standing >= killCap ? 'Fights don\'t raise it any more. Quests can.' : `Fights can raise it to ${n(killCap)}. Quests can raise it further.`;
}

const changeText = (amount: number, name: string): string => `${amount > 0 ? '+' : ''}${n(amount)} standing with ${name}`;

/** What a quest does to standings, what its gains cost with rivals included. */
export function questStandingTexts(changes: readonly ReputationChange[], factionOf: FactionOf, nameOf: (id: string) => string): string[] {
  const unloaded = changes.filter(({ factionId }) => !factionOf(factionId));
  return [
    ...[...netReputation(changes, factionOf)].filter(([, amount]) => amount !== 0).map(([id, amount]) => changeText(amount, factionOf(id)!.name)),
    ...unloaded.map(({ factionId, amount }) => changeText(amount, nameOf(factionId))),
  ];
}

/** "+4 with Owls (you lose 50% of it with Rats)". The share, since a fight's kills are added up before it is taken. */
export function killStandingText({ factionId, amount }: ReputationChange, factionOf: FactionOf): string | null {
  const faction = factionOf(factionId);
  if (!faction) return null;
  const costs = amount > 0 ? (faction.opposes ?? []).flatMap(({ factionId: id, percent }) => (factionOf(id) ? [`${percent}% of it with ${factionOf(id)!.name}`] : [])) : [];
  return `${amount > 0 ? '+' : ''}${n(amount)} with ${faction.name}${costs.length > 0 ? ` (you lose ${costs.join(', ')})` : ''}`;
}

function rivalText({ opposes = [] }: FactionDefinition, known: readonly FactionDefinition[]): string {
  const names = opposes.flatMap(({ factionId, percent }) => {
    const rival = known.find(({ id }) => id === factionId);
    return rival ? [`${rival.name} (${percent}% of it)`] : [];
  });
  return names.length > 0 ? `What you gain here you lose with: ${names.join(', ')}.` : '';
}

const linesHtml = (lines: readonly string[]): string => (lines.length > 0 ? `<ul class="faction-opens">${lines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : '');
const noteHtml = (text: string): string => (text ? `<p class="faction-note">${escapeHtml(text)}</p>` : '');

function ranksHtml(faction: FactionDefinition, tier: number, unlocks: readonly FactionUnlock[], open: boolean): string {
  const rows = faction.tiers.map(({ name, at }, i) => `<li class="faction-rank"${i === tier ? ' aria-current="true"' : ''}>
      <div class="faction-rank-head"><span class="faction-rank-name">${escapeHtml(name)}</span><span class="faction-rank-at">${i === tier ? 'You are here' : `from ${n(at)}`}</span></div>
      ${linesHtml(unlockLines(unlocks, i))}
    </li>`).join('');
  return `<details class="faction-ranks" data-faction-ranks="${escapeHtml(faction.id)}"${open ? ' open' : ''}><summary>All ranks</summary><ol>${rows}</ol></details>`;
}

function cardHtml(faction: FactionDefinition, standing: number, unlocks: readonly FactionUnlock[], known: readonly FactionDefinition[], open: boolean): string {
  const tier = factionTierAt(faction, standing);
  const next = faction.tiers[tier + 1];
  const opens = next ? unlockLines(unlocks, tier + 1) : [];
  return `<section class="faction-card" data-faction="${escapeHtml(faction.id)}" aria-label="${escapeHtml(faction.name)}">
    <div class="faction-head">
      <span class="faction-icon" aria-hidden="true">${escapeHtml(faction.icon ?? DEFAULT_ICON)}</span>
      <h2 class="faction-name">${escapeHtml(faction.name)}</h2>
      <span class="faction-tier">${escapeHtml(faction.tiers[tier].name)}</span>
    </div>
    <p class="faction-desc">${escapeHtml(faction.description)}</p>
    <div class="faction-numbers"><span class="faction-standing"></span><span class="faction-next"></span></div>
    <div class="faction-bar" aria-hidden="true"><div class="faction-fill"></div></div>
    ${noteHtml(fightLimitText(faction, standing))}
    ${opens.length > 0 ? `<div class="faction-at-next">At ${escapeHtml(next.name)}</div>${linesHtml(opens)}` : ''}
    ${noteHtml(rivalText(faction, known))}
    ${ranksHtml(faction, tier, unlocks, open)}
  </section>`;
}

/** Hero, Factions. Fights move standings all the time, so the numbers change in place and the cards are only rebuilt when something else does. */
export class FactionsPane {
  private key = '';
  private readonly open = new Set<string>();

  constructor(private readonly root: HTMLElement, private readonly catalog: FactionCatalog) {
    root.addEventListener('toggle', (e) => {
      const details = e.target as HTMLDetailsElement;
      const id = details.dataset?.factionRanks;
      if (id === undefined) return;
      if (details.open) this.open.add(id);
      else this.open.delete(id);
    }, true);
  }

  /** Returns whether there is anything to show. */
  update(state: Pick<ServerStateMessage, 'character' | 'factionUnlocks'>): boolean {
    const standings = state.character?.reputation;
    const known = knownFactions(standings, id => this.catalog.getFaction(id));
    const at = (id: string) => standingWith(standings ?? {}, id);
    const key = JSON.stringify([this.catalog.contentGeneration, known.map(f => [f.id, factionTierAt(f, at(f.id)), at(f.id) >= f.killCap, at(f.id) >= f.max]), state.factionUnlocks]);
    if (key !== this.key) {
      this.key = key;
      const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-faction-ranks]');
      const focusedId = focused && this.root.contains(focused) ? focused.dataset.factionRanks : undefined;
      setHtml(this.root, known.map(f => cardHtml(f, at(f.id), state.factionUnlocks?.[f.id] ?? [], known, this.open.has(f.id))).join(''));
      if (focusedId !== undefined) this.card(focusedId)?.querySelector('summary')?.focus({ preventScroll: true });
    }
    for (const faction of known) this.patch(faction, at(faction.id));
    return known.length > 0;
  }

  private card(id: string): HTMLElement | undefined {
    return [...this.root.querySelectorAll<HTMLElement>('.faction-card')].find(card => card.dataset.faction === id);
  }

  private patch(faction: FactionDefinition, standing: number): void {
    const card = this.card(faction.id);
    if (!card) return;
    const write = (selector: string, text: string) => {
      const el = card.querySelector(selector)!;
      if (el.textContent !== text) el.textContent = text;
    };
    write('.faction-standing', standingText(standing));
    write('.faction-next', toNextText(faction, standing));
    card.querySelector<HTMLElement>('.faction-fill')!.style.transform = `scaleX(${tierProgress(faction, standing).toFixed(3)})`;
  }
}

/** A gate on a faction this page couldn't load is left for the server to answer. */
function readable(gates: readonly (ReputationRequirement | undefined)[], { factionOf }: ReputationContext): boolean {
  return gates.every(gate => !gate || factionOf(gate.factionId));
}

export function reputationOf(state: StandingState | null | undefined, catalog: Pick<WorldCache, 'getFaction'>): ReputationContext {
  return { standings: state?.character?.reputation ?? {}, factionOf: id => catalog.getFaction(id) };
}

/** Why this player can't use the shop, or this line of it, or null. */
export function shopLock(shop: Pick<PricedShop, 'requiredReputation'>, line: { requiredReputation?: ReputationRequirement } | undefined, reputation: ReputationContext): string | null {
  return readable([shop.requiredReputation, line?.requiredReputation], reputation) ? shopStandingRefusal(shop, line, reputation) : null;
}

export function standingLock(required: ReputationRequirement | undefined, reputation: ReputationContext): string | null {
  return readable([required], reputation) ? reputationRefusal(required, reputation) : null;
}

/** "Your standing is 240 of 500." */
export function lockProgressText(required: ReputationRequirement | undefined, { standings, factionOf }: ReputationContext): string {
  const at = required && factionOf(required.factionId)?.tiers[required.tier]?.at;
  return at === undefined ? '' : `Your standing is ${n(standingWith(standings, required!.factionId))} and it takes ${n(at)}.`;
}

const RECAP_STANDINGS = 5;

/** Net changes only: a standing that went up and down again isn't news. New ranks come first, then the biggest moves. */
export function recapStandings(standings: readonly AwayStanding[] = []): { lines: { name: string; text: string }[]; more: number } {
  const newRank = ({ tierFrom, tierTo }: AwayStanding) => tierFrom !== tierTo;
  const moved = standings.filter(({ from, to }) => from !== to)
    .sort((a, b) => Number(newRank(b)) - Number(newRank(a)) || Math.abs(b.to - b.from) - Math.abs(a.to - a.from));
  const lines = moved.slice(0, RECAP_STANDINGS).map((entry) => {
    const { name, from, to, tierTo } = entry;
    const rank = newRank(entry) ? (to > from ? `, up to ${tierTo}` : `, down to ${tierTo}`) : '';
    return { name, text: `${to > from ? '+' : ''}${n(to - from)}${rank}` };
  });
  return { lines, more: moved.length - lines.length };
}
