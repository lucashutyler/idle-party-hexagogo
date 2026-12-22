import type { GuildWarMemberView, GuildWarRoomView, PartyGridPosition, WarFighterSlot } from '@idle-party-rpg/shared';
import { MAX_WAR_FIGHTERS, classIconHtml } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import { guildWarFeed } from './guildWarFeed';
import { escapeHtml } from './ItemIcon';
import { roomTitle } from './guildWarText';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';
import { partyGridCell } from './partyGridLayout';
import { deferWhilePressed, setHtml } from './render';

const SAVE_TIMEOUT_MS = 8000;
const NO_ANSWER = 'No answer from the game yet. Try again.';
const TEAM_FULL = `A team has at most ${MAX_WAR_FIGHTERS} fighters. Take someone off first, or swap them.`;
const JUST_LOCKED = 'Teams have just locked. Anyone you added or moved is back as they were.';
const GRID_POSITIONS: readonly PartyGridPosition[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];

type Selection = { username: string } | { position: PartyGridPosition } | null;

export interface TeamDraft {
  fighters: readonly WarFighterSlot[];
  selected: Selection;
  /** Why the last tap changed nothing. */
  note?: string;
}

function selectedName({ selected }: TeamDraft): string | undefined {
  return selected && 'username' in selected ? selected.username : undefined;
}

/** Puts `username` on `position`; whoever stands there swaps places, or goes off when `username` came from the list. */
function place(fighters: readonly WarFighterSlot[], username: string, position: PartyGridPosition): TeamDraft {
  const before = fighters.find(f => f.username === username);
  const occupant = fighters.find(f => f.position === position && f.username !== username);
  if (!before && !occupant && fighters.length >= MAX_WAR_FIGHTERS) return { fighters, selected: { username }, note: TEAM_FULL };
  const others = fighters.filter(f => f !== before && f !== occupant);
  const swapped = before && occupant ? [{ username: occupant.username, position: before.position }] : [];
  return { fighters: [...others, ...swapped, { username, position }], selected: null };
}

export function tapMember(draft: TeamDraft, username: string): TeamDraft {
  const { fighters, selected } = draft;
  if (selected && 'position' in selected) return place(fighters, username, selected.position);
  return { fighters, selected: selected?.username === username ? null : { username } };
}

export function tapCell(draft: TeamDraft, position: PartyGridPosition, locked = false): TeamDraft {
  const { fighters, selected } = draft;
  const occupant = fighters.find(f => f.position === position);
  if (locked) return { fighters, selected: occupant && selectedName(draft) !== occupant.username ? { username: occupant.username } : null };
  if (selected && 'username' in selected) {
    return selected.username === occupant?.username ? { fighters, selected: null } : place(fighters, selected.username, position);
  }
  if (occupant) return { fighters, selected: { username: occupant.username } };
  return { fighters, selected: selected?.position === position ? null : { position } };
}

export function takeOff({ fighters }: TeamDraft, username: string): TeamDraft {
  return { fighters: fighters.filter(f => f.username !== username), selected: null };
}

export function sameTeam(a: readonly WarFighterSlot[], b: readonly WarFighterSlot[]): boolean {
  return a.length === b.length && a.every(f => b.some(other => other.username === f.username && other.position === f.position));
}

/** What is left of a draft once teams lock: the saved team without those taken off. */
export function lockedDraft(base: readonly WarFighterSlot[], fighters: readonly WarFighterSlot[]): WarFighterSlot[] {
  return base.filter(slot => fighters.some(f => f.username === slot.username));
}

interface TeamView {
  draft: TeamDraft;
  members: readonly GuildWarMemberView[];
  self: string;
  locked: boolean;
  /** Why a member can't be picked for this room, by name. */
  refusals: ReadonlyMap<string, string>;
}

function gridHtml({ draft, members, self, locked, refusals }: TeamView): string {
  const selected = draft.selected;
  const cells = GRID_POSITIONS.map((position) => {
    const fighter = draft.fighters.find(f => f.position === position);
    const { columnLabel } = partyGridCell(position);
    const isSelected = selected !== null && ('username' in selected ? selected.username === fighter?.username : selected.position === position);
    const refusal = fighter && refusals.get(fighter.username);
    const classes = ['social-party-cell', fighter ? 'occupied' : '', fighter?.username === self ? 'self' : '', isSelected ? 'war-selected' : '', refusal ? 'war-unfit' : ''];
    const name = fighter ? escapeHtml(fighter.username) : '';
    const className = members.find(m => m.username === fighter?.username)?.className;
    return `<button type="button" class="${classes.filter(Boolean).join(' ')}" data-pos="${position}" aria-pressed="${isSelected}"`
      + ` aria-label="${columnLabel}, row ${Math.floor(position / 3) + 1}: ${name || 'empty'}${refusal ? ', can\'t fight' : ''}"${locked && !fighter ? ' disabled' : ''}>`
      + (fighter ? `<span class="social-party-cell-name">${className ? classIconHtml(className) : ''}<span class="social-party-cell-label">${name}</span></span>` : '')
      + '</button>';
  }).join('');
  return `<div class="war-team-columns" aria-hidden="true"><span>Back</span><span>Mid</span><span>Front</span></div>
    <div class="social-party-grid war-team-grid">${cells}</div>`;
}

