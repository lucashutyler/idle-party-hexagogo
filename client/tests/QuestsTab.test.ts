import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuestDefinition } from '@idle-party-rpg/shared';
import { QuestsTab } from '../src/admin/tabs/QuestsTab';
import type { AdminContext } from '../src/admin/AdminContext';
import type { ContentData } from '../src/admin/types';
import { closeAllModals } from '../src/admin/components/Modal';

const STAGED: QuestDefinition = {
  id: 'q_staged',
  name: 'Staged',
  description: 'Two steps.',
  scope: 'party_shared',
  objectives: [
    { kind: 'hunt', count: 40, monsterIds: ['wolf'], zoneId: 'wood', party: { minPlayers: 3 } },
    { kind: 'clear', dungeonId: 'crypt', count: 1, stage: 2 },
  ],
  rewards: [],
  repeat: 'once',
  stageTexts: ['Hunt.', 'Clear.'],
};

function makeCtx(): AdminContext {
  const content = {
    quests: { q_staged: structuredClone(STAGED) },
    monsters: { wolf: { id: 'wolf', name: 'Wolf' }, rat: { id: 'rat', name: 'Rat' } },
    items: {},
    zones: { wood: { id: 'wood', displayName: 'Wood' } },
    dungeons: { crypt: { id: 'crypt', name: 'Crypt' } },
    world: { tiles: [] },
  } as unknown as ContentData;
  return {
    me: null,
    overview: null,
    accounts: [],
    versions: [],
    activeVersionId: null,
    selectedVersionId: null,
    versionContent: content,
    getDisplayContent: () => content,
    isReadOnly: () => false,
    versionQueryParam: () => '',
    refresh: async () => {},
    refreshVersions: async () => {},
    selectVersion: async () => {},
    rerenderTab: vi.fn(),
    patchVersionContent: vi.fn(),
    refreshStatusBar: () => {},
  };
}

describe('QuestsTab hunts, clears and steps', () => {
  let container: HTMLElement;
  let bodies: QuestDefinition[];
  let alerts: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    bodies = [];
    alerts = vi.fn();
    vi.stubGlobal('alert', alerts);
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return { ok: true, status: 200, json: async () => ({ quests: {} }) };
    }));
    new QuestsTab().render(container, makeCtx());
  });

  afterEach(() => {
    closeAllModals();
    container.remove();
    vi.unstubAllGlobals();
  });

  const modal = () => document.body.querySelector<HTMLElement>('.admin-modal')!;
  const field = <T extends HTMLElement = HTMLInputElement>(selector: string) => modal().querySelector<T>(selector)!;

  function set(selector: string, value: string, event: 'input' | 'change' = 'change'): void {
    const el = field<HTMLInputElement | HTMLSelectElement>(selector);
    el.value = value;
    el.dispatchEvent(new Event(event, { bubbles: true }));
  }

  async function save(): Promise<void> {
    field<HTMLButtonElement>('#qf-save').click();
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  function startNew(): void {
    container.querySelector<HTMLButtonElement>('#quest-add-btn')!.click();
    set('#qf-name', 'New', 'input');
  }

  it('lists a staged quest with each objective under its step', () => {
    expect(container.querySelector('tbody tr')!.textContent).toContain('1: hunt 40× wolf in wood [3+ players], 2: clear 1× crypt');
  });

  it('keeps every field through an unchanged save', async () => {
    container.querySelector<HTMLButtonElement>('.quest-edit-btn')!.click();
    await save();
    expect(bodies[0]).toEqual(STAGED);
  });

  it('marks a quest as the end of the tutorial and takes the mark off again', async () => {
    const tick = (on: boolean) => {
      const box = field('#qf-ends-tutorial');
      box.checked = on;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    };
    container.querySelector<HTMLButtonElement>('.quest-edit-btn')!.click();
    expect(field('#qf-ends-tutorial').checked).toBe(false);
    tick(true);
    await save();
    expect(bodies[0]).toEqual({ ...STAGED, endsTutorial: true });
    container.querySelector<HTMLButtonElement>('.quest-edit-btn')!.click();
    tick(true);
    tick(false);
    await save();
    expect(bodies[1]).toEqual(STAGED);
  });

  it('builds a hunt with filters and a party rule behind a clear step', async () => {
    startNew();
    field<HTMLButtonElement>('.qf-add-objective[data-kind="clear"]').click();
    set('.qf-obj-dungeon', 'crypt');
    field<HTMLButtonElement>('.qf-add-objective[data-kind="hunt"]').click();
    set('.qf-obj-count[data-idx="1"]', '25', 'input');
    set('.qf-hunt-tier', 'elite');
    set('.qf-hunt-zone', 'wood');
    set('.qf-hunt-add', 'wolf');
    set('.qf-hunt-add', 'rat');
    set('.qf-party-min[data-idx="1"]', '2', 'input');
    const noHires = field('.qf-party-nohires[data-idx="1"]');
    noHires.checked = true;
    noHires.dispatchEvent(new Event('change', { bubbles: true }));
    set('.qf-obj-stage[data-idx="1"]', '2');
    set('.qf-stage-text[data-idx="1"]', 'Now the elites.', 'input');
    await save();

    expect(alerts).not.toHaveBeenCalled();
    expect(bodies[0].objectives).toEqual([
      { kind: 'clear', dungeonId: 'crypt', count: 1 },
      { kind: 'hunt', count: 25, tier: 'elite', zoneId: 'wood', monsterIds: ['wolf', 'rat'], party: { minPlayers: 2, noHires: true }, stage: 2 },
    ]);
    expect(bodies[0].stageTexts).toEqual(['', 'Now the elites.']);
  });

  it('removes a monster from a hunt and drops stage texts once the quest has one step', async () => {
    container.querySelector<HTMLButtonElement>('.quest-edit-btn')!.click();
    field<HTMLButtonElement>('.qf-hunt-remove').click();
    set('.qf-obj-stage[data-idx="1"]', '1');
    await save();

    expect(bodies[0].objectives).toEqual([
      { kind: 'hunt', count: 40, zoneId: 'wood', party: { minPlayers: 3 } },
      { kind: 'clear', dungeonId: 'crypt', count: 1 },
    ]);
    expect(bodies[0].stageTexts).toBeUndefined();
  });

  it('refuses a hunt with no filter, and a gap in the steps', async () => {
    startNew();
    field<HTMLButtonElement>('.qf-add-objective[data-kind="hunt"]').click();
    await save();
    expect(alerts).toHaveBeenLastCalledWith('Each hunt objective needs a monster, a tier or a zone.');

    set('.qf-hunt-tier', 'boss');
    set('.qf-obj-stage', '3');
    await save();
    expect(alerts).toHaveBeenLastCalledWith('Step 1 has no objective. Number the steps 1, 2, 3 without gaps.');
    expect(bodies).toEqual([]);
  });
});
