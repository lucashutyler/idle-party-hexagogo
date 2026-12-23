import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwayLedger, AwayMoment, QuestDefinition, ServerStateMessage } from '@idle-party-rpg/shared';
import {
  RecapModal,
  commonItemCount,
  formatAwayDuration,
  recapHeadline,
  recapLevelProgress,
  recapNextMainStep,
  recapReadyQuests,
  recapTimeline,
  recapToastText,
  recapWarnings,
} from '../src/ui/RecapModal';
import { setReducedMotionOverride } from '../src/ui/motion';
import type { GameClient } from '../src/network/GameClient';
import { showToast } from '../src/ui/Toast';
import { setCutsceneShowing } from '../src/ui/stageGate';

const P = ' %';
const NOW = 1_700_000_000_000;
const MIN = 60_000;

function ledger(overrides: Partial<AwayLedger> = {}): AwayLedger {
  return {
    id: 'r1', since: NOW - 4 * 60 * MIN, until: NOW, battles: 1240, wins: 1204, losses: 36, retreats: 0, skips: 0,
    xp: 5000, gold: 310, levelFrom: 3, levelTo: 3, xpFracFrom: 0.2, xpFracTo: 0.62, items: {}, notableItems: [],
    itemsLost: 0, kills: 2480, masteryUps: [], dungeons: [], retreatLog: [], moments: [],
    ...overrides,
  };
}

function moment(kind: AwayMoment['kind'], at: number, text: string = kind, extra: Partial<AwayMoment> = {}): AwayMoment {
  return { kind, at, text, ...extra };
}

