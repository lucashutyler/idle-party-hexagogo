import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ChatMessage,
  ClientCombatSkill,
  ClientCombatSnapshot,
  ClientCombatUnit,
  CombatEvent,
  CombatLogEntry,
  EmoteDefinition,
  ServerCombatMessage,
  ServerStateMessage,
  SkillDefinition,
} from '@idle-party-rpg/shared';
import { CLASS_GLYPHS, COMBAT_PACE, paceActionSeconds } from '@idle-party-rpg/shared';
import { CombatScreen, laneTracks, usedGridTracks } from '../src/screens/CombatScreen';
import { formatDuration } from '../src/combat/CombatFormat';
import { CombatLogBuffer } from '../src/combat/CombatLogBuffer';
import { dismissTop } from '../src/ui/ModalStack';
import { EMOTE_BUBBLE_MS } from '../src/ui/emoteMotion';
import { setEmotes } from '../src/ui/emoteSetting';
import { setReducedMotionOverride } from '../src/ui/motion';
import { setCutsceneShowing } from '../src/ui/stageGate';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { accessibleName, unnamedControls } from './accessibleNames';

type StateListener = (state: ServerStateMessage) => void;
type CombatListener = (msg: ServerCombatMessage, receivedAt: number) => void;

const ALICE: ClientCombatUnit = { side: 'player', pos: 4, hp: 10, maxHp: 10, actionMs: 800, actionTotalMs: 1000, name: 'alice', className: 'Knight' };
const GOBLIN: ClientCombatUnit = { side: 'monster', pos: 1, hp: 5, maxHp: 5, actionMs: 600, actionTotalMs: 1000, name: 'Goblin', id: 'goblin' };
const WOLF: ClientCombatUnit = { ...GOBLIN, pos: 2, name: 'Wolf', id: 'wolf' };
const FRAME_MS = 16;
const PIT = { id: 'pit', name: 'Pit', floors: [{ floorNumber: 1 }, { floorNumber: 2 }, { floorNumber: 3, isBoss: true }] };
const PLAYBACK_DUE_MS = 400;
const LOG_REPAINT_MS = 300;

function snapshot(battleId: number, monster: ClientCombatUnit, elapsedMs = 1000): ClientCombatSnapshot {
  return { battleId, elapsedMs, full: true, finished: false, result: null, units: [ALICE, monster] };
}

function makeState(battleId: number, monster: ClientCombatUnit, log: CombatLogEntry[]): ServerStateMessage {
  return {
    username: 'alice',
    party: { col: 0, row: 0, path: [] },
    unlocked: ['room-1'],
    zoneName: 'Meadow',
    currentMapId: 'overworld',
    combatLog: log,
    character: { className: 'Knight', level: 3, xp: 10, xpForNextLevel: 100, gold: 50, skillLoadout: { equippedSkills: [] } },
    social: { party: { members: [{ username: 'alice', role: 'owner', gridPosition: 4 }], henchmen: [] } },
    battle: { state: 'battle', visual: 'fighting', combat: snapshot(battleId, monster) },
  } as unknown as ServerStateMessage;
}

function setup(initial?: ServerStateMessage, skills: Record<string, SkillDefinition> = {}) {
  document.body.innerHTML = '<div id="combat"></div>';
  const stateListeners = new Set<StateListener>();
  const combatListeners = new Set<CombatListener>();
  const combatLog = new CombatLogBuffer();
  let lastState: ServerStateMessage = initial ?? makeState(1, GOBLIN, []);
  let lastStateAt = Date.now();

  const codexListeners = new Set<() => void>();
  const errorListeners = new Set<(message: string, code?: string) => void>();
  const chatListeners = new Set<(message: ChatMessage) => void>();
  const gameClient = {
    get lastState() { return lastState; },
    get lastStateAt() { return lastStateAt; },
    lastCombat: null,
    lastBestiary: null,
    lastCodex: null as { monsters: object[] } | null,
    onCodex: (l: () => void) => { codexListeners.add(l); return () => { codexListeners.delete(l); }; },
    requestCodex: vi.fn(),
    combatLog,
    subscribe: (l: StateListener) => { stateListeners.add(l); return () => { stateListeners.delete(l); }; },
    onCombat: (l: CombatListener) => { combatListeners.add(l); return () => { combatListeners.delete(l); }; },
    onForecast: () => () => {},
    onServerError: (l: (message: string, code?: string) => void) => { errorListeners.add(l); return () => { errorListeners.delete(l); }; },
    sendUseCombatScroll: vi.fn(() => true),
    onChat: (l: (message: ChatMessage) => void) => { chatListeners.add(l); return () => { chatListeners.delete(l); }; },
    peekForecast: () => null,
    sendCombatView: vi.fn(),
    sendRun: vi.fn(),
    sendLeaveDungeon: vi.fn(),
  } as unknown as GameClient;
  const worldCache = {
    getTileOn: () => ({ id: 'room-1', name: 'Old Mill', zone: 'meadow' }),
    getTileTypeDef: () => undefined,
    getSkill: (id: string) => skills[id],
    getSkillContent: () => ({ skills }),
    getEmote: (id: string) => EMOTES.find(emote => emote.id === id),
    getSlotSchedule: () => [],
    getDungeon: (id: string) => (id === 'pit' ? PIT : undefined),
  } as unknown as WorldCache;

  const screen = new CombatScreen('combat', gameClient, worldCache);
  screen.onActivate();
  vi.advanceTimersByTime(FRAME_MS);

  const pushState = (battleId: number, monster: ClientCombatUnit, log: CombatLogEntry[] = []) => {
    lastState = makeState(battleId, monster, log);
    lastStateAt = Date.now();
    combatLog.ingestJournal(log);
    for (const l of stateListeners) l(lastState);
  };
  const push = (next: ServerStateMessage) => {
    lastState = next;
    lastStateAt = Date.now();
    for (const l of stateListeners) l(lastState);
  };
  const playEvents = (events: CombatEvent[], battleId = 1) => {
    const msg: ServerCombatMessage = { type: 'combat', battleId, events, log: [] };
    for (const l of combatListeners) l(msg, performance.now());
    vi.advanceTimersByTime(PLAYBACK_DUE_MS);
  };
  const playerCard = () => document.querySelector('.combat-player-side .combat-card[data-grid="4"]') as HTMLElement;
  const enemyCard = (pos: number) => document.querySelector(`.combat-enemy-side .combat-card[data-grid="${pos}"]`) as HTMLElement | null;

  const learnMonsters = (monsters: object[]) => {
    Object.assign(gameClient, { lastCodex: { monsters } });
    for (const l of [...codexListeners]) l();
  };

  const refuse = (message: string, code = 'item_use_refused') => {
    for (const l of errorListeners) l(message, code);
  };

  const emote = (senderUsername: string, emoteId: string) => {
    for (const l of chatListeners) l({ id: 'm', channelType: 'tile', channelId: 'room-1', senderUsername, text: 'waves.', timestamp: 1, kind: 'action', emoteId } as ChatMessage);
  };

  return { screen, gameClient, pushState, push, playEvents, playerCard, enemyCard, learnMonsters, refuse, emote };
}

function press(target: Element): void {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
}

function withBattle(base: ServerStateMessage, battle: object, extra: object = {}): ServerStateMessage {
  return { ...base, ...extra, battle: { ...base.battle, ...battle } } as ServerStateMessage;
}

const statusText = () => document.querySelector('.combat-status')!.textContent;
const statusShown = () => document.querySelector('.combat-status')!.classList.contains('show');
const stage = () => document.querySelector('.combat-stage')!;

const EMOTES: EmoteDefinition[] = [
  { id: 'wave', name: 'Wave', icon: '👋', motion: 'wave', uses: ['emote'], line: 'waves.' },
  { id: 'flex', name: 'Flex', icon: '💪', motion: 'flex', uses: ['victory'], classArt: ['Knight'] },
];

