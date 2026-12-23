import type { ClientSocialState, GuildInfo } from '@idle-party-rpg/shared';
import type { GameClient } from '../network/GameClient';
import { openGuildAlliance } from './GuildAllianceWindow';
import { openGuildBankLimits } from './GuildBankWindow';
import { openGuildInfoForm, openGuildListingForm, openGuildRankSettings, openGuildTagForm } from './GuildWindows';
import { openGuildHallLook } from './GuildHallLookWindow';
import { ownGuildRank } from './guildPanel';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { deferWhilePressed, setHtml } from './render';

interface ManageAction {
  id: string;
  label: (guild: GuildInfo, social: ClientSocialState) => string;
  hint: string;
  /** Left out, it always shows. */
  isShown?: (social: ClientSocialState) => boolean;
  open: (gameClient: GameClient) => void;
}

const ACTIONS: readonly ManageAction[] = [
  { id: 'info', label: () => 'Edit guild page', hint: 'The message of the day and what the guild is about', open: openGuildInfoForm },
  { id: 'tag', label: guild => (guild.tag ? 'Change tag' : 'Set a tag'), hint: 'The letters beside your members\' names', open: openGuildTagForm },
  { id: 'ranks', label: () => 'Rank settings', hint: 'What each rank can do, and where new members start', open: openGuildRankSettings },
  { id: 'bank_limits', label: () => 'Bank limits', hint: 'How much each rank can take in a day', open: openGuildBankLimits },
  { id: 'finder', label: () => 'Guild finder', hint: 'Whether players can find you and apply', open: openGuildListingForm },
  { id: 'hall', label: () => 'Guild hall look', hint: 'What your guild hall looks like inside', isShown: social => social.guildHallStyles !== undefined, open: openGuildHallLook },
  { id: 'alliance', label: (_guild, { guildAllianceOffers: { length } = [] }) => (length > 0 ? `Alliance (${length} ${length === 1 ? 'offer' : 'offers'})` : 'Alliance'), hint: 'Share a chat channel with one other guild', open: openGuildAlliance },
];

/** Everything only the leader can change about the guild, in one list. */
export function openGuildManage(gameClient: GameClient): void {
  const isLeader = (): boolean => ownGuildRank(gameClient.lastState?.social ?? null, gameClient.lastState?.username ?? '') === 'leader';
  if (!isLeader()) return;
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal" role="dialog" aria-label="Manage guild">
      <div class="player-options-header">
        <span class="player-options-title">Manage guild</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-manage-body"></div>
    </div>`;
  const body = overlay.querySelector('.guild-manage-body')!;
  const paint = (): void => {
    const social = gameClient.lastState?.social;
    const guild = social?.guild;
    if (guild) setHtml(body, ACTIONS.filter(({ isShown }) => isShown?.(social) ?? true).map(({ id, label, hint }) => `
      <button type="button" class="ui-row settings-row" data-manage="${id}">
        <span class="ui-row-main"><span class="ui-row-title">${label(guild, social)}</span><span class="ui-row-sub">${hint}</span></span>
        <span class="settings-row-chevron" aria-hidden="true">›</span>
      </button>`).join(''));
  };
  const unsubscribe = gameClient.subscribe((state) => {
    if (!state.social) return;
    if (isLeader()) deferWhilePressed(body, paint);
    else close();
  });
  const close = (): void => {
    unsubscribe();
    release(overlay);
    overlay.remove();
  };
  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const action = target.closest<HTMLElement>('[data-manage]')?.dataset.manage;
    if (action) ACTIONS.find(a => a.id === action)?.open(gameClient);
    else if (target === overlay || target.closest('.player-options-close')) close();
  });
  paint();
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_manage' });
  wireFocusOnInteract(overlay);
}
