import type { ServerLorePageMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../../network/GameClient';

export const LORE_WAIT_MS = 8000;

export type LoreText = { status: 'loading' | 'failed' | 'gone' } | { status: 'ready'; text: string };

/** The texts of the pages opened so far. See docs/architecture/codex.md → Client. */
export class LorePages {
  private readonly texts = new Map<string, LoreText>();
  private readonly askedAt = new Map<string, string>();
  private readonly waits = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly client: Pick<GameClient, 'sendRequestLore'>, private readonly changed: () => void) {}

  textOf(id: string): LoreText {
    return this.texts.get(id) ?? { status: 'loading' };
  }

  /** Asks once per Codex version; a text already here stays until its answer comes. */
  want(id: string, codexVersion: string): void {
    if (this.askedAt.get(id) === codexVersion) return;
    this.askedAt.set(id, codexVersion);
    this.ask(id);
  }

  retry(id: string): void {
    this.texts.delete(id);
    this.ask(id);
    this.changed();
  }

  receive({ loreId, page }: ServerLorePageMessage): void {
    this.stopWaiting(loreId);
    this.texts.set(loreId, page ? { status: 'ready', text: page.text } : { status: 'gone' });
    this.changed();
  }

  clear(): void {
    for (const wait of this.waits.values()) clearTimeout(wait);
    this.waits.clear();
    this.texts.clear();
    this.askedAt.clear();
  }

  private ask(id: string): void {
    this.stopWaiting(id);
    if (!this.client.sendRequestLore(id)) {
      this.fail(id);
      return;
    }
    this.waits.set(id, setTimeout(() => {
      this.waits.delete(id);
      this.fail(id);
      this.changed();
    }, LORE_WAIT_MS));
  }

  private fail(id: string): void {
    if (this.texts.get(id)?.status !== 'ready') this.texts.set(id, { status: 'failed' });
  }

  private stopWaiting(id: string): void {
    clearTimeout(this.waits.get(id));
    this.waits.delete(id);
  }
}
