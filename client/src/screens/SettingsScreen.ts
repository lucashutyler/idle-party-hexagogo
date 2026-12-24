import type { Screen } from './ScreenManager';
import { logout } from '../network/AuthClient';
import { bringToFront, release, wireFocusOnInteract } from '../ui/ModalStack';
import type { GameClient } from '../network/GameClient';
import { renderNotificationPreferences } from '../ui/NotificationPreferences';
import { RARITY_COLORS, escapeHtml, rarityLabel } from '../ui/ItemIcon';
import { COLOR_VISIONS, savedColorVision, setColorVision } from '../ui/colorVision';
import type { ColorVisionId } from '../ui/colorVision';
import { deferWhilePressed, setHtml } from '../ui/render';
import type { AnalyticsView, AutoRetreatPct, PrivacySettings } from '@idle-party-rpg/shared';
import { AUTO_RETREAT_OPTIONS, DEFAULT_COMBAT_PREFS, DEFAULT_PRIVACY, GAME_VERSION } from '@idle-party-rpg/shared';
import { autoRetreatLine, formatPct } from '../combat/ForecastFormat';
import { confirmDialog } from '../ui/ConfirmDialog';
import { helpHtml, helpTopics } from '../ui/HelpTopics';
import { ARRIVAL_NOTICE_OPTIONS, savedArrivalNotices, setArrivalNotices } from '../ui/arrivalNotices';
import type { ArrivalNoticesId } from '../ui/arrivalNotices';
import { PARTY_SUGGESTION_OPTIONS, savedPartySuggestions, setPartySuggestions } from '../ui/partySuggestions';
import type { PartySuggestionsId } from '../ui/partySuggestions';
import { PRIVACY_ROWS, privacyChange, privacyChoice } from '../ui/privacySettings';
import { showMapToast } from '../ui/MapToast';
import { DAMAGE_NUMBER_OPTIONS, savedDamageNumbers, setDamageNumbers } from '../ui/damageNumbers';
import type { DamageNumbersId } from '../ui/damageNumbers';
import { savedGearEffects, setGearEffects } from '../ui/gearEffects';
import type { GearEffectsId } from '../ui/gearEffects';
import { savedEmotes, setEmotes } from '../ui/emoteSetting';
import type { EmotesId } from '../ui/emoteSetting';
import { MOTION_OPTIONS, savedMotion, setMotion } from '../ui/motion';
import type { MotionId } from '../ui/motion';
import { openThemePicker, savedThemeName } from '../ui/ThemePicker';
import { TEXT_SIZES, savedTextSize, setTextSize } from '../ui/textSize';
import type { TextSizeId } from '../ui/textSize';
import { openRedeemCode } from '../ui/RedeemCodeWindow';
import { noteScreenOpened } from '../ui/screenOpened';
import { changeLocale, currentLocale, localeChoices, t, tHtml } from '../i18n';
import type { TextKey } from '../i18n/format';
import { markGuestOff } from '../ui/visiting';

function settingsRow(id: string, glyph: string, title: string, sub: string, extraClass = '', attrs = ''): string {
  return `
    <button type="button" class="ui-row settings-row${extraClass}" id="${id}"${attrs ? ` ${attrs}` : ''}>
      <span class="ui-row-media settings-row-glyph" aria-hidden="true">${glyph}</span>
      <span class="ui-row-main">
        <span class="ui-row-title">${title}</span>
        <span class="ui-row-sub">${sub}</span>
      </span>
      <span class="settings-row-chevron" aria-hidden="true">›</span>
    </button>
  `;
}

function settingsLinkRow(href: string, glyph: string, title: string, sub: string): string {
  return `
    <a class="ui-row settings-row" href="${href}" target="_blank" rel="noopener">
      <span class="ui-row-media settings-row-glyph" aria-hidden="true">${glyph}</span>
      <span class="ui-row-main">
        <span class="ui-row-title">${title}</span>
        <span class="ui-row-sub">${sub}</span>
      </span>
      <span class="settings-row-chevron" aria-hidden="true">›</span>
    </a>
  `;
}

