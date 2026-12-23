import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwayLedger, DungeonRunInfo, DungeonRunResult, ServerStateMessage } from '@idle-party-rpg/shared';
import { dungeonStageCard, dungeonTrackHtml, floorPips } from '../src/combat/DungeonRun';
import { DUNGEON_RESULT_DELAY_MS, DungeonResultModal, dungeonResultView, formatRunDuration } from '../src/ui/DungeonResultModal';
import { DUNGEON_BANNER_MS, DungeonRunBanner, newRunStarted } from '../src/ui/DungeonRunBanner';
import { dismissTop } from '../src/ui/ModalStack';
import { setCutsceneShowing } from '../src/ui/stageGate';
import type { GameClient } from '../src/network/GameClient';

const RUN: DungeonRunInfo = { dungeonId: 'pit', name: 'Pit', floor: 2, totalFloors: 4, isBossFloor: false };
const FLOORS = [{}, {}, {}, { isBoss: true }];

function result(over: Partial<DungeonRunResult> = {}): DungeonRunResult {
  return {
    id: 'r1', dungeonId: 'pit', name: 'Pit', outcome: 'cleared', floorsCleared: 4, totalFloors: 4, durationMs: 372_000,
    loot: { xp: 1240, gold: 320, items: [{ itemId: 'gem', name: 'Gem', rarity: 'rare', quantity: 2 }] },
    ...over,
  };
}

interface FakeClient {
  lastState: ServerStateMessage | null;
  lastRecap: AwayLedger | null;
  sendAckDungeonResult: ReturnType<typeof vi.fn>;
  subscribe(cb: (state: ServerStateMessage) => void, opts?: { replay?: boolean }): () => void;
  push(over: Partial<ServerStateMessage>): void;
}

function fakeClient(first: Partial<ServerStateMessage> | null = {}): FakeClient {
  let listener: ((state: ServerStateMessage) => void) | null = null;
  const c: FakeClient = {
    lastState: first ? ({ itemDefinitions: {}, ...first } as ServerStateMessage) : null,
    lastRecap: null,
    sendAckDungeonResult: vi.fn(),
    subscribe(cb, opts) {
      listener = cb;
      if (opts?.replay && c.lastState) cb(c.lastState);
      return () => { listener = null; };
    },
    push(over) {
      c.lastRecap = over.awayRecap ?? null;
      c.lastState = { itemDefinitions: {}, ...over } as ServerStateMessage;
      listener?.(c.lastState);
    },
  };
  return c;
}

const asClient = (c: FakeClient) => c as unknown as GameClient;
const modal = () => document.querySelector<HTMLElement>('.dungeon-result-modal');

describe('the dungeon floor track and title cards', () => {
  it('marks cleared, current and later floors, and the boss floors the catalog knows', () => {
    expect(floorPips(RUN, FLOORS).map(p => `${p.state}${p.boss ? ':boss' : ''}`)).toEqual(['cleared', 'current', 'ahead', 'ahead:boss']);
    expect(floorPips({ ...RUN, isBossFloor: true }).map(p => p.boss)).toEqual([false, true, false, false]);
  });

  it('reads the floor out and escapes the dungeon name', () => {
    const html = dungeonTrackHtml({ ...RUN, name: '<Pit>', floor: 4, isBossFloor: true }, FLOORS);
    expect(html).toContain('Floor 4 of 4 · Boss');
    expect(html).toContain('&lt;Pit&gt;');
    expect(html).not.toContain('<Pit>');
  });

  it('titles a run it saw begin, then each deeper floor, and nothing else', () => {
    const first = { ...RUN, floor: 1 };
    expect(dungeonStageCard(null, first, true, 4)).toEqual({ kind: 'enter', eyebrow: 'Entering', title: 'Pit', sub: '4 floors · boss on floor 4' });
    expect(dungeonStageCard(null, { ...first, totalFloors: 1 }, true, 1)!.sub).toBe('1 floor');
    expect(dungeonStageCard(null, first, false)).toBeNull();
    expect(dungeonStageCard(first, RUN, false)).toMatchObject({ kind: 'floor', title: 'Floor 2 of 4', sub: 'Deeper in' });
    expect(dungeonStageCard(RUN, { ...RUN, floor: 4, isBossFloor: true }, false)).toMatchObject({ kind: 'boss', eyebrow: 'Boss floor' });
    expect(dungeonStageCard({ ...RUN, floor: 3 }, { ...RUN, floor: 4 }, false)!.sub).toBe('The last floor');
    expect(dungeonStageCard(RUN, RUN, false)).toBeNull();
    expect(dungeonStageCard({ ...RUN, dungeonId: 'other' }, RUN, false)).toBeNull();
    expect(dungeonStageCard(RUN, null, false)).toBeNull();
  });
});

