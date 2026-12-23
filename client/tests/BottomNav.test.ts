import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerStateMessage } from '@idle-party-rpg/shared';
import { BottomNav, newQuestHere, readyQuestCount } from '../src/ui/BottomNav';
import { UtilityStrip } from '../src/ui/UtilityStrip';
import type { GameClient } from '../src/network/GameClient';
import { accessibleName, unnamedControls } from './accessibleNames';

type StateListener = (state: ServerStateMessage) => void;

function setup() {
  document.body.innerHTML = '<div id="utility-strip"></div><nav id="bottom-nav"></nav>';
  const listeners = new Set<StateListener>();
  const gameClient = {
    subscribe: (l: StateListener) => { listeners.add(l); return () => { listeners.delete(l); }; },
  } as unknown as GameClient;
  const push = (parts: Record<string, unknown> = {}) => {
    const state = {
      username: 'me',
      battle: { visual: 'none' },
      party: { path: [] },
      activeQuests: [],
      ...parts,
    } as unknown as ServerStateMessage;
    for (const l of listeners) l(state);
  };
  const onSelect = vi.fn();
  const nav = new BottomNav(
    [
      { id: 'map', labelKey: 'nav.map', glyph: 'M' },
      { id: 'combat', labelKey: 'nav.combat', glyph: 'B' },
      { id: 'social', labelKey: 'nav.social', glyph: 'S' },
      { id: 'items', labelKey: 'nav.items', glyph: 'H' },
      { id: 'quests', labelKey: 'nav.quests', glyph: 'Q', railOnly: true },
      { id: 'chat', labelKey: 'nav.chat', glyph: 'C', railOnly: true },
    ],
    'combat',
    onSelect,
    gameClient,
  );
  const tab = (id: string) => document.querySelector(`.nav-tab[data-screen="${id}"]`) as HTMLButtonElement;
  const badge = (id: string) => tab(id).querySelector('.nav-badge') as HTMLElement;
  return { nav, gameClient, push, onSelect, tab, badge };
}

