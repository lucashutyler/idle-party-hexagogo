import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CosmeticDefinition, OwnCosmetics, PlayerListEntry, ServerStateMessage } from '@idle-party-rpg/shared';
import { LookWindow, lookButtonHtml } from '../src/ui/LookWindow';
import { companionHtml, dyeAttrs, lookBadgeHtml, lookTitleHtml, ownLook, rosterLookOf, wornNamesHtml } from '../src/ui/look';
import { dismissTop } from '../src/ui/ModalStack';
import { OFFLINE_NOTICE, type GameClient } from '../src/network/GameClient';
import { unnamedControls } from './accessibleNames';

const MOSS: CosmeticDefinition = { id: 'moss', kind: 'dye', name: 'Moss <b>', description: 'Damp.', colors: ['#446633'] };
const SAND: CosmeticDefinition = { id: 'sand', kind: 'dye', name: 'Sand', colors: ['#ccaa66', '#ffffff'] };
const FOX: CosmeticDefinition = { id: 'fox', kind: 'companion', name: 'Fox', emoji: '🦊' };
const EARLY: CosmeticDefinition = { id: 'early', kind: 'title', name: 'the Early' };
const FULL: OwnCosmetics = { owned: [MOSS, EARLY], worn: { dye: 'moss' }, sold: [{ cosmetic: SAND, shop: 'Test & Stall' }, { cosmetic: FOX, shop: 'Test & Stall' }], unfound: ['dye', 'badge'] };

function setup(cosmetics: OwnCosmetics | undefined = FULL) {
  const makeState = (own: OwnCosmetics | undefined) => ({ username: 'hero', character: { className: 'Knight' }, cosmetics: own }) as unknown as ServerStateMessage;
  let lastState = makeState(cosmetics);
  const states = new Set<() => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const sendSetCosmetics = vi.fn(() => true);
  const look = new LookWindow({ get lastState() { return lastState; }, subscribe: on(states), onServerError: on(errors), sendSetCosmetics } as unknown as GameClient);
  look.open();
  return {
    look, sendSetCosmetics, states,
    push: (next: OwnCosmetics | undefined) => { lastState = makeState(next); for (const l of states) l(); },
    fail: (message: string) => { for (const l of errors) l(message); },
    tile: (kind: string, id: string) => document.querySelector<HTMLButtonElement>(`[data-cosmetic-kind="${kind}"][data-cosmetic-id="${id}"]`)!,
    section: (kind: string) => document.querySelector(`.look-kind[data-kind="${kind}"]`),
    notice: () => document.querySelector('.loadouts-notice')!.textContent,
  };
}

beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => { while (dismissTop()); });

