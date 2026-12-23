import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DungeonDefinition, EncounterDefinition, MonsterDefinition } from '@idle-party-rpg/shared';
import { DungeonsTab } from '../src/admin/tabs/DungeonsTab';
import type { AdminContext } from '../src/admin/AdminContext';
import type { ContentData } from '../src/admin/types';
import { closeAllModals } from '../src/admin/components/Modal';

const BOSS = { id: 'chief', name: 'Chief', hp: 900, damage: 9, damageType: 'physical', xp: 50, goldMin: 5, goldMax: 9, tier: 'boss' } as MonsterDefinition;
const GRUNT = { id: 'grunt', name: 'Grunt', hp: 20, damage: 2, damageType: 'physical', xp: 2, goldMin: 0, goldMax: 1 } as MonsterDefinition;

const COURT: EncounterDefinition = {
  id: 'court', name: 'Court', type: 'explicit',
  placements: [{ monsterId: 'chief', gridPosition: 4 }, { monsterId: 'grunt', gridPosition: 1 }],
};
const PACK: EncounterDefinition = {
  id: 'pack', name: 'Pack', type: 'random', monsterPool: [{ monsterId: 'grunt', min: 1, max: 2 }],
};

const DUNGEON = {
  id: 'keep',
  name: 'Keep',
  description: 'A keep.',
  futureDungeonField: 42,
  entryRequirements: { minLevel: 3, futureRequirement: 'x' },
  floors: [
    {
      floorNumber: 1,
      gridShape: { cols: 3, rows: 3, futureShape: true },
      encounterTable: [{ encounterId: 'pack', weight: 1 }],
      futureFloorField: 'keep',
    },
    {
      floorNumber: 2,
      gridShape: { cols: 3, rows: 3 },
      encounterTable: [{ encounterId: 'court', weight: 1 }],
      isBoss: true,
      checkpoints: [0.66, 0.33],
      maxWipes: 2,
      checkpointRewardFraction: 0.2,
    },
  ],
} as unknown as DungeonDefinition;

function makeCtx(dungeon: DungeonDefinition = DUNGEON): AdminContext {
  const content = {
    dungeons: { [dungeon.id]: structuredClone(dungeon) },
    encounters: { court: COURT, pack: PACK },
    monsters: { chief: BOSS, grunt: GRUNT },
    items: {},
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

function stubPut(): { bodies: Record<string, unknown>[] } {
  const captured = { bodies: [] as Record<string, unknown>[] };
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    captured.bodies.push(JSON.parse(String(init?.body)));
    return { ok: true, status: 200, json: async () => ({ dungeons: {} }) };
  }));
  return captured;
}

async function flush(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
}

// happy-dom 15 resolves an <option selected> attribute to the wrong option; browsers don't.
function applySelectedAttributes(root: HTMLElement): void {
  root.querySelectorAll('select').forEach(select => {
    const marked = select.querySelector<HTMLOptionElement>('option[selected]');
    if (marked) select.value = marked.value;
  });
}

function openEdit(container: HTMLElement): HTMLElement {
  container.querySelector<HTMLButtonElement>('.dungeon-edit-btn')!.click();
  const modal = document.body.querySelector<HTMLElement>('.admin-modal')!;
  applySelectedAttributes(modal);
  return modal;
}

function floorEl(modal: HTMLElement, index: number): HTMLElement {
  return modal.querySelectorAll<HTMLElement>('.df-floor')[index];
}

function setInput(root: HTMLElement, selector: string, value: string): void {
  root.querySelector<HTMLInputElement>(selector)!.value = value;
}

async function save(modal: HTMLElement): Promise<void> {
  modal.querySelector<HTMLButtonElement>('#df-save')!.click();
  await flush();
}

