import type { GuildPerkView, ServerGuildProgressMessage } from '@idle-party-rpg/shared';
import { guildPerkEffectText } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { renderAssetImg } from './assets';
import { confirmDialog } from './ConfirmDialog';
import { ownGuildRank } from './guildPanel';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

const BUY_TIMEOUT_MS = 8000;
const NO_ANSWER = 'No answer from the game yet. Try again.';
const FAILURE_CODES: ReadonlySet<string | undefined> = new Set(['guild_refused', 'rate_limited', 'view_only']);

export interface PerkBuyer {
  isLeader: boolean;
  /** The perk being bought; no other can be bought meanwhile. */
  buying: string | null;
}

function pointsText(points: number): string {
  return `${points.toLocaleString()} ${points === 1 ? 'point' : 'points'}`;
}

function levelHtml({ level, xp, from, next, earnedToday, memberDailyCap }: ServerGuildProgressMessage): string {
  const percent = next === null ? 100 : Math.floor(((xp - from) / (next - from)) * 100);
  const today = earnedToday >= memberDailyCap
    ? `You earned all ${memberDailyCap.toLocaleString()} XP you can for your guild today. A new day starts at midnight UTC.`
    : `You earned ${earnedToday.toLocaleString()} of up to ${memberDailyCap.toLocaleString()} XP for your guild today.`;
  return `
    <div class="guild-level">
      <div class="guild-level-now">Level ${level}</div>
      <div class="guild-achievement-bar" aria-hidden="true"><span style="width:${percent}%"></span></div>
      <div class="guild-achievement-status">${next === null
        ? 'This is the highest level there is.'
        : `${(xp - from).toLocaleString()} / ${(next - from).toLocaleString()} XP. ${(next - xp).toLocaleString()} more for level ${level + 1}.`}</div>
      <div class="guild-achievement-status">${today}</div>
    </div>
    <div class="guild-bank-note">Members earn XP for the guild when they win fights and clear dungeons. Your own XP stays yours.</div>`;
}

function perkStateHtml(perk: GuildPerkView, { isLeader, buying }: PerkBuyer): string {
  if (perk.owned) return '<span class="social-badge friend">Owned</span>';
  const price = perk.cost === 0 ? 'Free' : `Costs ${pointsText(perk.cost)}`;
  if (perk.needs) {
    const short = perk.needs.includes(`Needs ${pointsText(perk.cost)}`);
    return `<span class="guild-perk-needs">${escapeHtml([...(short ? [] : [price]), ...perk.needs].join(' · '))}</span>`;
  }
  if (!isLeader) return `<span class="guild-perk-needs">${price} · Ready to buy</span>`;
  const label = perk.cost === 0 ? 'Get for free' : `Buy for ${pointsText(perk.cost)}`;
  return `<button type="button" class="social-action-btn guild-perk-buy" data-perk-id="${escapeHtml(perk.id)}" aria-label="${escapeHtml(`${label}: ${perk.name}`)}"${buying ? ' disabled' : ''}>${buying === perk.id ? 'Buying…' : label}</button>`;
}

function perkHtml(perk: GuildPerkView, buyer: PerkBuyer): string {
  return `
    <li class="guild-achievement guild-perk${perk.owned ? ' earned' : ''}">
      <div class="guild-achievement-name">${perk.icon ? `<span aria-hidden="true">${escapeHtml(perk.icon)}</span> ` : ''}${escapeHtml(perk.name)}</div>
      <div class="social-user-sub">${escapeHtml(perk.description)}</div>
      <div class="guild-perk-effect">${guildPerkEffectText(perk.effect)}</div>
      ${perk.effect.kind === 'hall_style' ? renderAssetImg('guild-hall', perk.id, { className: 'guild-perk-art', label: perk.name, alt: '', width: 320, height: 120 }) : ''}
      <div class="guild-perk-state">${perkStateHtml(perk, buyer)}</div>
    </li>`;
}

export function guildProgressHtml(progress: ServerGuildProgressMessage, buyer: PerkBuyer): string {
  const { perks, points } = progress;
  if (perks.length === 0) return levelHtml(progress);
  const levels = [...new Set(perks.map(perk => perk.level))].sort((a, b) => a - b);
  return `${levelHtml(progress)}
    <div class="guild-perk-points">${points === 0 ? 'No points' : pointsText(points)} to spend on perks</div>
    <div class="guild-bank-note">Each new level can bring points. ${buyer.isLeader ? 'You choose the perks for your guild, and it keeps them for good.' : 'Your guild leader chooses the perks.'}</div>
    ${levels.map(level => `
      <h2 class="social-group-header">From level ${level}</h2>
      <ul class="guild-perks">${perks.filter(perk => perk.level === level).map(perk => perkHtml(perk, buyer)).join('')}</ul>`).join('')}`;
}

