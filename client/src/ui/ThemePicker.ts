import { DEFAULT_THEME_COLORS } from '@idle-party-rpg/shared';
import type { OwnThemeSubmission, ServerThemeSubmissionsMessage, ThemeDefinition, ThemeDesign, ThemeSubmissionStatus } from '@idle-party-rpg/shared';
import { t, tHtml } from '../i18n';
import type { TextKey } from '../i18n/format';
import type { GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import { escapeHtml } from './ItemIcon';
import { showMapToast } from './MapToast';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';
import {
  OWN_THEME_ID, applyTheme, choiceOf, loadThemes, ownTheme, restoreTheme, sameTheme, saveOwnTheme, saveTheme, savedTheme, themesPaused,
} from './theme';
import type { ThemeChoice } from './theme';
import { mountThemeForm } from './themeForm';
import { themePreviewHtml } from './themePreview';
import { markGuestOff } from './visiting';

export const TRIAL_SECONDS = 15;
const STANDARD = 'default';

const STATUS_TEXT = {
  waiting: 'theme.sent.waiting', accepted: 'theme.sent.accepted', declined: 'theme.sent.declined', withdrawn: 'theme.sent.withdrawn',
} as const satisfies Record<ThemeSubmissionStatus, TextKey>;

function sheetHtml(title: string, className: string, body: string): string {
  return `
    <div class="player-options-modal ${className}" role="dialog" aria-label="${escapeHtml(title)}">
      <div class="player-options-header">
        <span class="player-options-title">${escapeHtml(title)}</span>
        <button type="button" class="player-options-close" aria-label="${tHtml('theme.close')}">×</button>
      </div>
      ${body}
    </div>`;
}

function openSheet(html: string, close: () => void, view: 'themes' | 'theme_editor'): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = html;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || (e.target as Element).closest('.player-options-close')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view });
  wireFocusOnInteract(overlay);
  return overlay;
}

interface Card extends Pick<ThemeDefinition, 'name' | 'description' | 'credit'> {
  key: string;
  choice: ThemeChoice | null;
}

/** The name of the saved theme, for the settings row. */
export function savedThemeName(): string {
  return savedTheme()?.design.name ?? t('theme.standard');
}

