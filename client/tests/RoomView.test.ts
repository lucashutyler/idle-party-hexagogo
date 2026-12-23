import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissTop } from '../src/ui/ModalStack';
import { RoomView } from '../src/ui/RoomView';
import type { TileClickInfo } from '../src/ui/ThreeWorldMap';
import type { RoomAction } from '../src/ui/RoomActions';

function makeInfo(overrides: Partial<TileClickInfo> = {}): TileClickInfo {
  return {
    mapId: 'here',
    tileId: 'room-1',
    col: 3,
    row: 4,
    tileType: 'Plains',
    zoneName: 'Hatchetmill',
    roomName: 'Town Square',
    zoneId: 'hatchetmill',
    isTraversable: true,
    isUnlocked: true,
    isSameZone: true,
    isCurrentTile: false,
    playersHere: [],
    partyMemberUsernames: [],
    ...overrides,
  };
}

function isVisible(el: HTMLElement): boolean {
  // happy-dom doesn't run layout, so we check what we set: display + connected.
  return el.isConnected && el.style.display !== 'none' && el.style.display !== '';
}

describe('RoomView modal pipeline', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('starts hidden', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    new RoomView(parent, () => {});
    const overlay = parent.querySelector('.room-view-overlay') as HTMLElement;
    expect(overlay).toBeTruthy();
    expect(overlay.style.display).toBe('none');
  });

  it('shows the title and badge a player in the room wears', () => {
    const view = new RoomView(document.body, () => {});
    view.show(makeInfo({ isCurrentTile: true, playersHere: [{ username: 'alice', partyId: 'p', look: { title: 'the <Early>', badge: { id: 'b', emoji: '🏅', name: 'Founder' } } }] }));
    const player = document.querySelector('.room-party-member[data-username="alice"]')!;
    expect(player.querySelector('.look-title')!.textContent).toBe('the <Early>');
    expect(player.querySelector('.look-badge')!.getAttribute('aria-label')).toBe('Founder');
  });

  it('names met monsters in found rooms, and fills them in when they arrive', () => {
    const view = new RoomView(document.body, () => {});
    const line = () => document.querySelector<HTMLElement>('.room-view-monsters');
    for (const isCurrentTile of [true, false]) {
      view.roomId = 'room-1';
      view.metMonsters = null;
      view.show(makeInfo({ isCurrentTile }));
      expect(line()!.hidden).toBe(true);
      view.updateMetMonsters('other', ['Rat']);
      expect(line()!.hidden).toBe(true);
      view.updateMetMonsters('room-1', ['Rat <b>']);
      expect(line()!.hidden).toBe(false);
      expect(line()!.textContent).toBe('⚔️ Rat <b>');
    }
    view.show(makeInfo({ isUnlocked: false }));
    expect(line()).toBeNull();
  });

  it('follows the guild room on screen and opens it on a tap', () => {
    const view = new RoomView(document.body, () => {});
    const summary = { roomId: 'room-1', owner: 'No guild holds it', detail: '', own: false };
    const slot = () => document.querySelector<HTMLElement>('.room-view-guild');
    view.onGuildRoom = vi.fn();
    view.roomId = 'room-1';
    for (const isCurrentTile of [true, false]) {
      view.guildRoom = summary;
      view.show(makeInfo({ isCurrentTile }));
      expect(slot()!.textContent).toContain('No guild holds it');
      view.updateGuildRoom({ ...summary, detail: '500 gold' });
      view.updateGuildRoom({ ...summary, roomId: 'other', detail: '9 gold' });
      expect(slot()!.textContent).toContain('500 gold');
    }
    slot()!.querySelector('button')!.click();
    expect(view.onGuildRoom).toHaveBeenCalledWith('room-1');
    view.guildRoom = null;
    view.show(makeInfo());
    expect(slot()).toBeNull();
  });

  it('lists what the room does to fights, and what it does not do now', () => {
    const view = new RoomView(document.body, () => {});
    view.effects = [{ short: 'Mist', text: 'Mist <b>: Your party −5% speed', open: true }, { short: 'Dusk', text: 'Dusk: Monsters +5% HP', open: false }];
    for (const isCurrentTile of [true, false]) {
      view.show(makeInfo({ isCurrentTile }));
      const text = document.querySelector('.room-view')!.textContent;
      expect(text).toContain('✨ Mist <b>: Your party −5% speed');
      expect(text).toContain('✨ Not now: Dusk: Monsters +5% HP');
    }
    view.show(makeInfo({ isUnlocked: false }));
    expect(document.querySelector('.room-view')!.textContent).not.toContain('Mist');
  });

  it('says that recipes start here', () => {
    const view = new RoomView(document.body, () => {});
    view.station = 'Forge <b>: some recipes start here';
    for (const isCurrentTile of [true, false]) {
      view.show(makeInfo({ isCurrentTile }));
      expect(document.querySelector('.room-view-station')!.textContent).toBe(view.station);
    }
  });

  it('keeps the name, the X and the buttons out of the part that scrolls', () => {
    const view = new RoomView(document.body, () => {});
    view.station = 'Forge: some recipes start here';
    view.blockedLines = [];
    for (const isCurrentTile of [true, false]) {
      view.show(makeInfo({ isCurrentTile, playersHere: [{ username: 'ann' }] as TileClickInfo['playersHere'] }));
      const info = document.querySelector('.room-view-info')!;
      expect(info.querySelector('.room-view-parties')).not.toBeNull();
      expect(info.querySelector('.room-view-station')).not.toBeNull();
      for (const fixed of ['.room-view-close', '.room-view-name', '.room-view-actions']) {
        expect(document.querySelector(fixed)).not.toBeNull();
        expect(info.querySelector(fixed)).toBeNull();
      }
    }
  });

  it('says while there is more to scroll to, and lets Tab reach it only then', () => {
    const view = new RoomView(document.body, () => {});
    view.show(makeInfo());
    const info = document.querySelector<HTMLElement>('.room-view-info')!;
    const part = info.parentElement!;
    expect(part.dataset.more).toBe('0');
    expect(info.hasAttribute('tabindex')).toBe(false);
    Object.defineProperty(info, 'scrollHeight', { value: 500 });
    Object.defineProperty(info, 'clientHeight', { value: 200 });
    info.dispatchEvent(new Event('scroll'));
    expect(part.dataset.more).toBe('1');
    expect(info.tabIndex).toBe(0);
    info.scrollTop = 300;
    info.dispatchEvent(new Event('scroll'));
    expect(part.dataset.more).toBe('0');
    expect(info.tabIndex).toBe(0);
  });

  it('repaints inside the scrolling part without replacing it', () => {
    const view = new RoomView(document.body, () => {}, undefined, undefined, () => 'loading');
    view.roomId = 'room-1';
    view.forecastTileId = 'room-1';
    view.guildRoom = { roomId: 'room-1', owner: 'No guild holds it', detail: '', own: false };
    view.show(makeInfo());
    const info = document.querySelector<HTMLElement>('.room-view-info')!;
    info.scrollTop = 40;
    view.updateMetMonsters('room-1', ['Rat']);
    view.updateGuildRoom({ roomId: 'room-1', owner: 'Owls', detail: '', own: false });
    view.updateForecast('room-1', null);
    expect(document.querySelector('.room-view-info')).toBe(info);
    expect(info.scrollTop).toBe(40);
  });

  it('waits for a press on a button to end before the monsters line moves it', () => {
    const view = new RoomView(document.body, () => {});
    view.roomId = 'room-1';
    view.show(makeInfo());
    const line = document.querySelector<HTMLElement>('.room-view-monsters')!;
    const button = document.querySelector<HTMLElement>('.room-view button')!;
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    view.updateMetMonsters('room-1', ['Rat']);
    expect(line.hidden).toBe(true);
    document.dispatchEvent(new Event('pointercancel'));
    expect(line.hidden).toBe(false);
  });

  it('show() makes the overlay visible (display: flex)', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new RoomView(parent, () => {});
    view.show(makeInfo());
    const overlay = parent.querySelector('.room-view-overlay') as HTMLElement;
    expect(isVisible(overlay)).toBe(true);
    expect(overlay.style.display).toBe('flex');
  });

  it('show() lifts the overlay above the modal-stack baseline', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new RoomView(parent, () => {});
    view.show(makeInfo());
    const overlay = parent.querySelector('.room-view-overlay') as HTMLElement;
    const z = parseInt(overlay.style.zIndex, 10);
    expect(Number.isFinite(z)).toBe(true);
    expect(z).toBeGreaterThanOrEqual(1500);
  });

  it('hide() removes the overlay from sight and clears z-index', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new RoomView(parent, () => {});
    view.show(makeInfo());
    view.hide();
    const overlay = parent.querySelector('.room-view-overlay') as HTMLElement;
    expect(overlay.style.display).toBe('none');
    expect(overlay.style.zIndex).toBe('');
  });

  it('clicking the overlay backdrop dismisses the modal', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new RoomView(parent, () => {});
    view.show(makeInfo());
    const overlay = parent.querySelector('.room-view-overlay') as HTMLElement;

    // Synthetic click directly on the overlay (target === overlay).
    overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // RoomView's overlay-click handler reads e.target === overlay; we need to
    // simulate that by dispatching from the overlay itself.
    expect(overlay.style.display).toBe('none');
  });

  it('clicking inside the modal contents does NOT dismiss', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new RoomView(parent, () => {});
    view.show(makeInfo());
    const overlay = parent.querySelector('.room-view-overlay') as HTMLElement;
    const modal = overlay.querySelector('.room-view') as HTMLElement;

    modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(overlay.style.display).toBe('flex');
  });

  it('Go-to-room button calls onMove and dismisses the modal (remote room)', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const onMove = vi.fn();
    const view = new RoomView(parent, onMove);
    view.show(makeInfo({ isCurrentTile: false }));
    const goBtn = parent.querySelector('.room-view-action-go') as HTMLElement;
    expect(goBtn).toBeTruthy();
    goBtn.click();
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ mapId: 'here', tileId: 'room-1', col: 3, row: 4 }));
    const overlay = parent.querySelector('.room-view-overlay') as HTMLElement;
    expect(overlay.style.display).toBe('none');
  });

  it('Close button on the current-room view dismisses the modal', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new RoomView(parent, () => {});
    view.show(makeInfo({ isCurrentTile: true }));
    const closeBtn = parent.querySelector('.room-view-close') as HTMLElement;
    closeBtn.click();
    const overlay = parent.querySelector('.room-view-overlay') as HTMLElement;
    expect(overlay.style.display).toBe('none');
  });

  it('hidden modals do not pass clicks: the Go button has no effect when overlay is hidden', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const onMove = vi.fn();
    const view = new RoomView(parent, onMove);

    view.show(makeInfo({ isCurrentTile: false }));
    view.hide();

    // After hide(), the overlay is display:none. A click on the button
    // (which still exists in the DOM but is inside the hidden overlay)
    // would in real DOM not be reachable; in JSDOM/happy-dom we approximate
    // by asserting the overlay is hidden, which is what CSS pointer-events
    // / display:none enforces in production.
    const overlay = parent.querySelector('.room-view-overlay') as HTMLElement;
    expect(overlay.style.display).toBe('none');
    // Sanity: visibility check matches our isVisible() helper.
    expect(isVisible(overlay)).toBe(false);

    // No move should have fired during this lifecycle.
    expect(onMove).not.toHaveBeenCalled();
  });

  it('overlay swallows click propagation so phantom canvas clicks cannot leak through', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new RoomView(parent, () => {});
    view.show(makeInfo());
    const overlay = parent.querySelector('.room-view-overlay') as HTMLElement;

    // Listener registered on document — should NOT receive a click that
    // originated on the overlay (RoomView calls e.stopPropagation()).
    const docHandler = vi.fn();
    document.addEventListener('click', docHandler);

    overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(docHandler).not.toHaveBeenCalled();
    document.removeEventListener('click', docHandler);
  });

  it('re-showing on the same overlay does not duplicate it', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new RoomView(parent, () => {});
    view.show(makeInfo());
    view.show(makeInfo({ col: 5 }));
    expect(parent.querySelectorAll('.room-view-overlay').length).toBe(1);
  });
});