describe('recap helpers', () => {
  it('formats away durations', () => {
    expect(formatAwayDuration(12 * MIN)).toBe('12 min');
    expect(formatAwayDuration(4 * 60 * MIN + 12 * MIN)).toBe('4 h 12 min');
    expect(formatAwayDuration(3 * 60 * MIN)).toBe('3 h');
    expect(formatAwayDuration(51 * 60 * MIN)).toBe('2 d 3 h');
  });

  it('describes level progress within a level', () => {
    const p = recapLevelProgress(ledger());
    expect(p).toMatchObject({ label: 'Level 3', gainText: `+42${P} of a level`, levelledUp: false });
    expect(p.baseFrac).toBeCloseTo(0.2);
    expect(p.fillFrac).toBeCloseTo(0.62);
    expect(recapLevelProgress(ledger({ xpFracTo: 0.204 })).gainText).toBe(`+0.4${P} of a level`);
    expect(recapLevelProgress(ledger({ xpFracTo: 0.2003 })).gainText).toBe(`+<0.1${P} of a level`);
    expect(recapLevelProgress(ledger({ xpFracTo: 0.2 })).gainText).toBe(`+0${P} of a level`);
  });

  it('describes level-ups in levels gained', () => {
    const p = recapLevelProgress(ledger({ levelFrom: 3, levelTo: 5, xpFracFrom: 0.8, xpFracTo: 0.2 }));
    expect(p).toMatchObject({ label: 'Level 3 → 5', gainText: '+2 levels', levelledUp: true, baseFrac: 0 });
    expect(recapLevelProgress(ledger({ levelFrom: 3, levelTo: 4, xpFracFrom: 0.5, xpFracTo: 0.5 })).gainText).toBe('+1 level');
  });

  it('builds the headline from the top two moments of different kinds', () => {
    const l = ledger({
      levelTo: 4,
      dungeons: [{ dungeonId: 'gw', name: 'Goblin Warren', outcome: 'cleared' }],
      moments: [
        moment('rare_item', NOW - 3 * MIN, 'Found a sword', { itemId: 'sword' }),
        moment('first_clear', NOW - 2 * MIN),
        moment('level_up', NOW - MIN),
        moment('level_up', NOW - 5 * MIN),
      ],
    });
    expect(recapHeadline(l, 'Old Mill')).toBe('Your party reached Level 4 and cleared Goblin Warren.');
  });

  it('names found items from the recap definitions', () => {
    const l = ledger({ moments: [moment('rare_item', NOW, 'Found a rare item', { itemId: 'sword' })] });
    expect(recapHeadline(l, undefined, id => (id === 'sword' ? { name: 'Ember Blade' } as never : undefined)))
      .toBe('Your party found Ember Blade.');
  });

  it('names the rarest find even when a lesser one happened later', () => {
    const l = ledger({
      notableItems: [{ itemId: 'blade', count: 1, rarity: 'heirloom' }, { itemId: 'boots', count: 1, rarity: 'rare' }],
      moments: [
        moment('rare_item', NOW - 5 * MIN, 'Found Ancestral Blade', { itemId: 'blade' }),
        moment('rare_item', NOW - MIN, 'Found Magma Boots', { itemId: 'boots' }),
      ],
    });
    const names: Record<string, string> = { blade: 'Ancestral Blade', boots: 'Magma Boots' };
    expect(recapHeadline(l, undefined, id => (names[id] ? { name: names[id] } as never : undefined)))
      .toBe('Your party found Ancestral Blade.');
  });

  it('falls back to where the party kept fighting', () => {
    expect(recapHeadline(ledger(), 'Old Mill')).toBe('Your party kept fighting in Old Mill.');
    expect(recapHeadline(ledger(), undefined)).toBe('Your party kept fighting.');
  });

  it('keeps at most six timeline moments, highest priority, in time order', () => {
    const moments = [
      moment('closest_call', NOW - 9 * MIN), moment('mastery', NOW - 8 * MIN), moment('relocate', NOW - 7 * MIN),
      moment('run_ended', NOW - 6 * MIN), moment('rare_item', NOW - 5 * MIN), moment('first_clear', NOW - 4 * MIN),
      moment('level_up', NOW - 3 * MIN), moment('closest_call', NOW - 2 * MIN),
    ];
    const timeline = recapTimeline(ledger({ moments }));
    expect(timeline).toHaveLength(6);
    expect(timeline.map(m => m.kind)).toEqual(['mastery', 'relocate', 'run_ended', 'rare_item', 'first_clear', 'level_up']);
  });

  it('counts items below rare as commons', () => {
    expect(commonItemCount(ledger({ items: { common: 30, uncommon: 4, janky: 1, rare: 2, epic: 1 } }))).toBe(35);
  });

  it('nudges auto-retreat when a quarter of fights were lost', () => {
    const warnings = recapWarnings(ledger({ battles: 120, wins: 82, losses: 38 }));
    expect(warnings[0]).toMatchObject({ kind: 'losses', action: 'options' });
    expect(warnings[0].text).toBe('You lost 38 of 120 fights. Auto-retreat can keep your party out of losing fights.');
    expect(recapWarnings(ledger({ battles: 120, wins: 100, losses: 20 }))).toEqual([]);
  });

  it('words the loss nudge for the auto-retreat setting in effect', () => {
    const l = ledger({ battles: 7, wins: 5, losses: 2 });
    expect(recapWarnings(l, () => '', 40)[0]).toEqual({
      kind: 'losses', action: 'options', text: `You lost 2 of 7 fights with auto-retreat below 40${P}. A higher setting leaves more of them.`,
    });
    expect(recapWarnings(l, () => '', 60)[0]).toEqual({
      kind: 'losses', action: 'map', text: 'You lost 2 of 7 fights. An easier room may suit your party better.',
    });
  });

  it('warns about a stopped route, dungeon exits and lost items', () => {
    const warnings = recapWarnings(ledger({
      routeStopped: { at: NOW, where: 'Old Mill' },
      dungeons: [
        { dungeonId: 'a', name: 'Crystal Trial', outcome: 'ejected' },
        { dungeonId: 'b', name: 'Sunken Throne', outcome: 'left' },
        { dungeonId: 'c', name: 'Goblin Warren', outcome: 'cleared' },
      ],
      itemsLost: 3,
    }), () => '14:05');
    expect(warnings.map(w => w.kind)).toEqual(['route', 'ejected', 'left', 'items_lost']);
    expect(warnings[0]).toMatchObject({ action: 'map', text: 'Your party stopped traveling at Old Mill (14:05). Pick a new destination on the map.' });
    expect(warnings[1].text).toBe('Your party was defeated in Crystal Trial. Enter again to start a new run.');
    expect(warnings[2].text).toBe('Your party\'s run in Sunken Throne ended early. Enter again to start a new run.');
    expect(warnings[3]).toEqual({
      kind: 'items_lost',
      action: 'hero',
      text: 'Your bags were full: 3 items were left behind. Sell some from the Hero screen to make room.',
    });
    expect(recapWarnings(ledger({ itemsLost: 1 }))[0].text)
      .toBe('Your bags were full: 1 item was left behind. Sell some from the Hero screen to make room.');
  });

  it('says when a pot was lost with the run', () => {
    const run = { dungeonId: 'a', name: 'Shifting Stair', potLost: true as const };
    const [wiped] = recapWarnings(ledger({ dungeons: [{ ...run, outcome: 'ejected' }] }));
    expect(wiped.text).toBe('Your party was defeated in Shifting Stair, and your pot was lost. Enter again to start a new run.');
    const [left] = recapWarnings(ledger({ dungeons: [{ ...run, outcome: 'left' }] }));
    expect(left.text).toBe('Your party\'s run in Shifting Stair ended early, and your pot was lost. Enter again to start a new run.');
  });

  it('warns only about how each dungeon stands now', () => {
    const left = { dungeonId: 'a', name: 'Crystal Trial', outcome: 'left' as const };
    const wiped = { dungeonId: 'a', name: 'Crystal Trial', outcome: 'ejected' as const };
    const cleared = { dungeonId: 'a', name: 'Crystal Trial', outcome: 'cleared' as const };
    const entered = { dungeonId: 'a', name: 'Crystal Trial', outcome: 'in_progress' as const };
    const kinds = (dungeons: AwayLedger['dungeons']) => recapWarnings(ledger({ dungeons })).map(w => w.kind);

    expect(kinds([left, wiped, left])).toEqual(['left']);
    expect(kinds([left, wiped])).toEqual(['ejected']);
    expect(kinds([left, left, cleared])).toEqual([]);
    expect(kinds([wiped, entered])).toEqual([]);
    expect(kinds([entered])).toEqual([]);
    expect(kinds([left, { ...wiped, dungeonId: 'b' }])).toEqual(['left', 'ejected']);
  });

  it('never promises a resume, whatever an old dungeon record still carries', () => {
    const old = { dungeonId: 'b', name: 'Sunken Throne', outcome: 'left', wipes: 1, checkpoint: 2 } as AwayLedger['dungeons'][number];
    const [warning] = recapWarnings(ledger({ dungeons: [old] }));
    expect(warning.text).toBe('Your party\'s run in Sunken Throne ended early. Enter again to start a new run.');
    expect(warning.text).not.toMatch(/resume|checkpoint/i);
  });

  it('words a broken-up run neutrally in the headline', () => {
    const l = ledger({ moments: [moment('run_ended', NOW - MIN, 'Left Sunken Throne when the party changed')] });
    expect(recapHeadline(l, undefined)).toBe('Your party left Sunken Throne when the party changed.');
  });

  it('summarises a short absence for the toast', () => {
    const l = ledger({ since: NOW - 12 * MIN, xpFracFrom: 0.2, xpFracTo: 0.23, gold: 42 });
    expect(recapToastText(l, NOW)).toBe(`While you were away (12 min): +3${P} of a level · 42 gold`);
    expect(recapToastText(l, NOW, 1)).toBe(`While you were away (12 min): +3${P} of a level · 42 gold · 1 quest ready`);
    expect(recapToastText(l, NOW, 4)).toBe(`While you were away (12 min): +3${P} of a level · 42 gold · 4 quests ready`);
  });

  it('heads the recap with a finished quest or a lock that opened', () => {
    const l = ledger({ moments: [moment('quest_ready', NOW - 2 * MIN), moment('opened', NOW - MIN, 'Now open: Old Mill')] });
    expect(recapHeadline(l, undefined)).toBe('Your party opened up somewhere new and finished a quest.');
  });

  it('lists the quests ready to turn in, at most three, by title', () => {
    const state = questState(['a', 'b', 'c', 'd', 'e'], ['a', 'c', 'd', 'e', 'missing']);
    expect(recapReadyQuests(state)).toEqual({ names: ['Quest a', 'Mend the Mill', 'Quest d'], more: 1 });
    expect(recapReadyQuests(questState(['a'], []))).toEqual({ names: [], more: 0 });
    expect(recapReadyQuests(null)).toEqual({ names: [], more: 0 });
  });

  it('names the next main-story step from the guide, else from the first main quest', () => {
    const withGuide = (steps: RecapState['questGuide']) => ({ ...questState(['c'], []), questGuide: steps });
    expect(recapNextMainStep(withGuide({ steps: [{ questId: 'c', name: 'Progress: Mend the Mill', status: 'active' }], mainQuestIds: ['c'] })))
      .toBe('Mend the Mill: Kill Goblin (1/4)');
    expect(recapNextMainStep(withGuide({ steps: [{ questId: 'x', name: 'Progress: Into the Hills', status: 'needs_level', requiredLevel: 6 }], mainQuestIds: [] })))
      .toBe('Into the Hills: reach level 6');
    expect(recapNextMainStep(withGuide({ steps: [{ questId: 'y', name: 'Progress: <Gate>', status: 'available' }], mainQuestIds: [] })))
      .toBe('&lt;Gate&gt;: ready to accept');
    expect(recapNextMainStep(questState(['a', 'c'], []))).toBe('Mend the Mill: Kill Goblin (1/4)');
    expect(recapNextMainStep(questState(['a', 'c'], ['c']))).toBe('Mend the Mill: ready to turn in');
    expect(recapNextMainStep(questState(['a'], []))).toBeNull();
  });
});