/** Where a player picks, makes and sends in themes. Returns how to close it. See docs/architecture/client.md → Themes. */
export function openThemePicker(gameClient: GameClient, onChange: () => void): () => void {
  let themes: ThemeDefinition[] | null = null;
  let loadFailed = false;
  let sent: ServerThemeSubmissionsMessage | null = null;
  let trial: { card: Card; endsAt: number; timer: ReturnType<typeof setInterval> } | null = null;
  let closeEditor: (() => void) | undefined;

  const overlay = openSheet(sheetHtml(t('theme.title'), 'theme-modal', `
    <div class="theme-body">
      <p class="theme-hint">${tHtml('theme.sub')}</p>
      <p class="theme-paused"${themesPaused() ? '' : ' hidden'}>${tHtml('theme.paused')}</p>
      <ul class="theme-list"></ul>
      <p class="theme-status" role="status"></p>
      <button type="button" class="pixel-btn theme-make"></button>
      <section class="theme-send" aria-label="${tHtml('theme.send')}" hidden>
        <h3 class="theme-heading">${tHtml('theme.send')}</h3>
        <div class="theme-send-form">
          <p class="theme-hint"></p>
          <label class="theme-check"><input type="checkbox" class="theme-show-name"> <span>${tHtml('theme.send.showName')}</span></label>
          <button type="button" class="pixel-btn theme-send-btn"></button>
        </div>
        <p class="theme-send-error" role="alert"></p>
        <ul class="theme-sent"></ul>
      </section>
    </div>
    <div class="theme-trial" hidden>
      <div class="theme-trial-text"><span role="status"></span> <span class="theme-trial-left" aria-hidden="true"></span></div>
      <div class="theme-trial-buttons">
        <button type="button" class="pixel-btn theme-undo">${tHtml('theme.undo')}</button>
        <button type="button" class="pixel-btn confirm-ok theme-keep">${tHtml('theme.keep')}</button>
      </div>
    </div>`), () => close(), 'themes');
  const find = <T extends HTMLElement>(selector: string): T => overlay.querySelector<T>(selector)!;
  const bar = find('.theme-trial');

  const cards = (): Card[] => {
    const own = ownTheme();
    return [
      { key: STANDARD, name: t('theme.standard'), choice: null },
      ...(own ? [{ key: OWN_THEME_ID, name: own.name, description: own.description, choice: { id: OWN_THEME_ID, design: own } }] : []),
      ...(themes ?? []).map(theme => ({ key: theme.id, name: theme.name, description: theme.description, credit: theme.credit, choice: choiceOf(theme) })),
    ];
  };

  const inUse = ({ key, choice }: Card): boolean => {
    if (themesPaused()) return false;
    const saved = savedTheme();
    return key === OWN_THEME_ID ? sameTheme(saved, choice) : (saved?.id ?? STANDARD) === key;
  };

  const cardHtml = (card: Card): string => {
    const used = inUse(card);
    const notes = [
      card.key === OWN_THEME_ID ? t('theme.own') : '',
      card.credit ? t('theme.by', { name: card.credit }) : '',
      card.description ?? '',
      card.choice?.design.chatSide === 'left' ? t('theme.chatLeft') : '',
    ].filter(Boolean);
    return `
      <li class="theme-card">
        ${themePreviewHtml(card.choice?.design ?? { colors: DEFAULT_THEME_COLORS })}
        <div class="theme-card-row">
          <div class="theme-card-text">
            <div class="theme-card-name">${escapeHtml(card.name)}</div>
            ${notes.map(note => `<div class="theme-card-note">${escapeHtml(note)}</div>`).join('')}
          </div>
          <button type="button" class="pixel-btn theme-use" data-theme="${escapeHtml(card.key)}"${used ? ' aria-disabled="true"' : ''} aria-label="${tHtml(used ? 'theme.inUseName' : 'theme.useName', { name: card.name })}">${tHtml(used ? 'theme.inUse' : 'theme.use')}</button>
        </div>
      </li>`;
  };

  const sentHtml = ({ id, theme, status, reason, showName }: OwnThemeSubmission): string => `
    <li class="theme-sent-row">
      <div class="theme-card-text">
        <div class="theme-card-name">${escapeHtml(theme.name)}</div>
        <div class="theme-card-note">${tHtml(STATUS_TEXT[status])}${showName ? ` · ${tHtml('theme.sent.named')}` : ''}</div>
        ${reason ? `<div class="theme-card-note">${escapeHtml(reason)}</div>` : ''}
      </div>
      ${status === 'waiting' ? `<button type="button" class="pixel-btn theme-withdraw" data-id="${escapeHtml(id)}" aria-label="${tHtml('theme.withdrawName', { name: theme.name })}">${tHtml('theme.withdraw')}</button>` : ''}
    </li>`;

  const paint = (): void => {
    const own = ownTheme();
    setHtml(find('.theme-list'), cards().map(cardHtml).join(''));
    find('.theme-status').textContent = loadFailed ? t('theme.loadFailed') : themes ? '' : t('theme.loading');
    find('.theme-make').textContent = own ? t('theme.edit') : t('theme.make');
    find('.theme-paused').hidden = !themesPaused();
    find('.theme-send').hidden = !sent || (!sent.canSubmit && sent.submissions.length === 0);
    find('.theme-send-form').hidden = !sent?.canSubmit;
    find('.theme-send-form .theme-hint').textContent = own ? t('theme.send.sub') : t('theme.send.none');
    find('.theme-check').hidden = !own;
    markGuestOff(find('.theme-send-btn'), 'theme');
    find('.theme-send-btn').hidden = !own;
    find('.theme-send-btn').textContent = own ? t('theme.send.button', { name: own.name }) : '';
    setHtml(find('.theme-sent'), (sent?.submissions ?? []).map(sentHtml).join(''));
  };
  const repaint = (): void => deferWhilePressed(overlay, paint);

  const useButton = (key: string): HTMLElement | undefined =>
    [...overlay.querySelectorAll<HTMLElement>('.theme-use')].find(btn => btn.dataset.theme === key);

  const endTrial = (keep: boolean): void => {
    if (!trial) return;
    const { card, timer } = trial;
    clearInterval(timer);
    trial = null;
    if (keep) saveTheme(card.choice);
    else restoreTheme();
    const hadFocus = bar.contains(document.activeElement);
    paint();
    if (hadFocus) useButton(card.key)?.focus({ preventScroll: true });
    bar.hidden = true;
    onChange();
  };

  const showSecondsLeft = (): void => {
    const left = Math.ceil((trial!.endsAt - Date.now()) / 1000);
    if (left <= 0) endTrial(false);
    else find('.theme-trial-left').textContent = t('theme.trial.left', { count: left });
  };

  const tryOn = (card: Card): void => {
    if (trial) clearInterval(trial.timer);
    applyTheme(card.choice);
    trial = { card, endsAt: Date.now() + TRIAL_SECONDS * 1000, timer: setInterval(showSecondsLeft, 250) };
    bar.hidden = false;
    find('.theme-trial-text [role="status"]').textContent = t('theme.trial', { name: card.name, seconds: TRIAL_SECONDS });
    showSecondsLeft();
    find('.theme-keep').focus({ preventScroll: true });
  };

  const choose = (key: string): void => {
    const card = cards().find(c => c.key === key);
    if (!card || (inUse(card) && !trial)) return;
    if (card.choice && !inUse(card)) {
      tryOn(card);
      return;
    }
    if (trial) endTrial(false);
    if (!card.choice) saveTheme(null);
    paint();
    onChange();
  };

  const editOwn = (): void => {
    endTrial(false);
    closeEditor?.();
    closeEditor = openThemeEditor(sent?.canSubmit === true, (saved) => {
      if (!saved && savedTheme()?.id === OWN_THEME_ID) saveTheme(null);
      paint();
      onChange();
      if (saved) choose(OWN_THEME_ID);
    });
  };

  const ask = (message: () => boolean): void => {
    if (!message()) showMapToast(document.body, t('theme.offline'));
  };

  overlay.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!btn) return;
    if (btn.dataset.theme) choose(btn.dataset.theme);
    else if (btn.matches('.theme-keep')) endTrial(true);
    else if (btn.matches('.theme-undo')) endTrial(false);
    else if (btn.matches('.theme-make')) editOwn();
    else if (btn.matches('.theme-withdraw')) ask(() => gameClient.sendWithdrawTheme(btn.dataset.id!));
    else if (btn.matches('.theme-send-btn')) {
      const own = ownTheme();
      if (own) ask(() => gameClient.sendSubmitTheme(own, find<HTMLInputElement>('.theme-show-name').checked));
    }
  });

  const unsubscribe = gameClient.onThemeSubmissions((message) => {
    sent = message;
    find('.theme-send-error').textContent = message.error ?? '';
    repaint();
  });
  gameClient.sendRequestThemeSubmissions();
  loadThemes().then(list => { themes = list; }, () => { loadFailed = true; }).finally(repaint);
  paint();

  let open = true;
  function close(): void {
    if (!open) return;
    open = false;
    closeEditor?.();
    endTrial(false);
    unsubscribe();
    release(overlay);
    overlay.remove();
  }
  return close;
}

