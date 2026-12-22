import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GearLoadout, ItemDefinition, ServerLoadoutAppliedMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import { LoadoutsModal, loadoutSummary, loadoutsButtonHtml } from '../src/ui/LoadoutsModal';
import { dismissTop } from '../src/ui/ModalStack';
import { OFFLINE_NOTICE, type GameClient } from '../src/network/GameClient';

const BOSS: GearLoadout = { id: 'a', name: 'Boss <b>', equipment: { head: 'cap', mainhand: 'axe', offhand: 'axe' }, equippedSkills: ['guard', null] };
const FARM: GearLoadout = { id: 'b', name: 'Farm', equipment: { head: 'helm' }, equippedSkills: ['guard', 'bash'] };

function makeState(loadouts: GearLoadout[], inventory: Record<string, number> = {}): ServerStateMessage {
  return {
    character: {
      inventory, loadouts,
      equipment: { head: 'cap', mainhand: 'axe', offhand: 'axe', foot: null },
      skillLoadout: { unlockedSkills: [], equippedSkills: ['guard', null] },
    },
    itemDefinitions: {} as Record<string, ItemDefinition>,
  } as unknown as ServerStateMessage;
}

function setup(loadouts: GearLoadout[] = [BOSS, FARM]) {
  let lastState = makeState(loadouts);
  const states = new Set<() => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const applied = new Set<(msg: ServerLoadoutAppliedMessage) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const client = {
    get lastState() { return lastState; },
    subscribe: on(states), onServerError: on(errors), onLoadoutApplied: on(applied),
    sendSaveLoadout: vi.fn(() => true), sendUpdateLoadout: vi.fn(() => true), sendRenameLoadout: vi.fn(() => true),
    sendDeleteLoadout: vi.fn(() => true), sendApplyLoadout: vi.fn(() => true),
  };
  const modal = new LoadoutsModal(client as unknown as GameClient);
  modal.open();
  const push = (next: GearLoadout[]) => { lastState = makeState(next); for (const l of states) l(); };
  return {
    modal, client, push, states, errors, applied,
    act: (id: string, action: string) => document.querySelector<HTMLButtonElement>(`[data-loadout-id="${id}"][data-loadout-action="${action}"]`)!,
    name: () => document.querySelector<HTMLInputElement>('.loadouts-name')!,
    submit: () => document.querySelector('.loadouts-form')!.dispatchEvent(new Event('submit', { cancelable: true })),
    notice: () => document.querySelector('.loadouts-notice')!.textContent,
    answer: async (selector: string) => {
      document.querySelector<HTMLElement>(`.confirm-dialog[role="alertdialog"] ${selector}`)!.click();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

describe('LoadoutsModal', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { while (dismissTop()); });

  it('lists loadouts, escapes names and marks the one in use', () => {
    const t = setup();
    expect([...document.querySelectorAll('.loadouts-row-name')].map(el => el.textContent)).toEqual(['Boss <b>', 'Farm']);
    expect(t.act('a', 'use').disabled).toBe(true);
    expect(t.act('a', 'use').textContent).toBe('In use');
    expect(t.act('b', 'use').disabled).toBe(false);
  });

  it('uses one, then lists what stayed', () => {
    const t = setup();
    t.act('b', 'use').click();
    expect(t.client.sendApplyLoadout).toHaveBeenCalledWith('b');
    for (const l of t.applied) l({ type: 'loadout_applied', name: 'Farm', skipped: [{ name: 'Helm', reason: 'missing' }, { name: 'Boots', reason: 'locked' }] });
    expect(t.notice()).toContain('You switched to "Farm", except:');
    expect([...document.querySelectorAll('.loadouts-notice li')].map(el => el.textContent)).toEqual([
      "Helm: you don't have it any more", 'Boots stayed on: this room or your route needs it',
    ]);
  });

  it('keeps the button under a press when the reply arrives with new state', () => {
    const t = setup();
    const button = t.act('b', 'rename');
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    t.push([BOSS, { ...FARM, name: 'Farming' }]);
    for (const l of t.applied) l({ type: 'loadout_applied', name: 'Boss', skipped: [] });
    for (const l of t.errors) l('That loadout is gone.', 'loadout_refused');
    expect(button.isConnected).toBe(true);
    button.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
    expect(button.isConnected).toBe(false);
    expect(t.notice()).toBe('That loadout is gone.');
  });

  it('asks before replacing or deleting', async () => {
    const t = setup();
    t.act('b', 'update').click();
    await t.answer('.confirm-cancel');
    t.act('b', 'delete').click();
    await t.answer('.confirm-cancel');
    expect(t.client.sendUpdateLoadout).not.toHaveBeenCalled();
    expect(t.client.sendDeleteLoadout).not.toHaveBeenCalled();
    t.act('b', 'update').click();
    await t.answer('.confirm-ok');
    t.act('b', 'delete').click();
    await t.answer('.confirm-ok');
    expect(t.client.sendUpdateLoadout).toHaveBeenCalledWith('b');
    expect(t.client.sendDeleteLoadout).toHaveBeenCalledWith('b');
  });

  it('keeps a half-typed name across pushes, and clears it only once saved', () => {
    const t = setup();
    t.name().value = 'Farm';
    t.push([BOSS, { ...FARM, name: 'Farming' }]);
    expect(t.name().value).toBe('Farm');
    t.submit();
    expect(t.client.sendSaveLoadout).toHaveBeenCalledWith('Farm');
    t.push([BOSS, FARM]);
    expect(t.name().value).toBe('Farm');
    t.push([BOSS, FARM, { ...FARM, id: 'c' }]);
    expect(t.name().value).toBe('');
  });

  it('shows a refusal and keeps the name', () => {
    const t = setup();
    t.name().value = 'Farm';
    t.submit();
    for (const l of t.errors) l('You already have a loadout with that name.', 'loadout_refused');
    for (const l of t.errors) l('Something else', 'chat_refused');
    expect(t.notice()).toBe('You already have a loadout with that name.');
    expect(t.name().value).toBe('Farm');
  });

  it('asks for a name before sending, and says when it is offline', () => {
    const t = setup();
    t.name().value = '   ';
    t.submit();
    expect(t.client.sendSaveLoadout).not.toHaveBeenCalled();
    t.client.sendSaveLoadout.mockReturnValue(false);
    t.name().value = 'New';
    t.submit();
    expect(t.notice()).toBe(OFFLINE_NOTICE);
  });

  it('renames through the same form', () => {
    const t = setup();
    t.act('b', 'rename').click();
    expect(t.name().value).toBe('Farm');
    t.name().value = 'Woods';
    t.submit();
    expect(t.client.sendRenameLoadout).toHaveBeenCalledWith('b', 'Woods');
    t.push([BOSS, { ...FARM, name: 'Woods' }]);
    expect(t.name().value).toBe('');
    expect(document.querySelector('.loadouts-save')!.textContent).toBe('Save');
  });

  it('at the limit hides saving but still renames', () => {
    const t = setup(Array.from({ length: 5 }, (_, i) => ({ ...FARM, id: `l${i}`, name: `L${i}` })));
    const form = document.querySelector<HTMLElement>('.loadouts-form')!;
    expect(form.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>('.loadouts-full')!.hidden).toBe(false);
    t.act('l1', 'rename').click();
    expect(form.hidden).toBe(false);
  });

  it('closes with Back and stops listening', () => {
    const t = setup();
    expect(dismissTop()).toBe(true);
    expect(document.querySelector('.loadouts-dialog')).toBeNull();
    expect(t.states.size + t.errors.size + t.applied.size).toBe(0);
  });

  it('summarises a loadout, counting a two-hander once', () => {
    const char = makeState([BOSS, FARM]).character!;
    expect(loadoutSummary(BOSS, char)).toBe('2 items · 1 skill');
    expect(loadoutSummary(FARM, char)).toBe('1 item · 2 skills · 1 not in your bags');
    expect(loadoutSummary(FARM, makeState([FARM], { 'helm~u1': 1 }).character!)).toBe('1 item · 2 skills');
    expect(loadoutsButtonHtml(char)).toContain('Boss &lt;b&gt;');
    expect(loadoutsButtonHtml(makeState([FARM]).character!)).toContain('1 saved');
  });
});
