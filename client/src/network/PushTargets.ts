import { PUSH_EVENT_PARAM, PUSH_ID_PARAM, parsePushTarget } from '@idle-party-rpg/shared';
import type { PushTarget } from '@idle-party-rpg/shared';

type PushTargetListener = (target: PushTarget) => void;

/** Holds the notification a player tapped outside the game until the game can show it, through sign-in if need be. */
export class PushTargets {
  private waiting: PushTarget | null = null;
  private listener: PushTargetListener | null = null;

  /** Reads the address once and takes the parameters back out of it, so a reload doesn't repeat the trip. */
  start(): void {
    const url = new URL(window.location.href);
    const params = url.searchParams;
    if (params.has(PUSH_ID_PARAM) || params.has(PUSH_EVENT_PARAM)) {
      this.take({ id: params.get(PUSH_ID_PARAM), eventKey: params.get(PUSH_EVENT_PARAM) });
      params.delete(PUSH_ID_PARAM);
      params.delete(PUSH_EVENT_PARAM);
      history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
    navigator.serviceWorker?.addEventListener('message', ({ data }: MessageEvent) => {
      if (data?.type === 'open_notification') this.take(data);
    });
  }

  /** `listener` gets the one waiting, if any, and those that follow. */
  onTarget(listener: PushTargetListener): void {
    this.listener = listener;
    if (this.waiting) listener(this.waiting);
    this.waiting = null;
  }

  private take(raw: unknown): void {
    const target = parsePushTarget(raw);
    if (!target) return;
    if (this.listener) this.listener(target);
    else this.waiting = target;
  }
}

export const pushTargets = new PushTargets();
