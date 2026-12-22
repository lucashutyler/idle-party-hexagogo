import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EncounterDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { EncountersTab, regridPlacements } from '../src/admin/tabs/EncountersTab';
import { closeAllModals } from '../src/admin/components/Modal';

const COURT: EncounterDefinition = {
  id: 'court', name: 'Court', type: 'explicit',
  placements: [{ monsterId: 'chief', gridPosition: 4 }, { monsterId: 'chief', gridPosition: 8 }],
};

function open(encounter: EncounterDefinition) {
  const content = { encounters: { [encounter.id]: encounter }, monsters: { chief: { id: 'chief', name: 'Chief' } } };
  const ctx = {
    getDisplayContent: () => content, isReadOnly: () => false, versionQueryParam: () => '', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
  } as unknown as AdminContext;
  new EncountersTab().openEntry(encounter.id, ctx);
  const saved: EncounterDefinition[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    saved.push(JSON.parse(String(init.body)));
    return { ok: true, json: async () => ({ encounters: {} }) };
  }));
  const resize = (id: string, value: string) => {
    const input = document.querySelector<HTMLInputElement>(id)!;
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const save = async () => {
    document.querySelector<HTMLElement>('#enc-save')!.click();
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    return saved[0];
  };
  return { resize, save };
}

describe('EncountersTab grid', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { closeAllModals(); vi.unstubAllGlobals(); });

  it('saves a 3x3 encounter without a shape, as before', async () => {
    const saved = await open(COURT).save();
    expect(saved).not.toHaveProperty('gridShape');
    expect(saved.placements).toEqual(COURT.placements);
  });

  it('keeps monsters on their row and column when the grid changes, and drops those outside it', async () => {
    const { resize, save } = open(COURT);
    resize('#enc-grid-cols', '5');
    expect(document.querySelectorAll('.enc-grid-cell')).toHaveLength(15);
    resize('#enc-grid-rows', '2');
    const saved = await save();
    expect(saved.gridShape).toEqual({ cols: 5, rows: 2 });
    expect(saved.placements).toEqual([{ monsterId: 'chief', gridPosition: 6 }]);
  });

  it('never offers a grid over the limit', () => {
    open(COURT).resize('#enc-grid-cols', '40');
    expect(document.querySelectorAll('.enc-grid-cell')).toHaveLength(15);
  });

  it('maps cells both ways', () => {
    const at = (gridPosition: number) => [{ monsterId: 'm', gridPosition }];
    expect(regridPlacements(at(5), { cols: 4, rows: 2 }, { cols: 3, rows: 3 })).toEqual(at(4));
    expect(regridPlacements(at(3), { cols: 4, rows: 2 }, { cols: 3, rows: 3 })).toEqual([]);
  });
});