describe('BottomNav', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('keeps the victory flash through the walk that follows at once', () => {
    const t = setup();
    for (const visual of ['fighting', 'victory', 'none']) t.push({ battle: { visual } });
    expect(t.tab('combat').classList.contains('victory-flash')).toBe(true);
    t.push({ battle: { visual: 'fighting' } });
    expect(t.tab('combat').classList.contains('victory-flash')).toBe(false);
  });

  it('includes badges in the accessible tab names', () => {
    const t = setup();
    t.nav.setChatUnread(5);
    expect(t.tab('chat').getAttribute('aria-label')).toBe('Chat, 5 unread');
    t.nav.setChatUnread(0);
    expect(t.tab('chat').getAttribute('aria-label')).toBe('Chat');

    t.push({ activeQuests: [{ status: 'ready' }] });
    expect(t.tab('quests').getAttribute('aria-label')).toBe('Quests, 1 ready');

    t.push({ social: { incomingFriendRequests: [{}], pendingInvites: [] } });
    expect(t.tab('social').getAttribute('aria-label')).toBe('Party, needs attention');
    t.push({ social: { incomingFriendRequests: [], pendingInvites: [] } });
    expect(t.tab('social').getAttribute('aria-label')).toBe('Party');
    t.push({ social: { guildAllianceOffers: [{ guildId: 'g2' }] } });
    expect(t.tab('social').getAttribute('aria-label')).toBe('Party, needs attention');
    t.push({ social: { incomingFriendRequests: [], pendingInvites: [], guildInvites: [{ guildId: 'g1', guildName: 'Lanterns', inviterUsername: 'Testy' }] } });
    expect(t.tab('social').getAttribute('aria-label')).toBe('Party, needs attention');
  });

  it('labels every tab and marks only rail destinations as rail-only', () => {
    const t = setup();
    expect(t.tab('map').querySelector('.nav-label')?.textContent).toBe('Map');
    expect(t.tab('map').getAttribute('aria-label')).toBe('Map');
    expect(t.tab('map').hasAttribute('data-rail-only')).toBe(false);
    expect(t.tab('quests').hasAttribute('data-rail-only')).toBe(true);
  });

  it('keeps the glyph under the art so a missing icon still shows', () => {
    const t = setup();
    const icon = t.tab('map').querySelector('.nav-icon')!;
    expect(icon.querySelector('.nav-icon-glyph')?.textContent).toBe('M');
    expect(icon.querySelector('img.nav-icon-img')?.getAttribute('src')).toBe('/nav-icons/map.png');
  });

  it('reports a re-tap of the current tab', () => {
    const t = setup();
    t.tab('map').click();
    expect(t.onSelect).toHaveBeenLastCalledWith('map', false);
    t.nav.setActive('map');
    t.tab('map').click();
    expect(t.onSelect).toHaveBeenLastCalledWith('map', true);
  });

  it('moves the active state and aria-current', () => {
    const t = setup();
    expect(t.tab('combat').getAttribute('aria-current')).toBe('page');
    t.nav.setActive('map');
    expect(t.tab('combat').classList.contains('active')).toBe(false);
    expect(t.tab('combat').hasAttribute('aria-current')).toBe(false);
    expect(t.tab('map').getAttribute('aria-current')).toBe('page');
  });

  it('shows the fighting ring and flashes only on a fight ending', () => {
    const t = setup();
    t.push({ battle: { visual: 'fighting' } });
    expect(t.tab('combat').classList.contains('fighting-pulse')).toBe(true);
    t.push({ battle: { visual: 'victory' } });
    expect(t.tab('combat').classList.contains('fighting-pulse')).toBe(false);
    expect(t.tab('combat').classList.contains('victory-flash')).toBe(true);
    t.push({ battle: { visual: 'victory' } });
    expect(t.tab('combat').classList.contains('victory-flash')).toBe(false);
    t.push({ battle: { visual: 'fighting' } });
    t.push({ battle: { visual: 'defeat' } });
    expect(t.tab('combat').classList.contains('defeat-flash')).toBe(true);
  });

  it('marks the Map tab while the party walks', () => {
    const t = setup();
    t.push({ party: { path: [{ col: 1, row: 0 }] } });
    expect(t.tab('map').classList.contains('has-path')).toBe(true);
    t.push({ party: { path: [] } });
    expect(t.tab('map').classList.contains('has-path')).toBe(false);
    t.push({ party: { path: [], route: { destinationId: 'r', destinationMapId: 'm', doors: 1, rooms: 1, leavesMap: false } } });
    expect(t.tab('map').classList.contains('has-path')).toBe(true);
  });

  it('badges Social for invites and requests, Hero for mail and trades awaiting me', () => {
    const t = setup();
    t.push({ social: { incomingFriendRequests: [{}] } });
    expect(t.badge('social').classList.contains('visible')).toBe(true);
    t.push({ social: { proposedTrades: [{ lastUpdatedBy: 'me' }] } });
    expect(t.badge('social').classList.contains('visible')).toBe(false);
    expect(t.badge('items').classList.contains('visible')).toBe(false);
    t.push({ social: { proposedTrades: [{ lastUpdatedBy: 'them' }] } });
    expect(t.badge('items').classList.contains('visible')).toBe(true);
    t.push({ social: { mailbox: [{}] } });
    expect(t.badge('items').classList.contains('visible')).toBe(true);
  });

  it('shows chat and ready-quest counts on the rail', () => {
    const t = setup();
    t.nav.setChatUnread(3);
    expect(t.badge('chat').textContent).toBe('3');
    expect(t.badge('chat').classList.contains('visible')).toBe(true);
    t.nav.setChatUnread(120);
    expect(t.badge('chat').textContent).toBe('99+');
    t.nav.setChatUnread(0);
    expect(t.badge('chat').classList.contains('visible')).toBe(false);

    t.push({ activeQuests: [{ status: 'ready' }, { status: 'active' }, { status: 'ready' }] });
    expect(t.badge('quests').textContent).toBe('2');
  });

  it('counts only quests ready to turn in', () => {
    expect(readyQuestCount(undefined)).toBe(0);
    expect(readyQuestCount([{ status: 'accepted' }, { status: 'ready' }])).toBe(1);
  });
});

describe('UtilityStrip', () => {
  it('offers a chat slot and a Quests button with the ready count', () => {
    const t = setup();
    const actions = { onOpenChat: vi.fn(), onOpenQuests: vi.fn() };
    const strip = new UtilityStrip(t.gameClient, actions);

    expect(document.querySelector('#utility-strip #chat-strip-slot')).not.toBeNull();
    (document.querySelector('.utility-quests') as HTMLElement).click();
    expect(actions.onOpenQuests).toHaveBeenCalledOnce();
    (document.querySelector('.chat-strip-open') as HTMLElement).click();
    expect(actions.onOpenChat).toHaveBeenCalledOnce();

    t.push({ activeQuests: [{ status: 'ready' }] });
    const badge = document.querySelector('.utility-quests-badge') as HTMLElement;
    expect(badge.textContent).toBe('1');
    expect(badge.classList.contains('visible')).toBe(true);

    strip.setChatUnread(5);
    expect(document.querySelector('.chat-strip-open-count')?.textContent).toBe('5');

    expect(document.querySelector('.utility-quests')?.getAttribute('aria-label')).toBe('Quests, 1 ready');
    expect(accessibleName(document.querySelector('.chat-strip-open')!)).toContain('Open chat, 5 unread');
    strip.setChatUnread(0);
    expect(accessibleName(document.querySelector('.chat-strip-open')!)).toContain('Open chat');
  });
});

