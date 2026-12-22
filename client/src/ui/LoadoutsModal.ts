import { MAX_LOADOUTS, MAX_LOADOUT_NAME_LENGTH, cleanLoadoutName, baseItemId, isLoadoutInUse } from '@idle-party-rpg/shared';
import type { ClientCharacterState, GearLoadout, LoadoutSkip, LoadoutSkipReason, ServerLoadoutAppliedMessage } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE, type GameClient } from '../network/GameClient';
import { confirmDialog } from './ConfirmDialog';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

type LoadoutAction = 'use' | 'update' | 'rename' | 'delete';

const SKIP_TEXT: Record<LoadoutSkipReason, (name: string) => string> = {
  missing: name => `${name}: you don't have it any more`,
  cant_use: name => `${name}: you can't wear it`,
  needs_main_hand: name => `${name}: your two-handed weapon stayed on`,
  locked: name => `${name} stayed on: this room or your route needs it`,
  bag_full: name => `${name} stayed on: that stack is full in your bags`,
  skill_unavailable: name => `${name}: that skill isn't available`,
};

export function loadoutSkipText(skip: LoadoutSkip): string {
  return SKIP_TEXT[skip.reason](skip.name);
}

function currentLoadout(char: ClientCharacterState): GearLoadout | undefined {
  return char.loadouts?.find(l => isLoadoutInUse(l, char.equipment, char.skillLoadout));
}

