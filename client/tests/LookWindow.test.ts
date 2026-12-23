import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CosmeticDefinition, EmoteDefinition, OwnCosmetics, PlayerListEntry, ServerStateMessage } from '@idle-party-rpg/shared';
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

const FLEX: EmoteDefinition = { id: 'flex', name: 'Flex <b>', icon: '💪', motion: 'flex', uses: ['victory'], defaultFor: ['Knight'], classArt: ['Knight'] };
const BOW: EmoteDefinition = { id: 'bow', name: 'Bow', icon: '🙇', motion: 'bow', uses: ['victory'] };

function setup(cosmetics: OwnCosmetics | undefined = FULL, poses: EmoteDefinition[] = [], victoryPose?: string) {
  const makeState = (own: OwnCosmetics | undefined, victoryPose?: string) => ({ username: 'hero', character: { className: 'Knight' }, cosmetics: own, ...(victoryPose ? { victoryPose } : {}) }) as unknown as ServerStateMessage;
  let lastState = makeState(cosmetics, victoryPose);
  const states = new Set<() => void>();
  const errors = new Set<(message: string, code?: string) => void>();
  const on = <T>(set: Set<T>) => (l: T) => { set.add(l); return () => { set.delete(l); }; };
  const sendSetCosmetics = vi.fn(() => true);
  const sendSetVictoryPose = vi.fn(() => true);
  const look = new LookWindow({ get lastState() { return lastState; }, subscribe: on(states), onServerError: on(errors), sendSetCosmetics, sendSetVictoryPose } as unknown as GameClient, { getEmotes: () => poses });
  look.open();
  return {
    look, sendSetCosmetics, sendSetVictoryPose, states,
    pose: (id: string) => document.querySelector<HTMLButtonElement>(`[data-pose="${id}"]`)!,
    push: (next: OwnCosmetics | undefined, pose?: string) => { lastState = makeState(next, pose); for (const l of states) l(); },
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
    t.push({ ...FULL, worn: { title: 'early' } });
    expect(t.section('title')!.querySelector('.look-about'), 'the heading names it already').toBeNull();
  });

  it('sends the last tap even when it is what the server last said is worn', () => {
    const t = setup();
    t.tile('dye', '').click();
    t.tile('dye', 'moss').click();
    expect(t.sendSetCosmetics.mock.calls).toEqual([[{ dye: null }], [{ dye: 'moss' }]]);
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

describe('victory poses in the Look window', () => {
  it('has them alone in a world without cosmetics, the class\'s own first', () => {
    const t = setup(undefined, [BOW, FLEX]);
    t.push(undefined);
    const section = t.section('pose')!;
    expect(document.querySelectorAll('.look-kind')).toHaveLength(1);
    expect([...section.querySelectorAll<HTMLElement>('.look-tile')].map(el => [el.dataset.pose, el.querySelector('.emote-choice-name')!.textContent, el.getAttribute('aria-pressed')]))
      .toEqual([['', 'Flex <b> (your class)', 'true'], ['bow', 'Bow', 'false']]);
    expect(unnamedControls(document.body)).toEqual([]);
  });

  it('picks one, keeps focus on it, and goes back to the class\'s own', () => {
    const t = setup(FULL, [BOW, FLEX]);
    t.pose('bow').focus();
    t.pose('bow').click();
    expect(t.sendSetVictoryPose).toHaveBeenLastCalledWith('bow');
    expect(t.pose('bow').getAttribute('aria-pressed'), 'not before the server says so').toBe('false');
    t.push(FULL, 'bow');
    expect(t.pose('bow').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(t.pose('bow'));
    t.pose('').click();
    expect(t.sendSetVictoryPose).toHaveBeenLastCalledWith(null);
  });

  it('sends the last tap even before the server answers the one before, and when the saved pose is one content lost', () => {
    const t = setup(FULL, [BOW, FLEX]);
    t.pose('bow').click();
    t.pose('').click();
    expect(t.sendSetVictoryPose.mock.calls).toEqual([['bow'], [null]]);
  });

  it('says when a pick could not be sent or was refused', () => {
    const t = setup(FULL, [BOW]);
    expect(t.pose('').textContent).toContain('Your class');
    t.sendSetVictoryPose.mockReturnValueOnce(false);
    t.pose('bow').click();
    expect(t.notice()).toBe(OFFLINE_NOTICE);
    t.fail('That isn\'t a victory pose.');
    expect(t.notice()).toBe('That isn\'t a victory pose.');
  });

  it('shows the class\'s picture for a moment, and names the pick on the button', () => {
    vi.useFakeTimers();
    try {
      const t = setup(FULL, [BOW, FLEX], 'bow');
      t.pose('').click();
      expect(document.querySelector('.look-portrait .look-pose-img')!.getAttribute('src')).toContain('/class-pose-artwork/knight-flex.png');
      vi.advanceTimersByTime(2000);
      expect(document.querySelector('.look-pose-img')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    expect(lookButtonHtml(FULL, [BOW], 'bow')).toContain('Moss &lt;b&gt;, Bow');
    expect(lookButtonHtml(undefined, [BOW])).toContain('Victory poses');
    expect(lookButtonHtml({ owned: [], worn: {} }, [BOW])).toContain('Dyes, companions, titles, badges and victory poses');
    expect(lookButtonHtml({ owned: [], worn: {} })).toContain('Dyes, companions, titles and badges');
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