describe('LookWindow', () => {
  it('shows what is owned first, where the rest is sold, and only that there are others to find', () => {
    const t = setup();
    expect([...t.section('dye')!.querySelectorAll<HTMLElement>('.look-tile')].map(el => el.dataset.cosmeticId)).toEqual(['', 'moss', 'sand']);
    expect(t.tile('dye', 'moss').getAttribute('aria-pressed')).toBe('true');
    expect(t.tile('dye', 'sand').getAttribute('aria-label')).toBe('Sand, not yours yet, sold at Test & Stall');
    expect(t.section('dye')!.querySelector('.look-about')!.textContent).toBe('Moss <b> Damp.');
    expect(t.section('dye')!.querySelector('.look-more')!.textContent).toBe('Others are not found yet.');
    expect(t.section('badge')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Badges Not found yet.');
    expect(t.section('dye')!.querySelector('.look-wearing')!.textContent).toBe('Wearing Moss <b>');
    expect(t.section('title')!.querySelector('.look-wearing')).toBeNull();
    expect(['', 'moss', 'sand'].map(id => t.tile('dye', id).querySelector('.look-mark')?.textContent ?? null)).toEqual([null, '✓', '🔒']);
    expect(unnamedControls(document.body)).toEqual([]);
  });

  it('puts on and takes off one kind at a time, and shows it once the server says so', () => {
    const t = setup();
    t.tile('title', 'early').click();
    expect(t.sendSetCosmetics).toHaveBeenLastCalledWith({ title: 'early' });
    expect(document.querySelector('.look-preview .look-title')).toBeNull();
    t.push({ ...FULL, worn: { dye: 'moss', title: 'early' } });
    expect(document.querySelector('.look-preview .look-title')!.textContent).toBe('the Early');
    t.tile('dye', '').click();
    expect(t.sendSetCosmetics).toHaveBeenLastCalledWith({ dye: null });
    t.tile('title', 'early').click();
    expect(t.sendSetCosmetics).toHaveBeenCalledTimes(2);
    expect(t.section('title')!.querySelector('.look-about'), 'the heading names it already').toBeNull();
  });

  it('names a dye and a companion in words, safely', () => {
    expect(wornNamesHtml(undefined)).toBe('');
    expect(wornNamesHtml({ dye: 'Moss <b>', companion: 'Fox' })).toBe('<div class="look-worn">Dye: Moss &lt;b&gt; · Companion: Fox</div>');
  });

  it('only describes one the player doesn\'t own', () => {
    const t = setup();
    t.tile('companion', 'fox').click();
    expect(t.sendSetCosmetics).not.toHaveBeenCalled();
    expect(t.section('companion')!.querySelector('.look-about')!.textContent).toBe('Fox Sold at Test & Stall.');
  });

  it('says when a change could not be sent or was refused, and lets go of the client when closed', () => {
    const t = setup();
    t.sendSetCosmetics.mockReturnValueOnce(false);
    t.tile('title', 'early').click();
    expect(t.notice()).toBe(OFFLINE_NOTICE);
    t.fail('You don\'t have that.');
    expect(t.notice()).toBe('You don\'t have that.');
    dismissTop();
    expect(document.querySelector('.look-dialog')).toBeNull();
    expect(t.states.size).toBe(0);
  });

  it('closes when content loses its last cosmetic', () => {
    const t = setup();
    t.push(undefined);
    expect(document.querySelector('.look-dialog')).toBeNull();
  });
});

describe('look markup', () => {
  it('escapes text and lets only colours into a style', () => {
    expect(lookTitleHtml({ title: '<b>x' })).toContain('&lt;b&gt;x');
    expect(lookBadgeHtml({ badge: { id: 'b', emoji: '🏅', name: '"<i>' } })).not.toContain('<i>');
    expect(dyeAttrs({ dye: ['#446633'] })).toContain('--dye-a:#446633;--dye-b:#446633');
    expect(dyeAttrs({ dye: ['red;background:url(x)'] })).toBe('');
    expect([lookTitleHtml, lookBadgeHtml, companionHtml, dyeAttrs].map(html => html(undefined))).toEqual(['', '', '', '']);
  });

  it('shows the picture over the emoji, unread by screen readers', () => {
    const html = companionHtml({ companion: { id: 'fox', emoji: '🦊' } });
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('🦊');
    expect(html).toContain('/cosmetic-artwork/fox.png');
  });

  it('finds a player by name in the list, and works out one\'s own', () => {
    const allPlayers = [{ username: 'a' }, { username: 'b', look: { title: 'x' } }] as PlayerListEntry[];
    expect([rosterLookOf({ allPlayers }, 'b'), rosterLookOf({ allPlayers }, 'a'), rosterLookOf(undefined, 'b')]).toEqual([{ title: 'x' }, undefined, undefined]);
    expect(ownLook(FULL)).toEqual({ dye: ['#446633'] });
    expect(ownLook(undefined)).toBeUndefined();
    expect(lookButtonHtml(FULL)).toContain('Moss &lt;b&gt;');
    expect(lookButtonHtml({ owned: [], worn: {} })).toContain('Dyes, companions');
  });
});