function deviceOptionRow(key: string, label: string, options: readonly { id: string; label: string }[], current: string, desc: string, extra = ''): string {
  const buttons = options.map(option => {
    const on = option.id === current;
    return `<button type="button" class="settings-seg-btn${on ? ' active' : ''}" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-choice="${option.id}">${option.label}</button>`;
  }).join('');
  return `
    <li class="settings-option-row settings-option-row-${key}">
      <div class="settings-option-label" id="po-${key}-label">${label}</div>
      <div class="settings-segmented" role="radiogroup" aria-labelledby="po-${key}-label">${buttons}</div>
      ${extra}
      <div class="settings-option-desc">${desc}</div>
    </li>
  `;
}

const COLOR_VISION_LABELS = {
  off: 'settings.colours.off',
  redgreen: 'settings.colours.redgreen',
  blueyellow: 'settings.colours.blueyellow',
} as const satisfies Record<ColorVisionId, TextKey>;

function colorVisionRow(): string {
  const options = COLOR_VISIONS.map(id => ({ id, label: tHtml(COLOR_VISION_LABELS[id]) }));
  const samples = Object.entries(RARITY_COLORS).map(([rarity, color]) =>
    `<li style="color:${color}"><span class="rarity-swatch-chip" data-rarity="${rarity}" aria-hidden="true"></span>${rarityLabel(rarity)}</li>`).join('');
  return deviceOptionRow('colours', tHtml('settings.colours'), options, savedColorVision(), tHtml('settings.colours.sub'),
    `<ul class="rarity-swatches">${samples}</ul>`);
}

function themeRow(): string {
  return `
    <li class="settings-option-row settings-option-row-theme">
      <div class="settings-option-label">${tHtml('settings.theme')}</div>
      <div class="theme-setting">
        <span class="theme-setting-name">${escapeHtml(savedThemeName())}</span>
        <button type="button" class="pixel-btn theme-choose">${tHtml('settings.theme.choose')}</button>
      </div>
      <div class="settings-option-desc">${tHtml('settings.theme.sub')}</div>
    </li>
  `;
}

export class SettingsScreen implements Screen {
  private container: HTMLElement;
  private optionsOverlay: HTMLElement | null = null;
  private optionsUnsubscribe?: () => void;
  private notifPrefsOverlay: HTMLElement | null = null;
  private privacyOverlay: HTMLElement | null = null;
  private privacyUnsubscribe?: () => void;
  private patchNotesOverlay: HTMLElement | null = null;
  private patchNotesLoading = false;
  private helpOverlay: HTMLElement | null = null;
  private rowsUnsubscribe?: () => void;
  private closeRedeemCode?: () => void;
  private closeThemePicker?: () => void;

  private isEventAbsent: (eventKey: string) => boolean = () => false;
  private onOpenLeaderboard?: () => void;
  private arena?: { exists: () => boolean; open: () => void };

