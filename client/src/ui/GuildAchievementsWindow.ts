import type { GuildAchievementView } from '@idle-party-rpg/shared';
import { GUILD_ACHIEVEMENTS } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { escapeHtml } from './ItemIcon';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { setHtml } from './render';

export function guildAchievementsHtml(views: readonly GuildAchievementView[]): string {
  const rows = GUILD_ACHIEVEMENTS.flatMap((def) => {
    const view = views.find(v => v.id === def.id);
    if (!view || (view.goal === 0 && view.earnedAt === undefined)) return [];
    const earned = view.earnedAt !== undefined;
    const shown = Math.min(view.progress, view.goal);
    const percent = earned ? 100 : Math.floor((shown / view.goal) * 100);
    const status = earned
      ? `Earned ${escapeHtml(new Date(view.earnedAt!).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }))}`
      : `${shown.toLocaleString()} / ${view.goal.toLocaleString()}`;
    return [`
      <div class="guild-achievement${earned ? ' earned' : ''}">
        <div class="guild-achievement-name">${escapeHtml(def.name)}</div>
        <div class="social-user-sub">${escapeHtml(def.description)}</div>
        <div class="guild-achievement-bar" aria-hidden="true"><span style="width:${percent}%"></span></div>
        <div class="guild-achievement-status">${status}</div>
      </div>`];
  });
  return `<div class="guild-bank-note">Members earn these together, wherever they fight. They give no power.</div>${rows.join('')}`;
}

export function openGuildAchievements(gameClient: GameClient): void {
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal" role="dialog" aria-label="Guild achievements">
      <div class="player-options-header">
        <span class="player-options-title">Achievements</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-log-body"></div>
    </div>
  `;
  const body = overlay.querySelector('.guild-log-body')!;
  let loaded = false;
  const fail = (problem: string): void => {
    setHtml(body, `<div class="ui-empty">${escapeHtml(problem)}<br><button type="button" class="pixel-btn guild-log-retry">Try again</button></div>`);
  };
  const request = (): void => {
    if (gameClient.sendRequestGuildAchievements()) setHtml(body, '<div class="ui-empty">Loading…</div>');
    else fail(OFFLINE_NOTICE);
  };
  const unsubscribeAchievements = gameClient.onGuildAchievements((message) => {
    loaded = true;
    setHtml(body, guildAchievementsHtml(message.achievements));
  });
  const unsubscribeErrors = gameClient.onServerError((message, code) => {
    if (!loaded && code === 'guild_refused') fail(message);
  });
  const unsubscribeState = gameClient.subscribe((state) => {
    if (state.social && !state.social.guild) close();
  });
  const close = (): void => {
    unsubscribeAchievements();
    unsubscribeErrors();
    unsubscribeState();
    release(overlay);
    overlay.remove();
  };
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('.guild-log-retry')) request();
    else if (target === overlay || target.closest('.player-options-close')) close();
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_achievements' });
  wireFocusOnInteract(overlay);
  request();
}