describe('DungeonsTab', () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('confirm', vi.fn(() => true));
  });

  afterEach(() => {
    closeAllModals();
    container.remove();
    vi.unstubAllGlobals();
  });

  it('saving an unchanged dungeon preserves every field, including old ones the form does not render', async () => {
    const put = stubPut();
    new DungeonsTab().render(container, makeCtx());
    await save(openEdit(container));

    expect(alert).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(put.bodies).toEqual([JSON.parse(JSON.stringify(DUNGEON))]);
  });

  it('saves which records a dungeon keeps, and previews a floor\'s grid as it is typed', async () => {
    const put = stubPut();
    new DungeonsTab().render(container, makeCtx());
    const modal = openEdit(container);
    const cols = floorEl(modal, 0).querySelector<HTMLInputElement>('.df-floor-cols')!;
    cols.value = '5';
    cols.dispatchEvent(new Event('input', { bubbles: true }));
    expect(floorEl(modal, 0).innerHTML).toContain('repeat(5');
    const boxes = [...modal.querySelectorAll<HTMLInputElement>('.df-record')];
    expect(boxes.map(b => b.value)).toEqual(['fastest', 'damage', 'least_taken']);
    boxes[1].checked = false;
    await save(modal);
    expect(put.bodies[0].records).toEqual(['fastest', 'least_taken']);
  });

  it('edits a floor\'s XP and coin factors, blank meaning absent and 0 kept', async () => {
    const put = stubPut();
    const withFactors = structuredClone(DUNGEON);
    withFactors.floors[0].xpFactor = 0.25;
    new DungeonsTab().render(container, makeCtx(withFactors));
    const root = openEdit(container);
    const floors = root.querySelectorAll<HTMLElement>('.df-floor');
    expect(floors[0].querySelector<HTMLInputElement>('.df-floor-xp-factor')!.value).toBe('0.25');
    expect(floors[1].querySelector<HTMLInputElement>('.df-floor-xp-factor')!.value).toBe('');
    floors[0].querySelector<HTMLInputElement>('.df-floor-xp-factor')!.value = '';
    floors[0].querySelector<HTMLInputElement>('.df-floor-coin-factor')!.value = '0';
    floors[1].querySelector<HTMLInputElement>('.df-floor-coin-factor')!.value = '0.05';

    await save(root);

    const body = put.bodies[0] as unknown as DungeonDefinition;
    expect(body.floors[0].xpFactor).toBeUndefined();
    expect(body.floors[0].coinFactor).toBe(0);
    expect(body.floors[1].coinFactor).toBe(0.05);
  });

  it('offers no boss flag or retry fields, in the table or the form', () => {
    new DungeonsTab().render(container, makeCtx());
    expect(container.querySelector('tbody tr td:nth-child(2)')!.textContent).toBe('2');
    const modal = openEdit(container);
    expect(modal.querySelector('.df-floor-checkpoints, .df-floor-max-wipes, .df-floor-checkpoint-reward')).toBeNull();
    expect(modal.textContent).not.toMatch(/checkpoint|max wipes/i);
  });

  it('escapes non-numeric authored floor values instead of injecting markup', () => {
    const payload = '"><img id="pwn" src="x">';
    const hostile = structuredClone(DUNGEON) as unknown as Record<string, unknown> & { floors: Record<string, unknown>[] };
    Object.assign(hostile.floors[1], { floorNumber: payload });
    hostile.firstClearXp = payload;
    new DungeonsTab().render(container, makeCtx(hostile as unknown as DungeonDefinition));
    openEdit(container);
    expect(document.getElementById('pwn')).toBeNull();
  });

  const VAULT = {
    id: 'vault', name: 'Vault', floors: [],
    roguelike: {
      floorCount: 4, choices: 2, futureRule: 1,
      bands: [
        { fromFloor: 1, toFloor: 3, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'pack', weight: 2 }], twistChance: 1, twists: [{ name: 'Mist', weight: 1, effects: [{ target: { kind: 'party' }, damagePercent: -5 }] }] },
        { fromFloor: 4, toFloor: 4, gridShape: { cols: 2, rows: 4 }, encounterTable: [{ encounterId: 'court', weight: 1 }], isBoss: true, coinFactor: 0.5 },
      ],
      boons: [
        { id: 'edge', name: 'Edge', icon: '*', weight: 1, maxPicks: 2, target: { kind: 'party' }, bonuses: { damagePercent: 5 } },
        { id: 'wall', name: 'Wall', description: 'Stand firm.', icon: '#', weight: 1, target: { kind: 'party' }, bonuses: { percentHp: 5 } },
      ],
    },
  } as unknown as DungeonDefinition;

  it('saves an unchanged roguelike dungeon as it was, and shows its floors in the table', async () => {
    const put = stubPut();
    new DungeonsTab().render(container, makeCtx(VAULT));
    expect(container.textContent).toContain('4 (roguelike)');
    const modal = openEdit(container);
    expect(modal.querySelector<HTMLElement>('#df-fixed')!.hidden).toBe(true);
    expect(modal.querySelector<HTMLElement>('#df-roguelike')!.hidden).toBe(false);
    await save(modal);
    expect(alert).not.toHaveBeenCalled();
    expect(put.bodies).toEqual([JSON.parse(JSON.stringify(VAULT))]);
  });

  it('edits boons and bands, and says what is wrong before saving', async () => {
    const put = stubPut();
    new DungeonsTab().render(container, makeCtx(VAULT));
    const modal = openEdit(container);
    setInput(modal, '.rl-floor-count', '5');
    modal.querySelector<HTMLButtonElement>('.rl-sample')!.click();
    expect(modal.querySelector('.rl-sample-result')!.textContent).toContain('cover floor 5 once (0 do)');
    await save(modal);
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('cover floor 5 once (0 do)'));
    expect(put.bodies).toEqual([]);

    setInput(modal.querySelectorAll<HTMLElement>('.rl-band')[1], '.rl-to', '5');
    modal.querySelector<HTMLButtonElement>('.rl-sample')!.click();
    const sample = [...modal.querySelectorAll('.rl-sample-result li')].map(li => li.textContent);
    expect(sample).toHaveLength(5);
    expect(sample[0]).toContain('Floor 1: Pack. Mist: ');
    expect(sample[4]).toBe('Floor 5 (boss): Court');

    modal.querySelector<HTMLButtonElement>('.rl-remove-boon')!.click();
    modal.querySelector<HTMLButtonElement>('.rl-add-boon')!.click();
    const added = modal.querySelectorAll<HTMLElement>('.rl-boon')[1];
    expect([...modal.querySelectorAll('.rl-boon')].map(el => el.hasAttribute('open'))).toEqual([false, true]);
    expect(modal.querySelector('.rl-boon-title')!.textContent).toBe('Wall. Your party: +5% HP');
    expect(added.querySelector('.rl-boon-title')!.textContent).toBe('New boon');
    setInput(added, '.rl-boon-id', 'fast');
    setInput(added, '.rl-boon-name', 'Fast');
    setInput(added, '.rl-bonus[data-field="damagePercent"]', '7');
    await save(modal);
    const { roguelike } = put.bodies[0] as unknown as DungeonDefinition;
    expect(roguelike!.floorCount).toBe(5);
    expect(roguelike!.boons.map(boon => [boon.id, boon.bonuses])).toEqual([['wall', { percentHp: 5 }], ['fast', { damagePercent: 7 }]]);
  });

  it('asks before a roguelike dungeon loses its bands and boons to fixed floors', async () => {
    const put = stubPut();
    vi.stubGlobal('confirm', vi.fn(() => false));
    new DungeonsTab().render(container, makeCtx(VAULT));
    const modal = openEdit(container);
    const kind = modal.querySelector<HTMLSelectElement>('#df-kind')!;
    kind.value = 'fixed';
    kind.dispatchEvent(new Event('change'));
    expect(modal.querySelector<HTMLElement>('#df-fixed')!.hidden).toBe(false);
    await save(modal);
    expect(confirm).toHaveBeenCalledOnce();
    expect(put.bodies).toEqual([]);
  });

  it('asks before a fixed dungeon loses its floors to a roguelike', async () => {
    const put = stubPut();
    vi.stubGlobal('confirm', vi.fn(() => false));
    new DungeonsTab().render(container, makeCtx({ ...DUNGEON, roguelike: VAULT.roguelike }));
    const modal = openEdit(container);
    await save(modal);
    expect(confirm).toHaveBeenCalledWith('Its 2 fixed floors will be removed. Save it as a roguelike?');
    expect(put.bodies).toEqual([]);
    vi.stubGlobal('confirm', vi.fn(() => true));
    await save(modal);
    expect(put.bodies[0].floors).toEqual([]);
  });

  it('gives a floor added after a removal its own encounter list', async () => {
    const put = stubPut();
    new DungeonsTab().render(container, makeCtx());
    const modal = openEdit(container);
    floorEl(modal, 0).querySelector<HTMLButtonElement>('.df-floor-remove')!.click();
    modal.querySelector<HTMLButtonElement>('#df-add-floor')!.click();
    const added = floorEl(modal, 1);
    expect(added.dataset.floorIndex).not.toBe(floorEl(modal, 0).dataset.floorIndex);
    added.querySelector<HTMLButtonElement>('.df-floor-add-enc')!.click();
    expect(added.querySelectorAll('.df-enc-row')).toHaveLength(1);
    expect(floorEl(modal, 0).querySelectorAll('.df-enc-row')).toHaveLength(1);
    await save(modal);
    const floors = put.bodies[0].floors as Record<string, unknown>[];
    expect(floors).toHaveLength(2);
    expect(floors[0].checkpoints).toEqual([0.66, 0.33]);
    expect('futureFloorField' in floors[1]).toBe(false);
  });
});
