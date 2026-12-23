import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AwayStanding, FactionDefinition, FactionUnlock, ServerStateMessage, Standings } from '@idle-party-rpg/shared';
import { FactionsPane, recapStandings, shopLock, standingText, tierProgress, toNextText, unlockLines } from '../src/ui/factions';

const OWLS: FactionDefinition = {
  id: 'owls', name: 'Owls <&> Co', description: 'Hoot.', min: -100, max: 2_000, killFloor: -50, killCap: 400,
  tiers: [{ name: 'Hunted', at: -100 }, { name: 'Stranger', at: 0 }, { name: 'Honored', at: 500 }], opposes: [{ factionId: 'rats', percent: 50 }, { factionId: 'cats', percent: 10 }],
};
const RATS: FactionDefinition = { id: 'rats', name: 'Rats', description: 'Squeak.', min: -100, max: 100, killFloor: -100, killCap: 100, tiers: [{ name: 'Foe', at: -100 }, { name: 'New', at: 0 }] };
const factions: Record<string, FactionDefinition> = { owls: OWLS, rats: RATS };
const catalog = { getFaction: (id: string) => factions[id], contentGeneration: 0 };
const UNLOCKS: FactionUnlock[] = [
  { tier: 2, kind: 'title', name: 'the Wise' }, { tier: 2, kind: 'quest', name: 'Favour' }, { tier: 2, kind: 'goods', name: 'Lamp', shop: 'Stall' }, { tier: 2, kind: 'goods', name: 'Rope', shop: 'Stall' },
  { tier: 1, kind: 'shop', name: 'Roost' },
];

describe('the standing texts', () => {
  it('name the distance to the next rank, the top, and what is below zero', () => {
    expect([standingText(1_240), standingText(-5)]).toEqual(['Standing 1,240', 'Standing -5, below zero']);
    expect([toNextText(OWLS, -20), toNextText(OWLS, 240), toNextText(OWLS, 500)]).toEqual(['20 more for Stranger', '260 more for Honored', 'The highest rank']);
    expect([tierProgress(OWLS, -100), tierProgress(OWLS, 250), tierProgress(OWLS, 900)]).toEqual([0, 0.5, 1]);
  });

  it('list what a rank opens by kind, and cut long lists short', () => {
    expect(unlockLines(UNLOCKS, 2)).toEqual(['Title: the Wise', 'Quest: Favour', 'At Stall: Lamp, Rope']);
    expect(unlockLines(UNLOCKS, 1)).toEqual(['Buying at Roost']);
    const many = Array.from({ length: 9 }, (_, i): FactionUnlock => ({ tier: 0, kind: 'goods', name: `g${i}`, shop: 'Stall' }));
    expect(unlockLines(many, 0)).toEqual(['At Stall: g0, g1, g2, g3, g4, g5 and 3 more']);
  });
});

describe('the Factions pane', () => {
  let root: HTMLElement;
  let pane: FactionsPane;
  const show = (reputation?: Standings, factionUnlocks?: Record<string, FactionUnlock[]>) =>
    pane.update({ character: { reputation }, factionUnlocks } as unknown as ServerStateMessage);
  beforeEach(() => {
    root = document.body.appendChild(document.createElement('div'));
    pane = new FactionsPane(root, catalog);
  });
  afterEach(() => { document.body.innerHTML = ''; });

  it('has nothing to show until a known faction has heard of the player', () => {
    expect(show()).toBe(false);
    expect(show({ gone: 5 })).toBe(false);
    expect(root.innerHTML).toBe('');
  });

  it('shows rank, distance, unlocks and only the rivals that know the player', () => {
    expect(show({ rats: -5, owls: 240 }, { owls: UNLOCKS })).toBe(true);
    const [owls, rats] = root.querySelectorAll('.faction-card');
    expect(owls.querySelector('.faction-name')!.textContent).toBe('Owls <&> Co');
    expect(owls.querySelector('.faction-tier')!.textContent).toBe('Stranger');
    expect(owls.textContent).toContain('At Honored');
    expect(owls.textContent).toContain('What you gain here you lose with: Rats (50% of it).');
    expect(owls.textContent).toContain('Fights can raise it to 400. Quests can raise it further.');
    expect(owls.querySelector('[aria-current]')!.textContent).toContain('You are here');
    expect(rats.textContent).toContain('Standing -5, below zero');
  });

  it('changes numbers in place, and keeps open ranks open when a card is rebuilt', () => {
    show({ owls: 240 });
    const card = root.querySelector('.faction-card');
    const details = root.querySelector('details')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    show({ owls: 241 });
    expect(root.querySelector('.faction-card')).toBe(card);
    expect(card!.textContent).toContain('Standing 241');
    show({ owls: 400 });
    expect(root.querySelector('.faction-card')).not.toBe(card);
    expect(root.querySelector('details')!.open).toBe(true);
    expect(root.textContent).toContain('Fights don\'t raise it any more. Quests can.');
    show({ owls: 2_000 });
    expect(root.textContent).toContain('The highest rank');
    expect(root.textContent).not.toContain('Quests can');
  });
});

describe('a gate in a shop', () => {
  const lock = (owls: number, required = { factionId: 'owls', tier: 2 }) => shopLock({}, { requiredReputation: required }, { standings: { owls }, factionOf: catalog.getFaction });

  it('locks below the rank, and leaves a faction this page does not know to the server', () => {
    expect(lock(499)).toBe('Needs Honored with Owls <&> Co.');
    expect(lock(500)).toBeNull();
    expect(lock(0, { factionId: 'gone', tier: 1 })).toBeNull();
  });
});

describe('standings in the recap', () => {
  const moved = (name: string, from: number, to: number, tierTo = 'Mid'): AwayStanding => ({ factionId: name, name, from, to, tierFrom: 'Mid', tierTo });

  it('puts new ranks first, leaves out what came to nothing, and stops at five', () => {
    expect(recapStandings()).toEqual({ lines: [], more: 0 });
    expect(recapStandings([moved('a', 5, 5), moved('b', 0, 1_340), moved('c', 0, -7, 'Low'), moved('d', 0, 3, 'High')])).toEqual({
      lines: [{ name: 'c', text: '-7, down to Low' }, { name: 'd', text: '+3, up to High' }, { name: 'b', text: '+1,340' }], more: 0,
    });
    expect(recapStandings(Array.from({ length: 7 }, (_, i) => moved(`f${i}`, 0, i + 1)))).toMatchObject({ more: 2 });
  });
});
