import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DungeonDefinition, DungeonRunInfo, RoguelikeRunInfo, ServerStateMessage } from '@idle-party-rpg/shared';
import { BOON_OPEN_DELAY_MS, BoonChoice } from '../src/combat/BoonChoice';
import { BOON_TAP_GUARD_MS } from '../src/combat/BoonPicker';
import { battleStatus, rewardLines } from '../src/combat/BattleStatus';
import { dungeonStageCard, dungeonTrackHtml } from '../src/combat/DungeonRun';
import { boonTaken, leavePotWarning, potText, runTrackHtml } from '../src/combat/RoguelikeRun';
import { runWindowHtml } from '../src/combat/RunWindow';
import type { GameClient } from '../src/network/GameClient';
import { dismissTop } from '../src/ui/ModalStack';
import { setCutsceneShowing } from '../src/ui/stageGate';

const DUNGEON = {
  id: 'stair', name: 'Stair', floors: [],
  roguelike: {
    floorCount: 12, bands: [],
    boons: [
      { id: 'fury', name: 'Fury <1>', icon: '⚔️', weight: 1, maxPicks: 2, target: { kind: 'party' }, bonuses: { damagePercent: 10 } },
      { id: 'oath', name: 'Oath', icon: '🛡️', weight: 1, target: { kind: 'class', className: 'Knight' }, bonuses: { flatHp: 25 } },
    ],
  },
} as unknown as DungeonDefinition;

type Offer = NonNullable<RoguelikeRunInfo['offer']>;
const OFFER: Offer = { id: 'o1', boonIds: ['fury', 'oath'], msLeft: 20_000, votes: { fury: 0, oath: 0 } };

function run(over: Partial<RoguelikeRunInfo> = {}, floor = 2): DungeonRunInfo & { roguelike: RoguelikeRunInfo } {
  return { dungeonId: 'stair', name: 'Stair', floor, totalFloors: 12, isBossFloor: false, roguelike: { boons: [], pot: { gold: 1240, itemCount: 6 }, ...over } };
}

function setup({ members = 1, viewing = false, onBattle = true } = {}) {
  let listener: (state: ServerStateMessage) => void = () => {};
  let refuse: (message: string, code?: string) => void = () => {};
  const at = { battle: onBattle };
  const client = {
    lastState: null as ServerStateMessage | null, lastStateAt: 0, viewing,
    subscribe: (l: typeof listener) => { listener = l; return () => {}; },
    onServerError: (l: typeof refuse) => { refuse = l; return () => {}; },
    sendVoteBoon: vi.fn(() => true),
  };
  const host = { isBattleShowing: () => at.battle, showBattle: vi.fn(() => { at.battle = true; }), confirmLeave: vi.fn(), onTick: vi.fn() };
  const choice = new BoonChoice(client as unknown as GameClient, { getDungeon: () => DUNGEON }, host);
  const push = (dungeon: DungeonRunInfo | undefined, extra: object = {}) => {
    client.lastState = {
      username: 'alice', dungeon, social: { party: { members: [{ username: 'alice', role: 'owner' }, { username: 'bob', role: 'member' }].slice(0, members) } }, ...extra,
    } as unknown as ServerStateMessage;
    client.lastStateAt = Date.now();
    listener(client.lastState);
  };
  return { at, client, host, choice, push, refuse: (message: string, code: string) => refuse(message, code) };
}

const picker = () => document.querySelector<HTMLElement>('.boon-picker');
const option = (index: number) => document.querySelectorAll<HTMLButtonElement>('.boon-option')[index];
const toastText = () => document.querySelector('.toast')?.textContent;

beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = ''; });
afterEach(() => {
  while (dismissTop()) { /* close leftovers */ }
  setCutsceneShowing(false);
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe('choosing a boon', () => {
  it('opens on Battle once the fight has played, votes, and says which boon was taken', () => {
    const t = setup();
    t.push(run({ offer: OFFER }));
    expect(picker()).toBeNull();
    vi.advanceTimersByTime(BOON_OPEN_DELAY_MS);
    expect(picker()!.textContent).toContain('Next: Floor 2 of 12.');
    expect(picker()!.textContent).toContain('Your pot: 1,240 gold and 6 items');
    expect(option(0).textContent).toContain('Your party: +10% damage');
    expect(option(0).querySelector('.boon-name')!.textContent).toBe('Fury <1>');

    vi.advanceTimersByTime(BOON_TAP_GUARD_MS);
    option(0).click();
    expect(t.client.sendVoteBoon).toHaveBeenCalledWith('o1', 'fury');

    t.push(run({ boons: [{ id: 'fury', count: 1 }] }));
    expect(picker()).toBeNull();
    expect(toastText()).toBe('⚔️ Boon taken: Fury <1>. Your party: +10% damage');
  });

  it('ignores a tap that was meant for what was there before', () => {
    const t = setup();
    t.push(run({ offer: OFFER }));
    vi.advanceTimersByTime(BOON_OPEN_DELAY_MS);
    option(0).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(t.client.sendVoteBoon).not.toHaveBeenCalled();
  });

  it('counts down, and warns a screen reader once near the end', () => {
    const t = setup();
    t.push(run({ offer: OFFER }));
    vi.advanceTimersByTime(BOON_OPEN_DELAY_MS);
    const lastCall = () => picker()!.querySelector('.boon-last-call')!.textContent;
    expect(lastCall()).toBe('');
    vi.advanceTimersByTime(14_800);
    expect(t.choice.secondsLeft).toBe(4);
    expect(lastCall()).toMatch(/^\d seconds left to choose$/);
    const said = lastCall();
    vi.advanceTimersByTime(2000);
    expect(lastCall()).toBe(said);
  });

  it('stays closed once put away, and opens again when asked', () => {
    const t = setup();
    t.push(run({ offer: OFFER }));
    vi.advanceTimersByTime(BOON_OPEN_DELAY_MS);
    dismissTop();
    t.push(run({ offer: { ...OFFER, msLeft: 15_000 } }));
    t.choice.battleShown();
    expect(picker()).toBeNull();
    t.choice.open();
    expect(picker()).not.toBeNull();

    dismissTop();
    t.push(run({ boons: [{ id: 'oath', count: 1 }], offer: { ...OFFER, id: 'o2' } }, 3));
    vi.advanceTimersByTime(BOON_OPEN_DELAY_MS);
    expect(picker(), 'the next floor asks again').not.toBeNull();
  });

  it('shows votes in a party, and that a choice can change', () => {
    const t = setup({ members: 2 });
    t.push(run({ offer: { ...OFFER, votes: { fury: 1, oath: 0 } } }));
    vi.advanceTimersByTime(BOON_OPEN_DELAY_MS);
    expect(option(0).textContent).toContain('1 vote');
    expect(option(1).textContent).not.toContain('vote');
    expect(picker()!.querySelector('.boon-status')!.textContent).toContain('A tie goes to the party owner');
    t.push(run({ offer: { ...OFFER, votes: { fury: 1, oath: 1 }, mine: 'oath' } }));
    expect(option(1).getAttribute('aria-pressed')).toBe('true');
    expect(picker()!.querySelector('.boon-status')!.textContent).toBe('You chose Oath. You can change it until everyone here has chosen.');
  });

  it('asks with a toast away from Battle, which a tap answers', () => {
    const t = setup({ onBattle: false });
    t.push(run({ offer: OFFER }));
    vi.advanceTimersByTime(BOON_OPEN_DELAY_MS);
    expect(picker()).toBeNull();
    document.querySelector<HTMLElement>('.toast')!.click();
    expect(t.host.showBattle).toHaveBeenCalled();
    expect(picker()).not.toBeNull();
  });

  it('interrupts neither a cutscene, typing nor staff who only look', () => {
    const t = setup();
    setCutsceneShowing(true);
    t.push(run({ offer: OFFER }));
    vi.advanceTimersByTime(BOON_OPEN_DELAY_MS);
    expect(picker()).toBeNull();
    setCutsceneShowing(false);

    document.body.innerHTML = '<input value="hello">';
    document.querySelector('input')!.focus();
    t.push(run({ offer: { ...OFFER, id: 'o2' } }));
    vi.advanceTimersByTime(BOON_OPEN_DELAY_MS);
    expect(picker()).toBeNull();

    document.body.innerHTML = '';
    const staff = setup({ viewing: true });
    staff.push(run({ offer: OFFER }));
    vi.advanceTimersByTime(BOON_OPEN_DELAY_MS);
    expect(picker()).toBeNull();
    staff.choice.open();
    option(0).click();
    staff.refuse('You\'re only looking.', 'view_only');
    expect(toastText()).toContain('only looking');
  });

  it('leaves the question of leaving to Battle', () => {
    const t = setup();
    t.push(run({ offer: OFFER }));
    t.choice.open();
    document.querySelector<HTMLElement>('.boon-leave')!.click();
    expect(t.host.confirmLeave).toHaveBeenCalled();
  });

  it('tells a player whose run ended without a card, unless they left it themselves', () => {
    const t = setup({ members: 2 });
    t.push(run());
    t.push(undefined);
    expect(toastText()).toContain('Your run in Stair ended early');
    document.body.innerHTML = '';

    t.push(run());
    t.choice.noteLeaving();
    t.push(undefined);
    expect(toastText()).toBeUndefined();

    t.push(run());
    t.push(undefined, { dungeonResult: { id: 'r1' } });
    expect(toastText()).toBeUndefined();

    const staff = setup({ viewing: true });
    staff.push(run());
    staff.push(undefined);
    expect(toastText()).toBeUndefined();
  });

  it('opens the run when there is nothing to choose, and closes it with the run', () => {
    const t = setup();
    t.push(run({ boons: [{ id: 'fury', count: 2 }] }));
    t.choice.open();
    const dialog = () => document.querySelector('.run-window');
    expect(dialog()!.textContent).toContain('Fury <1> ×2');
    t.push(undefined, { dungeonResult: { id: 'r2' } });
    expect(dialog()).toBeNull();
  });
});

describe('the words of a roguelike run', () => {
  const twist = { name: 'Fog', effects: [{ target: { kind: 'party' as const }, speedPercent: -5 }] };

  it('puts the pot in words, and what leaving costs', () => {
    expect(potText({ gold: 0, itemCount: 1 })).toBe('1 item');
    expect(potText({ gold: 0, itemCount: 0 })).toBe('nothing yet');
    expect(leavePotWarning(undefined, 1)).toBeNull();
    expect(leavePotWarning(run({ pot: { gold: 0, itemCount: 0 } }).roguelike, 1)).toBeNull();
    expect(leavePotWarning(run().roguelike, 1)).toContain('you lose your pot: 1,240 gold and 6 items');
    expect(leavePotWarning(run({ pot: { gold: 0, itemCount: 0 } }).roguelike, 2)).toContain('everyone in your party loses their pot');
  });

  it('finds the boon that was taken, also the second time', () => {
    const [none, one, two] = [[], [{ id: 'fury', count: 1 }], [{ id: 'fury', count: 2 }]].map(boons => run({ boons }).roguelike);
    expect(boonTaken(none, one)).toBe('fury');
    expect(boonTaken(one, two)).toBe('fury');
    expect(boonTaken(two, two)).toBeUndefined();
  });

  it('shows the pot on the line under the header, and the choice instead while one is open', () => {
    expect(runTrackHtml(run())).toContain('Floor 2 of 12');
    expect(runTrackHtml(run())).toContain('Your pot: 1,240 gold and 6 items. 0 boons.');
    expect(runTrackHtml(run({ offer: OFFER }))).toContain('Choose a boon');
    expect(runTrackHtml(run({ offer: { ...OFFER, mine: 'fury' } }))).toContain('Boon chosen');
  });

  it('names the twist in the run window and on the title card', () => {
    expect(runWindowHtml(run({ twist }), DUNGEON)).toContain('This floor: Fog');
    expect(runWindowHtml(run(), DUNGEON)).toContain('None yet');
    expect(dungeonStageCard(run({}, 1), run({ twist }, 2), false)!.sub).toBe('Fog: Your party −5% speed');
  });

  it('gives a long run a bar in place of its pips', () => {
    expect(dungeonTrackHtml({ ...run(), roguelike: undefined })).toContain('run-track-bar');
  });

  it('says what the hold is for, and what went into the pot', () => {
    const input = { visual: 'victory', hasFight: true, result: 'victory', inDungeon: true, lastFloor: false, walking: false, hasDestination: false, roomName: null, rewards: [], regroupSeconds: 12 } as const;
    expect(battleStatus({ ...input, rewards: [], choosingBoon: true })!.next).toBe('Boon choice: 12s');
    const before = { level: 1, xp: 0, xpForNextLevel: 10, gold: 5, potGold: 100 };
    expect(rewardLines(before, { ...before, potGold: 140 })).toEqual(['+40 gold in the pot']);
    expect(rewardLines(before, { ...before, gold: 145, potGold: undefined })).toEqual(['+140 gold']);
  });
});
