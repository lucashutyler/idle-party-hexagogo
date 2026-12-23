import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FactionDefinition, MonsterDefinition, QuestDefinition, ShopDefinition } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { FactionsTab } from '../src/admin/tabs/FactionsTab';
import { MonstersTab } from '../src/admin/tabs/MonstersTab';
import { QuestsTab } from '../src/admin/tabs/QuestsTab';
import { ShopsTab } from '../src/admin/tabs/ShopsTab';

const OWLS: FactionDefinition = {
  id: 'owls', name: 'Owls & Co', description: 'Hoot.', icon: '🦉', min: -100, max: 100, killFloor: -30, killCap: 40,
  tiers: [{ name: 'Low', at: -100 }, { name: 'Mid', at: 0 }, { name: 'High', at: 50, cosmeticId: 'early' }], opposes: [{ factionId: 'rats', percent: 50 }],
};
const RATS: FactionDefinition = { id: 'rats', name: 'Rats', description: 'Squeak.', min: 0, max: 10, killFloor: 0, killCap: 5, tiers: [{ name: 'New', at: 0 }, { name: 'Old', at: 10 }] };
const GATE = { factionId: 'owls', tier: 2 };
const MONSTER = { id: 'rat', name: 'Rat', hp: 5, damage: 1, damageType: 'physical', xp: 1, goldMin: 0, goldMax: 0, reputation: [{ factionId: 'owls', amount: -2 }] } as MonsterDefinition;
const QUEST: QuestDefinition = {
  id: 'q', name: 'Favour', description: '', scope: 'party_shared', objectives: [{ kind: 'visit', tileId: 'a' }], rewards: [{ kind: 'reputation', factionId: 'owls', amount: 25 }], repeat: 'once', requiredReputation: GATE,
};
const SHOP: ShopDefinition = {
  id: 'store', name: 'Store', requiredReputation: { factionId: 'rats', tier: 1 }, inventory: [{ itemId: 'lamp', price: 3, requiredReputation: GATE }, { itemId: 'rope', price: 3 }],
  cosmetics: [{ cosmeticId: 'moss', price: 5, requiredReputation: GATE }], diceTable: { stakes: [5], dailyStakeLimit: 5, evenPays: 2, sevenPays: 5, requiredReputation: GATE },
};

const put = vi.fn();
const alerts = vi.fn();
let ctx: AdminContext;

function context(factions: FactionDefinition[], { readOnly = false } = {}): AdminContext {
  const content = {
    factions: Object.fromEntries(factions.map(f => [f.id, f])), monsters: { rat: structuredClone(MONSTER) }, quests: { q: structuredClone(QUEST) }, shops: { store: structuredClone(SHOP) },
    items: Object.fromEntries(['lamp', 'rope', 'rock'].map(id => [id, { id, name: `Test ${id}`, rarity: 'common', value: 3 }])),
    cosmetics: { early: { id: 'early', kind: 'title', name: 'the Early' }, moss: { id: 'moss', kind: 'dye', name: 'Moss', colors: ['#446633'] } },
    zones: {}, dungeons: {}, encounters: {}, recipes: {}, henchmen: {}, world: { tiles: [{ id: 'a', name: 'A', col: 0, row: 0 }] },
  };
  return { getDisplayContent: () => content, isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1', patchVersionContent: vi.fn(), rerenderTab: vi.fn() } as unknown as AdminContext;
}

const all = <T extends HTMLElement = HTMLInputElement>(selector: string): T[] => [...document.querySelectorAll<T>(selector)];
const one = (selector: string): HTMLInputElement => document.querySelector<HTMLInputElement>(selector)!;
const click = (selector: string): void => one(selector).click();
const set = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
};
/** happy-dom picks the wrong option of a select parsed inside other elements. */
const settle = (): void => { for (const option of all<HTMLOptionElement>('select option[selected]')) option.closest('select')!.value = option.value; };
const saved = async (button: string): Promise<unknown> => {
  click(button);
  await vi.waitFor(() => expect(put).toHaveBeenCalled());
  return put.mock.calls.at(-1)![1];
};