function hintText({ draft, locked, refusals }: TeamView): string {
  if (draft.note) return draft.note;
  const name = selectedName(draft);
  if (locked) return name ? '' : 'Teams are locked. You can only take fighters off.';
  if (name) return `Now tap a place for ${name}.`;
  if (draft.selected) return 'Now tap a member for that place.';
  const unfit = draft.fighters.map(f => refusals.get(f.username)).find(reason => reason !== undefined);
  if (unfit) return `${unfit} Take them off, or put someone else there.`;
  return 'Tap a member, then a place on the grid. The front column is hit first.';
}

function memberHtml(member: GuildWarMemberView, view: TeamView): string {
  const { draft, locked, refusals } = view;
  const name = escapeHtml(member.username);
  const onTeam = draft.fighters.some(f => f.username === member.username);
  const refusal = refusals.get(member.username);
  const selected = selectedName(draft) === member.username;
  const status = refusal ? `<span class="war-member-refusal">${escapeHtml(refusal)}</span>` : onTeam ? '<span class="war-member-on">On this team</span>' : '';
  return `<button type="button" class="war-member${selected ? ' war-selected' : ''}" data-member="${name}" aria-pressed="${selected}"${locked || (refusal && !onTeam) ? ' disabled' : ''}>
      <span class="war-member-icon" aria-hidden="true">${classIconHtml(member.className)}</span>
      <span class="war-member-text"><span class="war-member-name">${name}</span><span class="war-member-sub">Lv ${member.level} ${member.className}</span>${status}</span>
    </button>`;
}

export function teamEditorHtml(view: TeamView): string {
  const { draft, members, refusals } = view;
  const name = selectedName(draft);
  const taken = name !== undefined && draft.fighters.some(f => f.username === name);
  const listed = [...members].sort((a, b) => Number(refusals.has(a.username)) - Number(refusals.has(b.username)) || b.level - a.level || a.username.localeCompare(b.username));
  return `
    ${gridHtml(view)}
    <div class="war-team-hint" role="status">${escapeHtml(hintText(view))}</div>
    <div class="war-team-tools">
      <span class="war-team-count">${draft.fighters.length} of ${MAX_WAR_FIGHTERS} fighters</span>
      ${taken ? `<button type="button" class="social-action-btn remove-friend war-team-off">Take ${escapeHtml(name!)} off</button>`
        : draft.fighters.length > 0 ? '<button type="button" class="social-action-btn war-team-clear">Clear team</button>' : ''}
    </div>
    <div class="social-group-header">Ready to fight (${members.length})</div>
    ${listed.length > 0 ? `<div class="war-members">${listed.map(member => memberHtml(member, view)).join('')}</div>`
      : '<div class="ui-empty">No member is ready yet. Each one turns on "Fight for my guild" at the top of the Guild rooms window.</div>'}`;
}