  constructor(containerId: string, private gameClient: GameClient, private hasDice: () => boolean = () => false, private hasInn: () => boolean = () => false, private hasHomes: () => boolean = () => false, private hasWorldGate: () => boolean = () => false, private hasGuildHall: () => boolean = () => false) {
    const el = document.getElementById(containerId);
    if (!el) throw new Error(`Screen container #${containerId} not found`);
    this.container = el;

    this.container.innerHTML = `
      <div class="settings-content">
        <div class="settings-page">
          <h1 class="settings-title">${tHtml('settings.title')}</h1>
          <div class="ui-section-label">${tHtml('settings.game')}</div>
          <div class="settings-group">
            ${settingsRow('btn-help', '❓', tHtml('settings.help'), tHtml('settings.help.sub'))}
            ${settingsRow('btn-codex', '📖', tHtml('settings.codex'), tHtml('settings.codex.sub'), '', 'data-codex="home" hidden')}
            ${settingsRow('btn-leaderboard', '🏆', tHtml('settings.leaderboard'), tHtml('settings.leaderboard.sub'))}
            ${settingsRow('btn-arena', '🏟️', tHtml('settings.arena'), tHtml('settings.arena.sub'), '', 'hidden')}
            ${settingsRow('btn-redeem-code', '🎁', tHtml('settings.redeem'), tHtml('settings.redeem.sub'))}
            ${settingsRow('btn-player-options', '⚔️', tHtml('settings.options'), '')}
            ${settingsRow('btn-notifications', '🔔', tHtml('settings.notifications'), tHtml('settings.notifications.sub'))}
            ${settingsRow('btn-privacy', '🛡️', tHtml('settings.privacy'), tHtml('settings.privacy.sub'))}
          </div>
          <div class="ui-section-label">${tHtml('settings.about')}</div>
          <div class="settings-group">
            ${settingsRow('btn-patch-notes', '📜', tHtml('settings.patchNotes'), tHtml('settings.patchNotes.sub', { version: GAME_VERSION }))}
            ${settingsLinkRow('/privacy.html', '🔒', tHtml('settings.privacyNotice'), tHtml('settings.privacyNotice.sub'))}
            ${settingsLinkRow('/terms.html', '📄', tHtml('settings.terms'), tHtml('settings.terms.sub'))}
          </div>
          <div class="ui-section-label">${tHtml('settings.account')}</div>
          <div class="settings-group">
            ${settingsRow('btn-sign-out', '🚪', tHtml('settings.signOut'), '', ' settings-row-danger')}
          </div>
        </div>
      </div>
    `;

    this.container.querySelector('#btn-help')!.addEventListener('click', () => this.openHelp());
    this.container.querySelector('#btn-leaderboard')!.addEventListener('click', () => this.onOpenLeaderboard?.());
    this.container.querySelector('#btn-arena')!.addEventListener('click', () => this.arena?.open());
    this.container.querySelector('#btn-redeem-code')!.addEventListener('click', () => {
      this.closeRedeemCode?.();
      this.closeRedeemCode = openRedeemCode();
    });
    this.container.querySelector('#btn-player-options')!.addEventListener('click', () => this.openPlayerOptions());
    this.container.querySelector('#btn-notifications')!.addEventListener('click', () => this.openNotificationPreferences());
    this.container.querySelector('#btn-privacy')!.addEventListener('click', () => this.openPrivacy());
    this.container.querySelector('#btn-patch-notes')!.addEventListener('click', () => void this.openPatchNotes());

    const btnSignOut = this.container.querySelector('#btn-sign-out') as HTMLButtonElement;
    btnSignOut.addEventListener('click', async () => {
      if (!await confirmDialog({ title: t('settings.signOut.ask'), confirmLabel: t('settings.signOut'), danger: true })) return;
      btnSignOut.disabled = true;
      btnSignOut.querySelector('.ui-row-title')!.textContent = t('settings.signOut.busy');
      try {
        await logout();
      } finally {
        window.location.reload();
      }
    });
  }

  /** Which notifications this world never sends. */
  setAbsentEvents(isAbsent: (eventKey: string) => boolean): void {
    this.isEventAbsent = isAbsent;
  }

  setOnOpenLeaderboard(open: () => void): void {
    this.onOpenLeaderboard = open;
  }

  /** A guest's own world keeps what is tied to an account. */
  setVisiting(): void {
    markGuestOff(this.container.querySelector('#btn-redeem-code'), 'gift');
  }

  setArena(arena: { exists: () => boolean; open: () => void }): void {
    this.arena = arena;
  }

  openHelp(): void {
    if (this.helpOverlay) bringToFront(this.helpOverlay);
    else this.helpOverlay = this.mountSheet('Help', 'help-modal', helpHtml(helpTopics(this.hasDice(), this.hasInn(), this.hasHomes(), this.hasWorldGate(), this.hasGuildHall())), () => this.closeHelp(), 'help');
    noteScreenOpened('help');
  }