type RecapState = Pick<ServerStateMessage, 'activeQuests' | 'questDefinitions' | 'questResolutions' | 'questGuide'>;

/** Quests `ids` are active; `ready` of them are ready. Quest `c` is the main quest "Mend the Mill". */
function questState(ids: string[], ready: string[]): RecapState {
  const def = (id: string): QuestDefinition => ({
    id,
    name: id === 'c' ? 'Progress: Mend the Mill' : `Quest ${id}`,
    description: '',
    scope: 'party_shared',
    objectives: [{ kind: 'kill', monsterId: 'goblin', count: 4 }],
    rewards: [],
  });
  return {
    activeQuests: [...ids, ...ready.filter(id => !ids.includes(id))].map(id => ({
      questId: id, status: ready.includes(id) ? 'ready' : 'in_progress', progress: [ready.includes(id) ? 4 : 1], acceptedAt: '',
    })),
    questDefinitions: Object.fromEntries(ids.map(id => [id, def(id)])),
    questResolutions: { monsters: { goblin: 'Goblin' }, items: {}, tiles: {} },
  };
}

interface FakeClient {
  recapListener: ((recap: AwayLedger | null) => void) | null;
  lastRecap: AwayLedger | null;
  lastRecapItemDefinitions: Record<string, unknown>;
  lastState: ({ zoneName: string } & Partial<RecapState>) | null;
  onRecap: (cb: (recap: AwayLedger | null) => void) => () => void;
  sendAckRecap: ReturnType<typeof vi.fn>;
}

