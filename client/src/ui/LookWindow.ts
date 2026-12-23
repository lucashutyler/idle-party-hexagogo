import { CLASS_GLYPHS, COSMETIC_KINDS, COSMETIC_KIND_INFO } from '@idle-party-rpg/shared';
import type { CosmeticDefinition, CosmeticKind, OwnCosmetics, ServerStateMessage } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE, isUnreadRefusal, type GameClient } from '../network/GameClient';
import { artworkUrl, renderTrackedImg } from './assets';
import { escapeHtml } from './ItemIcon';
import { companionHtml, cosmeticSwatchHtml, dyeAttrs, lookBadgeHtml, lookTitleHtml, ownLook } from './look';
import { bringToFront, release } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

/** `shop` is set while the player doesn't own it. */
interface Choice { cosmetic: CosmeticDefinition; shop?: string }

const MARKS = { worn: '✓', locked: '🔒' } as const;

export function lookButtonHtml(cosmetics: OwnCosmetics): string {
  const names = COSMETIC_KINDS.flatMap(kind => cosmetics.owned.find(c => c.id === cosmetics.worn[kind])?.name ?? []);
  const detail = names.length > 0 ? names.join(', ') : 'Dyes, companions, titles and badges';
  return `<span class="hero-loadouts-label">Look</span><span class="hero-loadouts-detail">${escapeHtml(detail)}</span>`;
}

/** What the player wears, one of each kind. See docs/architecture/client.md → Look window. */
export class LookWindow {
  private overlay: HTMLElement | null = null;
  private unsubscribers: (() => void)[] = [];
  /** The last one tapped of each kind, which the line under its tiles describes. */
  private picked: Partial<Record<CosmeticKind, string>> = {};
  private notice = '';

  constructor(private readonly gameClient: GameClient) {}