  private closeHelp(): void {
    if (!this.helpOverlay) return;
    release(this.helpOverlay);
    this.helpOverlay.remove();
    this.helpOverlay = null;
  }

  openPlayerOptions(): void {
    if (this.optionsOverlay) {
      bringToFront(this.optionsOverlay);
      return;
    }

    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal" role="dialog" aria-label="Player Options">
        <div class="player-options-header">
          <span class="player-options-title">Player Options</span>
          <button class="player-options-close" aria-label="Close">×</button>
        </div>
        <ul class="settings-options-list">
          ${this.renderAutoRetreatRow()}
          ${deviceOptionRow('text', 'Text size', TEXT_SIZES, savedTextSize(), 'Saved on this device.')}
          ${colorVisionRow()}
          ${themeRow()}
          ${deviceOptionRow('gear-effects', tHtml('settings.gearEffects'), [{ id: 'on', label: tHtml('settings.gearEffects.on') }, { id: 'off', label: tHtml('settings.gearEffects.off') }], savedGearEffects(), tHtml('settings.gearEffects.sub'))}
          ${deviceOptionRow('emotes', tHtml('settings.emotes'), [{ id: 'on', label: tHtml('settings.emotes.on') }, { id: 'off', label: tHtml('settings.emotes.off') }], savedEmotes(), tHtml('settings.emotes.sub'))}
          ${deviceOptionRow('numbers', 'Damage numbers', DAMAGE_NUMBER_OPTIONS, savedDamageNumbers(), 'Show damage, healing and shield amounts over fighters. Words like DODGE always show. Saved on this device.')}
          ${deviceOptionRow('motion', 'Motion', MOTION_OPTIONS, savedMotion(), "Reduced turns off shaking, flashes and most movement. Auto follows your device's own setting. Saved on this device.")}
          ${deviceOptionRow('arrivals', 'Room arrivals', ARRIVAL_NOTICE_OPTIONS, savedArrivalNotices(), 'Say when another player walks into your room. Saved on this device.')}
          ${deviceOptionRow('suggestions', 'Party suggestions', PARTY_SUGGESTION_OPTIONS, savedPartySuggestions(), "On the map, offer to invite players in your room when neither of you is in a party. Saved on this device.")}
          ${deviceOptionRow('cutscenes', tHtml('settings.cutscenes'), [{ id: 'on', label: tHtml('settings.cutscenes.on') }, { id: 'off', label: tHtml('settings.cutscenes.off') }], this.cutsceneChoice(), tHtml('settings.cutscenes.sub'))}
          ${this.languageRow()}
        </ul>
      </div>
    `;
    document.body.appendChild(overlay);
    this.optionsOverlay = overlay;

    const close = () => this.closePlayerOptions();

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    overlay.querySelector('.player-options-close')!.addEventListener('click', close);
    this.optionsUnsubscribe = this.gameClient.subscribe(() => {
      this.refreshAutoRetreatNote(overlay);
      deferWhilePressed(overlay, () => this.markCutsceneChoice(overlay));
    });

    this.wireSegments(overlay.querySelector('.settings-option-row-retreat'), btn =>
      this.gameClient.sendSetCombatPrefs(Number(btn.dataset.retreat) as AutoRetreatPct));
    this.wireSegments(overlay.querySelector('.settings-option-row-text'), btn => setTextSize(btn.dataset.choice as TextSizeId));
    this.wireSegments(overlay.querySelector('.settings-option-row-colours'), btn => setColorVision(btn.dataset.choice as ColorVisionId));
    this.wireSegments(overlay.querySelector('.settings-option-row-numbers'), btn => setDamageNumbers(btn.dataset.choice as DamageNumbersId));
    this.wireSegments(overlay.querySelector('.settings-option-row-gear-effects'), btn => setGearEffects(btn.dataset.choice as GearEffectsId));
    this.wireSegments(overlay.querySelector('.settings-option-row-emotes'), btn => setEmotes(btn.dataset.choice as EmotesId));
    this.wireSegments(overlay.querySelector('.settings-option-row-motion'), btn => setMotion(btn.dataset.choice as MotionId));
    this.wireSegments(overlay.querySelector('.settings-option-row-arrivals'), btn => setArrivalNotices(btn.dataset.choice as ArrivalNoticesId));
    this.wireSegments(overlay.querySelector('.settings-option-row-suggestions'), btn => setPartySuggestions(btn.dataset.choice as PartySuggestionsId));

    this.wireSegments(overlay.querySelector('.settings-option-row-cutscenes'), (btn) => {
      if (this.gameClient.sendSetCutsceneAutoplay(btn.dataset.choice === 'on')) return;
      this.markCutsceneChoice(overlay);
      showMapToast(document.body, t('settings.cutscenes.offline'));
    });

    overlay.querySelector('.theme-choose')!.addEventListener('click', () => {
      this.closeThemePicker?.();
      this.closeThemePicker = openThemePicker(this.gameClient, () => {
        overlay.querySelector('.theme-setting-name')!.textContent = savedThemeName();
      });
    });

    this.wireSegments(overlay.querySelector('.settings-option-row-language'), btn => changeLocale(btn.dataset.choice!));

    bringToFront(overlay, close, { view: 'options' });
    wireFocusOnInteract(overlay);
  }

  private cutsceneChoice(): 'on' | 'off' {
    return this.gameClient.lastState?.cutscenes?.autoPlay === false ? 'off' : 'on';
  }

  private markCutsceneChoice(overlay: HTMLElement): void {
    const choice = this.cutsceneChoice();
    for (const btn of overlay.querySelectorAll<HTMLButtonElement>('.settings-option-row-cutscenes .settings-seg-btn')) {
      this.markSegment(btn, btn.dataset.choice === choice);
    }
  }

  /** Shown once players can choose between languages. */
  private languageRow(): string {
    const choices = localeChoices();
    return choices.length === 0
      ? ''
      : deviceOptionRow('language', tHtml('settings.language'), choices, currentLocale().id, tHtml('settings.language.sub'));
  }

  private closePlayerOptions(): void {
    this.optionsUnsubscribe?.();
    this.optionsUnsubscribe = undefined;
    this.closeThemePicker?.();
    this.closeThemePicker = undefined;
    if (!this.optionsOverlay) return;
    release(this.optionsOverlay);
    this.optionsOverlay.remove();
    this.optionsOverlay = null;
  }

  /** The owner's policy and this player's role can change while the window is open. */
  private refreshAutoRetreatNote(overlay: HTMLElement): void {
    const row = overlay.querySelector('.settings-option-row-retreat');
    if (!row) return;
    const current = row.querySelector('.settings-option-note');
    const next = this.autoRetreatNote();
    if ((current?.outerHTML ?? '') === next) return;
    current?.remove();
    if (next) row.insertAdjacentHTML('beforeend', next);
  }

  private renderAutoRetreatRow(): string {
    const current = this.gameClient.lastState?.character?.combatPrefs?.autoRetreatBelowPct
      ?? DEFAULT_COMBAT_PREFS.autoRetreatBelowPct;
    const buttons = AUTO_RETREAT_OPTIONS.map(pct => {
      const on = pct === current;
      return `<button type="button" class="settings-seg-btn${on ? ' active' : ''}" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-retreat="${pct}">`
        + `${pct === 0 ? 'Off' : formatPct(pct)}</button>`;
    }).join('');
    return `
      <li class="settings-option-row settings-option-row-retreat">
        <div class="settings-option-label" id="po-retreat-label">Auto-retreat</div>
        <div class="settings-segmented" role="radiogroup" aria-labelledby="po-retreat-label">${buttons}</div>
        <div class="settings-option-desc">Leave overworld fights when your party's chance to win is below this. Dungeons are not affected.</div>
        ${this.autoRetreatNote()}
      </li>
    `;
  }

  /** Non-owners follow their party owner's setting. */
  private autoRetreatNote(): string {
    const state = this.gameClient.lastState;
    const party = state?.social?.party;
    const me = party?.members.find(m => m.username === state?.username);
    if (!party || !me || me.role === 'owner') return '';
    const policy = party.autoRetreat ? ` (${autoRetreatLine(party.autoRetreat.belowPct).replace('Auto-retreat: ', '')})` : '';
    return `<div class="settings-option-note">Your party owner's setting is used${policy}.</div>`;
  }