export function openGuildProgress(gameClient: GameClient): void {
  const guildId = gameClient.lastState?.social?.guild?.id;
  if (!guildId) return;
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal" role="dialog" aria-label="Guild level and perks">
      <div class="player-options-header">
        <span class="player-options-title">Level and perks</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-perk-news" role="status"></div>
      <div class="guild-bank-problem" role="alert"></div>
      <div class="guild-log-body" tabindex="0" role="region" aria-label="Level and perks"></div>
    </div>`;
  const body = overlay.querySelector<HTMLElement>('.guild-log-body')!;
  const news = overlay.querySelector('.guild-perk-news')!;
  const problemNote = overlay.querySelector('.guild-bank-problem')!;
  let progress: ServerGuildProgressMessage | null = null;
  let problem = '';
  let buying: string | null = null;
  let buyTimer: ReturnType<typeof setTimeout> | undefined;
  let shownLevel = gameClient.lastState?.social?.guildLevel;

  const isLeader = (): boolean => ownGuildRank(gameClient.lastState?.social ?? null, gameClient.lastState?.username ?? '') === 'leader';
  const bodyHtml = (): string => {
    if (progress) return guildProgressHtml(progress, { isLeader: isLeader(), buying });
    return problem
      ? `<div class="ui-empty">${escapeHtml(problem)}<br><button type="button" class="pixel-btn guild-log-retry">Try again</button></div>`
      : '<div class="ui-empty">Loading…</div>';
  };
  const paint = (): void => deferWhilePressed(body, () => {
    const held = body.contains(document.activeElement);
    setHtml(body, bodyHtml());
    if (held && !body.contains(document.activeElement)) body.focus({ preventScroll: true });
  });
  const request = (): void => {
    problem = gameClient.sendRequestGuildProgress(guildId) ? '' : OFFLINE_NOTICE;
    paint();
  };
  const settle = (): void => {
    buying = null;
    clearTimeout(buyTimer);
  };
  const fail = (message: string): void => {
    if (progress) problemNote.textContent = message;
    else problem = message;
    settle();
    paint();
  };

  const unsubscribeProgress = gameClient.onGuildProgress((message) => {
    if (message.guildId !== guildId) return;
    progress = message;
    const bought = message.perks.find(perk => perk.id === buying && perk.owned);
    if (bought) news.textContent = `Your guild now has ${bought.name}.${bought.effect.kind === 'hall_style' ? ' Put it to use under Manage guild, Guild hall look.' : ''}`;
    settle();
    paint();
  });
  const unsubscribeErrors = gameClient.onServerError((message, code) => {
    if (FAILURE_CODES.has(code) && (buying || !progress)) fail(message);
  });
  const unsubscribeState = gameClient.subscribe(({ social }) => {
    if (!social) return;
    if (social.guild?.id !== guildId || social.guildLevel === undefined) {
      close();
      return;
    }
    if (social.guildLevel !== shownLevel) {
      shownLevel = social.guildLevel;
      request();
    } else if (progress) paint();
  });
  const close = (): void => {
    clearTimeout(buyTimer);
    unsubscribeProgress();
    unsubscribeErrors();
    unsubscribeState();
    release(overlay);
    overlay.remove();
  };

  const buy = async (perkId: string): Promise<void> => {
    const perk = progress?.perks.find(p => p.id === perkId);
    if (!perk || buying) return;
    const agreed = await confirmDialog({
      title: `Buy ${perk.name}?`,
      body: `It costs ${perk.cost === 0 ? 'nothing' : `${pointsText(perk.cost)} of your guild's ${pointsText(progress!.points)}`}. Your guild keeps it for good, and you can't take it back.`,
      confirmLabel: 'Buy perk',
    });
    if (!agreed || !overlay.isConnected || buying) return;
    news.textContent = '';
    problemNote.textContent = '';
    buying = perkId;
    if (!gameClient.sendBuyGuildPerk(guildId, perkId, perk.cost)) {
      fail(OFFLINE_NOTICE);
      return;
    }
    buyTimer = setTimeout(() => fail(NO_ANSWER), BUY_TIMEOUT_MS);
    paint();
  };

  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const button = target.closest<HTMLElement>('.guild-perk-buy');
    if (button) void buy(button.dataset.perkId!);
    else if (target.closest('.guild-log-retry')) request();
    else if (target === overlay || target.closest('.player-options-close')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_progress' });
  wireFocusOnInteract(overlay);
  request();
}