  open(): void {
    this.close();
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay look-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog loadouts-dialog look-dialog" role="dialog" aria-modal="true" aria-label="Look">
        <div class="loadouts-header">
          <div class="confirm-title">Look</div>
          <button type="button" class="player-options-close loadouts-close" aria-label="Close">×</button>
        </div>
        <div class="loadouts-notice" data-warn role="status"></div>
        <div class="look-preview"></div>
        <div class="look-kinds"></div>
      </div>`;
    this.overlay = overlay;
    overlay.addEventListener('click', event => {
      const target = event.target as HTMLElement;
      if (target === overlay || target.closest('.loadouts-close')) return this.close();
      const button = target.closest<HTMLElement>('[data-cosmetic-kind]');
      if (button) this.choose(button.dataset.cosmeticKind as CosmeticKind, button.dataset.cosmeticId ?? '');
    });
    this.unsubscribers = [
      this.gameClient.subscribe(() => deferWhilePressed(overlay, () => this.render())),
      this.gameClient.onServerError((message, code) => {
        if (code && !isUnreadRefusal(code)) return;
        this.notice = message;
        deferWhilePressed(overlay, () => this.render());
      }),
    ];
    this.render();
    document.body.appendChild(overlay);
    bringToFront(overlay, () => this.close(), { view: 'look' });
  }

  close(): void {
    if (!this.overlay) return;
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers = [];
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
    this.picked = {};
    this.notice = '';
  }

  private choose(kind: CosmeticKind, id: string): void {
    const cosmetics = this.gameClient.lastState?.cosmetics;
    if (!cosmetics) return;
    this.picked[kind] = id;
    this.notice = '';
    const isOwned = cosmetics.owned.some(cosmetic => cosmetic.id === id);
    const isChange = (cosmetics.worn[kind] ?? '') !== id;
    if ((isOwned || id === '') && isChange && !this.gameClient.sendSetCosmetics({ [kind]: id || null })) this.notice = OFFLINE_NOTICE;
    this.render();
  }

  private render(): void {
    const state = this.gameClient.lastState;
    if (!this.overlay || !state) return;
    if (!state.cosmetics) return this.close();
    const kindsEl = this.overlay.querySelector('.look-kinds')!;
    const focused = kindsEl.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : null;
    setHtml(this.overlay.querySelector('.loadouts-notice')!, escapeHtml(this.notice));
    setHtml(this.overlay.querySelector('.look-preview')!, previewHtml(state));
    const wrote = setHtml(kindsEl, COSMETIC_KINDS.map(kind => this.kindHtml(kind, state.cosmetics!)).join(''));
    if (wrote && focused) {
      const button = [...kindsEl.querySelectorAll<HTMLElement>('[data-cosmetic-kind]')]
        .find(b => b.dataset.cosmeticKind === focused.cosmeticKind && b.dataset.cosmeticId === focused.cosmeticId);
      (button ?? this.overlay).focus({ preventScroll: true });
    }
  }

  private kindHtml(kind: CosmeticKind, { owned, worn, sold = [], unfound }: OwnCosmetics): string {
    const choices: Choice[] = [...owned.map(cosmetic => ({ cosmetic })), ...sold].filter(({ cosmetic }) => cosmetic.kind === kind);
    const hasMore = unfound?.includes(kind) ?? false;
    if (choices.length === 0 && !hasMore) return '';
    const { plural, label } = COSMETIC_KIND_INFO[kind];
    const wornId = worn[kind] ?? '';
    const pickedId = this.picked[kind] ?? wornId;
    const picked = choices.find(({ cosmetic }) => cosmetic.id === pickedId);
    const none = `<button type="button" class="look-tile look-tile-none" data-cosmetic-kind="${kind}" data-cosmetic-id="" aria-pressed="${wornId === ''}" aria-label="${label}: None">None</button>`;
    return `<section class="look-kind" data-kind="${kind}">
      <h2>${plural}${worn[kind] ? ` <span class="look-wearing">Wearing ${escapeHtml(owned.find(({ id }) => id === wornId)?.name ?? '')}</span>` : ''}</h2>
      ${choices.length === 0 ? '' : `<div class="look-tiles">${none}${choices.map(choice => tileHtml(choice, wornId, pickedId)).join('')}</div>`}
      ${picked && (pickedId !== wornId || picked.cosmetic.description) ? `<p class="look-about">${aboutHtml(picked)}</p>` : ''}
      ${hasMore ? `<p class="look-more">${choices.length > 0 ? 'Others are not found yet.' : 'Not found yet.'}</p>` : ''}
    </section>`;
  }
}

function tileHtml({ cosmetic, shop }: Choice, wornId: string, pickedId: string): string {
  const { id, kind, name } = cosmetic;
  const swatch = cosmeticSwatchHtml(cosmetic) || escapeHtml(name);
  const state = shop === undefined ? ` aria-pressed="${id === wornId}"` : ' data-locked';
  const label = shop === undefined ? name : `${name}, not yours yet, sold at ${shop}`;
  const mark = shop !== undefined ? 'locked' : id === wornId ? 'worn' : null;
  return `<button type="button" class="look-tile" data-cosmetic-kind="${kind}" data-cosmetic-id="${escapeHtml(id)}"${state}${id === pickedId ? ' data-picked' : ''} aria-label="${escapeHtml(label)}">${swatch}${mark ? `<span class="look-mark" aria-hidden="true">${MARKS[mark]}</span>` : ''}</button>`;
}

function aboutHtml({ cosmetic, shop }: Choice): string {
  return [
    `<strong>${escapeHtml(cosmetic.name)}</strong>`,
    cosmetic.description ? escapeHtml(cosmetic.description) : '',
    shop === undefined ? '' : `Sold at ${escapeHtml(shop)}.`,
  ].filter(Boolean).join(' ');
}

function previewHtml(state: ServerStateMessage): string {
  const look = ownLook(state.cosmetics);
  const className = state.character?.className ?? '';
  const portrait = `${renderTrackedImg(artworkUrl('class', className), { className: 'hero-portrait-img look-portrait-img' })}<span class="hero-portrait-glyph">${CLASS_GLYPHS[className] ?? escapeHtml(className.charAt(0))}</span>`;
  return `
    <span class="look-portrait" aria-hidden="true"><span class="look-portrait-art"${dyeAttrs(look)}>${portrait}</span>${companionHtml(look)}</span>
    <span class="look-preview-name"><span>${escapeHtml(state.username)}${lookBadgeHtml(look)}</span>${lookTitleHtml(look)}</span>`;
}