  private wireSegments(row: Element | null, onSelect: (btn: HTMLButtonElement) => void): void {
    const group = row?.querySelector<HTMLElement>('.settings-segmented');
    if (!group) return;
    const buttons = [...group.querySelectorAll<HTMLButtonElement>('.settings-seg-btn')];
    const select = (btn: HTMLButtonElement): void => {
      if (btn.getAttribute('aria-checked') === 'true') return;
      for (const b of buttons) this.markSegment(b, b === btn);
      onSelect(btn);
    };
    group.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.settings-seg-btn');
      if (btn) select(btn);
    });
    group.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (step === 0) return;
      e.preventDefault();
      const current = buttons.findIndex(b => b.getAttribute('aria-checked') === 'true');
      const next = buttons[(current + step + buttons.length) % buttons.length];
      select(next);
      next.focus();
    });
  }

  private markSegment(btn: HTMLButtonElement, on: boolean): void {
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-checked', String(on));
    btn.tabIndex = on ? 0 : -1;
  }

  private openNotificationPreferences(): void {
    if (this.notifPrefsOverlay) {
      bringToFront(this.notifPrefsOverlay);
      return;
    }

    const overlay = this.mountSheet('Notifications', 'notif-prefs-modal', '<div class="notif-prefs-body"></div>', () => this.closeNotificationPreferences(), 'notification_settings');
    this.notifPrefsOverlay = overlay;
    renderNotificationPreferences(overlay.querySelector('.notif-prefs-body') as HTMLElement, this.gameClient, this.isEventAbsent);
  }

  private closeNotificationPreferences(): void {
    if (!this.notifPrefsOverlay) return;
    release(this.notifPrefsOverlay);
    this.notifPrefsOverlay.remove();
    this.notifPrefsOverlay = null;
  }

  openPrivacy(): void {
    if (this.privacyOverlay) {
      bringToFront(this.privacyOverlay);
      return;
    }
    const current = (): PrivacySettings => this.gameClient.lastState?.social?.privacy ?? DEFAULT_PRIVACY;
    const rows = PRIVACY_ROWS.map(row => deviceOptionRow(row.key, row.label, row.options, privacyChoice(current(), row.key), row.desc)).join('');
    const overlay = this.mountSheet('Privacy', 'privacy-modal', `<ul class="settings-options-list">${rows}</ul>`, () => this.closePrivacy(), 'privacy');
    this.privacyOverlay = overlay;

    let known = JSON.stringify(current());
    const paint = (): void => {
      for (const { key } of PRIVACY_ROWS) {
        const choice = privacyChoice(current(), key);
        for (const btn of overlay.querySelectorAll<HTMLButtonElement>(`.settings-option-row-${key} .settings-seg-btn`)) {
          this.markSegment(btn, btn.dataset.choice === choice);
        }
      }
    };
    for (const { key } of PRIVACY_ROWS) {
      this.wireSegments(overlay.querySelector(`.settings-option-row-${key}`), (btn) => {
        if (this.gameClient.sendSetPrivacy(privacyChange(key, btn.dataset.choice!))) return;
        paint();
        showMapToast(document.body, 'Not connected. Your privacy setting wasn\'t changed.');
      });
    }
    this.privacyUnsubscribe = this.gameClient.subscribe(() => {
      const next = JSON.stringify(current());
      if (next === known) return;
      known = next;
      deferWhilePressed(overlay, paint);
    });
  }

  private closePrivacy(): void {
    this.privacyUnsubscribe?.();
    this.privacyUnsubscribe = undefined;
    if (!this.privacyOverlay) return;
    release(this.privacyOverlay);
    this.privacyOverlay.remove();
    this.privacyOverlay = null;
  }

  private async openPatchNotes(): Promise<void> {
    if (this.patchNotesOverlay) {
      bringToFront(this.patchNotesOverlay);
      return;
    }
    if (this.patchNotesLoading) return;

    this.patchNotesLoading = true;
    const body = await this.patchNotesHtml();
    if (!this.patchNotesLoading) return;
    this.patchNotesLoading = false;
    this.patchNotesOverlay = this.mountSheet('Patch Notes', 'patch-notes-modal', body, () => this.closePatchNotes(), 'patch_notes');
  }

  private async patchNotesHtml(): Promise<string> {
    try {
      const { PATCH_NOTES } = await import('./PatchNotes');
      const entries = PATCH_NOTES.map(p => `
        <div class="patch-note-entry">
          <div class="patch-note-version">${escapeHtml(p.version)}</div>
          <ul class="patch-note-items">
            ${p.notes.map(n => `<li>${escapeHtml(n)}</li>`).join('')}
          </ul>
        </div>
      `).join('');
      return `<div class="patch-notes-list" role="group" aria-label="Changes" tabindex="0">${entries}</div>`;
    } catch {
      return '<div class="ui-empty">The patch notes could not be loaded. Check your connection and try again.</div>';
    }
  }

  private closePatchNotes(): void {
    if (!this.patchNotesOverlay) return;
    release(this.patchNotesOverlay);
    this.patchNotesOverlay.remove();
    this.patchNotesOverlay = null;
  }

  private mountSheet(title: string, modalClass: string, bodyHtml: string, close: () => void, view: AnalyticsView): HTMLElement {
    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal ${modalClass}" role="dialog" aria-label="${escapeHtml(title)}">
        <div class="player-options-header">
          <span class="player-options-title">${escapeHtml(title)}</span>
          <button type="button" class="player-options-close" aria-label="Close">×</button>
        </div>
        ${bodyHtml}
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    overlay.querySelector('.player-options-close')!.addEventListener('click', close);
    bringToFront(overlay, close, { view });
    wireFocusOnInteract(overlay);
    return overlay;
  }

  private paintRows(): void {
    const state = this.gameClient.lastState;
    const pct = state?.character?.combatPrefs?.autoRetreatBelowPct ?? DEFAULT_COMBAT_PREFS.autoRetreatBelowPct;
    const codex = this.container.querySelector<HTMLElement>('#btn-codex');
    if (codex) codex.hidden = !state?.character?.codexVersion;
    this.container.querySelector<HTMLElement>('#btn-arena')!.hidden = !this.arena?.exists();
    const options = this.container.querySelector('#btn-player-options .ui-row-sub');
    if (options) setHtml(options, pct ? tHtml('settings.options.retreatBelow', { percent: formatPct(pct) }) : tHtml('settings.options.retreatOff'));
    const account = this.container.querySelector('#btn-sign-out .ui-row-sub');
    if (account) setHtml(account, state?.username ? tHtml('settings.signOut.signedInAs', { name: state.username }) : tHtml('settings.signOut.sub'));
  }

  onActivate(): void {
    this.paintRows();
    this.rowsUnsubscribe?.();
    this.rowsUnsubscribe = this.gameClient.subscribe(() => {
      deferWhilePressed(this.container, () => this.paintRows());
    });
  }

  onDeactivate(): void {
    this.rowsUnsubscribe?.();
    this.rowsUnsubscribe = undefined;
    this.closeNotificationPreferences();
    this.patchNotesLoading = false;
    this.closePatchNotes();
    this.closePlayerOptions();
    this.closePrivacy();
    this.closeHelp();
    this.closeRedeemCode?.();
    this.closeRedeemCode = undefined;
  }
}