describe('CombatScreen', () => {
  let active: CombatScreen | null = null;
  const start = (initial?: ServerStateMessage, skills?: Record<string, SkillDefinition>) => {
    const t = setup(initial, skills);
    active = t.screen;
    return t;
  };

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'],
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
  });

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointercancel'));
    active?.onDeactivate();
    active = null;
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('puts the quest line between the header and the stage, hidden until it has a goal, and hands its taps on', () => {
    const t = start();
    const order = [...document.querySelector('#combat')!.children].map(el => el.classList[0]);
    expect(order.slice(0, 5)).toEqual(['combat-header', 'combat-quest-tracker', 'combat-dungeon-track', 'combat-world-bar', 'combat-stage']);
    const line = document.querySelector<HTMLElement>('.combat-quest-tracker')!;
    expect(line.hidden).toBe(true);

    const actions = { openQuestLog: vi.fn(), showRoom: vi.fn() };
    t.screen.setQuestTrackerActions(actions);
    t.push({
      ...makeState(1, GOBLIN, []),
      activeQuests: [{ questId: 'm1', status: 'in_progress', progress: [1], acceptedAt: '2026-01-01T00:00:00.000Z' }],
      questDefinitions: {
        m1: { id: 'm1', name: 'Progress: Title m1', description: '', scope: 'party_shared', objectives: [{ kind: 'kill', monsterId: 'goblin', count: 4 }], rewards: [] },
      },
      questResolutions: { monsters: { goblin: 'Goblin' }, items: {}, tiles: {} },
      questGuide: { steps: [{ questId: 'm1', name: 'Progress: Title m1', status: 'active' }], mainQuestIds: ['m1'] },
    } as ServerStateMessage);
    expect(line.hidden).toBe(false);
    expect(line.textContent).toBe('MainTitle m1Goblin 1/4');
    line.querySelector<HTMLButtonElement>('.quest-tracker')!.click();
    expect(actions.openQuestLog).toHaveBeenCalledOnce();
  });

  it('draws a live combat event on the unit it hit', () => {
    const t = start();
    const flash = t.enemyCard(1)!.querySelector('.combat-card-flash')!;
    const animate = vi.fn();
    (flash as unknown as { animate: unknown }).animate = animate;

    t.playEvents([{ id: 1, t: 1100, kind: 'damage', src: { side: 'player', pos: 4 }, dst: { side: 'monster', pos: 1 }, amount: 3, dmgType: 'physical' }]);

    expect(animate).toHaveBeenCalled();
    expect(document.querySelector('.combat-floater.live')?.textContent).toContain('3');
  });

  it('keeps the card icon nodes across updates', () => {
    const t = start();
    const initials = t.playerCard().querySelector('.combat-card-icon')!;
    const classIcon = t.playerCard().querySelector('.combat-card-classicon')!;
    expect(classIcon.getAttribute('src')).toBe('/class-icons/Knight.png');
    const setAttr = vi.spyOn(classIcon, 'setAttribute');

    t.pushState(1, GOBLIN);
    t.playEvents([{ id: 1, t: 1100, kind: 'dodge', src: { side: 'monster', pos: 1 }, dst: { side: 'player', pos: 4 } }]);

    expect(t.playerCard().querySelector('.combat-card-icon')).toBe(initials);
    expect(t.playerCard().querySelector('.combat-card-classicon')).toBe(classIcon);
    expect(setAttr).not.toHaveBeenCalled();
    expect(document.querySelector('.combat-floater.live')?.textContent).toBe('DODGE');
  });

  it('holds a new-battle rebuild while a monster card is pressed', () => {
    const t = start();
    const card = t.enemyCard(1)!;

    press(card);
    t.pushState(2, WOLF);
    vi.advanceTimersByTime(FRAME_MS * 3);
    expect(t.enemyCard(1)).toBe(card);
    expect(card.isConnected).toBe(true);
    expect(t.enemyCard(2)).toBeNull();

    card.click();
    expect(document.querySelector('.monster-popup-name')?.textContent).toBe('Goblin');

    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(t.enemyCard(1)).toBeNull();
    expect(t.enemyCard(2)!.querySelector('.combat-card-name')!.textContent).toBe('Wolf');
  });

  it('keeps appending and colouring the combat log while a card is pressed', () => {
    const t = start();
    press(t.enemyCard(1)!);

    t.pushState(2, WOLF, [{ id: 1, text: 'Wolf attacks alice for 3 physical damage', type: 'damage' } as CombatLogEntry]);
    vi.advanceTimersByTime(LOG_REPAINT_MS);

    expect(t.enemyCard(2)).toBeNull();
    const entry = document.querySelector('.combat-log-ticker .log-entry')!;
    expect(entry.textContent).toBe('Wolf attacks you for 3 physical damage');
    expect(entry.querySelector('.log-name-enemy')?.textContent).toBe('Wolf');
    expect(entry.querySelector('.log-name-self')?.textContent).toBe('you');
  });

  it('lets journal lines straight into the log while the page is hidden, and holds them again once it is back', () => {
    const t = start();
    const log = t.gameClient.combatLog;
    const entry = (id: number) => ({ id, text: `entry ${id}`, type: 'victory' }) as CombatLogEntry;
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    try {
      log.pushLive(1, ['Goblin is defeated!'], 60_000);
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      for (let id = 1; id <= 3; id++) t.pushState(1, GOBLIN, [entry(id)]);
      expect(log.pendingCount).toBe(0);
      expect(log.entries.map(e => e.text)).toEqual(['Goblin is defeated!', 'entry 1', 'entry 2', 'entry 3']);

      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      log.pushLive(1, ['Goblin hits alice'], 60_000);
      t.pushState(1, GOBLIN, [entry(4)]);
      expect(log.entries.at(-1)?.text).toBe('entry 3');
      expect(log.pendingCount).toBe(2);
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
    }
  });

  it('draws no placeholder slots: an empty seat is just the plate', () => {
    start();
    expect(document.querySelectorAll('.combat-grid-empty')).toHaveLength(0);
    expect(document.querySelectorAll('.combat-card')).toHaveLength(2);
  });

  it('keeps party cards across battles and replaces only the monsters', () => {
    const t = start();
    const party = t.playerCard();
    const monster = t.enemyCard(1);

    t.pushState(2, GOBLIN);
    vi.advanceTimersByTime(FRAME_MS * 2);

    expect(t.playerCard()).toBe(party);
    expect(t.enemyCard(1)).not.toBe(monster);
  });

  it('shows whoever now sits in a seat when the next battle starts', () => {
    const t = start();
    const bob: ClientCombatUnit = { ...ALICE, name: 'bob' };
    t.push(withBattle(makeState(2, GOBLIN, []), { combat: { ...snapshot(2, GOBLIN), units: [bob, GOBLIN] } }));
    vi.advanceTimersByTime(FRAME_MS * 2);

    expect(t.playerCard().querySelector('.combat-card-name')!.textContent).toBe('bob');
    expect(t.playerCard().classList.contains('self')).toBe(false);
  });

  it('clears a target reticle from a card that stays for the next battle', () => {
    const t = start();
    const caster = { ...GOBLIN, cast: { skill: 'Slam', skillId: 'slam', totalMs: 5000, remainingMs: 4000, target: { side: 'player' as const, pos: 4 } } };
    t.push(withBattle(makeState(1, caster, []), { combat: snapshot(1, caster, 2000) }));
    vi.advanceTimersByTime(PLAYBACK_DUE_MS * 3);
    expect(t.playerCard().classList.contains('targeted')).toBe(true);

    t.pushState(2, GOBLIN);
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(t.playerCard().classList.contains('targeted')).toBe(false);
  });

  it('dims the board instead of emptying it when the fight is cleared', () => {
    const t = start();
    const party = t.playerCard();
    const monster = t.enemyCard(1);
    t.push(withBattle(makeState(1, GOBLIN, []), { visual: 'none', combat: undefined }));
    vi.advanceTimersByTime(FRAME_MS * 2);

    expect(stage().classList.contains('no-combat')).toBe(true);
    expect(t.playerCard()).toBe(party);
    expect(t.enemyCard(1)).toBe(monster);
    expect(statusText()).toBe('Regrouping');
    expect(statusShown()).toBe(true);

    monster!.click();
    expect(document.querySelector('.monster-popup-overlay')).toBeNull();

    t.pushState(2, WOLF);
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(stage().classList.contains('no-combat')).toBe(false);
    expect(t.playerCard()).toBe(party);
    expect(t.enemyCard(1)).toBeNull();
    expect(t.enemyCard(2)).not.toBeNull();
  });

  it('counts down the wait before the next fight, then says nothing more about it', () => {
    const t = start();
    t.push(withBattle(makeState(1, GOBLIN, []), { state: 'result', visual: 'defeat', regroupMs: 3500 }));
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(statusText()).toContain('Regrouping, 4s');

    vi.advanceTimersByTime(1000);
    expect(statusText()).toContain('Regrouping, 3s');

    vi.advanceTimersByTime(3000);
    expect(statusText()).toContain('Regrouping');
    expect(statusText()).not.toContain('Regrouping,');
  });

  it('says on the Run button that the party is regrouping while it waits', () => {
    const t = start();
    const runHint = () => document.querySelector('.combat-run-hint')!.textContent;
    const lost = { state: 'result', visual: 'defeat', combat: { ...snapshot(2, GOBLIN), finished: true, result: 'defeat' } };
    t.push(withBattle(makeState(2, GOBLIN, []), { ...lost, regroupMs: 2000 }));
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(runHint()).toBe('The party is regrouping');

    t.push(withBattle(makeState(2, GOBLIN, []), lost));
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(runHint()).toBe('The next fight is about to start');
  });

  it('does not charge Run while the server says Autorun is walking the party on', () => {
    const t = start();
    const run = () => document.querySelector('.combat-run-btn') as HTMLElement;
    const runHint = () => document.querySelector('.combat-run-hint')!.textContent;

    t.push(withBattle(makeState(1, GOBLIN, []), { autoRunWalking: true }));
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(runHint()).toBe('Autorun is walking the party on');
    expect(run().style.getPropertyValue('--run')).toBe('0.00');

    t.push(withBattle(makeState(1, GOBLIN, []), { state: 'result', visual: 'none', combat: undefined, autoRunWalking: true }));
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(runHint()).toBe('Autorun is walking the party on');

    t.push(makeState(1, GOBLIN, []));
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(runHint()).toBe('Run becomes available 5 seconds into a fight');
    expect(run().title).toBe(runHint());
    expect(run().querySelector('.combat-run-label')?.textContent).toBe('Run 5s');
    expect(Number(run().style.getPropertyValue('--run'))).toBeGreaterThan(0);
  });

  it('fills Run with Autorun\'s timer while it waits, holds it for the walk and empties it after', () => {
    const t = start();
    const bar = document.querySelector('.combat-run-btn .autorun-fill') as HTMLElement;
    const animate = vi.fn(() => ({ finished: Promise.resolve(), cancel: vi.fn() }) as unknown as Animation);
    bar.animate = animate;

    t.push(withBattle(makeState(1, GOBLIN, []), { autoRunWalking: true, autoRunLeaveMs: 600 }));
    expect(animate).toHaveBeenCalledWith([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 600, easing: 'linear' });

    t.push(withBattle(makeState(1, GOBLIN, []), { state: 'result', visual: 'none', combat: undefined, autoRunWalking: true }));
    expect(bar.style.transform).toBe('scaleX(1)');

    t.push(makeState(1, GOBLIN, []));
    expect(bar.style.transform).toBe('scaleX(0)');
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it('runs Autorun\'s timer on Run straight through a win it waited out, and keeps it empty while the party stands after one it did not', () => {
    const t = start();
    const bar = document.querySelector('.combat-run-btn .autorun-fill') as HTMLElement;
    const animate = vi.fn(() => ({ finished: Promise.resolve(), cancel: vi.fn() }) as unknown as Animation);
    bar.animate = animate;
    const base = makeState(1, GOBLIN, []);
    const won = { ...snapshot(1, { ...GOBLIN, hp: 0 }), finished: true, result: 'victory' as const };

    t.push(withBattle(base, { autoRunWalking: true, autoRunLeaveMs: 600 }));
    vi.advanceTimersByTime(600);
    const shown: string[] = [];
    for (const battle of [
      { visual: 'victory', combat: won, autoRunWalking: true, autoRunLeaveMs: 0 },
      { state: 'result', visual: 'victory', combat: won, autoRunWalking: true, autoRunLeaveMs: 0 },
      { state: 'result', visual: 'none', combat: won, autoRunWalking: true },
    ]) {
      t.push(withBattle(base, battle));
      shown.push(bar.style.transform);
    }
    expect(shown).not.toContain('scaleX(0)');
    expect(shown.at(-1)).toBe('scaleX(1)');
    expect(animate).toHaveBeenCalledTimes(1);

    t.push(withBattle(makeState(2, GOBLIN, []), { state: 'result', visual: 'victory', combat: { ...won, battleId: 2 }, autoRunWalking: true }));
    expect(bar.style.transform).toBe('scaleX(0)');
    t.push(withBattle(makeState(2, GOBLIN, []), { state: 'result', visual: 'none', combat: { ...won, battleId: 2 }, autoRunWalking: true }));
    expect(bar.style.transform).toBe('scaleX(1)');
  });

  it('picks Autorun\'s timer up where it is when the player comes back to the battle screen', () => {
    const t = start();
    const bar = document.querySelector('.combat-run-btn .autorun-fill') as HTMLElement;
    const animate = vi.fn(() => ({ finished: Promise.resolve(), cancel: vi.fn() }) as unknown as Animation);
    bar.animate = animate;

    t.push(withBattle(makeState(1, GOBLIN, []), { autoRunWalking: true, autoRunLeaveMs: 600 }));
    t.screen.onDeactivate();
    vi.advanceTimersByTime(200);
    t.screen.onActivate();
    expect(animate).toHaveBeenCalledTimes(1);

    t.screen.onDeactivate();
    t.push(withBattle(makeState(2, WOLF, []), { combat: snapshot(2, WOLF), autoRunWalking: true, autoRunLeaveMs: 600 }));
    vi.advanceTimersByTime(300);
    t.screen.onActivate();
    expect(animate).toHaveBeenCalledTimes(2);
    expect(animate).toHaveBeenLastCalledWith([{ transform: 'scaleX(0.5)' }, { transform: 'scaleX(1)' }], { duration: 300, easing: 'linear' });
  });

  it('keeps Run\'s own charge to its own fight: empty between fights and from the start of the next', () => {
    const t = start();
    const run = () => document.querySelector('.combat-run-btn') as HTMLElement;
    const charge = () => Number(run().style.getPropertyValue('--run'));
    const runHint = () => document.querySelector('.combat-run-hint')!.textContent;
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(charge()).toBeGreaterThan(0);

    t.push(withBattle(makeState(1, GOBLIN, []), { state: 'result', visual: 'none', combat: undefined }));
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(charge()).toBe(0);
    expect(runHint()).toBe('The next fight is about to start');

    t.push(withBattle(makeState(2, WOLF, []), { combat: snapshot(2, WOLF, 0) }));
    expect(charge()).toBe(0);
    vi.advanceTimersByTime(3000);
    expect(charge()).toBeGreaterThan(0.2);

    t.push(withBattle(makeState(3, GOBLIN, []), { combat: snapshot(3, GOBLIN, 0) }));
    expect(charge()).toBe(0);
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(charge()).toBeLessThan(0.05);
    expect(runHint()).toBe('Run becomes available 5 seconds into a fight');
  });

  it('drops the per-fight banners and dimming while Autorun walks the party on', () => {
    const elite: ClientCombatUnit = { ...GOBLIN, tier: 'elite' };
    const t = start();
    t.push(withBattle(makeState(3, elite, []), { combat: snapshot(3, elite), autoRunWalking: true }));
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(stage().classList.contains('autorun-walking')).toBe(true);

    const banner = () => document.querySelector('.combat-banner')?.classList.contains('show') ?? false;
    t.playEvents([{ id: 1, t: 1100, kind: 'battle_start' }], 3);
    expect(banner()).toBe(false);
    t.playEvents([{ id: 2, t: 1200, kind: 'battle_end', result: 'victory' }], 3);
    expect(banner()).toBe(false);
    expect(document.querySelector('.combat-spark')).toBeNull();
  });

  it('keeps Victory up when the walk begins before playback reaches the kill', () => {
    const t = start();
    const base = makeState(1, GOBLIN, []);
    const finished = { ...snapshot(1, { ...GOBLIN, hp: 0 }), finished: true, result: 'victory' as const };
    const onward = { party: { col: 0, row: 0, path: [{ col: 1, row: 0 }] }, character: { ...base.character!, xp: 25 } };

    t.push(withBattle(base, { state: 'result', visual: 'victory', combat: finished, autoRunWalking: true }, onward));
    t.push(withBattle(base, { state: 'result', visual: 'none', combat: finished, autoRunWalking: true }, onward));
    expect(statusText()).toBe('Victory+15 XPWalking to Old Mill');
    expect(stage().classList.contains('victory')).toBe(true);
  });

  it('walks on from a door room whose leg is already walked, and fights again without a route', () => {
    const t = start();
    const base = makeState(1, GOBLIN, []);
    const finished = { ...snapshot(1, { ...GOBLIN, hp: 0 }), finished: true, result: 'victory' as const };
    const route = { destinationId: 'r-far', destinationMapId: 'm2', doors: 1, rooms: 2, leavesMap: true };
    const won = { state: 'result' as const, visual: 'victory' as const, combat: finished };

    t.push(withBattle(base, won, { party: { col: 0, row: 0, path: [], route } }));
    t.push(withBattle(base, won, { party: { col: 0, row: 0, path: [], route } }));
    expect(statusText()).toBe('VictoryWalking on');

    t.push(withBattle(base, won, { party: { col: 0, row: 0, path: [] } }));
    expect(statusText()).toBe('VictoryFighting here again');
  });

  it('does not say the party is walking while the server retries a fight that failed to start', () => {
    const t = start();
    t.push(withBattle(makeState(1, GOBLIN, []), { state: 'result', visual: 'none', combat: undefined, recovering: true }));
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(statusText()).toBe('Regrouping');
  });

  it('does not say the party is walking while it waits to fight again', () => {
    const t = start();
    t.push(withBattle(makeState(1, GOBLIN, []), { state: 'result', visual: 'none', combat: undefined, regroupMs: 2000 }));
    vi.advanceTimersByTime(FRAME_MS * 2);
    expect(statusText()).toBe('Regrouping, 2s');
    expect(document.querySelector('.combat-run-hint')!.textContent).toBe('The party is regrouping');
  });

  it('draws the party from the roster on a first load with no fight', () => {
    const base = withBattle(makeState(1, GOBLIN, []), { visual: 'none', combat: undefined }, {
      social: {
        party: {
          members: [{ username: 'alice', role: 'owner', gridPosition: 4 }, { username: 'bob', role: 'member', gridPosition: 3, className: 'Mage' }],
          henchmen: [{ gridPosition: 5, name: 'Squire', emoji: 'S', level: 1 }],
        },
      },
    });
    const t = start(base);

    expect(stage().classList.contains('no-combat')).toBe(true);
    expect(t.playerCard().classList.contains('self')).toBe(true);
    expect(t.playerCard().querySelector<HTMLImageElement>('.combat-card-classicon')!.getAttribute('src')).toBe('/class-icons/Knight.png');
    expect(document.querySelector('.combat-card[data-grid="3"] .combat-card-name')!.textContent).toBe('bob');
    const henchman = document.querySelector('.combat-card[data-grid="5"]')!;
    expect(henchman.classList.contains('henchman')).toBe(true);
    expect(henchman.querySelector('.combat-card-name')!.textContent).toBe('Squire');
  });

  it('says what the party is doing through a whole fight cycle', () => {
    const t = start();
    expect(statusShown()).toBe(false);

    const finished = { ...snapshot(1, { ...GOBLIN, hp: 0 }), finished: true, result: 'victory' as const };
    const base = makeState(1, GOBLIN, []);
    const earned = { character: { ...base.character!, xp: 25, gold: 57 } };
    const onward = { party: { col: 0, row: 0, path: [{ col: 1, row: 0 }] } };

    t.push(withBattle(base, { state: 'result', visual: 'victory', combat: finished }, { ...earned, ...onward }));
    vi.advanceTimersByTime(PLAYBACK_DUE_MS);
    expect(statusShown()).toBe(true);
    expect(statusText()).toBe('Victory+15 XP+7 goldWalking to Old Mill');
    expect(document.querySelector('.combat-status')!.getAttribute('data-tone')).toBe('victory');
    expect(stage().classList.contains('victory')).toBe(true);

    t.push(withBattle(base, { state: 'result', visual: 'none', combat: finished }, earned));
    expect(statusText()).toBe('Victory+15 XP+7 goldWalking to Old Mill');
    expect(stage().classList.contains('victory')).toBe(false);

    t.push(withBattle(makeState(2, WOLF, []), {}, earned));
    expect(statusShown()).toBe(false);
  });

  describe('emotes and victory poses', () => {
    const moved: { el: Element; frames: Keyframe[]; cancelled: boolean }[] = [];
    const motions = (el: Element) => moved.filter(m => m.el === el && !m.cancelled && m.frames.some(f => f.scale || f.rotate || f.translate));
    const won = [{ id: 1, t: 1100, kind: 'battle_end', result: 'victory' }] as CombatEvent[];
    const withPlayer = (extra: Partial<ClientCombatUnit>) => {
      const combat = snapshot(1, GOBLIN);
      combat.units = combat.units.map(u => (u.side === 'player' ? { ...u, ...extra } : u));
      return withBattle(makeState(1, GOBLIN, []), { combat });
    };

    beforeEach(() => {
      moved.length = 0;
      setEmotes('on');
      setReducedMotionOverride(false);
      Object.defineProperty(Element.prototype, 'animate', { configurable: true, value(this: Element, frames: Keyframe[]) {
        const entry = { el: this, frames, cancelled: false };
        moved.push(entry);
        return { finished: Promise.resolve(), cancel: () => { entry.cancelled = true; } } as unknown as Animation;
      } });
    });
    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, 'animate');
      setReducedMotionOverride(null);
      setEmotes('on');
    });

    it('moves whoever still stands after a win, with the picture of their class, until they act again', () => {
      const t = start(withPlayer({ pose: 'flex' }));
      const portrait = t.playerCard().querySelector('.combat-card-portrait')!;
      const art = portrait.querySelector('.combat-card-art')!;
      expect(portrait.querySelector('.combat-card-pose')!.getAttribute('src')).toContain('/class-pose-artwork/knight-flex.png');
      t.playEvents(won);
      expect(motions(portrait)[0].frames.some(f => f.scale === '1.2')).toBe(true);
      expect(art.classList.contains('posing')).toBe(true);
      t.playEvents([{ id: 2, t: 1200, kind: 'attack', src: { side: 'player', pos: 4 }, dst: { side: 'monster', pos: 4 } } as CombatEvent]);
      expect(motions(portrait)).toEqual([]);
      expect(art.classList.contains('posing')).toBe(false);
    });

    it('hops without a pose', () => {
      const t = start(withPlayer({}));
      t.playEvents(won);
      expect(motions(t.playerCard().querySelector('.combat-card-portrait')!)[0].frames.some(f => f.translate === '0 -22%')).toBe(true);
    });

    it.each<[string, Partial<ClientCombatUnit>, () => void]>([
      ['for the fallen', { hp: 0, pose: 'flex' }, () => {}],
      ['with reduced motion', { pose: 'flex' }, () => setReducedMotionOverride(true)],
      ['when they are turned off', { pose: 'flex' }, () => setEmotes('off')],
    ])('strikes no pose %s', (_, unit, change) => {
      change();
      const t = start(withPlayer(unit));
      t.playEvents(won);
      expect(motions(t.playerCard().querySelector('.combat-card-portrait')!)).toEqual([]);
    });

    it('shows an emote over the card of the player who does it, still when motion is reduced', () => {
      const t = start(withPlayer({ name: 'alice' }));
      const bubbles = () => [...document.querySelectorAll<HTMLElement>('.combat-fx-layer > .emote-bubble')];
      t.emote('stranger', 'wave');
      t.emote('alice', 'gone');
      expect(bubbles()).toEqual([]);
      t.emote('alice', 'wave');
      t.emote('alice', 'wave');
      expect(bubbles().map(el => [el.textContent, el.getAttribute('aria-hidden')])).toEqual([['👋', 'true']]);
      const portrait = t.playerCard().querySelector('.combat-card-portrait')!;
      expect(motions(portrait)).toHaveLength(2);
      vi.advanceTimersByTime(EMOTE_BUBBLE_MS);
      expect(bubbles()).toEqual([]);
      setReducedMotionOverride(true);
      t.emote('alice', 'wave');
      expect([bubbles().length, motions(portrait).length]).toEqual([1, 2]);
      vi.advanceTimersByTime(EMOTE_BUBBLE_MS);
      setEmotes('off');
      t.emote('alice', 'wave');
      setEmotes('on');
      setCutsceneShowing(true);
      t.emote('alice', 'wave');
      setCutsceneShowing(false);
      expect(bubbles()).toEqual([]);
    });
  });

  it('keeps the big banners and sparkles for tough fights but always announces', () => {
    const t = start();
    t.playEvents([{ id: 1, t: 1100, kind: 'battle_end', result: 'victory' }]);
    expect(document.querySelector('.combat-banner')!.classList.contains('show')).toBe(false);
    expect(document.querySelector('.combat-spark')).toBeNull();
    vi.advanceTimersByTime(100);
    expect(document.querySelector('.combat-announcer')!.textContent).toBe('VICTORY!');

    const elite: ClientCombatUnit = { ...GOBLIN, tier: 'elite' };
    t.push(withBattle(makeState(3, elite, []), { combat: snapshot(3, elite) }));
    vi.advanceTimersByTime(FRAME_MS * 2);
    t.playEvents([{ id: 7, t: 1100, kind: 'battle_end', result: 'victory' }], 3);
    expect(document.querySelector('.combat-banner .combat-banner-text')!.textContent).toBe('VICTORY!');
  });

  it('holds a ticker repaint while the ticker itself is pressed', () => {
    const t = start();
    t.pushState(1, GOBLIN, [{ id: 1, text: 'First line', type: 'damage' } as CombatLogEntry]);
    vi.advanceTimersByTime(LOG_REPAINT_MS);
    const ticker = document.querySelector('.combat-log-ticker')!;
    const line = ticker.querySelector('.log-entry')!;

    press(line);
    t.pushState(1, GOBLIN, [{ id: 2, text: 'Second line', type: 'damage' } as CombatLogEntry]);
    vi.advanceTimersByTime(LOG_REPAINT_MS);
    expect(line.isConnected).toBe(true);
    expect(ticker.textContent).not.toContain('Second line');

    document.dispatchEvent(new PointerEvent('pointercancel'));
    expect(ticker.textContent).toContain('Second line');
  });

  it('closes the full log with Back, and when the player leaves the screen', () => {
    const t = start();
    const wrapper = document.querySelector('.combat-log-wrapper')!;
    const expand = document.querySelector<HTMLElement>('.log-fullscreen-btn')!;

    expand.click();
    expect(wrapper.classList.contains('fullscreen')).toBe(true);
    expect(dismissTop()).toBe(true);
    expect(wrapper.classList.contains('fullscreen')).toBe(false);
    expect(dismissTop()).toBe(false);

    expand.click();
    t.screen.onDeactivate();
    expect(wrapper.classList.contains('fullscreen')).toBe(false);
    expect(dismissTop()).toBe(false);
    t.screen.onActivate();
  });

  it('links a monster popup to the monster\'s Codex entry', () => {
    const t = start();
    t.enemyCard(1)!.click();
    const link = document.querySelector('.monster-popup .monster-popup-codex')!;
    expect(link.getAttribute('data-codex')).toBe('monster:goblin');
    expect(link.textContent).toBe('Codex ›');
    expect(dismissTop()).toBe(true);
  });

  it('says what a monster is weak to once the Codex knows it', () => {
    const t = start();
    t.enemyCard(1)!.click();
    const traits = () => document.querySelector('.monster-popup-traits')!.textContent;
    expect(traits()).toBe('');
    expect(t.gameClient.requestCodex).toHaveBeenCalledTimes(1);
    t.learnMonsters([]);
    expect(t.gameClient.requestCodex).toHaveBeenCalledTimes(1);
    t.pushState(1, GOBLIN);
    expect(t.gameClient.requestCodex).toHaveBeenCalledTimes(2);
    t.learnMonsters([{ id: 'goblin', traits: { weakTo: ['fire'], resists: ['cold'] } }]);
    expect(traits()).toBe('Weak to 🔥 fireResists ❄️ cold');
    dismissTop();
    t.enemyCard(1)!.click();
    expect(traits()).toBe('Weak to 🔥 fireResists ❄️ cold');
    t.pushState(1, GOBLIN);
    expect(t.gameClient.requestCodex).toHaveBeenCalledTimes(2);
    expect(dismissTop()).toBe(true);
  });

  it('refreshes a weakness remembered from before the content changed', () => {
    const state = makeState(1, GOBLIN, []);
    Object.assign(state.character!, { codexVersion: 'new' });
    const t = setup(state);
    t.screen.onActivate();
    t.pushState(1, GOBLIN);
    Object.assign(t.gameClient.lastState!.character!, { codexVersion: 'new' });
    Object.assign(t.gameClient, { lastCodex: { version: 'old', monsters: [{ id: 'goblin', traits: { weakTo: ['fire'] } }] } });
    const traits = () => document.querySelector('.monster-popup-traits')!.textContent;
    t.enemyCard(1)!.click();
    expect(traits(), 'what is cached meanwhile').toBe('Weak to 🔥 fire');
    expect(t.gameClient.requestCodex).toHaveBeenCalledTimes(1);
    t.learnMonsters([{ id: 'goblin', traits: { weakTo: ['cold'] } }]);
    expect(traits()).toBe('Weak to ❄️ cold');
    t.pushState(1, GOBLIN);
    expect(t.gameClient.requestCodex).toHaveBeenCalledTimes(1);
    expect(dismissTop()).toBe(true);
  });

  it('lets Back close a monster popup', () => {
    const t = start();
    t.enemyCard(1)!.click();
    expect(document.querySelector('.monster-popup-overlay')).not.toBeNull();
    expect(dismissTop()).toBe(true);
    expect(document.querySelector('.monster-popup-overlay')).toBeNull();
  });

  it('turns the empty skill bar note into a link to the Skills view', () => {
    const t = start();
    const unskilled: ClientCombatUnit = { ...ALICE, skills: [] };
    t.push(withBattle(makeState(2, GOBLIN, []), { combat: { ...snapshot(2, GOBLIN), units: [unskilled, GOBLIN] } }));
    vi.advanceTimersByTime(FRAME_MS * 2);
    const note = document.querySelector<HTMLElement>('.combat-skillbar-note')!;
    expect(note.tagName).toBe('BUTTON');
    expect(note.dataset.nav).toBe('items:skills');
    expect(document.querySelector('.combat-skillbar')!.classList.contains('empty')).toBe(true);
  });

  describe('Attack card', () => {
    const ATTACK = { id: 'knight_attack', name: 'Attack', description: 'Swing.', className: 'Knight', type: 'attack', unlockLevel: 1, sortOrder: 0, charge: 3.6, recovery: 0.9 } as SkillDefinition;
    const attackView: ClientCombatSkill = { id: 'knight_attack', remainingMs: 1800, cooldownMs: 3600, state: 'cooldown', name: 'Attack', cardType: 'basic', chargeMs: 3600, recoveryMs: 900, useCooldownMs: 4500, baseCooldownMs: 4500 };
    const fightWith = (unit: ClientCombatUnit) => withBattle(makeState(1, GOBLIN, []), { combat: { ...snapshot(1, GOBLIN), units: [unit, GOBLIN] } });
    const card = () => document.querySelector<HTMLElement>('.combat-skill[data-skill-id="knight_attack"]')!;

    it('sits on the bar with its charge sweep', () => {
      start(fightWith({ ...ALICE, skills: [attackView] }), { knight_attack: ATTACK });
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(card().dataset.cardType).toBe('basic');
      expect(card().dataset.state).toBe('cooldown');
      expect(card().querySelector<HTMLElement>('.combat-skill-sweep')!.style.getPropertyValue('--cd')).not.toBe('');
    });

    it('still says when the first active unlocks, beside it', () => {
      start(fightWith({ ...ALICE, skills: [attackView] }), { knight_attack: ATTACK });
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(document.querySelector('.combat-skillbar-note')).not.toBeNull();
      expect(document.querySelector('.combat-skillbar')!.classList.contains('empty')).toBe(false);
    });

    it('is on the bar between fights too', () => {
      start(withBattle(makeState(1, GOBLIN, []), { combat: undefined }), { knight_attack: ATTACK });
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(card()).not.toBeNull();
    });

    it('opens the popover with charge and recovery', () => {
      start(fightWith({ ...ALICE, skills: [attackView] }), { knight_attack: ATTACK });
      vi.advanceTimersByTime(FRAME_MS * 2);
      card().click();
      expect([...document.querySelectorAll('.combat-skill-popover-stats span')].map(s => s.textContent)).toEqual(['Charge 3.6s', 'Recovery 0.9s']);
    });

    it('marks a charge cooldown reduction took down against its base', () => {
      const bash: ClientCombatSkill = { id: 'bash', remainingMs: 0, cooldownMs: 0, state: 'ready', chargeMs: 6300, recoveryMs: 900, useCooldownMs: 5400, baseCooldownMs: 7200, castTimeMs: 0 };
      start(fightWith({ ...ALICE, skills: [bash] }));
      vi.advanceTimersByTime(FRAME_MS * 2);
      document.querySelector<HTMLElement>('.combat-skill[data-skill-id="bash"]')!.click();
      expect([...document.querySelectorAll('.combat-skill-popover-stats span')].map(s => s.textContent)).toEqual(['Charge 4.5s (base 6.3s)', 'Recovery 0.9s']);
    });

    it('never locks an instant during recovery, and shows it no recovery', () => {
      const dispel: ClientCombatSkill = { id: 'dispel', remainingMs: 0, cooldownMs: 0, state: 'armed', name: 'Dispel', cardType: 'instant', trigger: 'enemy_cast', chargeMs: 9900, recoveryMs: 0, useCooldownMs: 9900, baseCooldownMs: 9900, castTimeMs: 0 };
      start(fightWith({ ...ALICE, recoveryMs: 900, recoveryTotalMs: 900, skills: [dispel, attackView] }), { knight_attack: ATTACK });
      vi.advanceTimersByTime(FRAME_MS * 2);
      const dispelCard = document.querySelector<HTMLElement>('.combat-skill[data-skill-id="dispel"]')!;
      expect(dispelCard.classList.contains('locked')).toBe(false);
      expect(dispelCard.querySelector('.combat-skill-status')!.textContent).toBe('ARMED');
      expect(card().classList.contains('locked')).toBe(true);
      dispelCard.click();
      expect([...document.querySelectorAll('.combat-skill-popover-stats span')].map(s => s.textContent)).toEqual(['Charge 9.9s']);
      expect(document.querySelector('.combat-skill-popover-type')!.textContent).toBe('Instant');
      expect(document.querySelector('.combat-skill-popover-trigger')!.textContent).toContain('Enemy casts');
    });

    it('locks every card that uses the turn during recovery', () => {
      const bash: ClientCombatSkill = { id: 'bash', remainingMs: 0, cooldownMs: 0, state: 'ready' };
      start(fightWith({ ...ALICE, recoveryMs: 900, recoveryTotalMs: 900, skills: [bash, attackView] }), { knight_attack: ATTACK });
      vi.advanceTimersByTime(FRAME_MS * 2);
      const bashCard = document.querySelector<HTMLElement>('.combat-skill[data-skill-id="bash"]')!;
      expect(bashCard.classList.contains('locked')).toBe(true);
      expect(bashCard.querySelector('.combat-skill-status')!.textContent).toBe('LOCKED');
      expect(card().classList.contains('locked')).toBe(true);
    });
  });

  describe('action ring', () => {
    const fightWith = (unit: ClientCombatUnit, foe: ClientCombatUnit = GOBLIN) => withBattle(makeState(1, foe, []), { combat: { ...snapshot(1, foe), units: [unit, foe] } });
    const act = (el: Element) => (el.querySelector('.combat-card-ring') as HTMLElement).style.getPropertyValue('--act');

    it('is complete for a player with no wait', () => {
      const t = start(fightWith({ ...ALICE, actionMs: 0, actionTotalMs: 0 }));
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(act(t.playerCard())).toBe('1.00');
    });

    it('stays empty on a passive monster, whose timer is also 0', () => {
      const wall: ClientCombatUnit = { ...GOBLIN, actionMs: 0, actionTotalMs: 0, passive: true };
      const t = start(fightWith(ALICE, wall));
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(act(t.enemyCard(1)!)).not.toBe('1.00');
    });
  });

  describe('skill popover', () => {
    const BASH = { id: 'bash', name: 'Bash', description: '', className: 'Knight', type: 'active', unlockLevel: 1, cooldown: 2, castTime: 1, activeEffects: [] } as unknown as SkillDefinition;

    const openBash = (statics: Partial<ClientCombatSkill>, ownerClass = 'Knight') => {
      const knight: ClientCombatUnit = { ...ALICE, skills: [{ id: 'bash', remainingMs: 0, cooldownMs: 0, state: 'ready', ...statics }] };
      const base = makeState(1, GOBLIN, []);
      start(withBattle(base, { combat: { ...snapshot(1, GOBLIN), units: [knight, GOBLIN] } }, { character: { ...base.character, className: ownerClass } }), { bash: BASH });
      vi.advanceTimersByTime(FRAME_MS * 2);
      document.querySelector<HTMLElement>('.combat-skill[data-skill-id="bash"]')!.click();
      return [...document.querySelectorAll('.combat-skill-popover-stats span')].map(s => s.textContent);
    };

    it('reads cooldown and cast from the snapshot before the authored skill', () => {
      expect(openBash({ baseCooldownMs: 7000, useCooldownMs: 7000, castTimeMs: 3500 })).toEqual(['Cooldown 7s', 'Cast 3.5s']);
    });

    it('marks a reduced cooldown against the snapshot\'s base', () => {
      expect(openBash({ baseCooldownMs: 7000, useCooldownMs: 5600, castTimeMs: 3500 })).toEqual(['Cooldown 5.6s (base 7s)', 'Cast 3.5s']);
    });

    const realTimes = (className: string): string[] => {
      const actionMs = paceActionSeconds(COMBAT_PACE, className) * 1000;
      return [`Cooldown ${formatDuration(BASH.cooldown! * actionMs)}`, `Cast ${formatDuration(BASH.castTime! * actionMs)}`];
    };

    it('falls back to real time for the owner\'s class when the snapshot has no times', () => {
      expect(openBash({})).toEqual(realTimes('Knight'));
    });

    it('times that fallback by the wearer\'s class, not the skill\'s', () => {
      expect(realTimes('Priest')).not.toEqual(realTimes('Knight'));
      expect(openBash({}, 'Priest')).toEqual(realTimes('Priest'));
    });
  });

  it('ends the stage background with generated art so a missing picture still has a place', () => {
    start();
    const bg = document.querySelector<HTMLElement>('.combat-stage-bg')!;
    expect(bg.dataset.bgKey).toContain('/zone-artwork/meadow.png');
    expect(bg.dataset.bgKey!.split(', ').pop()).toContain('data:image/svg+xml');
  });

  describe('board shape', () => {
    const block = (selector: string) => document.querySelector<HTMLElement>(selector)!;
    const fightOf = (monsters: ClientCombatUnit[]) => {
      const base = makeState(2, GOBLIN, []);
      const combat = { ...snapshot(2, GOBLIN), units: [ALICE, ...monsters] };
      return withBattle(base, { combat });
    };

    it('marks a side of one or two units and collapses the tracks it does not use', () => {
      const t = start();
      expect(block('.combat-block-enemy').dataset.roomy).toBe('1');
      expect(block('.combat-block-party').dataset.roomy).toBe('1');

      t.push(fightOf([{ ...GOBLIN, pos: 0 }, { ...WOLF, pos: 8 }]));
      vi.advanceTimersByTime(FRAME_MS * 2);
      const side = block('.combat-enemy-side');
      expect(block('.combat-block-enemy').dataset.roomy).toBe('2');
      expect(side.style.getPropertyValue('--track-col2')).toBe('minmax(0, 1fr)');
      expect(side.style.getPropertyValue('--track-col1')).toBe('0');
    });

    it('shares its lanes across both sides, so a unit lines up with what it faces', () => {
      const t = start();
      const lane = (line: number) => block('.combat-stage-grid').style.getPropertyValue(`--lane${line}`);
      t.push(fightOf([{ ...GOBLIN, pos: 1 }]));
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect([lane(0), lane(1), lane(2)]).toEqual(['minmax(0, 1fr)', 'minmax(0, 1fr)', 'minmax(0, 0.25fr)']);

      const nextFight = { ...snapshot(3, GOBLIN), units: [ALICE, { ...GOBLIN, pos: 8 }] };
      t.push(withBattle(makeState(3, GOBLIN, []), { combat: nextFight }));
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect([lane(0), lane(1), lane(2)]).toEqual(['minmax(0, 0.25fr)', 'minmax(0, 1fr)', 'minmax(0, 1fr)']);
    });

    it('draws a strip for every lane on both sides', () => {
      start();
      expect(document.querySelectorAll('.combat-block-enemy .combat-lanes > span')).toHaveLength(3);
      expect(document.querySelectorAll('.combat-block-party .combat-lanes > span')).toHaveLength(3);
    });

    it('leaves a larger group on the full grid', () => {
      const t = start();
      t.push(fightOf([{ ...GOBLIN, pos: 0 }, { ...WOLF, pos: 3 }, { ...WOLF, pos: 6, name: 'Bat', id: 'bat' }]));
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(block('.combat-block-enemy').dataset.roomy).toBeUndefined();
    });

    it('keeps its shape when a monster dies', () => {
      const t = start();
      t.push(fightOf([{ ...GOBLIN, hp: 0 }]));
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(block('.combat-block-enemy').dataset.roomy).toBe('1');
      expect(t.enemyCard(1)!.classList.contains('dead')).toBe(true);
    });

    it('lays monsters out on the grid their fight names, and goes back to 3x3 after it', () => {
      const t = start();
      const shaped = (battleId: number, monsterGrid?: { cols: number; rows: number }) => {
        const state = makeState(battleId, GOBLIN, []);
        return withBattle(state, { combat: {
          ...snapshot(battleId, GOBLIN), ...(monsterGrid ? { monsterGrid } : {}),
          units: [ALICE, { ...GOBLIN, pos: 0 }, { ...WOLF, pos: 4 }, { ...WOLF, pos: 7, id: 'bat', name: 'Bat' }],
        } });
      };
      const grid = () => document.querySelector<HTMLElement>('.combat-stage-grid')!;
      const lanes = () => document.querySelectorAll('.combat-block-enemy .combat-lanes > span').length;
      t.push(shaped(2, { cols: 4, rows: 2 }));
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(grid().dataset.monsterGrid).toBeDefined();
      expect(lanes()).toBe(2);
      const cell = (pos: number) => ['--cell-col', '--cell-row', '--cell-col-reversed'].map(name => t.enemyCard(pos)!.style.getPropertyValue(name));
      expect(cell(0)).toEqual(['1', '1', '4']);
      expect(cell(4)).toEqual(['1', '2', '4']);
      expect(cell(7)).toEqual(['4', '2', '1']);

      t.push(shaped(3, { cols: 4, rows: 2 }));
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(cell(7)).toEqual(['4', '2', '1']);
      expect(grid().style.getPropertyValue('--enemy-cols')).toBe('4');

      t.push(withBattle(shaped(4), { visual: 'none', combat: undefined }));
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(cell(7)).toEqual(['4', '2', '1']);

      t.push(shaped(5));
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(grid().dataset.monsterGrid).toBeUndefined();
      expect(grid().getAttribute('style')).not.toContain('--enemy');
      expect(lanes()).toBe(3);
    });

    it('works out which tracks a side uses', () => {
      expect(usedGridTracks([1, 4])).toEqual({ rows: [true, true, false], cols: [false, true, false] });
      expect(usedGridTracks([4], { cols: 4, rows: 2 })).toEqual({ rows: [false, true], cols: [true, false, false, false] });
      expect(usedGridTracks([])).toEqual({ rows: [false, false, false], cols: [false, false, false] });
    });

    it('narrows lanes nobody stands in, and leaves all three even on an empty board', () => {
      const used = 'minmax(0, 1fr)';
      const empty = 'minmax(0, 0.25fr)';
      expect(laneTracks([4])).toEqual([empty, used, empty]);
      expect(laneTracks([0, 8])).toEqual([used, empty, used]);
      expect(laneTracks([0, 3, 6])).toEqual([used, used, used]);
      expect(laneTracks([])).toEqual([used, used, used]);
    });
  });

  describe('frame loop', () => {
    const noFight = () => withBattle(makeState(1, GOBLIN, []), { state: 'battle', visual: 'none', combat: undefined });
    const framesRequested = () => vi.spyOn(globalThis, 'requestAnimationFrame');

    it('stops once there is no fight to draw', () => {
      const t = start();
      t.push(noFight());
      vi.advanceTimersByTime(FRAME_MS * 3);
      const raf = framesRequested();
      vi.advanceTimersByTime(FRAME_MS * 5);
      expect(raf).not.toHaveBeenCalled();
    });

    it('wakes for the next fight', () => {
      const t = start();
      t.push(noFight());
      vi.advanceTimersByTime(FRAME_MS * 3);
      t.pushState(2, WOLF);
      vi.advanceTimersByTime(FRAME_MS * 2);
      expect(t.enemyCard(2)!.querySelector('.combat-card-name')!.textContent).toBe('Wolf');
    });

    it('keeps running through a fight in progress', () => {
      start();
      const raf = framesRequested();
      vi.advanceTimersByTime(FRAME_MS * 5);
      expect(raf).toHaveBeenCalled();
    });
  });

  describe('hit motion on a crowded board', () => {
    const crowded = () => {
      const monsters = [0, 1, 2, 3, 5, 6, 7].map(pos => ({ ...GOBLIN, pos, name: `Goblin ${pos}`, id: `goblin${pos}` }));
      return withBattle(makeState(1, GOBLIN, []), { combat: { ...snapshot(1, GOBLIN), units: [ALICE, ...monsters] } });
    };
    const spyAnimate = (el: Element) => {
      const animate = vi.fn();
      (el as unknown as { animate: unknown }).animate = animate;
      return animate;
    };

    it('plays only on the player\'s own card, and the number still shows', () => {
      const t = start();
      t.push(crowded());
      vi.advanceTimersByTime(PLAYBACK_DUE_MS);
      const enemyFlash = spyAnimate(t.enemyCard(1)!.querySelector('.combat-card-flash')!);
      const enemyBody = spyAnimate(t.enemyCard(2)!.querySelector('.combat-card-body')!);
      const ownFlash = spyAnimate(t.playerCard().querySelector('.combat-card-flash')!);

      t.playEvents([
        { id: 1, t: 1100, kind: 'attack', src: { side: 'monster', pos: 2 } },
        { id: 2, t: 1100, kind: 'damage', src: { side: 'player', pos: 4 }, dst: { side: 'monster', pos: 1 }, amount: 3, dmgType: 'physical' },
        { id: 3, t: 1100, kind: 'damage', src: { side: 'monster', pos: 2 }, dst: { side: 'player', pos: 4 }, amount: 2, dmgType: 'physical' },
      ]);

      expect(enemyFlash).not.toHaveBeenCalled();
      expect(enemyBody).not.toHaveBeenCalled();
      expect(ownFlash).toHaveBeenCalled();
      expect(document.querySelector('.combat-floater.live')).not.toBeNull();
    });
  });

  describe('the boss bar', () => {
    const ENRAGE = { atMs: 480_500, stacks: 0, stepMs: 30_000, stepPercent: 0.1, maxStacks: 30 };
    const CHIEF: ClientCombatUnit = { ...GOBLIN, pos: 1, hp: 300, maxHp: 1000, name: 'Chieftain', id: 'chief', tier: 'boss', enrage: ENRAGE };
    const withMonsters = (...monsters: ClientCombatUnit[]): ServerStateMessage => withBattle(makeState(1, GOBLIN, []), {
      combat: { battleId: 1, elapsedMs: 1000, full: true, finished: false, result: null, units: [ALICE, ...monsters] },
    });
    const bar = () => document.querySelector<HTMLElement>('.combat-boss-bar')!;
    const track = () => document.querySelector<HTMLElement>('.combat-boss-track')!;

    it('shows the boss by name, with its HP and enrage slot', () => {
      start(withMonsters(CHIEF));
      vi.advanceTimersByTime(FRAME_MS * 2);

      expect(bar().style.display).toBe('');
      expect(bar().dataset.tier).toBe('boss');
      expect(document.querySelector('.combat-boss-name')!.textContent).toBe('Chieftain');
      expect(document.querySelector('.combat-boss-pct')!.textContent).toBe('30%');
      expect(track().style.getPropertyValue('--boss-hp')).toBe('0.3000');
      expect(track().getAttribute('aria-label')).toBe('Boss health 30%');
      const enrage = document.querySelector<HTMLElement>('.combat-boss-enrage')!;
      expect(enrage.style.display).toBe('');
      expect(enrage.textContent).toBe('⏱ 8:00');
      expect(stage().classList.contains('boss-fight')).toBe(true);
    });

    it('shares one bar between several bosses, with their combined HP', () => {
      start(withMonsters(CHIEF, { ...CHIEF, pos: 7, hp: 500, name: 'Warlord', tier: 'raid' }));
      vi.advanceTimersByTime(FRAME_MS * 2);

      expect(document.querySelector('.combat-boss-name')!.textContent).toBe('Chieftain +1');
      expect(document.querySelector('.combat-boss-pct')!.textContent).toBe('40%');
      expect(track().style.getPropertyValue('--boss-hp')).toBe('0.4000');
    });

    it('has no flag ticks, retry pips or hatched section', () => {
      start(withMonsters(CHIEF));
      vi.advanceTimersByTime(FRAME_MS * 2);

      expect(bar().querySelector('.combat-boss-ticks, .combat-boss-tick, .combat-boss-retries, .combat-boss-skipped')).toBeNull();
      expect(bar().textContent).not.toMatch(/checkpoint|retry|retries/i);
    });

    it.each<[string, ClientCombatUnit]>([
      ['an ordinary monster', GOBLIN],
      ['an elite', { ...GOBLIN, tier: 'elite' }],
      ['a passive boss-tier wall', { ...CHIEF, passive: true }],
    ])('stays hidden for %s', (_name, monster) => {
      start(withMonsters(monster));
      vi.advanceTimersByTime(FRAME_MS * 2);

      expect(bar().style.display).toBe('none');
      expect(stage().classList.contains('boss-fight')).toBe(false);
    });

    it('opens the fight with a plain BOSS FIGHT! banner', () => {
      const t = start(withMonsters(CHIEF));
      vi.advanceTimersByTime(FRAME_MS * 2);

      t.playEvents([{ id: 1, t: 1100, kind: 'battle_start' }]);

      expect(document.querySelector('.combat-banner-text')!.textContent).toBe('BOSS FIGHT!');
      expect(document.querySelector('.combat-banner-sub')).toBeNull();
    });
  });

  describe('leaving a dungeon', () => {
    const inDungeon = (role: string, battle: object = {}): ServerStateMessage => withBattle(makeState(1, GOBLIN, []), battle, {
      dungeon: { dungeonId: 'pit', name: 'Pit', floor: 2, totalFloors: 3, isBossFloor: false },
      social: { party: { members: [{ username: 'alice', role, gridPosition: 4 }], henchmen: [] } },
    });
    const leaveBtn = () => document.querySelector<HTMLElement>('.combat-dungeon-leave')!;
    const confirm = () => document.querySelector('.combat-leave-confirm');

    it.each([
      ['a fight under way', { visual: 'fighting' }],
      ['between fights', { state: 'result', visual: 'none' }],
    ])('always asks first, %s, and says the party starts over', (_when, battle) => {
      const { gameClient } = start(inDungeon('owner', battle));
      vi.advanceTimersByTime(FRAME_MS);

      leaveBtn().click();

      expect(gameClient.sendLeaveDungeon).not.toHaveBeenCalled();
      expect(confirm()!.textContent).toContain('This ends the run, and your party starts from the first floor next time.');
      expect(confirm()!.textContent).not.toMatch(/resume|retry|checkpoint/i);

      document.querySelector<HTMLElement>('.combat-leave-confirm-no')!.click();
      expect(confirm()).toBeNull();
      expect(gameClient.sendLeaveDungeon).not.toHaveBeenCalled();

      leaveBtn().click();
      document.querySelector<HTMLElement>('.combat-leave-confirm-yes')!.click();
      expect(gameClient.sendLeaveDungeon).toHaveBeenCalledTimes(1);
    });

    it('asks nothing of a plain member, who cannot leave', () => {
      const { gameClient } = start(inDungeon('member'));
      vi.advanceTimersByTime(FRAME_MS);

      leaveBtn().click();

      expect(confirm()).toBeNull();
      expect(gameClient.sendLeaveDungeon).not.toHaveBeenCalled();
    });

    it('takes the question back when the run has ended under it', () => {
      const t = start(inDungeon('owner'));
      vi.advanceTimersByTime(FRAME_MS);
      leaveBtn().click();
      expect(confirm()).not.toBeNull();

      t.push(withBattle(makeState(1, GOBLIN, []), { visual: 'fighting' }));
      vi.advanceTimersByTime(FRAME_MS);

      expect(confirm()).toBeNull();
      expect(leaveBtn().style.display).toBe('none');
      expect(t.gameClient.sendLeaveDungeon).not.toHaveBeenCalled();
    });

    it('takes it back at once, and asks nothing more, while the last result is still on screen', () => {
      const t = start(inDungeon('owner', { visual: 'fighting' }));
      vi.advanceTimersByTime(FRAME_MS);
      leaveBtn().click();
      expect(confirm()).not.toBeNull();

      t.push(withBattle(makeState(1, GOBLIN, []), { state: 'result', visual: 'defeat' }));

      expect(confirm()).toBeNull();
      expect(leaveBtn().style.display).not.toBe('none');
      leaveBtn().click();
      expect(confirm()).toBeNull();
      expect(t.gameClient.sendLeaveDungeon).not.toHaveBeenCalled();
    });

    it('keeps the question up on later floors of the same run', () => {
      const t = start(inDungeon('owner'));
      vi.advanceTimersByTime(FRAME_MS);
      leaveBtn().click();

      t.push(inDungeon('owner', { visual: 'fighting' }));
      vi.advanceTimersByTime(FRAME_MS);

      expect(confirm()).not.toBeNull();
    });

    describe('what the status says once the fight is over', () => {
      const onFloor = (floor: number, battle: object): ServerStateMessage => withBattle(makeState(1, GOBLIN, []), battle, {
        dungeon: { dungeonId: 'pit', name: 'Pit', floor, totalFloors: 3, isBossFloor: floor === 3 },
        social: { party: { members: [{ username: 'alice', role: 'owner', gridPosition: 4 }], henchmen: [] } },
      });
      const over = (result: 'victory' | 'defeat') => ({ ...snapshot(1, { ...GOBLIN, hp: result === 'victory' ? 0 : 5 }), finished: true, result });

      it('stays on "Back to the entrance" through a wipe, even after the server has ended the run', () => {
        const t = start(onFloor(2, { visual: 'fighting', combat: snapshot(1, GOBLIN) }));
        vi.advanceTimersByTime(FRAME_MS);

        t.push(onFloor(2, { state: 'result', visual: 'defeat', combat: over('defeat') }));
        vi.advanceTimersByTime(PLAYBACK_DUE_MS);
        expect(statusText()).toBe('DefeatedBack to the entrance');

        t.push(withBattle(makeState(1, GOBLIN, []), { state: 'result', visual: 'defeat', combat: over('defeat') }));
        expect(statusText()).toBe('DefeatedBack to the entrance');
      });

      it('says "On to the next floor" below the last floor, and "Back to the entrance" on it', () => {
        const t = start(onFloor(2, { visual: 'fighting', combat: snapshot(1, GOBLIN) }));
        vi.advanceTimersByTime(FRAME_MS);
        t.push(onFloor(2, { state: 'result', visual: 'victory', combat: over('victory') }));
        vi.advanceTimersByTime(PLAYBACK_DUE_MS);
        expect(statusText()).toContain('On to the next floor');
        active?.onDeactivate();

        const last = start(onFloor(3, { visual: 'fighting', combat: snapshot(1, GOBLIN) }));
        vi.advanceTimersByTime(FRAME_MS);
        last.push(onFloor(3, { state: 'result', visual: 'victory', combat: over('victory') }));
        vi.advanceTimersByTime(PLAYBACK_DUE_MS);
        expect(statusText()).toContain('Back to the entrance');
      });
    });
  });

  describe('a dungeon run', () => {
    const onFloor = (floor: number, battleId = floor): ServerStateMessage => withBattle(makeState(battleId, GOBLIN, []), { visual: 'fighting' }, {
      dungeon: { dungeonId: 'pit', name: 'Pit', floor, totalFloors: 3, isBossFloor: floor === 3 },
    });
    const track = () => document.querySelector<HTMLElement>('.combat-dungeon-track')!;
    const pips = () => [...track().querySelectorAll<HTMLElement>('.dungeon-track-pip')].map(p => `${p.dataset.state}${p.dataset.boss ? ':boss' : ''}`);
    const card = () => document.querySelector<HTMLElement>('.combat-dungeon-card');

    it('shows the floors under the header in place of the quest line, and drops them when the run ends', () => {
      const t = start(onFloor(2));
      vi.advanceTimersByTime(FRAME_MS);

      expect(track().hidden).toBe(false);
      expect(track().textContent).toContain('Floor 2 of 3');
      expect(pips()).toEqual(['cleared', 'current', 'ahead:boss']);
      expect(document.querySelector('#combat')!.hasAttribute('data-dungeon')).toBe(true);
      expect(card()).toBeNull();

      t.push(makeState(9, GOBLIN, []));
      vi.advanceTimersByTime(FRAME_MS);
      expect(track().hidden).toBe(true);
      expect(document.querySelector('#combat')!.hasAttribute('data-dungeon')).toBe(false);
    });

    it('opens a run it saw begin with its title card, then gives each new floor one', () => {
      const t = start(makeState(1, GOBLIN, []));
      vi.advanceTimersByTime(FRAME_MS);

      t.push(onFloor(1, 2));
      vi.advanceTimersByTime(FRAME_MS);
      expect(card()!.dataset.kind).toBe('enter');
      expect(card()!.textContent).toBe('EnteringPit3 floors · boss on floor 3');
      vi.advanceTimersByTime(3000);
      expect(card()).toBeNull();

      t.push(onFloor(2, 3));
      vi.advanceTimersByTime(FRAME_MS);
      expect(card()!.dataset.kind).toBe('floor');
      expect(card()!.textContent).toContain('Floor 2 of 3');

      t.push(onFloor(3, 4));
      vi.advanceTimersByTime(FRAME_MS);
      expect(card()!.dataset.kind).toBe('boss');
      expect(pips()).toEqual(['cleared', 'cleared', 'current:boss']);
    });

    it('shows no title card when the screen opens on a run already under way', () => {
      start(onFloor(2));
      vi.advanceTimersByTime(FRAME_MS);
      expect(card()).toBeNull();
    });
  });

  it('opens the log from the header on a short screen unless a chat sheet covers it', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    start();
    const wrapper = document.querySelector('.combat-log-wrapper')!;
    const header = document.querySelector<HTMLElement>('.combat-header')!;

    document.body.dataset.chatOpen = '1';
    document.body.dataset.chatLayout = 'sheet';
    header.click();
    expect(wrapper.classList.contains('fullscreen')).toBe(false);

    document.body.dataset.chatLayout = 'column';
    header.click();
    expect(wrapper.classList.contains('fullscreen')).toBe(true);

    delete document.body.dataset.chatOpen;
    delete document.body.dataset.chatLayout;
    vi.unstubAllGlobals();
  });

  describe('combat scrolls', () => {
    const HASTE = { id: 'haste', name: 'Haste Scroll', rarity: 'common', combatScroll: { kind: 'reset_skill' } };
    const CLEAN = { id: 'clean', name: 'Clean Scroll', rarity: 'common', combatScroll: { kind: 'remove_dot' } };
    const HYMN = { ...CLEAN, id: 'hymn', classRestriction: ['Bard'] };
    const charging = (id: string, name: string, remainingMs: number, cardType = 'action') =>
      ({ id, name, cardType, state: remainingMs > 0 ? 'cooldown' : 'ready', remainingMs, cooldownMs: 60_000 }) as ClientCombatSkill;
    const BOSS: ClientCombatUnit = { ...GOBLIN, tier: 'boss' };
    const SELF: ClientCombatUnit = { ...ALICE, skills: [charging('bash', 'Bash', 30_000), charging('roar', 'Roar', 0), charging('hit', 'Attack', 900, 'basic')] };
    const BOB: ClientCombatUnit = { ...ALICE, pos: 1, name: 'bob', className: 'Mage', skills: [charging('bolt', 'Bolt', 20_000)], statuses: [{ kind: 'dot', name: 'Venom' }, { kind: 'debuff', name: 'Curse' }] };
    const HIRED: ClientCombatUnit = { ...ALICE, pos: 7, name: 'Ulf', className: undefined, henchman: true };

    const fight = (units: ClientCombatUnit[], inventory: Record<string, number>, battle: object = {}, extra: object = {}) => {
      const base = makeState(1, GOBLIN, []);
      return withBattle(base, { combat: { ...snapshot(1, GOBLIN), units }, ...battle }, {
        character: { ...base.character, inventory }, itemDefinitions: { haste: HASTE, clean: CLEAN, hymn: HYMN }, ...extra,
      });
    };
    const button = () => document.querySelector<HTMLButtonElement>('.combat-scroll-btn')!;
    const picker = () => document.querySelector<HTMLElement>('.scroll-picker');
    const rows = () => [...document.querySelectorAll<HTMLElement>('.scroll-picker-row')].map(row =>
      [row.querySelector('.ui-row-title')!.textContent, row.querySelector('.ui-row-sub')!.textContent, row.getAttribute('aria-disabled') !== 'true']);
    const tap = (text: string) => [...document.querySelectorAll<HTMLElement>('.scroll-picker-row, .scroll-picker-back')].find(row => row.textContent!.includes(text))!.click();

    it('offers the button only with a usable scroll in a fight it works in', () => {
      const t = start(fight([SELF, GOBLIN], { haste: 2 }));
      expect(button().hidden).toBe(true);
      t.push(fight([SELF, GOBLIN], { haste: 2 }, { timedBoss: true }));
      expect(button().hidden).toBe(false);
      t.push(fight([SELF, GOBLIN], { haste: 2 }, {}, { dungeon: { dungeonId: 'pit', name: 'Pit', floor: 1, totalFloors: 3 } }));
      expect(accessibleName(button())).toBe('Scroll ×2');
      t.push(fight([SELF, GOBLIN], { hymn: 2 }, { timedBoss: true }));
      expect(button().hidden).toBe(true);
      const kept = fight([SELF, GOBLIN], { haste: 2 }, { timedBoss: true });
      t.push({ ...kept, character: { ...kept.character!, questKeptItemIds: ['haste'] } });
      expect(button().hidden).toBe(true);
    });

    it('makes a charging skill of an ally ready in three taps, with rows that would do nothing off', () => {
      const t = start(fight([SELF, BOB, HIRED, BOSS], { haste: 1, clean: 2 }));
      expect(accessibleName(button())).toBe('Scroll ×3');
      button().click();
      expect(rows()).toEqual([['Haste Scroll ×1', 'Makes one charging skill ready', true], ['Clean Scroll ×2', 'Ends one poison or bleed', true]]);
      tap('Haste Scroll');
      expect([...document.querySelectorAll('.scroll-picker-icon')].map(el => el.textContent)).toEqual([CLASS_GLYPHS.Knight, CLASS_GLYPHS.Mage, '🛡️']);
      expect(rows()).toEqual([['alice (you)', '1 skill charging', true], ['bob', '1 skill charging', true], ['Ulf', 'Their longest charge', true]]);
      tap('alice');
      expect(rows()).toEqual([['Bash', 'Charging', true], ['Roar', 'Already charged', false]]);
      expect(document.activeElement!.textContent).toBe('Make which skill ready?');
      expect(picker()!.querySelector('.scroll-picker-time')!.textContent).toMatch(/^\d+s$/);
      tap('Roar');
      expect(t.gameClient.sendUseCombatScroll).not.toHaveBeenCalled();
      tap('Back');
      tap('bob');
      tap('Bolt');
      expect(t.gameClient.sendUseCombatScroll).toHaveBeenCalledExactlyOnceWith(1, 'haste', 1, 'bolt');
      expect(picker()).toBeNull();
      expect(accessibleName(button())).toBe('Scroll Used in this fight');
      expect(unnamedControls(document.body)).toEqual([]);
    });

    it('picks the hire\'s skill for the player, and a poison needs only its owner', () => {
      const t = start(fight([SELF, BOB, HIRED, BOSS], { haste: 1 }));
      button().click();
      tap('Ulf');
      expect(t.gameClient.sendUseCombatScroll).toHaveBeenLastCalledWith(1, 'haste', 7, undefined);
      t.refuse('No charging skill there to make ready.');
      expect(document.querySelector('.map-toast')!.textContent).toBe('No charging skill there to make ready.');
      expect(button().dataset.state).toBe('ready');
      t.push(fight([SELF, BOB, HIRED, BOSS], { clean: 1 }));
      button().click();
      expect(rows()).toEqual([['alice (you)', 'No poison or bleed', false], ['bob', 'Venom', true], ['Ulf', 'No poison or bleed', false]]);
      tap('bob');
      expect(t.gameClient.sendUseCombatScroll).toHaveBeenLastCalledWith(1, 'clean', 1, undefined);
    });

    it('takes a double tap as one, so it never chooses on the next step', () => {
      const t = start(fight([SELF, BOB, BOSS], { haste: 1 }));
      const tapAt = (el: Element, detail: number, y = 100) =>
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail, clientX: 100, clientY: y }));
      const firstRow = () => document.querySelector('.scroll-picker-row')!;
      const title = () => picker()!.querySelector('h2')!.textContent;
      tapAt(button(), 1);
      tapAt(picker()!.closest('.scroll-picker-overlay')!, 1);
      tapAt(firstRow(), 1);
      expect(title()).toBe('Use it on whom?');
      vi.advanceTimersByTime(600);
      tapAt(firstRow(), 1);
      expect(title()).toBe('Make which skill ready?');
      tapAt(firstRow(), 1);
      tapAt(firstRow(), 2, 200);
      tapAt(document.querySelector('.scroll-picker-back')!, 2, 200);
      expect(title()).toBe('Make which skill ready?');
      expect(t.gameClient.sendUseCombatScroll).not.toHaveBeenCalled();
      tapAt(firstRow(), 1, 300);
      expect(t.gameClient.sendUseCombatScroll).toHaveBeenCalledExactlyOnceWith(1, 'haste', 4, 'bash');
    });

    it('takes only an answer to its own scroll as one', () => {
      const t = start(fight([SELF, HIRED, BOSS], { haste: 1 }));
      const toast = () => document.querySelector('.map-toast')?.textContent;
      button().click();
      tap('Ulf');
      t.refuse('Slow down in chat.', 'chat_refused');
      expect(button().dataset.state).toBe('used');
      t.refuse('That fight is over.');
      expect(toast()).toBe('That fight is over.');
      expect(button().dataset.state).toBe('ready');

      button().click();
      tap('Ulf');
      t.push(fight([{ ...SELF, scrollUsed: true }, HIRED, BOSS], {}));
      vi.advanceTimersByTime(PLAYBACK_DUE_MS);
      t.refuse('Not the scroll, right after it worked.');
      expect(toast()).toBe('That fight is over.');
    });

    it('stops waiting for an answer after a few seconds', () => {
      const t = start(fight([SELF, HIRED, BOSS], { haste: 1 }));
      button().click();
      tap('Ulf');
      vi.advanceTimersByTime(5100);
      t.refuse('Not the scroll.');
      expect(document.querySelector('.map-toast')).toBeNull();
    });

    it('goes straight to the skills for a player alone, steps back on Escape, and closes with the fight', () => {
      const t = start(fight([SELF, BOSS], { haste: 1 }));
      button().click();
      expect(rows().map(row => row[0])).toEqual(['Bash', 'Roar']);
      dismissTop();
      expect(picker()).toBeNull();
      t.push(fight([SELF, BOB, BOSS], { haste: 1, clean: 1 }));
      vi.advanceTimersByTime(PLAYBACK_DUE_MS);
      button().click();
      tap('Haste');
      tap('alice');
      dismissTop();
      expect(rows()[0][0]).toBe('alice (you)');
      dismissTop();
      expect(rows()[0][0]).toBe('Haste Scroll ×1');
      t.playEvents([{ id: 1, t: 1200, kind: 'battle_end', result: 'victory' }]);
      expect(picker()).toBeNull();
      expect(button().hidden).toBe(true);
    });

    it('keeps the row in focus while times run and says why nothing can be used', () => {
      const t = start(fight([SELF, BOSS], { haste: 1 }));
      button().click();
      const row = document.querySelector<HTMLElement>('.scroll-picker-row')!;
      row.focus();
      vi.advanceTimersByTime(3000);
      expect(document.activeElement).toBe(row);
      expect(row.querySelector('.scroll-picker-time')!.textContent).not.toBe('30s');
      t.playEvents([{ id: 1, t: 4100, kind: 'stun', dst: { side: 'player', pos: 4 }, durationMs: 60_000 }]);
      vi.advanceTimersByTime(200);
      expect(picker()!.querySelector('[role="status"]')!.textContent).toBe("You can't use a scroll while stunned.");
      expect(rows().every(([, , on]) => !on)).toBe(true);
    });

    it('shows and says who read a scroll, and keeps "Used" after a reload', () => {
      const t = start(fight([{ ...SELF, scrollUsed: true }, BOB, BOSS], {}));
      expect(button().dataset.state).toBe('used');
      button().click();
      expect(picker()).toBeNull();
      expect(document.querySelector('.map-toast')!.textContent).toBe('You can use only one combat scroll per fight.');
      t.playEvents([
        { id: 1, t: 1100, kind: 'skill_ready', src: { side: 'player', pos: 1 }, dst: { side: 'player', pos: 4 }, skill: 'Bash', skillId: 'bash' },
        { id: 2, t: 1100, kind: 'cleanse', src: { side: 'player', pos: 4 }, dst: { side: 'player', pos: 4 }, skill: 'Clean Scroll', name: 'Venom' },
      ]);
      const floaters = [...document.querySelectorAll('.combat-floater.live')].map(el => el.textContent);
      expect(floaters).toEqual(expect.arrayContaining(['SKILL READY', 'SCROLL']));
      vi.advanceTimersByTime(100);
      expect(document.querySelector('.combat-announcer')!.textContent).toContain('bob read a scroll and made Bash ready for you. You read a scroll and ended Venom');
    });
  });
});

describe('CombatScreen for screen readers', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    while (dismissTop()) { /* drain */ }
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('names every control, fighters among them, and opens a monster from the keyboard', () => {
    const t = setup();
    t.pushState(1, GOBLIN);
    vi.advanceTimersByTime(FRAME_MS);
    expect(accessibleName(t.enemyCard(1)!)).toBe('Goblin');
    expect(t.enemyCard(1)!.getAttribute('role')).toBe('button');
    const health = document.getElementById(t.enemyCard(1)!.getAttribute('aria-describedby') ?? '');
    expect(t.enemyCard(1)!.contains(health)).toBe(true);
    expect(health?.textContent).toMatch(/^\d+ \/ \d+$/);
    expect(unnamedControls()).toEqual([]);

    t.enemyCard(1)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(document.querySelector('.monster-popup')!.getAttribute('aria-label')).toBe('Goblin');
    expect(unnamedControls()).toEqual([]);
    t.screen.onDeactivate();
  });
});
