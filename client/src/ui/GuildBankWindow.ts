import type { AssignableGuildRank, GuildBankLimit, GuildBankLimits, GuildBankLogEntry, ItemDefinition, ServerGuildBankMessage, ServerStateMessage } from '@idle-party-rpg/shared';
import {
  ASSIGNABLE_GUILD_RANKS, DEFAULT_GUILD_BANK_LIMITS, GUILD_BANK_MAX_STACK, GUILD_RANK_LABELS, MAX_GOLD, MAX_STACK, getEquippedItemIds, getUnequippedCount,
} from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { itemWarning } from './bulkSale';
import { formatChatDay, formatChatTime } from './chatModel';
import { confirmNoteHtml } from './ConfirmDialog';
import { ownGuildRank } from './guildPanel';
import { openGuildForm } from './GuildWindows';
import { RARITY_COLORS, RARITY_ORDER, escapeHtml, renderItemIcon } from './ItemIcon';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

const REFRESH_GAP_MS = 1500;
const MOVE_TIMEOUT_MS = 8000;

type Tab = 'bank' | 'bags' | 'log';
const TABS: readonly (readonly [Tab, string])[] = [['bank', 'In the bank'], ['bags', 'Your bags'], ['log', 'History']];

interface BankRow {
  itemId: string;
  quantity: number;
  def?: ItemDefinition;
  warning?: string | null;
}

export function bankLeftText({ items, gold }: GuildBankLimit): string {
  if (items === null && gold === null) return 'You can take as much as you like.';
  const part = (left: number | null, what: string): string => (left === null ? `any amount of ${what}` : `${left.toLocaleString()} ${what}`);
  if (items === 0 && gold === 0) return 'You can\'t take anything more today.';
  return `Today you can still take ${part(items, items === 1 ? 'item' : 'items')} and ${part(gold, 'gold')}.`;
}

export function bankLogText({ kind, actor, itemId, itemName, amount }: GuildBankLogEntry): string {
  const what = itemId === undefined ? `${amount.toLocaleString()} gold` : `${itemName ?? 'an item that is gone'} ×${amount.toLocaleString()}`;
  switch (kind) {
    case 'deposit': return `${actor} put in ${what}.`;
    case 'withdraw': return `${actor} took ${what}.`;
    case 'to_hall': return itemId === undefined ? `${actor} spent ${what} on the guild hall.` : `${actor} put ${what} in the guild hall.`;
    case 'from_hall': return `${actor} moved ${what} back from the guild hall.`;
  }
}

/** Entries come newest first. */
export function bankLogHtml(entries: readonly GuildBankLogEntry[]): string {
  if (entries.length === 0) return '<div class="ui-empty">Nothing has been put in or taken out yet.</div>';
  let day = '';
  return entries.map((entry) => {
    const entryDay = formatChatDay(entry.at);
    const header = entryDay === day ? '' : `<div class="social-group-header">${escapeHtml(entryDay)}</div>`;
    day = entryDay;
    return `${header}<div class="guild-log-row"><span class="guild-log-time">${escapeHtml(formatChatTime(entry.at))}</span><span>${escapeHtml(bankLogText(entry))}</span></div>`;
  }).join('');
}

/** What the player could put in: nothing worn, and nothing an open quest needs. */
export function bagRows(state: ServerStateMessage | null): BankRow[] {
  const char = state?.character;
  if (!char) return [];
  const loadoutItems = new Set((char.loadouts ?? []).flatMap(l => Object.values(l.equipment).filter((id): id is string => !!id)));
  const worn = getEquippedItemIds(char.equipment);
  return Object.keys(char.inventory).flatMap((itemId) => {
    const def = state.itemDefinitions?.[itemId];
    const quantity = getUnequippedCount(itemId, char.inventory);
    if (!def || quantity < 1 || char.questKeptItemIds?.includes(itemId)) return [];
    return [{ itemId, quantity, def, warning: itemWarning(itemId, def, loadoutItems, worn) }];
  });
}

export function sortedBankRows(rows: BankRow[]): BankRow[] {
  const rarity = (row: BankRow): number => RARITY_ORDER[row.def?.rarity ?? 'janky'] ?? 6;
  return rows.sort((a, b) => rarity(a) - rarity(b) || (a.def?.name ?? a.itemId).localeCompare(b.def?.name ?? b.itemId));
}

