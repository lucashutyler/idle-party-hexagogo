import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QuestDefinition, QuestScreen, ServerStateMessage } from '@idle-party-rpg/shared';
import { ScreenManager } from '../src/screens/ScreenManager';
import { QuestScreenSteps, SCREEN_STEP_RESEND_MS } from '../src/ui/QuestScreenSteps';
import { initNavigation, navigate } from '../src/ui/navigate';
import { noteScreenOpened, onScreenOpened, questScreenOf } from '../src/ui/screenOpened';
import type { GameClient } from '../src/network/GameClient';

const tour: QuestDefinition = {
  id: 'tour',
  name: 'Look Around',
  description: '',
  scope: 'party_shared',
  objectives: [{ kind: 'open', screen: 'help' }, { kind: 'open', screen: 'map', stage: 2 }],
  rewards: [],
};

function stateWith(progress: number[] | null): ServerStateMessage {
  return {
    activeQuests: progress ? [{ questId: 'tour', status: 'in_progress', progress, acceptedAt: '2026-01-01T00:00:00.000Z' }] : [],
    questDefinitions: { tour },
  } as unknown as ServerStateMessage;
}

function setup(progress: number[] | null, current: QuestScreen | null = null) {
  let lastState = stateWith(progress);
  let here = current;
  let now = 1_000_000;
  let sendOk = true;
  const listeners = new Set<() => void>();
  const send = vi.fn((_screen: QuestScreen) => sendOk);
  const gameClient = {
    get lastState() { return lastState; },
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    sendQuestScreenOpened: send,
  } as unknown as GameClient;
  const steps = new QuestScreenSteps(gameClient, () => here, () => now);
  return {
    steps,
    send,
    listenerCount: () => listeners.size,
    push: (next: number[] | null) => { lastState = stateWith(next); for (const l of listeners) l(); },
    goTo: (screen: QuestScreen | null) => { here = screen; },
    wait: (ms: number) => { now += ms; },
    failSend: () => { sendOk = false; },
  };
}

describe('QuestScreenSteps', () => {
  it('tells the server only about a screen a quest is waiting for', () => {
    const t = setup([0, 0]);
    t.steps.opened('codex');
    t.steps.opened('map');
    expect(t.send).not.toHaveBeenCalled();
    t.steps.opened('help');
    expect(t.send).toHaveBeenCalledExactlyOnceWith('help');
  });

  it('says nothing with no quest asking', () => {
    const t = setup(null);
    t.steps.opened('help');
    expect(t.send).not.toHaveBeenCalled();
  });

  it('does not repeat itself while the server catches up, then tries again', () => {
    const t = setup([0, 0]);
    t.steps.opened('help');
    t.wait(SCREEN_STEP_RESEND_MS - 1);
    t.steps.opened('help');
    expect(t.send).toHaveBeenCalledTimes(1);
    t.wait(1);
    t.steps.opened('help');
    expect(t.send).toHaveBeenCalledTimes(2);
  });

  it('tries again at once when the message could not be sent', () => {
    const t = setup([0, 0]);
    t.failSend();
    t.steps.opened('help');
    t.steps.opened('help');
    expect(t.send).toHaveBeenCalledTimes(2);
  });

  it('counts the screen the player is already on when a step for it opens', () => {
    const t = setup([0, 0], 'map');
    t.push([0, 0]);
    expect(t.send).not.toHaveBeenCalled();
    t.push([1, 0]);
    expect(t.send).toHaveBeenCalledExactlyOnceWith('map');
  });

  it('stops listening when destroyed', () => {
    const t = setup([1, 0], 'map');
    t.steps.destroy();
    expect(t.listenerCount()).toBe(0);
  });
});

describe('screenOpened', () => {
  afterEach(() => {
    onScreenOpened(null);
    initNavigation(null);
  });

  it('maps the main screens to what quests call them; Battle has none', () => {
    expect(['items', 'map', 'craft', 'social', 'settings', 'combat', null, undefined].map(questScreenOf))
      .toEqual(['hero', 'map', 'craft', 'party', 'settings', null, null, null]);
  });

  it('passes each note to the one listener, and drops it without one', () => {
    const seen: QuestScreen[] = [];
    noteScreenOpened('help');
    onScreenOpened(screen => seen.push(screen));
    noteScreenOpened('codex');
    expect(seen).toEqual(['codex']);
  });

  it('is noted when the player navigates to a screen', () => {
    document.body.innerHTML = '';
    const manager = new ScreenManager();
    for (const id of ['combat', 'map', 'items']) {
      const el = document.createElement('div');
      document.body.appendChild(el);
      manager.register(id, el, { onActivate: vi.fn(), onDeactivate: vi.fn() });
    }
    initNavigation({
      getScreen: id => manager.get(id),
      switchTo: id => manager.switchTo(id),
      getActiveScreenId: () => manager.getActiveScreenId(),
      setActiveTab: vi.fn(),
      closeTransient: vi.fn(),
    });
    const seen: QuestScreen[] = [];
    onScreenOpened(screen => seen.push(screen));
    navigate('items');
    navigate('combat');
    navigate('map');
    expect(seen).toEqual(['hero', 'map']);
  });
});
