import type { DungeonLoot, DungeonRunResult, ItemDefinition, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { escapeHtml, renderItemIcon } from './ItemIcon';
import { cutsceneShowing, onCutsceneChange } from './stageGate';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';

/** Lets the last fight's kill and Victory play before the card covers the stage. */
export const DUNGEON_RESULT_DELAY_MS = 1800;

export interface DungeonResultView {
  tone: 'cleared' | 'ejected';
  icon: string;
  eyebrow: string;
  title: string;
  stats: string;
  note: string;
}

export interface DungeonResultOptions {
  onOpenHero?: () => void;
  onOpenRecords?: (dungeonId: string) => void;
}

export function formatRunDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function dungeonResultView(result: DungeonRunResult): DungeonResultView {
  const floors = `${result.floorsCleared} of ${result.totalFloors} ${result.totalFloors === 1 ? 'floor' : 'floors'} cleared`;
  const stats = result.durationMs === undefined ? floors : `${floors} · ${formatRunDuration(result.durationMs)}`;
  if (result.outcome === 'cleared') {
    return {
      tone: 'cleared',
      icon: '🏆',
      eyebrow: result.firstClear ? 'First clear!' : 'Dungeon cleared',
      title: result.name,
      stats,
      note: 'Your party is back at the entrance.',
    };
  }
  return {
    tone: 'ejected',
    icon: '💀',
    eyebrow: 'Driven out',
    title: result.name,
    stats,
    note: result.lostPot
      ? `A defeat ends the run${hasPot(result) ? ', and the pot is lost with it' : ''}. You keep the XP.`
      : 'A defeat ends the run: the next one starts on floor 1. You keep everything you found.',
  };
}

function hasPot({ lostPot }: DungeonRunResult): boolean {
  return !!lostPot && hasLoot({ xp: 0, ...lostPot });
}

export function hasLoot(loot: DungeonLoot | undefined): boolean {
  return !!loot && (loot.xp > 0 || loot.gold > 0 || loot.items.length > 0);
}

function lootHtml(title: string, loot: DungeonLoot, itemDef: (id: string) => ItemDefinition | undefined, kind: string, sign = '+'): string {
  const amounts = [
    loot.xp > 0 ? `<span class="dungeon-result-amount" data-kind="xp">${sign}${loot.xp.toLocaleString()} XP</span>` : '',
    loot.gold > 0 ? `<span class="dungeon-result-amount" data-kind="gold">${sign}${loot.gold.toLocaleString()} gold</span>` : '',
  ].join('');
  const items = loot.items.map(item => {
    const def = itemDef(item.itemId) ?? { id: item.itemId, name: item.name, rarity: item.rarity };
    return renderItemIcon(item.itemId, def, { qty: item.quantity > 1 ? item.quantity : undefined, tooltip: item.name, named: true });
  }).join('');
  return `<section class="dungeon-result-loot" data-kind="${kind}"><div class="dungeon-result-section-title">${escapeHtml(title)}</div>`
    + (amounts ? `<div class="dungeon-result-amounts">${amounts}</div>` : '')
    + (items ? `<div class="dungeon-result-items">${items}</div>` : '')
    + '</section>';
}

/** The card a finished run leaves in the player's state. See docs/architecture/client.md → Dungeons (client). */
export class DungeonResultModal {
  private overlay: HTMLElement | null = null;
  private shownId: string | null = null;
  private waitingId: string | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private acked = new Set<string>();
  private unsubscribes: (() => void)[];

  constructor(private gameClient: GameClient, private opts: DungeonResultOptions = {}) {
    this.unsubscribes = [
      gameClient.subscribe(state => this.update(state), { replay: true }),
      onCutsceneChange(showing => { if (!showing && gameClient.lastState) this.update(gameClient.lastState); }),
    ];
  }

  /** A run's card is up or still to come. */
  pending(): boolean {
    const result = this.gameClient.lastState?.dungeonResult;
    return this.shownId !== null || (!!result && !this.acked.has(result.id));
  }

  destroy(): void {
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.cancelWait();
    this.close();
  }

  private update(state: ServerStateMessage): void {
    const result = state.dungeonResult;
    if (!result || this.acked.has(result.id)) {
      this.cancelWait();
      this.close();
      // Still in the state: the ack never got there.
      if (result) this.gameClient.sendAckDungeonResult(result.id);
      return;
    }
    if (result.id === this.shownId || result.id === this.waitingId) return;
    // The away recap goes first; acking it brings a state without it, and this card then follows.
    if (this.gameClient.lastRecap || cutsceneShowing()) return;
    this.cancelWait();
    this.close();
    this.waitingId = result.id;
    this.timer = setTimeout(() => {
      this.waitingId = null;
      this.timer = undefined;
      if (cutsceneShowing()) return;
      const latest = this.gameClient.lastState?.dungeonResult;
      if (latest?.id === result.id && !this.acked.has(result.id)) this.show(latest);
    }, DUNGEON_RESULT_DELAY_MS);
  }

  private show(result: DungeonRunResult): void {
    const view = dungeonResultView(result);
    const defs = this.gameClient.lastState?.itemDefinitions ?? {};
    const itemDef = (id: string): ItemDefinition | undefined => defs[id];
    const sections = [
      hasLoot(result.loot) ? lootHtml('From this run', result.loot, itemDef, 'run') : '',
      result.firstClear && hasLoot(result.firstClear) ? lootHtml('First-clear bonus', result.firstClear, itemDef, 'first') : '',
      hasPot(result) ? lootHtml('Lost with the pot', { xp: 0, ...result.lostPot! }, itemDef, 'lost', '') : '',
    ].join('');
    const anyItems = result.loot.items.length > 0 || (result.firstClear?.items.length ?? 0) > 0;
    const hero = anyItems && this.opts.onOpenHero
      ? '<button type="button" class="pixel-btn dungeon-result-hero">See items</button>'
      : '';

    const records = result.records && this.opts.onOpenRecords
      ? '<button type="button" class="pixel-btn dungeon-result-records">Records</button>'
      : '';

    const overlay = document.createElement('div');
    overlay.className = 'player-options-overlay dungeon-result-overlay';
    overlay.innerHTML = `
      <div class="player-options-modal dungeon-result-modal" data-tone="${view.tone}" role="dialog" aria-modal="true" aria-labelledby="dungeon-result-title">
        <div class="dungeon-result-header">
          <span class="dungeon-result-icon" aria-hidden="true">${view.icon}</span>
          <span class="dungeon-result-eyebrow">${escapeHtml(view.eyebrow)}</span>
          <h2 class="dungeon-result-title" id="dungeon-result-title">${escapeHtml(view.title)}</h2>
          <span class="dungeon-result-stats">${escapeHtml(view.stats)}</span>
        </div>
        <div class="dungeon-result-body">
          ${sections || '<p class="dungeon-result-empty">Nothing carried out this time.</p>'}
          <p class="dungeon-result-note">${escapeHtml(view.note)}</p>
        </div>
        <div class="dungeon-result-actions">
          ${hero}
          ${records}
          <button type="button" class="pixel-btn dungeon-result-continue">Continue</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.shownId = result.id;

    overlay.querySelector('.dungeon-result-continue')!.addEventListener('click', () => this.acknowledge());
    overlay.querySelector('.dungeon-result-hero')?.addEventListener('click', () => {
      this.acknowledge();
      this.opts.onOpenHero?.();
    });
    overlay.querySelector('.dungeon-result-records')?.addEventListener('click', () => {
      this.acknowledge();
      this.opts.onOpenRecords?.(result.dungeonId);
    });
    bringToFront(overlay, () => this.acknowledge(), { view: 'dungeon_result' });
    wireFocusOnInteract(overlay);
    (overlay.querySelector('.dungeon-result-continue') as HTMLElement | null)?.focus({ preventScroll: true });
  }

  private acknowledge(): void {
    const id = this.shownId;
    this.close();
    if (!id) return;
    this.acked.add(id);
    this.gameClient.sendAckDungeonResult(id);
  }

  private cancelWait(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.waitingId = null;
  }

  private close(): void {
    this.shownId = null;
    if (!this.overlay) return;
    release(this.overlay);
    this.overlay.remove();
    this.overlay = null;
  }
}
