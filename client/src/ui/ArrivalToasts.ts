import type { OtherPlayerState, ServerStateMessage } from '@idle-party-rpg/shared';
import { isBlockedUser } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { arrivalNoticesOn } from './arrivalNotices';
import type { Toast } from './Toast';
import { showToast } from './Toast';

export const ARRIVAL_TOAST_MS = 4000;
/** Arrivals sooner than this after a toast wait, and share the next one. */
export const ARRIVAL_GAP_MS = 20_000;
/** How long someone who left and came back isn't announced again. */
export const ARRIVAL_REPEAT_MS = 10 * 60_000;

export interface Arrival {
  username: string;
  level?: number;
  className?: string;
}

/** "Bob (Lv 12 Knight) arrived", "Bob (Lv 12 Knight) and 3 others arrived". */
export function arrivalText(arrivals: readonly Arrival[]): string {
  const [first, second] = arrivals.map(({ username, level, className }) => {
    const about = [level ? `Lv ${level}` : '', className ?? ''].filter(Boolean).join(' ');
    return about ? `${username} (${about})` : username;
  });
  if (arrivals.length === 1) return `${first} arrived`;
  if (arrivals.length === 2) return `${first} and ${second} arrived`;
  return `${first} and ${arrivals.length - 1} others arrived`;
}

function roomOf(state: ServerStateMessage): string {
  return state.party ? `${state.currentMapId}:${state.party.col}:${state.party.row}` : '';
}

function playersHere(state: ServerStateMessage): OtherPlayerState[] {
  const { party } = state;
  if (!party) return [];
  return (state.otherPlayers ?? []).filter(p => p.username !== state.username
    && p.col === party.col && p.row === party.row && (!p.mapId || p.mapId === state.currentMapId));
}

/** Says when other players walk into the player's room. See docs/architecture/client.md → Arrival toasts. */
export class ArrivalToasts {
  private room = '';
  private here = new Set<string>();
  private waiting = new Set<string>();
  private toldAt = new Map<string, number>();
  private nextAt = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private toast: Toast | null = null;
  private unsubscribe: () => void;

  constructor(private gameClient: GameClient) {
    this.unsubscribe = gameClient.subscribe(state => this.update(state, gameClient.isInitialState));
    if (gameClient.lastState) this.update(gameClient.lastState, true);
  }

  destroy(): void {
    this.unsubscribe();
    this.dropWaiting();
    this.toast?.dismiss();
  }

  private update(state: ServerStateMessage, snapshot: boolean): void {
    const present = playersHere(state);
    const before = this.here;
    const room = roomOf(state);
    const moved = room !== this.room;
    this.room = room;
    this.here = new Set(present.map(p => p.username));
    if (snapshot || moved || state.dungeon || document.hidden || !arrivalNoticesOn()) {
      this.dropWaiting();
      return;
    }
    for (const player of present) {
      if (!before.has(player.username)) this.waiting.add(player.username);
    }
    const tellable = new Set(present.filter(p => this.isWorthTelling(p, state)).map(p => p.username));
    for (const username of this.waiting) {
      if (!tellable.has(username)) this.waiting.delete(username);
    }
    this.tell(state);
  }

  private isWorthTelling(player: OtherPlayerState, state: ServerStateMessage): boolean {
    const social = state.social;
    if (isBlockedUser(player.username, social?.blockedUsers ?? {})) return false;
    if (social?.party && player.partyId === social.party.id) return false;
    const told = this.toldAt.get(player.username);
    return told === undefined || Date.now() - told >= ARRIVAL_REPEAT_MS;
  }

  private tell(state: ServerStateMessage): void {
    if (this.waiting.size === 0) return;
    const now = Date.now();
    if (now < this.nextAt) {
      this.timer ??= setTimeout(() => {
        this.timer = undefined;
        this.tellLate();
      }, this.nextAt - now);
      return;
    }
    const players = new Map(playersHere(state).map(p => [p.username, p]));
    const arrivals = [...this.waiting].map((username): Arrival => ({
      username,
      className: players.get(username)?.className,
      level: state.social?.allPlayers?.find(p => p.username === username)?.level,
    }));
    this.dropWaiting();
    for (const [username, at] of this.toldAt) {
      if (now - at >= ARRIVAL_REPEAT_MS) this.toldAt.delete(username);
    }
    for (const { username } of arrivals) this.toldAt.set(username, now);
    this.nextAt = now + ARRIVAL_GAP_MS;
    this.toast = showToast({ kind: 'arrival', key: 'arrival', text: arrivalText(arrivals), durationMs: ARRIVAL_TOAST_MS, rank: 'low' });
  }

  private tellLate(): void {
    const state = this.gameClient.lastState;
    if (state && !document.hidden && arrivalNoticesOn()) this.tell(state);
    else this.dropWaiting();
  }

  private dropWaiting(): void {
    this.waiting.clear();
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