function withPunctuation(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Picks a guild's team for one room. The whole team is sent on Save; until then nothing changes. */
export function openGuildWarTeamEditor(gameClient: GameClient, roomId: string): void {
  const feed = guildWarFeed(gameClient);
  const roomOf = (): GuildWarRoomView | undefined => feed.data?.rooms.find(r => r.roomId === roomId);
  const opened = roomOf();
  if (!opened || !feed.data?.guild?.canAssign) return;
  const guildId = feed.data.guild.guildId;
  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal guild-log-modal war-team-modal" role="dialog" aria-label="${escapeHtml(`Team for ${opened.name}`)}">
      <div class="player-options-header">
        <span class="player-options-title">${escapeHtml(roomTitle(opened.name))}</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="guild-log-body"></div>
      <div class="war-team-foot">
        <div class="war-team-error" role="alert" hidden></div>
        <button type="button" class="pixel-btn war-team-cancel">Cancel</button>
        <button type="button" class="pixel-btn confirm-ok war-team-save">Save team</button>
      </div>
    </div>`;
  const body = overlay.querySelector('.guild-log-body')!;
  const error = overlay.querySelector<HTMLElement>('.war-team-error')!;
  const save = overlay.querySelector<HTMLButtonElement>('.war-team-save')!;
  let base: readonly WarFighterSlot[] = opened.team ?? [];
  let draft: TeamDraft = { fighters: base, selected: null };
  let saving = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const showError = (text: string): void => {
    error.textContent = text;
    error.hidden = text === '';
  };
  const settle = (): void => {
    saving = false;
    clearTimeout(timer);
  };
  const refusals = (): Map<string, string> => {
    const data = feed.data;
    const found = new Map((roomOf()?.cannotFight ?? []).map(({ username, reason }) => [username, reason]));
    for (const other of data?.rooms ?? []) {
      if (other.roomId === roomId) continue;
      for (const { username } of other.team ?? []) if (!found.has(username)) found.set(username, withPunctuation(`On the team for ${other.name}`));
    }
    const ready = new Set(data?.guild?.members.map(m => m.username));
    for (const { username } of draft.fighters) if (!ready.has(username)) found.set(username, `${username} isn't ready to fight for your guild any more.`);
    return found;
  };
  /** The server refuses anything else from here on, and nobody could be put back by hand. */
  const keepToLock = (): void => {
    if (!feed.data?.locked || saving) return;
    const fighters = lockedDraft(base, draft.fighters);
    if (sameTeam(fighters, draft.fighters)) return;
    draft = { fighters, selected: null };
    showError(JUST_LOCKED);
  };
  const paint = (): void => {
    const { data } = feed;
    const html = teamEditorHtml({ draft, members: data?.guild?.members ?? [], self: gameClient.lastState?.username ?? '', locked: !!data?.locked, refusals: refusals() });
    save.disabled = saving || sameTeam(draft.fighters, base);
    save.textContent = saving ? 'Saving…' : 'Save team';
    deferWhilePressed(body, () => {
      const { pos, member } = (document.activeElement as HTMLElement | null)?.dataset ?? {};
      const focused = pos ? `[data-pos="${pos}"]` : member ? `[data-member="${CSS.escape(member)}"]` : null;
      if (setHtml(body, html) && focused) body.querySelector<HTMLElement>(focused)?.focus({ preventScroll: true });
    });
  };

  const unsubscribeFeed = feed.onChange(() => {
    const room = roomOf();
    const guild = feed.data?.guild;
    if (feed.data && (!room || guild?.guildId !== guildId || !guild.canAssign)) {
      close();
      return;
    }
    const team = room?.team ?? [];
    if (saving && sameTeam(team, draft.fighters)) {
      close();
      return;
    }
    if (!sameTeam(team, base)) {
      const untouched = sameTeam(draft.fighters, base);
      base = team;
      if (untouched) draft = { fighters: team, selected: null };
      else if (!saving) showError('This team has just been changed by someone else, or a member left it. Saving puts yours in its place.');
    }
    keepToLock();
    paint();
  });
  const unsubscribeErrors = gameClient.onServerError((message, code) => {
    if (!saving || (code !== 'guild_refused' && code !== 'rate_limited' && code !== 'view_only')) return;
    settle();
    showError(message);
    keepToLock();
    paint();
  });
  const unsubscribeState = gameClient.subscribe(() => feed.ensure());
  const close = (): void => {
    clearTimeout(timer);
    unsubscribeFeed();
    unsubscribeErrors();
    unsubscribeState();
    release(overlay);
    overlay.remove();
  };

  const send = (): void => {
    if (saving) return;
    showError('');
    if (!gameClient.sendSetGuildWarTeam(roomId, [...draft.fighters])) {
      showError(OFFLINE_NOTICE);
      return;
    }
    saving = true;
    timer = setTimeout(() => {
      settle();
      showError(NO_ANSWER);
      keepToLock();
      paint();
    }, SAVE_TIMEOUT_MS);
    paint();
  };

  overlay.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const cell = target.closest<HTMLElement>('.war-team-grid [data-pos]');
    const member = target.closest<HTMLElement>('[data-member]');
    if (target.closest('.war-team-save')) send();
    else if (target.closest('.player-options-close, .war-team-cancel')) close();
    // A slip outside the window would throw the changes away
    else if (target === overlay) { if (sameTeam(draft.fighters, base)) close(); }
    else if (saving) return;
    else {
      if (cell) draft = tapCell(draft, Number(cell.dataset.pos) as PartyGridPosition, feed.data?.locked);
      else if (member) draft = tapMember(draft, member.dataset.member!);
      else if (target.closest('.war-team-off')) draft = takeOff(draft, selectedName(draft)!);
      else if (target.closest('.war-team-clear')) draft = { fighters: [], selected: null };
      else return;
      showError('');
      paint();
      if (member && selectedName(draft)) body.scrollTop = 0;
      else if (cell && draft.selected && 'position' in draft.selected) body.querySelector('.war-members')?.scrollIntoView?.({ block: 'nearest' });
    }
  });
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'guild_war_team' });
  wireFocusOnInteract(overlay);
  paint();
  feed.refresh();
}
