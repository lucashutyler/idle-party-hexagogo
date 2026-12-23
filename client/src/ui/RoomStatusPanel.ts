import type { DungeonRunInfo } from '@idle-party-rpg/shared';
import { LEVEL_DANGER_TEXT, LOCKED_DETAIL, ROOM_ICONS, actionLabel, actionShortLabel, questPipClass } from './RoomActions';
import type { RoomAction } from './RoomActions';
import { TRAINING_LABEL } from './guildHall';
import { deferWhilePressed } from './render';
import { keepFocus } from './sameControl';

export interface RoomStatus {
  zoneName: string;
  roomName: string;
  actions: RoomAction[];
  /** Players outside the viewer's party standing in the same room. */
  othersHere: number;
  /** The party is in a guild hall, where fights pay nothing. */
  training?: boolean;
  dungeonRun?: Pick<DungeonRunInfo, 'name' | 'floor' | 'totalFloors'>;
}

interface Chip {
  icon: string;
  label: string;
  /** Shown under the round chip where `label` is hidden (mobile). */
  short: string;
  /** Stands in for the label where labels are hidden (mobile). */
  badge?: string;
  detail?: string;
  /** A travel chip's monster level, shown where labels are. */
  level?: string;
  levelDanger?: boolean;
  pip?: string;
  locked?: boolean;
  /** Can't be used yet; a tap says why. */
  waiting?: boolean;
  onClick?: () => void;
}

/** What the party's current room offers, as tappable chips over the map. */
export class RoomStatusPanel {
  private el: HTMLElement;
  private onAction: (action: RoomAction) => void;
  private onShowRoom: () => void;
  private chips: Chip[] = [];
  private renderedKey: string | null = null;

  constructor(parent: HTMLElement, onAction: (action: RoomAction) => void, onShowRoom: () => void) {
    this.onAction = onAction;
    this.onShowRoom = onShowRoom;

    this.el = document.createElement('div');
    this.el.className = 'room-status';
    this.el.style.display = 'none';
    const stop = (e: Event) => { e.stopPropagation(); };
    for (const ev of ['pointerdown', 'mousedown', 'click', 'touchstart'] as const) {
      this.el.addEventListener(ev, stop);
    }
    this.el.addEventListener('click', (e) => {
      const chipEl = (e.target as HTMLElement).closest('[data-chip-index]');
      if (chipEl) this.chips[Number(chipEl.getAttribute('data-chip-index'))]?.onClick?.();
    });
    parent.appendChild(this.el);
  }

  get element(): HTMLElement {
    return this.el;
  }

  update(status: RoomStatus | null): void {
    deferWhilePressed(this.el, () => this.apply(status));
  }

  private apply(status: RoomStatus | null): void {
    const key = status ? JSON.stringify(status) : null;
    if (key === this.renderedKey) return;
    this.renderedKey = key;

    if (!status) {
      this.chips = [];
      this.el.style.display = 'none';
      this.el.replaceChildren();
      return;
    }

    this.chips = this.buildChips(status);
    this.el.style.display = '';
    this.el.dataset.empty = this.chips.length === 0 ? '1' : '0';

    const header = document.createElement('div');
    header.className = 'room-status-header';
    header.textContent = `${status.zoneName} · ${status.roomName}`;

    const list = document.createElement('div');
    list.className = 'room-status-chips';
    this.chips.forEach((chip, i) => list.appendChild(this.renderChip(chip, i)));

    keepFocus(this.el, () => this.el.replaceChildren(header, list));
  }

  private buildChips(status: RoomStatus): Chip[] {
    const chips: Chip[] = status.actions.map(action => ({
      icon: action.icon,
      label: actionLabel(action),
      short: actionShortLabel(action),
      badge: action.locked ? ROOM_ICONS.lock : action.waitBadge,
      detail: action.locked ? LOCKED_DETAIL : action.danger ? `${action.detail} · ${LEVEL_DANGER_TEXT}` : action.detail,
      level: action.kind === 'travel' && !action.locked ? action.detail : action.blocked,
      levelDanger: !action.locked && action.danger,
      pip: questPipClass(action),
      locked: action.locked,
      waiting: action.blocked !== undefined,
      onClick: () => this.onAction(action),
    }));
    if (status.training) {
      chips.push({ icon: ROOM_ICONS.hall, label: TRAINING_LABEL, short: TRAINING_LABEL, detail: 'Fights here pay nothing', onClick: () => this.onShowRoom() });
    }
    if (status.othersHere > 0) {
      const n = status.othersHere;
      chips.push({
        icon: ROOM_ICONS.players,
        label: `${n} ${n === 1 ? 'player' : 'players'} here`,
        short: 'Players',
        badge: String(n),
        onClick: () => this.onShowRoom(),
      });
    }
    if (status.dungeonRun) {
      const { name, floor, totalFloors } = status.dungeonRun;
      chips.push({
        icon: ROOM_ICONS.dungeon,
        label: `${name} · Floor ${floor}/${totalFloors}`,
        short: 'Floor',
        badge: `${floor}/${totalFloors}`,
      });
    }
    return chips;
  }

  private renderChip(chip: Chip, index: number): HTMLElement {
    const el = document.createElement(chip.onClick ? 'button' : 'div');
    el.className = chip.onClick ? 'room-status-chip' : 'room-status-chip room-status-chip-static';
    if (chip.locked) el.classList.add('room-status-chip-locked');
    if (chip.waiting) el.classList.add('room-status-chip-waiting');
    if (chip.onClick) {
      (el as HTMLButtonElement).type = 'button';
      el.dataset.chipIndex = String(index);
    }
    const description = chip.detail ? `${chip.label} · ${chip.detail}` : chip.label;
    el.title = description;

    const name = document.createElement('span');
    name.className = 'visually-hidden';
    name.textContent = description;

    const icon = document.createElement('span');
    icon.className = chip.pip ? `room-status-chip-icon ${chip.pip}` : 'room-status-chip-icon';
    icon.textContent = chip.icon;
    icon.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.className = 'room-status-chip-label';
    label.textContent = chip.label;
    label.setAttribute('aria-hidden', 'true');

    const short = document.createElement('span');
    short.className = 'room-status-chip-short';
    short.textContent = chip.short;
    short.setAttribute('aria-hidden', 'true');
    el.append(name, icon, label, short);

    if (chip.level) {
      const level = document.createElement('span');
      level.className = 'room-status-chip-level';
      if (chip.levelDanger) level.dataset.danger = '1';
      level.textContent = chip.level;
      level.setAttribute('aria-hidden', 'true');
      el.appendChild(level);
    }

    if (chip.badge) {
      const badge = document.createElement('span');
      badge.className = 'room-status-chip-badge';
      badge.textContent = chip.badge;
      badge.setAttribute('aria-hidden', 'true');
      el.appendChild(badge);
    }
    return el;
  }
}