beforeEach(() => {
  put.mockClear();
  alerts.mockClear();
  ctx = context([OWLS, RATS]);
  vi.stubGlobal('alert', alerts);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT' || init?.method === 'DELETE') put(url, init.body ? JSON.parse(String(init.body)) : undefined);
    return new Response(JSON.stringify({ factions: {}, monsters: {}, quests: {}, shops: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('FactionsTab', () => {
  const page = (context: AdminContext): HTMLElement => {
    const el = document.createElement('div');
    new FactionsTab().render(el, context);
    return el;
  };
  const open = (id: string): void => { new FactionsTab().openEntry(id, ctx); settle(); };

  it('lists factions with their tiers and rivals', () => {
    const el = page(ctx);
    for (const text of ['Owls & Co', 'High: from 50', 'Rats (50%)']) expect(el.textContent).toContain(text);
  });

  it('shows a damaged one, and no buttons on a published version', () => {
    const el = page(context([{ id: 'bad', name: '<b>Bad</b>' } as FactionDefinition], { readOnly: true }));
    expect(el.textContent).toContain('tiers');
    expect(el.querySelector('b')).toBeNull();
    expect(el.querySelectorAll('button')).toHaveLength(0);
  });

  it('saves what it opened, unchanged', async () => {
    open('owls');
    expect(await saved('#faf-save')).toEqual(OWLS);
    expect(put.mock.calls[0][0]).toBe('/api/admin/factions/owls?versionId=v1');
  });

  it('offers only titles, and other factions as rivals', () => {
    open('owls');
    expect(one('.fa-tier-title').innerHTML).not.toContain('Moss');
    expect(one('.fa-rival-id').innerHTML).not.toContain('Owls');
  });

  it('adds and removes tiers and rivals, and says what is wrong', async () => {
    open('rats');
    click('#faf-add-tier');
    click('#faf-save');
    expect(alerts.mock.calls[0][0]).toContain('tier 2');
    expect(put).not.toHaveBeenCalled();
    set(all('.fa-tier-name')[2], 'Oldest');
    set(all('.fa-tier-at')[2], '10');
    set(all('.fa-tier-at')[1], '4');
    click('#faf-add-rival');
    set(one('.fa-rival-id'), 'owls');
    all('.fa-tier .fa-remove')[1].click();
    expect(await saved('#faf-save')).toEqual({ ...RATS, tiers: [RATS.tiers[0], { name: 'Oldest', at: 10 }], opposes: [{ factionId: 'owls', percent: 50 }] });
  });

  it('asks before moving the standing that quests and shops ask for, and not for a new name', async () => {
    const ask = vi.fn((_text: string) => false);
    vi.stubGlobal('confirm', ask);
    open('owls');
    set(all('.fa-tier-name')[2], 'Best');
    await saved('#faf-save');
    expect(ask).not.toHaveBeenCalled();
    put.mockClear();
    document.body.innerHTML = '';
    open('owls');
    set(all('.fa-tier-name')[2], 'Friend');
    set(all('.fa-tier-at')[2], '10');
    click('#faf-add-tier');
    set(all('.fa-tier-name')[3], 'High');
    set(all('.fa-tier-at')[3], '50');
    click('#faf-save');
    expect(ask.mock.calls[0][0]).toContain('"High" from 50 becomes "Friend" from 10: Favour, Store\n');
    expect(put).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    expect(await saved('#faf-save')).toMatchObject({ tiers: [{ name: 'Low' }, { name: 'Mid' }, { name: 'Friend' }, { name: 'High' }] });
  });

  it('starts a new one that only needs its texts', async () => {
    const el = page(ctx);
    document.body.appendChild(el);
    click('#fa-add');
    set(one('#faf-name'), 'New');
    set(one('#faf-description'), 'Text.');
    all('.fa-tier-name').forEach((input, i) => set(input, `T${i}`));
    expect(await saved('#faf-save')).toMatchObject({ id: expect.any(String), name: 'New', tiers: [{ at: -1000 }, { at: 0 }, { at: 500 }] });
  });

  it('deletes one after asking', async () => {
    vi.stubGlobal('confirm', () => true);
    document.body.appendChild(page(ctx));
    click('.fa-delete');
    await vi.waitFor(() => expect(put).toHaveBeenCalledWith('/api/admin/factions/owls?versionId=v1', undefined));
  });
});

describe('faction fields of the other forms', () => {
  it('a monster keeps, changes and drops its standing', async () => {
    new MonstersTab().openEntry('rat', ctx);
    settle();
    expect(await saved('#mf-save')).toMatchObject({ reputation: MONSTER.reputation });
    document.body.innerHTML = '';
    new MonstersTab().openEntry('rat', ctx);
    settle();
    click('#mf-add-reputation');
    set(all('.faction-change-id')[1], 'rats');
    set(all('.faction-change-amount')[1], '0');
    click('#mf-save');
    expect(alerts.mock.calls.at(-1)![0]).toContain('Faction standing');
    set(all('.faction-change-amount')[1], '1');
    all('.faction-change-remove')[0].click();
    put.mockClear();
    expect(await saved('#mf-save')).toMatchObject({ reputation: [{ factionId: 'rats', amount: 1 }] });
  });

  it('a quest keeps its gate and reward, and can lose or add them', async () => {
    new QuestsTab().openEntry('q', ctx);
    settle();
    expect(one('#qf-required-reputation').value).toBe('2:owls');
    set(one('.qf-rwd-standing'), '-10');
    set(one('#qf-required-reputation'), '');
    click('.qf-add-reward[data-kind="reputation"]');
    settle();
    click('#qf-save');
    expect(alerts.mock.calls.at(-1)![0]).toContain('needs a faction');
    set(all('.qf-rwd-faction')[1], 'rats');
    const body = await saved('#qf-save') as QuestDefinition;
    expect(body.rewards).toEqual([{ kind: 'reputation', factionId: 'owls', amount: -10 }, { kind: 'reputation', factionId: 'rats', amount: 100 }]);
    expect(body).not.toHaveProperty('requiredReputation');
  });

  it('a shop saves its gates unchanged', async () => {
    new ShopsTab().openEntry('store', ctx);
    settle();
    expect(await saved('#shf-save')).toEqual(SHOP);
  });

  it('a shop refuses a gate on goods it doesn\'t sell, and takes one that it does', async () => {
    new ShopsTab().openEntry('store', ctx);
    settle();
    click('#shf-add-gate');
    set(all('.shf-gate-goods')[2], 'item:rock');
    set(all('.shf-gate-tier')[2], '1:rats');
    click('#shf-save');
    expect(alerts.mock.calls.at(-1)![0]).toContain('"Test rock" needs standing');
    set(all('.shf-gate-goods')[2], 'item:rope');
    all('.shf-gate-remove')[0].click();
    set(one('#shf-gate-shop'), '');
    const body = await saved('#shf-save') as ShopDefinition;
    expect(body.inventory).toEqual([{ itemId: 'lamp', price: 3 }, { itemId: 'rope', price: 3, requiredReputation: { factionId: 'rats', tier: 1 } }]);
    expect(body).not.toHaveProperty('requiredReputation');
  });

  it('keeps a gate whose faction is gone, and shows nothing at all without factions', async () => {
    ctx = context([]);
    new ShopsTab().openEntry('store', ctx);
    settle();
    expect(one('#shf-gates').textContent).toContain('Not found: owls');
    expect(await saved('#shf-save')).toEqual(SHOP);
    document.body.innerHTML = '';
    Object.assign(ctx.getDisplayContent()!.shops!, { store: { id: 'store', name: 'Store', inventory: [] } });
    new ShopsTab().openEntry('store', ctx);
    expect(one('#shf-gates')).toBeNull();
  });
});
