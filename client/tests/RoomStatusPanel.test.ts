import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accessibleName } from './accessibleNames';
import { RoomStatusPanel } from '../src/ui/RoomStatusPanel';
import type { RoomStatus } from '../src/ui/RoomStatusPanel';
import type { RoomAction } from '../src/ui/RoomActions';

const TALK: RoomAction = { kind: 'npc', icon: '🧙', name: 'Mira', targetId: 'mira' };
const SHOP: RoomAction = { kind: 'shop', icon: '🪙', name: 'General Store', targetId: 'store' };

function makeStatus(overrides: Partial<RoomStatus> = {}): RoomStatus {
  return {
    zoneName: 'Hatchetmill',
    roomName: 'Town Square',
    actions: [TALK, SHOP],
    othersHere: 0,
    ...overrides,
  };
}

describe('RoomStatusPanel', () => {
  let parent: HTMLElement;
  let panel: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = '';
    parent = document.createElement('div');
    document.body.appendChild(parent);
  });

  function mount(onAction = vi.fn(), onShowPlayers = vi.fn()): RoomStatusPanel {
    const status = new RoomStatusPanel(parent, onAction, onShowPlayers);
    panel = parent.querySelector('.room-status') as HTMLElement;
    return status;
  }

  function chips(): HTMLElement[] {
    return [...panel.querySelectorAll<HTMLElement>('.room-status-chip')];
  }

  it('keeps focus on a chip when the room changes around it', () => {
    const status = mount();
    status.update(makeStatus());
    chips()[1].focus();
    status.update(makeStatus({ othersHere: 2 }));
    expect(document.activeElement).toBe(chips().find(chip => chip.textContent?.includes('General Store')));
  });

  it('starts hidden', () => {
    mount();
    expect(panel.style.display).toBe('none');
  });

  it('renders the room header and one labelled chip per action', () => {
    const status = mount();
    status.update(makeStatus());

    expect(panel.style.display).toBe('');
    expect(panel.dataset.empty).toBe('0');
    expect(panel.querySelector('.room-status-header')?.textContent).toBe('Hatchetmill · Town Square');
    expect(chips().map(c => accessibleName(c))).toEqual(['Talk to Mira', 'General Store']);
    expect(chips().map(c => c.querySelector('.room-status-chip-icon')?.textContent)).toEqual(['🧙', '🪙']);
    expect(chips().map(c => c.querySelector('.room-status-chip-short')?.textContent)).toEqual(['Talk', 'Shop']);
  });

  it('says that fights in a guild hall are training, and opens the room card', () => {
    const showRoom = vi.fn();
    mount(vi.fn(), showRoom).update(makeStatus({ actions: [], training: true }));
    expect(chips().map(c => accessibleName(c))).toEqual(['Training · Fights here pay nothing']);
    chips()[0].click();
    expect(showRoom).toHaveBeenCalled();
  });

  it('adds a player-count chip and a dungeon floor status', () => {
    const status = mount();
    status.update(makeStatus({
      actions: [],
      othersHere: 3,
      dungeonRun: { name: 'Crystal Caves', floor: 2, totalFloors: 3 },
    }));

    expect(chips().map(c => accessibleName(c))).toEqual(['3 players here', 'Crystal Caves · Floor 2/3']);
    expect(chips().map(c => c.querySelector('.room-status-chip-badge')?.textContent)).toEqual(['3', '2/3']);
    expect(chips()[1].tagName).toBe('DIV');
  });

  it('marks a quest-ready npc chip and mentions it in the label', () => {
    const status = mount();
    status.update(makeStatus({ actions: [{ ...TALK, detail: 'Quest ready to turn in', questReady: true }] }));

    expect(accessibleName(chips()[0])).toBe('Talk to Mira · Quest ready to turn in');
    expect(chips()[0].querySelector('.quest-ready-pip')).toBeTruthy();
  });

  it('marks an npc chip with a new quest with the green pip', () => {
    const status = mount();
    status.update(makeStatus({ actions: [{ ...TALK, detail: 'New quest available', questAvailable: true }] }));

    expect(accessibleName(chips()[0])).toBe('Talk to Mira · New quest available');
    expect(chips()[0].querySelector('.quest-available-pip')).toBeTruthy();
    expect(chips()[0].querySelector('.quest-ready-pip')).toBeNull();
  });

  it('puts a padlock on a locked travel chip and says so, but still lets it be tapped', () => {
    const onAction = vi.fn();
    const status = mount(onAction);
    const door: RoomAction = { kind: 'travel', icon: '🌀', name: 'Cellar', targetId: 'cellar', locked: true };
    const open: RoomAction = { kind: 'travel', icon: '🌀', name: 'Attic', targetId: 'attic' };
    status.update(makeStatus({ actions: [door, open] }));

    const [locked, unlocked] = chips();
    expect(locked.classList.contains('room-status-chip-locked')).toBe(true);
    expect(locked.querySelector('.room-status-chip-badge')?.textContent).toBe('🔒');
    expect(accessibleName(locked)).toBe('Travel to Cellar · Locked');
    expect(unlocked.classList.contains('room-status-chip-locked')).toBe(false);
    expect(unlocked.querySelector('.room-status-chip-badge')).toBeNull();

    locked.click();
    expect(onAction).toHaveBeenCalledWith(door);

    status.update(makeStatus({ actions: [{ ...door, locked: undefined }, open] }));
    expect(chips()[0].querySelector('.room-status-chip-badge')).toBeNull();
  });

  it('holds a repaint while a chip is pressed, so the tap still lands', () => {
    vi.useFakeTimers();
    try {
      const onAction = vi.fn();
      const status = mount(onAction);
      status.update(makeStatus());
      const pressed = chips()[1];

      pressed.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      status.update(makeStatus({ othersHere: 2 }));
      expect(chips()[1]).toBe(pressed);
      expect(pressed.isConnected).toBe(true);

      pressed.click();
      expect(onAction).toHaveBeenCalledWith(SHOP);
      vi.advanceTimersByTime(0);
      expect(chips()[1]).not.toBe(pressed);
      expect(chips().map(c => accessibleName(c))).toContain('2 players here');
    } finally {
      document.dispatchEvent(new PointerEvent('pointercancel'));
      vi.useRealTimers();
    }
  });

  it('flags itself empty when the room offers nothing', () => {
    const status = mount();
    status.update(makeStatus({ actions: [] }));
    expect(panel.dataset.empty).toBe('1');
    expect(chips()).toHaveLength(0);
  });

  it('hides when there is no room to describe', () => {
    const status = mount();
    status.update(makeStatus());
    status.update(null);
    expect(panel.style.display).toBe('none');
    expect(chips()).toHaveLength(0);
  });

  it('runs the matching handler when a chip is tapped', () => {
    const onAction = vi.fn();
    const onShowPlayers = vi.fn();
    const status = mount(onAction, onShowPlayers);
    status.update(makeStatus({ othersHere: 1 }));

    chips()[1].click();
    expect(onAction).toHaveBeenCalledWith(SHOP);
    chips()[2].click();
    expect(onShowPlayers).toHaveBeenCalledTimes(1);
  });

  it('does not let taps reach the map underneath', () => {
    const status = mount();
    status.update(makeStatus());
    const parentHandler = vi.fn();
    parent.addEventListener('mousedown', parentHandler);
    parent.addEventListener('click', parentHandler);

    chips()[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    chips()[0].click();
    expect(parentHandler).not.toHaveBeenCalled();
  });

  it('keeps the same DOM when the content has not changed', () => {
    const status = mount();
    status.update(makeStatus());
    const before = chips()[0];

    status.update(makeStatus());
    expect(chips()[0]).toBe(before);

    status.update(makeStatus({ othersHere: 2 }));
    expect(chips()[0]).not.toBe(before);
  });
});