describe('the run result card', () => {
  beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = ''; });
  afterEach(() => { vi.useRealTimers(); while (dismissTop()) { /* close leftovers */ } });

  it('words a clear, a first clear and a wipe', () => {
    expect(dungeonResultView(result())).toMatchObject({ tone: 'cleared', icon: '🏆', eyebrow: 'Dungeon cleared', stats: '4 of 4 floors cleared · 6m 12s' });
    expect(dungeonResultView(result({ firstClear: { xp: 1, gold: 0, items: [] } })).eyebrow).toBe('First clear!');
    const wipe = dungeonResultView(result({ outcome: 'ejected', floorsCleared: 2, durationMs: undefined }));
    const lost = dungeonResultView(result({ outcome: 'ejected', floorsCleared: 2, lostPot: { gold: 5, items: [] } }));
    expect(lost.note).toBe('A defeat ends the run, and the pot is lost with it. You keep the XP.');
    expect(dungeonResultView(result({ outcome: 'ejected', lostPot: { gold: 0, items: [] } })).note).toBe('A defeat ends the run. You keep the XP.');
    expect(wipe).toMatchObject({ tone: 'ejected', eyebrow: 'Driven out', stats: '2 of 4 floors cleared' });
    expect(wipe.note).toContain('next one starts on floor 1');
    expect(formatRunDuration(45_000)).toBe('45s');
    expect(formatRunDuration(3_840_000)).toBe('1h 4m');
  });

  it('waits for the last fight to play, shows the rewards, and acks once on Continue', () => {
    const client = fakeClient();
    new DungeonResultModal(asClient(client));
    client.push({ dungeonResult: result({ firstClear: { xp: 20, gold: 7, items: [] } }) });
    expect(modal()).toBeNull();

    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS);
    expect(modal()!.dataset.tone).toBe('cleared');
    expect(modal()!.textContent).toContain('+1,240 XP');
    expect(modal()!.textContent).toContain('+320 gold');
    expect(modal()!.textContent).toContain('First-clear bonus');
    expect(modal()!.querySelectorAll('.dungeon-result-items .item-square').length).toBe(1);

    modal()!.querySelector<HTMLElement>('.dungeon-result-continue')!.click();
    expect(modal()).toBeNull();
    expect(client.sendAckDungeonResult).toHaveBeenCalledWith('r1');
    client.push({ dungeonResult: result() });
    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS);
    expect(modal()).toBeNull();
  });

  it('lists the pot that was lost apart from what was kept', () => {
    const client = fakeClient();
    new DungeonResultModal(asClient(client));
    client.push({ dungeonResult: result({ outcome: 'ejected', loot: { xp: 30, gold: 0, items: [] }, lostPot: { gold: 1500, items: [{ itemId: 'gem', name: 'Gem', rarity: 'rare', quantity: 1 }] } }) });
    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS);
    const lost = modal()!.querySelector('[data-kind="lost"]')!;
    expect(lost.textContent).toContain('Lost with the pot');
    expect(lost.textContent).toContain('1,500 gold');
    expect(lost.textContent).not.toContain('+');
    expect(modal()!.querySelector('[data-kind="run"]')!.textContent).toContain('+30 XP');
    expect(modal()!.querySelector('.dungeon-result-hero')).toBeNull();
  });

  it('lets the away recap go first', () => {
    const client = fakeClient();
    new DungeonResultModal(asClient(client));
    client.push({ dungeonResult: result(), awayRecap: { id: 'away' } as AwayLedger });
    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS);
    expect(modal()).toBeNull();

    client.push({ dungeonResult: result() });
    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS);
    expect(modal()).not.toBeNull();
  });

  it('waits for a cutscene to end, and counts as pending meanwhile', () => {
    const client = fakeClient();
    const results = new DungeonResultModal(asClient(client));
    expect(results.pending()).toBe(false);
    setCutsceneShowing(true);
    client.push({ dungeonResult: result() });
    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS * 2);
    expect(modal()).toBeNull();
    expect(results.pending()).toBe(true);
    setCutsceneShowing(false);
    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS);
    expect(modal()).not.toBeNull();
  });

  it('closes when another device acks it, and Back counts as Continue', () => {
    const client = fakeClient();
    new DungeonResultModal(asClient(client));
    client.push({ dungeonResult: result() });
    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS);
    client.push({});
    expect(modal()).toBeNull();
    expect(client.sendAckDungeonResult).not.toHaveBeenCalled();

    client.push({ dungeonResult: result({ id: 'r2' }) });
    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS);
    expect(dismissTop()).toBe(true);
    expect(client.sendAckDungeonResult).toHaveBeenCalledWith('r2');
  });

  it('says so when nothing came out of a run, and offers the Hero screen only for items', () => {
    const onOpenHero = vi.fn();
    const client = fakeClient();
    new DungeonResultModal(asClient(client), { onOpenHero });
    client.push({ dungeonResult: result({ outcome: 'ejected', floorsCleared: 0, loot: { xp: 0, gold: 0, items: [] } }) });
    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS);
    expect(modal()!.textContent).toContain('Nothing carried out this time.');
    expect(modal()!.querySelector('.dungeon-result-hero')).toBeNull();
    dismissTop();

    client.push({ dungeonResult: result({ id: 'r3' }) });
    vi.advanceTimersByTime(DUNGEON_RESULT_DELAY_MS);
    modal()!.querySelector<HTMLElement>('.dungeon-result-hero')!.click();
    expect(onOpenHero).toHaveBeenCalled();
    expect(client.sendAckDungeonResult).toHaveBeenLastCalledWith('r3');
  });
});