export function bankRowHtml({ itemId, quantity, def, warning }: BankRow, label: string, disabled: boolean): string {
  const name = def?.name ?? 'Item that is gone';
  return `
    <div class="guild-bank-row">
      ${def ? renderItemIcon(itemId, def) : '<div class="item-square">?</div>'}
      <span class="guild-bank-name"><span style="color:${RARITY_COLORS[def?.rarity ?? 'common'] ?? RARITY_COLORS.common}">${escapeHtml(name)}</span>
        <span class="social-user-sub">×${quantity.toLocaleString()}${warning ? ` · ${escapeHtml(warning)}` : ''}</span></span>
      <button type="button" class="social-action-btn guild-bank-move" data-item-id="${escapeHtml(itemId)}" aria-label="${escapeHtml(`${label}: ${name}`)}"${disabled ? ' disabled' : ''}>${label}</button>
    </div>`;
}

/** Resolves to the amount, or null when cancelled. */
function askAmount(options: { title: string; max: number; confirmLabel: string; note?: { text: string; danger?: boolean } }): Promise<number | null> {
  return new Promise((resolve) => {
    const { title, max } = options;
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog guild-form" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}"><form novalidate>
        <div class="confirm-title">${escapeHtml(title)}</div>
        <div class="guild-bank-amount">
          <input class="social-search" type="text" inputmode="numeric" pattern="[0-9]*" name="amount" aria-label="Amount" autocomplete="off" value="1" />
          <button type="button" class="social-action-btn guild-bank-max">All (${max.toLocaleString()})</button>
        </div>
        ${confirmNoteHtml(options.note)}
        <div class="confirm-note guild-form-error" data-danger="1" role="alert" hidden></div>
        <div class="confirm-actions">
          <button type="button" class="pixel-btn confirm-cancel">Cancel</button>
          <button type="submit" class="pixel-btn confirm-ok">${escapeHtml(options.confirmLabel)}</button>
        </div>
      </form></div>`;
    const form = overlay.querySelector('form')!;
    const input = form.querySelector<HTMLInputElement>('[name="amount"]')!;
    const error = form.querySelector<HTMLElement>('.guild-form-error')!;
    const finish = (amount: number | null): void => {
      release(overlay);
      overlay.remove();
      resolve(amount);
    };
    overlay.addEventListener('click', e => e.stopPropagation());
    form.querySelector('.guild-bank-max')!.addEventListener('click', () => { input.value = String(max); });
    form.querySelector('.confirm-cancel')!.addEventListener('click', () => finish(null));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const typed = input.value.trim();
      const amount = /^\d+$/.test(typed) ? Number(typed) : 0;
      if (amount >= 1 && amount <= max) {
        finish(amount);
        return;
      }
      error.textContent = `Type a whole number from 1 to ${max.toLocaleString()}.`;
      error.hidden = false;
    });
    document.body.appendChild(overlay);
    bringToFront(overlay, () => finish(null));
    input.focus({ preventScroll: true });
    input.select();
  });
}

export function openGuildBank(gameClient: GameClient): void {
  const openedFor = gameClient.lastState?.social?.guild;
  if (!openedFor) return;
  const guildId = openedFor.id;
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal guild-bank-modal" role="dialog" aria-label="Guild bank">
      <div class="player-options-header">
        <span class="player-options-title">Guild bank</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-log-filters">
        ${TABS.map(([id, label]) => `<button type="button" class="social-filter-btn" data-bank-tab="${id}">${label}</button>`).join('')}
      </div>
      <div class="guild-log-body"></div>
    </div>`;
  const body = overlay.querySelector('.guild-log-body')!;
  let tab: Tab = 'bank';
  let bank: ServerGuildBankMessage | null = null;
  let log: readonly GuildBankLogEntry[] | null = null;
  let problem = '';
  let moving = false;
  let askedAt = 0;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let moveTimer: ReturnType<typeof setTimeout> | undefined;

  const stamp = (state: ServerStateMessage | null): string => {
    const social = state?.social ?? null;
    return JSON.stringify([social?.guildBankRev ?? 0, social?.guild?.bankLimits ?? null, ownGuildRank(social, state?.username ?? '')]);
  };
  let shownStamp = '';

  const goldHtml = (label: string, held: number): string =>
    `<div class="guild-bank-row guild-bank-gold"><span class="guild-bank-name">Gold: ${held.toLocaleString()}</span><button type="button" class="social-action-btn guild-bank-move" data-gold="1" aria-label="${label} gold"${moving || held < 1 ? ' disabled' : ''}>${label}</button></div>`;

  const hasContent = (): boolean => !!bank && (tab !== 'log' || !!log);

  const bodyHtml = (): string => {
    if (!bank || !hasContent()) {
      return problem
        ? `<div class="ui-empty">${escapeHtml(problem)}<br><button type="button" class="pixel-btn guild-log-retry">Try again</button></div>`
        : '<div class="ui-empty">Loading…</div>';
    }
    if (tab === 'log') return `<div class="guild-bank-note">Everyone in the guild can see this. One day's moves of the same thing are added together, and entries are kept up to 90 days.</div>${bankLogHtml(log!)}`;
    if (tab === 'bags') {
      const rows = sortedBankRows(bagRows(gameClient.lastState));
      return `<div class="guild-bank-note">Things you wear and things a quest needs can't go in.</div>
        ${goldHtml('Put in', gameClient.lastState?.character?.gold ?? 0)}
        ${rows.length > 0 ? rows.map(row => bankRowHtml(row, 'Put in', moving)).join('') : '<div class="ui-empty">Nothing in your bags can go in.</div>'}`;
    }
    const { items, itemDefinitions, left, gold, slots } = bank;
    return `<div class="guild-bank-note">${escapeHtml(bankLeftText(left))} ${items.length} of ${slots} places used.</div>
      ${goldHtml('Take', gold)}
      ${items.length > 0
        ? sortedBankRows(items.map(({ itemId, quantity }) => ({ itemId, quantity, def: itemDefinitions[itemId] }))).map(row => bankRowHtml(row, 'Take', moving || left.items === 0)).join('')
        : '<div class="ui-empty">No items in the bank yet.</div>'}`;
  };
  const paint = (): void => {
    for (const btn of overlay.querySelectorAll<HTMLElement>('[data-bank-tab]')) {
      const active = btn.dataset.bankTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    deferWhilePressed(body, () => setHtml(body, bodyHtml()));
  };
  const request = (): void => {
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
    askedAt = Date.now();
    shownStamp = stamp(gameClient.lastState);
    problem = gameClient.sendRequestGuildBank(guildId, tab === 'log') ? '' : OFFLINE_NOTICE;
    paint();
  };
  const requestSoon = (): void => {
    refreshTimer ??= setTimeout(request, Math.max(0, askedAt + REFRESH_GAP_MS - Date.now()));
  };
  const settle = (): void => {
    moving = false;
    clearTimeout(moveTimer);
  };

  const unsubscribeBank = gameClient.onGuildBank((message) => {
    if (message.guildId !== guildId) return;
    bank = message;
    if (message.log) log = message.log;
    else if (tab !== 'log') log = null;
    settle();
    shownStamp = stamp(gameClient.lastState);
    paint();
  });
  const unsubscribeErrors = gameClient.onServerError((message, code) => {
    if (code !== 'guild_refused' && code !== 'item_protected') return;
    if (!hasContent()) problem = message;
    settle();
    paint();
  });
  const unsubscribeState = gameClient.subscribe((state) => {
    if (state.social && state.social.guild?.id !== guildId) {
      close();
      return;
    }
    if (!moving && bank && stamp(state) !== shownStamp) requestSoon();
    if (tab === 'bags') paint();
  });
  const close = (): void => {
    clearTimeout(refreshTimer);
    clearTimeout(moveTimer);
    unsubscribeBank();
    unsubscribeErrors();
    unsubscribeState();
    release(overlay);
    overlay.remove();
  };

  const move = async (itemId: string | null): Promise<void> => {
    if (!bank || moving) return;
    const depositing = tab === 'bags';
    const char = gameClient.lastState?.character;
    const bagRow = itemId === null ? undefined : bagRows(gameClient.lastState).find(r => r.itemId === itemId);
    const inBank = itemId === null ? bank.gold : bank.items.find(i => i.itemId === itemId)?.quantity ?? 0;
    const inBags = itemId === null ? char?.gold ?? 0 : getUnequippedCount(itemId, char?.inventory ?? {});
    const left = itemId === null ? bank.left.gold : bank.left.items;
    const cap = itemId === null ? MAX_GOLD : MAX_STACK;
    const max = depositing
      ? Math.min(inBags, (itemId === null ? MAX_GOLD : GUILD_BANK_MAX_STACK) - inBank)
      : Math.min(inBank, left ?? Infinity, cap - inBags);
    const name = itemId === null ? 'gold' : (depositing ? bagRow?.def : bank.itemDefinitions[itemId])?.name ?? 'this item';
    if (max < 1) {
      problemNote(depositing
        ? 'The guild bank has no room for more of that.'
        : left === 0 ? 'You can\'t take any more today.' : 'You can\'t carry any more of that.');
      return;
    }
    const amount = await askAmount({
      title: depositing ? `Put ${name} in the guild bank` : `Take ${name}`,
      max,
      confirmLabel: depositing ? 'Put in' : 'Take',
      note: depositing
        ? { text: `${bagRow?.warning ? `${bagRow.warning}. ` : ''}It belongs to the guild once it's in. You can only take it back if your rank allows it.`, danger: !!bagRow?.warning }
        : undefined,
    });
    if (amount === null || !overlay.isConnected) return;
    const sent = depositing ? gameClient.sendGuildBankDeposit(guildId, itemId, amount) : gameClient.sendGuildBankWithdraw(guildId, itemId, amount);
    if (!sent) {
      problemNote(OFFLINE_NOTICE);
      return;
    }
    moving = true;
    moveTimer = setTimeout(() => { settle(); request(); }, MOVE_TIMEOUT_MS);
    paint();
  };
  const problemNote = (text: string): void => {
    let note = overlay.querySelector<HTMLElement>('.guild-bank-problem');
    if (!note) {
      note = document.createElement('div');
      note.className = 'guild-bank-problem';
      note.setAttribute('role', 'alert');
      body.before(note);
    }
    note.textContent = text;
  };

  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    overlay.querySelector('.guild-bank-problem')?.remove();
    const chip = target.closest<HTMLElement>('[data-bank-tab]');
    const button = target.closest<HTMLElement>('.guild-bank-move');
    if (chip) {
      tab = chip.dataset.bankTab as Tab;
      if (tab === 'log') {
        log = null;
        problem = '';
        requestSoon();
      }
      paint();
      body.scrollTop = 0;
    } else if (button) {
      void move(button.dataset.gold ? null : button.dataset.itemId!);
    } else if (target.closest('.guild-log-retry')) {
      request();
    } else if (target === overlay || target.closest('.player-options-close')) {
      close();
    }
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_bank' });
  wireFocusOnInteract(overlay);
  request();
}

/** The leader's choice of what each rank can take in a day. An empty field is no limit. */
export function openGuildBankLimits(gameClient: GameClient): void {
  const guild = gameClient.lastState?.social?.guild;
  if (!guild) return;
  const before = guild.bankLimits ?? DEFAULT_GUILD_BANK_LIMITS;
  const field = (rank: AssignableGuildRank, what: keyof GuildBankLimit): string => `
    <label class="guild-form-field">
      <span class="guild-form-label">${what === 'items' ? 'Items a day' : 'Gold a day'}</span>
      <input class="social-search" type="text" inputmode="numeric" name="${rank}-${what}" autocomplete="off" placeholder="No limit" value="${before[rank][what] ?? ''}" />
    </label>`;
  openGuildForm(gameClient, {
    title: 'Bank limits',
    body: `<div class="confirm-body">How much each rank can take from the guild bank in a day. 0 is nothing, and an empty field is no limit. Everyone can put things in, and the leader can take anything. Days change at midnight UTC.</div>
      ${ASSIGNABLE_GUILD_RANKS.map(rank => `<fieldset class="guild-form-ranks"><legend>${GUILD_RANK_LABELS[rank]}</legend><div class="guild-bank-limits">${field(rank, 'items')}${field(rank, 'gold')}</div></fieldset>`).join('')}`,
    read: (f) => {
      let wrong = '';
      const read = (rank: AssignableGuildRank, what: keyof GuildBankLimit): number | null => {
        const typed = f.querySelector<HTMLInputElement>(`[name="${rank}-${what}"]`)!.value.trim();
        if (typed === '') return null;
        const max = what === 'items' ? GUILD_BANK_MAX_STACK : MAX_GOLD;
        if (/^\d+$/.test(typed) && Number(typed) <= max) return Number(typed);
        wrong ||= `Type whole numbers up to ${GUILD_BANK_MAX_STACK.toLocaleString()} items and ${MAX_GOLD.toLocaleString()} gold.`;
        return null;
      };
      const rankLimit = (rank: AssignableGuildRank): GuildBankLimit => ({ items: read(rank, 'items'), gold: read(rank, 'gold') });
      const limits: GuildBankLimits = { officer: rankLimit('officer'), member: rankLimit('member'), recruit: rankLimit('recruit') };
      if (wrong) return wrong;
      const same = (a: Readonly<Record<AssignableGuildRank, Readonly<GuildBankLimit>>>): boolean =>
        ASSIGNABLE_GUILD_RANKS.every(rank => a[rank].items === limits[rank].items && a[rank].gold === limits[rank].gold);
      if (same(before)) return null;
      return { send: () => gameClient.sendSetGuildBankLimits(limits), isSaved: g => same(g.bankLimits ?? DEFAULT_GUILD_BANK_LIMITS) };
    },
  });
}