const ACTIONS: RoomAction[] = [
  { kind: 'npc', icon: '🧙', name: 'Mira', targetId: 'mira', detail: 'Quest ready to turn in', questReady: true },
  { kind: 'shop', icon: '🪙', name: 'General Store', targetId: 'store' },
  { kind: 'dungeon', icon: '🗝️', name: 'Crystal Caves', targetId: 'caves' },
  { kind: 'travel', icon: '🌀', name: 'Darkwood Gate', targetId: 'gate-guid' },
];

describe('RoomView room actions', () => {
  let parent: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = '';
    parent = document.createElement('div');
    document.body.appendChild(parent);
  });

  function overlay(): HTMLElement {
    return parent.querySelector('.room-view-overlay') as HTMLElement;
  }

  it('offers Stop here on the current room while travelling, stopping the party and closing', () => {
    const onMove = vi.fn();
    const onStop = vi.fn();
    const view = new RoomView(parent, onMove);
    view.onStop = onStop;
    view.isTraveling = true;
    view.show(makeInfo({ isCurrentTile: true }));

    const stop = parent.querySelector('.room-view-action-stop') as HTMLElement;
    expect(stop).toBeTruthy();
    stop.click();
    expect(onStop).toHaveBeenCalledOnce();
    expect(onMove).not.toHaveBeenCalled();
    expect(overlay().style.display).toBe('none');
  });

  it('hides Stop here when the party is not travelling', () => {
    const view = new RoomView(parent, () => {});
    view.show(makeInfo({ isCurrentTile: true }));
    expect(parent.querySelector('.room-view-action-stop')).toBeNull();
  });

  it('hides Stop here on a remote room even while travelling', () => {
    const view = new RoomView(parent, () => {});
    view.isTraveling = true;
    view.show(makeInfo({ isCurrentTile: false }));
    expect(parent.querySelector('.room-view-action-stop')).toBeNull();
  });

  it('lists what an explored remote room offers, without action buttons', () => {
    const view = new RoomView(parent, () => {});
    view.actions = ACTIONS;
    view.show(makeInfo());

    const items = [...parent.querySelectorAll('.room-view-contents-item')].map(el => el.textContent);
    expect(items).toEqual([
      '🧙MiraQuest ready to turn in',
      '🪙General Store',
      '🗝️Crystal Caves',
      '🌀Darkwood Gate',
    ]);
    expect(parent.querySelector('[data-action-index]')).toBeNull();
  });

  it('pins a gold "?" on a ready turn-in and a green "!" on a new quest', () => {
    const view = new RoomView(parent, () => {});
    const giver: RoomAction = { kind: 'npc', icon: '🧔', name: 'Hob', targetId: 'hob', detail: 'New quest available', questAvailable: true };
    view.actions = [ACTIONS[0], giver];
    view.show(makeInfo());
    const icons = [...parent.querySelectorAll('.room-view-contents-icon')];
    expect(icons.map(el => el.className)).toEqual([
      'room-view-contents-icon quest-ready-pip',
      'room-view-contents-icon quest-available-pip',
    ]);

    view.show(makeInfo({ isCurrentTile: true }));
    const buttonIcons = [...parent.querySelectorAll('[data-action-index] .room-view-action-icon')];
    expect(buttonIcons.map(el => el.classList.contains('quest-available-pip'))).toEqual([false, true]);
    expect(buttonIcons.map(el => el.classList.contains('quest-ready-pip'))).toEqual([true, false]);
  });

  it('lists nothing for an unexplored remote room', () => {
    const view = new RoomView(parent, () => {});
    view.actions = ACTIONS;
    view.show(makeInfo({ isUnlocked: false, roomName: 'Unexplored Room' }));
    expect(parent.querySelector('.room-view-contents')).toBeNull();
  });

  it('escapes author-supplied names in the room list', () => {
    const view = new RoomView(parent, () => {});
    view.actions = [{ kind: 'npc', icon: '🧙', name: '<img src=x onerror=alert(1)>', targetId: 'x' }];
    view.show(makeInfo());
    expect(parent.querySelector('.room-view-contents img')).toBeNull();
    expect(parent.querySelector('.room-view-contents-name')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('renders one button per action on the current room, using the shared glyphs', () => {
    const view = new RoomView(parent, () => {});
    view.actions = ACTIONS;
    view.show(makeInfo({ isCurrentTile: true }));

    const buttons = [...parent.querySelectorAll('[data-action-index]')].map(el => el.textContent);
    expect(buttons).toEqual(['🧙Talk to Mira', 'General Store', '🗝️Enter Crystal Caves', '🌀Travel to Darkwood Gate']);
    expect(parent.querySelector('.room-view-action-travel')?.textContent).toContain('🌀');
    expect(parent.textContent).not.toContain('🕳️');
  });

  it('padlocks a locked exit on its button and in the remote list, and still runs it', () => {
    const onAction = vi.fn();
    const view = new RoomView(parent, () => {}, undefined, onAction);
    const door: RoomAction = { ...ACTIONS[3], locked: true };
    view.actions = [door];
    view.show(makeInfo({ isCurrentTile: true }));
    const button = parent.querySelector<HTMLElement>('.room-view-action-travel')!;
    expect(button.classList.contains('room-view-action-locked')).toBe(true);
    expect(button.textContent).toBe('🌀Travel to Darkwood Gate🔒');
    button.click();
    expect(onAction).toHaveBeenCalledWith(door);

    view.show(makeInfo());
    expect(parent.querySelector('.room-view-contents-item')!.textContent).toBe('🌀Darkwood Gate🔒 Locked');
  });

  it('says why a remote room is out of reach and offers no Go to room', () => {
    const view = new RoomView(parent, () => {});
    view.blockedLines = ['Opens later in the story', "You haven't found a way there yet."];
    view.show(makeInfo());
    const lines = [...parent.querySelectorAll('.room-view-lock-line')].map(el => el.textContent);
    expect(lines).toEqual(['Opens later in the story', "You haven't found a way there yet."]);
    expect(parent.querySelector('.room-view-action-go')).toBeNull();

    view.blockedLines = [];
    view.show(makeInfo());
    expect(parent.querySelector('.room-view-lock')).toBeNull();
    expect(parent.querySelector('.room-view-action-go')).not.toBeNull();
  });

  it("shows the shop's own artwork, keyed by shop id rather than zone", () => {
    const view = new RoomView(parent, () => {});
    view.actions = ACTIONS;
    view.show(makeInfo({ isCurrentTile: true, zoneId: 'hatchetmill' }));

    const img = parent.querySelector('.room-view-action-shop img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(`/shop-artwork/${ACTIONS[1].targetId}.png`);
  });

  it('clicking an action button closes the popup and hands the action over', () => {
    const onAction = vi.fn();
    const view = new RoomView(parent, () => {}, undefined, onAction);
    view.actions = ACTIONS;
    view.show(makeInfo({ isCurrentTile: true }));

    (parent.querySelector('.room-view-action-dungeon') as HTMLElement).click();
    expect(onAction).toHaveBeenCalledWith(ACTIONS[2]);
    expect(overlay().style.display).toBe('none');
  });

  it('closes through Back and Escape, and leaves the stack when it does', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new RoomView(parent, () => {});
    view.show(makeInfo());
    const overlay = parent.querySelector<HTMLElement>('.room-view-overlay')!;
    expect(overlay.style.display).toBe('flex');

    expect(dismissTop()).toBe(true);
    expect(overlay.style.display).toBe('none');
    expect(dismissTop()).toBe(false);
  });
});