describe('the party run banner', () => {
  beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = ''; });
  afterEach(() => { vi.useRealTimers(); });

  const banner = () => document.querySelector<HTMLElement>('.dungeon-toast');

  it('treats only a run that began after the first state as new', () => {
    const outside = {} as ServerStateMessage;
    const inside = { dungeon: RUN } as ServerStateMessage;
    expect(newRunStarted(null, inside)).toBeNull();
    expect(newRunStarted(outside, inside)).toBe(RUN);
    expect(newRunStarted(inside, inside)).toBeNull();
    expect(newRunStarted(outside, outside)).toBeNull();
  });

  it('tells a member away from Battle, takes them there on a tap, and goes by itself', async () => {
    const client = fakeClient();
    const showBattle = vi.fn();
    new DungeonRunBanner(asClient(client), () => false, showBattle);
    client.push({ dungeon: RUN });
    await Promise.resolve();
    expect(banner()!.textContent).toBe('🗝️ Your party entered Pit. Watch the fight');
    banner()!.click();
    expect(showBattle).toHaveBeenCalled();
    expect(banner()).toBeNull();

    client.push({});
    client.push({ dungeon: RUN });
    await Promise.resolve();
    vi.advanceTimersByTime(DUNGEON_BANNER_MS);
    expect(banner()).toBeNull();
  });

  it('stays quiet on Battle and when the page opens mid-run', async () => {
    const onBattle = fakeClient();
    new DungeonRunBanner(asClient(onBattle), () => true, vi.fn());
    onBattle.push({ dungeon: RUN });
    await Promise.resolve();
    expect(banner()).toBeNull();

    const midRun = fakeClient({ dungeon: RUN });
    new DungeonRunBanner(asClient(midRun), () => false, vi.fn());
    midRun.push({ dungeon: RUN });
    await Promise.resolve();
    expect(banner()).toBeNull();
  });
});