describe('new quest dot', () => {
  const offeredHere = { offeredQuestIds: ['side'], availableQuestIds: ['side'], questGiverNpcId: 'orla' };
  const nextStepHere = {
    offeredQuestIds: [],
    availableQuestIds: [],
    questGiverNpcId: 'orla',
    questGuide: { steps: [{ questId: 'm1', name: 'Progress: m1', status: 'available', giverNpcIds: ['orla'] }], mainQuestIds: ['m1'] },
  };

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('lights when someone here has a quest the player can take, or holds the next main step', () => {
    expect(newQuestHere(offeredHere as never)).toBe(true);
    expect(newQuestHere(nextStepHere as never)).toBe(true);
    expect(newQuestHere({ ...offeredHere, availableQuestIds: [] } as never)).toBe(false);
    expect(newQuestHere({ ...nextStepHere, questGiverNpcId: 'bram' } as never)).toBe(false);
    const lockedStep = { ...nextStepHere.questGuide.steps[0], status: 'needs_level' };
    expect(newQuestHere({ ...nextStepHere, questGuide: { steps: [lockedStep], mainQuestIds: [] } } as never)).toBe(false);
    expect(newQuestHere({} as never)).toBe(false);
    expect(newQuestHere(null)).toBe(false);
  });

  it('shows a green dot, not a count, on the Quests tab, and the ready count wins', () => {
    const t = setup();
    t.push(offeredHere);
    expect(t.badge('quests').classList.contains('visible')).toBe(true);
    expect(t.badge('quests').classList.contains('nav-badge-new')).toBe(true);
    expect(t.badge('quests').classList.contains('nav-badge-count')).toBe(false);
    expect(t.badge('quests').textContent).toBe('');
    expect(t.tab('quests').getAttribute('aria-label')).toBe('Quests, new quest here');

    t.push({ ...offeredHere, activeQuests: [{ status: 'ready' }] });
    expect(t.badge('quests').classList.contains('nav-badge-new')).toBe(false);
    expect(t.badge('quests').textContent).toBe('1');
    expect(t.tab('quests').getAttribute('aria-label')).toBe('Quests, 1 ready');

    t.push({});
    expect(t.badge('quests').classList.contains('visible')).toBe(false);
    expect(t.badge('quests').classList.contains('nav-badge-new')).toBe(false);
    expect(t.tab('quests').getAttribute('aria-label')).toBe('Quests');
  });

  it('shows the same dot on the utility strip', () => {
    const t = setup();
    new UtilityStrip(t.gameClient, { onOpenChat: vi.fn(), onOpenQuests: vi.fn() });
    const badge = document.querySelector('.utility-quests-badge') as HTMLElement;
    const button = document.querySelector('.utility-quests') as HTMLElement;

    t.push(nextStepHere);
    expect(badge.classList.contains('visible')).toBe(true);
    expect(badge.classList.contains('utility-quests-new')).toBe(true);
    expect(badge.textContent).toBe('');
    expect(button.getAttribute('aria-label')).toBe('Quests, new quest here');

    t.push({ ...nextStepHere, activeQuests: [{ status: 'ready' }, { status: 'ready' }] });
    expect(badge.classList.contains('utility-quests-new')).toBe(false);
    expect(badge.textContent).toBe('2');
    expect(button.getAttribute('aria-label')).toBe('Quests, 2 ready');

    t.push({});
    expect(badge.classList.contains('visible')).toBe(false);
    expect(button.getAttribute('aria-label')).toBe('Quests');
  });
});

describe('navigation for screen readers', () => {
  it('names every tab and strip button', () => {
    const t = setup();
    new UtilityStrip(t.gameClient, { onOpenChat: vi.fn(), onOpenQuests: vi.fn() });
    expect(document.querySelectorAll('button').length).toBeGreaterThan(7);
    expect(unnamedControls()).toEqual([]);
  });
});