export function loadoutsButtonHtml(char: ClientCharacterState): string {
  const current = currentLoadout(char);
  const detail = current ? current.name : char.loadouts?.length ? `${char.loadouts.length} saved` : 'Save this gear and skills';
  return `<span class="hero-loadouts-label">Loadouts</span><span class="hero-loadouts-detail">${escapeHtml(detail)}</span>`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function loadoutSummary(loadout: GearLoadout, char: ClientCharacterState): string {
  const itemIds = [...new Set(Object.values(loadout.equipment))];
  const owned = new Set([...Object.keys(char.inventory), ...Object.values(char.equipment)].flatMap(id => (id ? [baseItemId(id)] : [])));
  const missing = itemIds.filter(id => !owned.has(baseItemId(id))).length;
  return [
    plural(itemIds.length, 'item'),
    plural(loadout.equippedSkills.filter(Boolean).length, 'skill'),
    ...(missing > 0 ? [`${missing} not in your bags`] : []),
  ].join(' · ');
}

/** Save, use, rename, replace and delete loadouts. Opened from Hero › Gear and Hero › Skills. */
export class LoadoutsModal {
  private readonly gameClient: GameClient;
  private overlay: HTMLElement | null = null;
  private renamingId: string | null = null;
  private notice: { lines: string[]; warn: boolean } | null = null;
  private noticeIsNew = false;
  private pendingName: { name: string; knownIds: ReadonlySet<string> } | null = null;
  private unsubscribers: (() => void)[] = [];

  constructor(gameClient: GameClient) {
    this.gameClient = gameClient;
  }

  open(): void {
    this.close();
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay loadouts-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog loadouts-dialog" role="dialog" aria-modal="true" aria-label="Loadouts">
        <div class="loadouts-header">
          <div class="confirm-title">Loadouts</div>
          <button type="button" class="player-options-close loadouts-close" aria-label="Close">×</button>
        </div>
        <div class="confirm-body">A loadout keeps your gear, skills and skill priority together. Switching counts from your next fight.</div>
        <div class="loadouts-notice" role="status"></div>
        <div class="loadouts-list"></div>
        <form class="loadouts-form">
          <label class="loadouts-form-label" for="loadout-name"></label>
          <input type="text" id="loadout-name" class="login-input loadouts-name" maxlength="${MAX_LOADOUT_NAME_LENGTH}" placeholder="Name, e.g. Boss fights" autocomplete="off" enterkeyhint="done" />
          <div class="loadouts-form-actions">
            <button type="button" class="pixel-btn loadouts-rename-cancel">Cancel</button>
            <button type="submit" class="pixel-btn confirm-ok loadouts-save"></button>
          </div>
        </form>
        <div class="loadouts-full">You have ${MAX_LOADOUTS} of ${MAX_LOADOUTS} loadouts. Delete one to save another.</div>
      </div>
    `;
    this.overlay = overlay;

    overlay.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target === overlay || target.closest('.loadouts-close')) {
        this.close();
        return;
      }
      const btn = target.closest<HTMLElement>('[data-loadout-action]');
      const loadout = this.loadouts().find(l => l.id === btn?.dataset.loadoutId);
      if (btn && loadout) void this.act(btn.dataset.loadoutAction as LoadoutAction, loadout);
    });
    overlay.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submitName();
    });
    overlay.querySelector('.loadouts-rename-cancel')!.addEventListener('click', () => this.stopRenaming());

    this.unsubscribers = [
      this.gameClient.subscribe(() => deferWhilePressed(overlay, () => this.render())),
      this.gameClient.onLoadoutApplied(msg => {
        this.onApplied(msg);
        deferWhilePressed(overlay, () => this.render());
      }),
      this.gameClient.onServerError((message, code) => {
        if (code !== 'loadout_refused') return;
        this.recordNotice([message], true);
        deferWhilePressed(overlay, () => this.render());
      }),
    ];
    this.render();
    document.body.appendChild(overlay);
    bringToFront(overlay, () => this.close(), { view: 'loadouts' });
  }

  close(): void {
    if (!this.overlay) return;
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers = [];
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
    this.renamingId = null;
    this.notice = null;
    this.pendingName = null;
  }

  private character(): ClientCharacterState | null {
    return this.gameClient.lastState?.character ?? null;
  }

  private loadouts(): readonly GearLoadout[] {
    return this.character()?.loadouts ?? [];
  }

  private nameInput(): HTMLInputElement {
    return this.overlay!.querySelector<HTMLInputElement>('.loadouts-name')!;
  }

  private async act(action: LoadoutAction, loadout: GearLoadout): Promise<void> {
    if (action === 'use') {
      this.send(this.gameClient.sendApplyLoadout(loadout.id));
    } else if (action === 'rename') {
      this.renamingId = loadout.id;
      this.pendingName = null;
      this.render();
      this.nameInput().value = loadout.name;
      this.nameInput().focus();
    } else if (action === 'update') {
      const go = await confirmDialog({
        title: `Replace "${loadout.name}"?`,
        body: 'It will hold the gear and skills you have on now instead of what you saved.',
        confirmLabel: 'Replace',
      });
      if (go && this.overlay) this.send(this.gameClient.sendUpdateLoadout(loadout.id));
    } else {
      const go = await confirmDialog({
        title: `Delete "${loadout.name}"?`,
        body: 'Your items stay where they are.',
        confirmLabel: 'Delete',
        danger: true,
      });
      if (go && this.overlay) this.send(this.gameClient.sendDeleteLoadout(loadout.id));
    }
  }

  private submitName(): void {
    const name = cleanLoadoutName(this.nameInput().value);
    if (!name) {
      this.setNotice(['Give the loadout a name.'], true);
      this.nameInput().focus();
      return;
    }
    const sent = this.renamingId
      ? this.gameClient.sendRenameLoadout(this.renamingId, name)
      : this.gameClient.sendSaveLoadout(name);
    this.send(sent);
    if (sent) this.pendingName = { name, knownIds: new Set(this.loadouts().map(l => l.id)) };
  }

  /** The typed name stays until the server's push shows it saved, so a refusal doesn't lose it. */
  private settleName(): void {
    const pending = this.pendingName;
    if (!pending) return;
    const isIt = (id: string) => (this.renamingId ? id === this.renamingId : !pending.knownIds.has(id));
    if (!this.loadouts().some(l => l.name === pending.name && isIt(l.id))) return;
    this.renamingId = null;
    this.pendingName = null;
    this.nameInput().value = '';
  }

  private stopRenaming(): void {
    this.renamingId = null;
    this.pendingName = null;
    this.nameInput().value = '';
    this.render();
  }

  private send(sent: boolean): void {
    this.setNotice(sent ? [] : [OFFLINE_NOTICE], !sent);
  }

  private onApplied(msg: ServerLoadoutAppliedMessage): void {
    const { name, skipped } = msg;
    this.recordNotice(skipped.length === 0
      ? [`You switched to "${name}".`]
      : [`You switched to "${name}", except:`, ...skipped.map(loadoutSkipText)], skipped.length > 0);
  }

  private setNotice(lines: string[], warn: boolean): void {
    this.recordNotice(lines, warn);
    this.render();
  }

  private recordNotice(lines: string[], warn: boolean): void {
    this.notice = lines.length > 0 ? { lines, warn } : null;
    this.noticeIsNew = this.notice !== null;
    if (warn) this.pendingName = null;
  }

  private render(): void {
    const overlay = this.overlay;
    const char = this.character();
    if (!overlay || !char) return;
    if (this.renamingId && !this.loadouts().some(l => l.id === this.renamingId)) this.renamingId = null;
    this.settleName();

    const noticeEl = overlay.querySelector('.loadouts-notice')!;
    const [first, ...rest] = this.notice?.lines ?? [];
    noticeEl.toggleAttribute('data-warn', !!this.notice?.warn);
    setHtml(noticeEl, first === undefined ? '' : `<div>${escapeHtml(first)}</div>${rest.length > 0 ? `<ul>${rest.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : ''}`);

    const listEl = overlay.querySelector('.loadouts-list')!;
    const focused = listEl.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : null;
    const inUse = currentLoadout(char);
    const wrote = setHtml(listEl, this.loadouts().map(l => this.rowHtml(l, char, l === inUse)).join(''));
    if (wrote && focused?.loadoutId) {
      const buttons = [...listEl.querySelectorAll<HTMLButtonElement>('[data-loadout-id]:not([disabled])')].filter(b => b.dataset.loadoutId === focused.loadoutId);
      (buttons.find(b => b.dataset.loadoutAction === focused.loadoutAction) ?? buttons[0] ?? overlay).focus({ preventScroll: true });
    }

    const renaming = this.loadouts().find(l => l.id === this.renamingId);
    const full = this.loadouts().length >= MAX_LOADOUTS && !renaming;
    overlay.querySelector<HTMLElement>('.loadouts-form')!.hidden = full;
    overlay.querySelector<HTMLElement>('.loadouts-full')!.hidden = !full;
    overlay.querySelector('.loadouts-form-label')!.textContent = renaming ? `New name for "${renaming.name}"` : 'Save what you have on now as a new loadout';
    overlay.querySelector<HTMLElement>('.loadouts-rename-cancel')!.hidden = !renaming;
    overlay.querySelector('.loadouts-save')!.textContent = renaming ? 'Rename' : 'Save';

    if (this.noticeIsNew) noticeEl.scrollIntoView({ block: 'nearest' });
    this.noticeIsNew = false;
  }

  private rowHtml(loadout: GearLoadout, char: ClientCharacterState, inUse: boolean): string {
    const button = (action: LoadoutAction, label: string, extra = '', disabled = false) =>
      `<button type="button" class="pixel-btn loadouts-btn${extra}" data-loadout-action="${action}" data-loadout-id="${escapeHtml(loadout.id)}" aria-label="${label} ${escapeHtml(loadout.name)}"${disabled ? ' disabled' : ''}>${label}</button>`;
    return `<div class="loadouts-row"${inUse ? ' data-in-use="1"' : ''}>
      <div class="loadouts-row-main">
        <div class="loadouts-row-text">
          <div class="loadouts-row-name">${escapeHtml(loadout.name)}</div>
          <div class="loadouts-row-sub">${escapeHtml(loadoutSummary(loadout, char))}</div>
        </div>
        ${button('use', inUse ? 'In use' : 'Use', ' confirm-ok loadouts-use', inUse)}
      </div>
      <div class="loadouts-row-actions">
        ${button('update', 'Replace', '', inUse)}
        ${button('rename', 'Rename')}
        ${button('delete', 'Delete')}
      </div>
    </div>`;
  }
}
