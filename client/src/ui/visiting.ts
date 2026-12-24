import { guestRefusalText } from '@idle-party-rpg/shared';
import type { GuestRefusal, ServerStateMessage, VisitingInfo } from '@idle-party-rpg/shared';
import { t } from '../i18n';
import { getSession } from '../network/AuthClient';
import type { GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import { escapeHtml } from './ItemIcon';
import { showMapToast } from './MapToast';
import { deferWhilePressed, setHtml } from './render';
import { shareHeight } from './shareHeight';

/** The guest's own world. Set once per page: going to or from a visit always loads another one. */
let homeName: string | undefined;

export function setVisitingFrom(name: string | undefined): void {
  homeName = name;
}

export function isVisiting(): boolean {
  return homeName !== undefined;
}

/** Why a guest can't do this here, or null for everybody else. */
export function guestRefusal(kind: GuestRefusal): string | null {
  return homeName === undefined ? null : guestRefusalText(kind, homeName);
}

/** Attributes for a control guests can't use, or nothing for everybody else. A tap on it says why: see `installGuestGuard`. */
export function guestOff(kind: GuestRefusal): string {
  const why = guestRefusal(kind);
  return why === null ? '' : ` aria-disabled="true" data-guest-off="${kind}" title="${escapeHtml(why)}"`;
}

export function markGuestOff(control: HTMLElement | null, kind: GuestRefusal): void {
  const why = guestRefusal(kind);
  if (!control || why === null) return;
  control.setAttribute('aria-disabled', 'true');
  control.dataset.guestOff = kind;
  control.title = why;
}

/** Answers taps on what `guestOff` marked before any screen sees them. */
export function installGuestGuard(): () => void {
  const onClick = (e: MouseEvent): void => {
    const kind = (e.target as Element | null)?.closest?.<HTMLElement>('[data-guest-off]')?.dataset.guestOff;
    const why = kind && guestRefusal(kind as GuestRefusal);
    if (!why) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    showMapToast(document.body, why);
  };
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}

/** A refusal can come after the gate's window was closed. While it is open, it shows them itself. */
export function showTripRefusals(gameClient: GameClient): void {
  gameClient.onServerError((message, code) => {
    if (code === 'world_refused' && !document.querySelector('.gate-modal')) showMapToast(document.body, message);
  });
}

/** Calls `onOver` once when the visit ended while this page had no connection: the server then refuses the socket without a reason. */
export function watchVisit(gameClient: GameClient, onOver: () => void): void {
  let isAsking = false;
  const unsubscribe = gameClient.onConnection((connected) => {
    if (connected || isAsking) return;
    isAsking = true;
    getSession().then((session) => {
      // An answer without the field is an error page's.
      if (typeof session.authenticated !== 'boolean' || session.visiting) return;
      unsubscribe();
      onOver();
    }).catch(() => { /* the server is away: the next try asks again */ }).finally(() => { isAsking = false; });
  });
}

/** The bar stays usable over the question it opens. */
let isAskingToReturn = false;

/** Asks first. True once the server has been told. */
export async function returnHome(gameClient: GameClient): Promise<boolean> {
  if (homeName === undefined || isAskingToReturn) return false;
  isAskingToReturn = true;
  const isSure = await confirmDialog({
    title: t('worlds.return.title', { world: homeName }),
    body: t('worlds.return.text'),
    confirmLabel: t('worlds.returnTo', { world: homeName }),
    cancelLabel: t('worlds.stay'),
  }).finally(() => { isAskingToReturn = false; });
  if (!isSure) return false;
  if (gameClient.sendLeaveVisit()) {
    showMapToast(document.body, t('worlds.onTheWay', { world: homeName }));
    return true;
  }
  showMapToast(document.body, t('worlds.gate.noAnswer'));
  return false;
}

/** Over every screen for as long as the visit lasts, in the place of the test server's bar: a test server has no links. */
export function showVisitingBar(gameClient: GameClient, { worldName, homeName: home }: VisitingInfo, host: HTMLElement = document.body): void {
  host.querySelector('.visiting-bar')?.remove();
  const bar = document.createElement('section');
  bar.className = 'visiting-bar';
  bar.setAttribute('aria-label', t('worlds.bar.label'));
  bar.innerHTML = `<span class="visiting-bar-text" role="status"></span><button type="button">${escapeHtml(t('worlds.bar.return'))}</button>`;
  const text = bar.querySelector('span')!;
  const show = (state?: ServerStateMessage): void => {
    const endsSoon = state?.visiting?.endsSoon === true;
    const words = endsSoon ? t('worlds.bar.endsSoon', { world: home }) : t('worlds.bar', { world: worldName });
    deferWhilePressed(bar, () => {
      text.classList.toggle('visiting-bar-long', endsSoon);
      setHtml(text, escapeHtml(words));
    });
  };
  show(gameClient.lastState ?? undefined);
  bar.querySelector('button')!.addEventListener('click', () => { void returnHome(gameClient); });
  document.documentElement.dataset.visiting = '';
  host.append(bar);
  shareHeight(bar, '--visiting-bar-height');
  gameClient.subscribe(show);
}
