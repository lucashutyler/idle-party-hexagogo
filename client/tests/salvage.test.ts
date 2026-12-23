import { describe, expect, it } from 'vitest';
import { MAX_STACK, resolveItemVariant } from '@idle-party-rpg/shared';
import type { ItemDefinition, ServerStateMessage } from '@idle-party-rpg/shared';
import { canSalvage, salvageConfirm, salvageLimit } from '../src/ui/salvage';
import { actionLabel, actionShortLabel, bindAction } from '../src/ui/RoomActions';
import { renderItemPopupContent } from '../src/ui/ItemPopup';

const DEFS: Record<string, ItemDefinition> = {
  sword: { id: 'sword', name: 'Sword', rarity: 'common', equipSlot: 'mainhand', material: 'metal', salvage: [{ itemId: 'scrap', quantity: 2 }, { itemId: 'dust', quantity: 1, chance: 0.25 }] },
  scrap: { id: 'scrap', name: 'Scrap', rarity: 'common' },
  dust: { id: 'dust', name: 'Dust', rarity: 'rare' },
  gem: { id: 'gem', name: 'Gem', rarity: 'common', socketable: true },
};
const FANCY = 'sword~u2~sgem';
DEFS[FANCY] = resolveItemVariant(FANCY, id => DEFS[id])!;

const state = (loadouts: unknown[] = []) => ({
  itemDefinitions: DEFS,
  character: { inventory: { sword: 5, [FANCY]: 1 }, equipment: {}, loadouts },
}) as unknown as ServerStateMessage;

describe('salvage windows', () => {
  it('lists what the copies can give, and what is only a chance', () => {
    const confirm = salvageConfirm(state(), 'sword', 3)!;
    expect(confirm.title).toBe('Salvage Sword ×3?');
    expect(confirm.danger).toBe(true);
    expect(confirm.list!.map(row => [row.text, row.detail])).toEqual([['Scrap ×6', undefined], ['Dust ×3', 'at most, 25% chance each']]);
    expect(confirm.list!.map(row => row.rarity)).toEqual(['common', 'rare']);
    expect(confirm.note).toMatchObject({ danger: false });
  });

  it('warns about an improved copy and one a loadout needs', () => {
    const fancy = salvageConfirm(state(), FANCY, 1)!;
    expect(fancy.note).toMatchObject({ danger: true, text: expect.stringContaining('upgrades will be lost') });
    expect(fancy.list!.some(row => row.text === 'Gem ×1')).toBe(true);
    expect(salvageConfirm(state([{ id: 'l', name: 'L', equipment: { mainhand: 'sword' } }]), 'sword', 1)!.note!.danger).toBe(true);
  });

  it('offers it only with a table and room', () => {
    expect(canSalvage(DEFS.sword, DEFS)).toBe(true);
    expect(canSalvage(DEFS.gem, DEFS)).toBe(false);
    expect(salvageLimit('sword', { sword: 5, scrap: MAX_STACK - 4 }, DEFS)).toBe(2);
  });

  it('shows the materials and the scroll uses in the item window', () => {
    expect(renderItemPopupContent(DEFS.sword, { itemDefs: DEFS } as never)).toContain('2 Scrap, 1 Dust (25% chance)');
    expect(renderItemPopupContent({ ...DEFS.scrap, portal: true }, { itemDefs: DEFS } as never)).toContain('Town portal scroll');
    expect(renderItemPopupContent({ ...DEFS.scrap, teachesRecipeId: 'r' }, { itemDefs: DEFS } as never)).toContain('Recipe scroll');
  });
});

describe('bindAction', () => {
  const room = { id: 'inn', type: 'town', name: 'Inn' };
  const at = (boundRoomId?: string, dungeon?: unknown) => ({ character: { boundRoomId }, dungeon }) as unknown as ServerStateMessage;

  it('appears in another town only, never in a run or a world without portals', () => {
    expect(bindAction(room, at('elsewhere'))).toMatchObject([{ kind: 'bind', targetId: 'inn' }]);
    expect(bindAction(room, at('inn'))).toEqual([]);
    expect(bindAction(room, at())).toEqual([]);
    expect(bindAction(room, at('elsewhere', {}))).toEqual([]);
    expect(bindAction({ ...room, type: 'plains' }, at('elsewhere'))).toEqual([]);
  });

  it('offers to stay at an inn, whatever the kind of room', () => {
    const inn = { ...room, type: 'plains', inn: { open: true as const, name: 'The Lantern' } };
    const [action] = bindAction(inn, at('elsewhere'));
    expect(action).toMatchObject({ kind: 'bind', name: 'The Lantern', targetId: 'inn' });
    expect([actionLabel(action), actionShortLabel(action)]).toEqual(['Stay at this inn', 'Stay']);
    const [town] = bindAction(room, at('elsewhere'));
    expect([actionLabel(town), actionShortLabel(town)]).toEqual(['Make this your town', 'My town']);
    expect(bindAction(inn, at('inn'))).toEqual([]);
  });
});