function fakeClient(): FakeClient {
  const c: FakeClient = {
    recapListener: null,
    lastRecap: null,
    lastRecapItemDefinitions: {},
    lastState: { zoneName: 'Old Mill' },
    onRecap(cb) {
      c.recapListener = cb;
      return () => { c.recapListener = null; };
    },
    sendAckRecap: vi.fn(),
  };
  return c;
}

describe('RecapModal', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    setReducedMotionOverride(true);
  });

  afterEach(() => {
    setReducedMotionOverride(null);
  });

  it('opens the modal for a long absence and acknowledges on Continue', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ battles: 120, wins: 82, losses: 38, gold: 310, kills: 240 }));
    const overlay = document.querySelector('.recap-overlay') as HTMLElement;
    expect(overlay).toBeTruthy();
    expect(parseInt(overlay.style.zIndex, 10)).toBeGreaterThanOrEqual(1500);
    expect(overlay.querySelector('.recap-headline')!.textContent).toBe('Your party kept fighting in Old Mill.');
    expect(overlay.querySelector('.recap-footer')!.textContent).toBe('Won 82 of 120 fights · +310 gold · 240 foes defeated');
    expect(overlay.querySelector('.recap-warning[data-kind="losses"] [data-open-options]')).toBeTruthy();
    (overlay.querySelector('.recap-continue') as HTMLButtonElement).click();
    expect(client.sendAckRecap).toHaveBeenCalledWith('r1');
    expect(document.querySelector('.recap-overlay')).toBeNull();
    modal.destroy();
  });

  it('lists what standing moved', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ standings: [{ factionId: 'owls', name: 'Owls & Co', from: 0, to: 60, tierFrom: 'Mid', tierTo: 'High' }] }));
    expect(document.querySelector('.recap-standing li')!.textContent).toBe('Owls & Co: +60, up to High');
    modal.destroy();
  });

  it('waits for a cutscene to end', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    setCutsceneShowing(true);
    client.lastRecap = ledger({ battles: 120 });
    client.recapListener!(client.lastRecap);
    expect(document.querySelector('.recap-overlay')).toBeNull();
    setCutsceneShowing(false);
    expect(document.querySelector('.recap-overlay')).not.toBeNull();
    modal.destroy();
  });

  it('renders a recap whose dungeon records still carry old fields, and a run that ended with the party', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    const old = { dungeonId: 'b', name: 'Sunken Throne', outcome: 'left', wipes: 2, checkpoint: 1 } as AwayLedger['dungeons'][number];
    client.recapListener!(ledger({
      battles: 120, wins: 120, losses: 0,
      dungeons: [old],
      moments: [moment('run_ended', NOW - MIN, 'Left Sunken Throne when the party changed')],
    }));
    const overlay = document.querySelector('.recap-overlay') as HTMLElement;
    expect(overlay.querySelector('.recap-headline')!.textContent).toBe('Your party left Sunken Throne when the party changed.');
    expect(overlay.querySelector('.recap-moment[data-kind="run_ended"] .recap-moment-icon')!.textContent).toBe('🚪');
    expect(overlay.querySelector('.recap-warning[data-kind="left"]')!.textContent).toBe('Your party\'s run in Sunken Throne ended early. Enter again to start a new run.');
    expect(overlay.textContent).not.toMatch(/resume|checkpoint/i);
    modal.destroy();
  });

  it('leaves Escape to a window opened above the recap', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ battles: 120, wins: 82, losses: 38 }));
    const overlay = document.querySelector('.recap-overlay') as HTMLElement;
    const options = document.createElement('div');
    options.style.zIndex = String(parseInt(overlay.style.zIndex, 10) + 1);
    document.body.appendChild(options);
    const covered = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    document.dispatchEvent(covered);
    expect(client.sendAckRecap).not.toHaveBeenCalled();
    expect(covered.defaultPrevented).toBe(false);
    options.remove();
    const top = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    document.dispatchEvent(top);
    expect(client.sendAckRecap).toHaveBeenCalledWith('r1');
    expect(top.defaultPrevented).toBe(true);
    modal.destroy();
  });

  it('still takes Escape while a toast sits above the recap', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ battles: 120, wins: 82, losses: 38 }));
    const overlay = document.querySelector('.recap-overlay') as HTMLElement;
    const toast = showToast({ kind: 'mastery', text: 'Mastery rank 2: Goblin' });
    const banner = document.createElement('div');
    banner.setAttribute('role', 'status');
    banner.style.zIndex = String(parseInt(overlay.style.zIndex, 10) + 1);
    document.body.appendChild(banner);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(client.sendAckRecap).toHaveBeenCalledWith('r1');
    toast.dismiss();
    banner.remove();
    modal.destroy();
  });

  it('shows a toast for a short quiet absence, which expands into the modal', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ since: NOW - 12 * MIN, until: NOW }));
    const toast = document.querySelector('.recap-toast') as HTMLButtonElement;
    expect(toast.textContent).toContain('While you were away (12 min)');
    expect(document.querySelector('.recap-overlay')).toBeNull();
    toast.click();
    expect(document.querySelector('.recap-toast')).toBeNull();
    expect(document.querySelector('.recap-overlay')).toBeTruthy();
    expect(client.sendAckRecap).not.toHaveBeenCalled();
    modal.destroy();
  });

  it('acknowledges a toast when it times out', () => {
    vi.useFakeTimers();
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ since: NOW - 12 * MIN, until: NOW }));
    vi.advanceTimersByTime(8000);
    expect(client.sendAckRecap).toHaveBeenCalledWith('r1');
    expect(document.querySelector('.recap-toast')).toBeNull();
    modal.destroy();
    vi.useRealTimers();
  });

  it('keeps its toast, and so the acknowledgement, when other toasts crowd the stack', () => {
    vi.useFakeTimers();
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ since: NOW - 12 * MIN, until: NOW }));
    for (let i = 0; i < 6; i++) showToast({ kind: 'notif', text: `Message ${i}` });
    expect(document.querySelector('.recap-toast')).not.toBeNull();
    expect(client.sendAckRecap).not.toHaveBeenCalled();
    vi.advanceTimersByTime(8000);
    expect(client.sendAckRecap).toHaveBeenCalledTimes(1);
    modal.destroy();
    vi.useRealTimers();
  });

  it('does not acknowledge a recap whose toast is cleared from elsewhere', () => {
    vi.useFakeTimers();
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ since: NOW - 12 * MIN, until: NOW }));
    client.recapListener!(null);
    expect(document.querySelector('.recap-toast')).toBeNull();
    vi.advanceTimersByTime(10_000);
    expect(client.sendAckRecap).not.toHaveBeenCalled();
    modal.destroy();
    vi.useRealTimers();
  });

  it('uses the modal for short absences with a notable moment', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ since: NOW - 12 * MIN, levelTo: 4, moments: [moment('level_up', NOW - MIN, 'Reached Level 4')] }));
    expect(document.querySelector('.recap-toast')).toBeNull();
    const overlay = document.querySelector('.recap-overlay')!;
    expect(overlay.querySelectorAll('.recap-moment')).toHaveLength(1);
    expect(overlay.querySelector('.recap-moment-text')!.textContent).toBe('Reached Level 4');
    modal.destroy();
  });

  it('closes without acknowledging when the recap is cleared elsewhere', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger());
    client.recapListener!(null);
    expect(document.querySelector('.recap-overlay')).toBeNull();
    expect(client.sendAckRecap).not.toHaveBeenCalled();
    modal.destroy();
  });

  it('renders rare loot icons from the recap definitions and a common count', () => {
    const client = fakeClient();
    client.lastRecapItemDefinitions = { gem: { id: 'gem', name: 'Star Gem', rarity: 'epic' } };
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ items: { common: 12, epic: 1 }, notableItems: [{ itemId: 'gem', count: 1, rarity: 'epic' }] }));
    const loot = document.querySelector('.recap-loot')!;
    expect(loot.querySelectorAll('.item-square')).toHaveLength(1);
    expect(loot.querySelector('.recap-loot-common')!.textContent).toBe('+ 12 common items');
    modal.destroy();
  });

  it('offers the map for a stopped route when the host can navigate', () => {
    const client = fakeClient();
    const onOpenMap = vi.fn();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW, onOpenMap });
    client.recapListener!(ledger({ routeStopped: { at: NOW, where: 'Old Mill' } }));
    (document.querySelector('[data-recap-action="map"]') as HTMLButtonElement).click();
    expect(onOpenMap).toHaveBeenCalled();
    expect(client.sendAckRecap).toHaveBeenCalledWith('r1');
    modal.destroy();
  });

  it('warns about items left behind and offers the Hero screen', () => {
    const client = fakeClient();
    const onOpenHero = vi.fn();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW, onOpenHero });
    client.recapListener!(ledger({ itemsLost: 7 }));
    const warning = document.querySelector('.recap-warning[data-kind="items_lost"]')!;
    expect(warning.querySelector('.recap-warning-text')!.textContent)
      .toBe('Your bags were full: 7 items were left behind. Sell some from the Hero screen to make room.');
    (warning.querySelector('[data-recap-action="hero"]') as HTMLButtonElement).click();
    expect(onOpenHero).toHaveBeenCalled();
    expect(client.sendAckRecap).toHaveBeenCalledWith('r1');
    modal.destroy();
  });

  it('lists quests ready to turn in, capped at three, with a Quests button and the next main step', () => {
    const client = fakeClient();
    client.lastState = { zoneName: 'Old Mill', ...questState(['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'd', 'e']) };
    const onOpenQuests = vi.fn();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW, onOpenQuests });
    client.recapListener!(ledger({ moments: [moment('quest_ready', NOW - MIN, 'Quest ready to turn in: Quest a')] }));

    const section = document.querySelector('.recap-quests')!;
    expect([...section.querySelectorAll('.recap-ready-quest')].map(li => li.textContent)).toEqual(['Quest a', 'Quest b', 'Quest d']);
    expect(section.querySelector('.recap-ready-more')!.textContent).toBe('+1 more');
    expect(section.querySelector('.recap-next-main')!.textContent).toBe('Next on the main story: Mend the Mill: Kill Goblin (1/4)');
    expect(document.querySelector('.recap-moment[data-kind="quest_ready"] .recap-moment-icon')!.textContent).toBe('📜');
    (section.querySelector('[data-recap-action="quests"]') as HTMLButtonElement).click();
    expect(onOpenQuests).toHaveBeenCalled();
    expect(client.sendAckRecap).toHaveBeenCalledWith('r1');
    modal.destroy();
  });

  it('leaves the quest section out when nothing is ready and there is no main story', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW, onOpenQuests: vi.fn() });
    client.recapListener!(ledger());
    expect(document.querySelector('.recap-quests')).toBeNull();
    modal.destroy();
  });

  it('makes a short absence with a quest ready a modal, and counts ready quests on the toast', () => {
    const client = fakeClient();
    const modal = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ id: 'r2', since: NOW - 12 * MIN, moments: [moment('quest_ready', NOW - MIN)] }));
    expect(document.querySelector('.recap-toast')).toBeNull();
    expect(document.querySelector('.recap-overlay')).toBeTruthy();
    modal.destroy();

    client.lastState = { zoneName: 'Old Mill', ...questState(['a', 'b'], ['a', 'b']) };
    const quiet = new RecapModal(client as unknown as GameClient, { now: () => NOW });
    client.recapListener!(ledger({ id: 'r3', since: NOW - 12 * MIN }));
    expect(document.querySelector('.recap-toast')!.textContent).toMatch(/ · 2 quests ready$/);
    quiet.destroy();
  });
});