const ownChoice = (design: ThemeDesign): ThemeChoice => ({ id: OWN_THEME_ID, design });

/** Work in progress outlives the window, so closing it by mistake loses nothing. */
let draft: ThemeDesign | null = null;

/** `onDone` gets null when the theme was deleted. */
function openThemeEditor(description: boolean, onDone: (saved: ThemeDesign | null) => void): () => void {
  const own = ownTheme();
  const standard: ThemeDesign = { name: t('theme.newName'), colors: DEFAULT_THEME_COLORS };
  const start = draft ?? own ?? { ...(savedTheme()?.design ?? standard), name: standard.name, description: undefined };
  const overlay = openSheet(sheetHtml(t(own ? 'theme.edit' : 'theme.make'), 'theme-editor-modal', `
    <div class="theme-body">
      <div class="theme-form-host"></div>
      <div class="theme-editor-buttons">
        <button type="button" class="pixel-btn theme-reset">${tHtml('theme.reset')}</button>
        <button type="button" class="pixel-btn theme-discard" hidden>${tHtml('theme.discard')}</button>
        ${own ? `<button type="button" class="pixel-btn danger theme-delete">${tHtml('theme.delete')}</button>` : ''}
        <button type="button" class="pixel-btn confirm-ok theme-save">${tHtml('theme.save')}</button>
      </div>
    </div>`), () => close(), 'theme_editor');
  const save = overlay.querySelector<HTMLButtonElement>('.theme-save')!;
  const form = mountThemeForm(overlay.querySelector('.theme-form-host')!, start, {
    description,
    onChange: (problems) => { save.disabled = problems.length > 0; },
  });
  const discard = overlay.querySelector<HTMLButtonElement>('.theme-discard')!;
  const offerDiscard = (): void => { discard.hidden = !own || sameTheme(ownChoice(form.design()), ownChoice(own)); };
  offerDiscard();
  overlay.addEventListener('input', () => {
    draft = form.design();
    offerDiscard();
  });

  const finish = (saved: ThemeDesign | null): void => {
    draft = null;
    saveOwnTheme(saved);
    close();
    onDone(saved);
  };
  save.addEventListener('click', () => finish(form.design()));
  overlay.querySelector('.theme-reset')!.addEventListener('click', () => {
    draft = null;
    form.set({ ...standard, name: form.design().name });
    offerDiscard();
  });
  discard.addEventListener('click', () => {
    draft = null;
    form.set(own!);
    overlay.querySelector<HTMLElement>('.theme-name')!.focus({ preventScroll: true });
    offerDiscard();
  });
  overlay.querySelector('.theme-delete')?.addEventListener('click', async () => {
    if (await confirmDialog({ title: t('theme.delete.ask'), confirmLabel: t('theme.delete'), danger: true })) finish(null);
  });

  function close(): void {
    if (!overlay.isConnected) return;
    release(overlay);
    overlay.remove();
  }
  return close;
}
