import type { DungeonDefinition, DungeonFinderState, ServerStateMessage } from '@idle-party-rpg/shared';
import { DEFAULT_FINDER_PARTY_SIZE, MAX_FINDER_DUNGEONS, MAX_PARTY_SIZE, MIN_FINDER_PARTY_SIZE } from '@idle-party-rpg/shared';
import { OFFLINE_NOTICE } from '../network/GameClient';
import type { GameClient } from '../network/GameClient';
import type { WorldCache } from '../network/WorldCache';
import { dungeonRequirementLines } from './DungeonEntryCheck';
import { leadsParty } from './dungeonFinderText';
import { escapeHtml } from './ItemIcon';
import { showMapToast } from './MapToast';
import { bringToFront, release, wireFocusOnInteract } from './ModalStack';

const ANSWER_TIMEOUT_MS = 5000;

/** Whether a group of strangers could go in at all. */
export function takesGroups(dungeon: DungeonDefinition): boolean {
  return dungeonSeats(dungeon) >= MIN_FINDER_PARTY_SIZE;
}

export function dungeonSeats(dungeon: DungeonDefinition): number {
  return Math.min(MAX_PARTY_SIZE, dungeon.entryRequirements?.maxPartySize ?? MAX_PARTY_SIZE);
}

/** Dungeons the player has found that take a group. */
export function finderDungeons(worldCache: Pick<WorldCache, 'foundDungeons'>, state: ServerStateMessage | null): DungeonDefinition[] {
  return worldCache.foundDungeons(state?.unlocked ?? []).filter(takesGroups);
}

function choiceHtml(dungeon: DungeonDefinition, state: ServerStateMessage | null, isChosen: boolean): string {
  const lines = dungeonRequirementLines(dungeon, state);
  return `
    <label class="finder-choice">
      <input type="checkbox" value="${escapeHtml(dungeon.id)}"${isChosen ? ' checked' : ''} />
      <span class="finder-choice-text">
        <span class="finder-choice-name">${escapeHtml(dungeon.name)}</span>
        <span class="finder-choice-sub">${lines.length > 0 ? escapeHtml(lines.join(' · ')) : 'Open to everyone'}</span>
      </span>
    </label>`;
}

/** Without how long the wait has been, which changes by itself. */
function choiceKey(finder: DungeonFinderState | undefined): string {
  return JSON.stringify(finder?.step === 'queued' ? { ...finder, waitedMs: undefined } : finder);
}

/** Picks the dungeons to look for a group for, or changes that. Closes by itself once the finder has the answer. */
export function openDungeonFinder(gameClient: GameClient, worldCache: Pick<WorldCache, 'foundDungeons'>, dungeonId?: string): void {
  const state = gameClient.lastState;
  const finder = state?.social?.dungeonFinder;
  if (finder && finder.step !== 'queued') return;
  const dungeons = finderDungeons(worldCache, state);
  const only = dungeons.length === 1 ? [dungeons[0].id] : [];
  const chosen = new Set(finder?.dungeonIds ?? (dungeonId ? [] : only));
  const isFull = chosen.size >= MAX_FINDER_DUNGEONS;
  const leftOut = dungeonId && isFull && !chosen.has(dungeonId) ? dungeons.find(dungeon => dungeon.id === dungeonId) : undefined;
  if (dungeonId && !isFull) chosen.add(dungeonId);
  const canChoose = !state || leadsParty(state);
  const hasHires = (state?.social?.party?.henchmen?.length ?? 0) > 0;
  const sizes = Array.from({ length: MAX_PARTY_SIZE - MIN_FINDER_PARTY_SIZE + 1 }, (_, i) => MIN_FINDER_PARTY_SIZE + i);

  const overlay = document.createElement('div');
  overlay.className = 'player-options-overlay';
  overlay.innerHTML = `
    <div class="player-options-modal finder-modal" role="dialog" aria-label="Find a dungeon group">
      <div class="player-options-header">
        <span class="player-options-title">Find a dungeon group</span>
        <button type="button" class="player-options-close" aria-label="Close">×</button>
      </div>
      <div class="finder-body">
        <p class="finder-note">We look for players to go with. When there is a group, you all walk to the entrance and go in together. You keep fighting while you wait.</p>
        <p class="finder-note finder-note-strong">Keep the game open: you lose your place a minute after you leave it.</p>
        ${leftOut ? `<p class="finder-note finder-note-strong">You're already looking for ${MAX_FINDER_DUNGEONS} dungeons. Untick one to look for ${escapeHtml(leftOut.name)}.</p>` : ''}
        ${canChoose ? '' : '<p class="finder-note finder-note-strong">Only the party\'s owner or a leader can choose.</p>'}
        ${dungeons.length === 0 ? '<div class="ui-empty">Find a dungeon on the map first.</div>' : `
          <fieldset class="finder-choices"${canChoose ? '' : ' disabled'}>
            <legend>Dungeons, up to ${MAX_FINDER_DUNGEONS}</legend>
            ${dungeons.map(dungeon => choiceHtml(dungeon, state, chosen.has(dungeon.id))).join('')}
          </fieldset>
          <label class="finder-size">
            <span>Smallest group to go with</span>
            <select name="minSize"${canChoose ? '' : ' disabled'}>
              <option value="">Usual size</option>
              ${sizes.map(size => `<option value="${size}"${finder?.minSize === size ? ' selected' : ''}>${size === MAX_PARTY_SIZE ? `${size} players` : `${size} players or more`}</option>`).join('')}
            </select>
          </label>
          <p class="finder-note">The usual size is ${DEFAULT_FINDER_PARTY_SIZE} players, or what the dungeon asks for.</p>`}
        ${hasHires ? '<p class="finder-note finder-note-strong">Your hired fighters stay while you wait, and leave once a group forms.</p>' : ''}
      </div>
      <div class="finder-actions">
        ${finder ? '<button type="button" class="pixel-btn finder-btn" data-finder="stop">Stop looking</button>' : '<button type="button" class="pixel-btn finder-btn" data-finder="close">Cancel</button>'}
        ${canChoose && dungeons.length > 0 ? `<button type="button" class="pixel-btn finder-btn finder-btn-main" data-finder="join">${finder ? 'Save' : 'Find a group'}</button>` : ''}
      </div>
    </div>`;

  const boxes = [...overlay.querySelectorAll<HTMLInputElement>('.finder-choice input')];
  const buttons = [...overlay.querySelectorAll<HTMLButtonElement>('.finder-actions .finder-btn')];
  let isWaiting = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const picked = (): string[] => boxes.filter(box => box.checked).map(box => box.value);
  const pickedSize = (): number | undefined => Number(overlay.querySelector<HTMLSelectElement>('select')?.value) || undefined;
  const sync = (): void => {
    const count = picked().length;
    for (const box of boxes) box.disabled = !box.checked && count >= MAX_FINDER_DUNGEONS;
    for (const button of buttons) button.disabled = button.dataset.finder !== 'close' && (isWaiting || (button.dataset.finder === 'join' && count === 0));
  };
  const wait = (sent: boolean): void => {
    clearTimeout(timer);
    isWaiting = sent;
    if (!sent) showMapToast(document.body, OFFLINE_NOTICE);
    else timer = setTimeout(() => stopWaiting(), ANSWER_TIMEOUT_MS);
    sync();
  };
  const stopWaiting = (): void => {
    clearTimeout(timer);
    isWaiting = false;
    sync();
  };

  const startedWith = choiceKey(finder);
  const unsubscribes = [
    gameClient.onServerError(stopWaiting),
    gameClient.subscribe((next) => {
      if (choiceKey(next.social?.dungeonFinder) !== startedWith) close();
    }),
  ];
  const close = (): void => {
    clearTimeout(timer);
    for (const unsubscribe of unsubscribes) unsubscribe();
    release(overlay);
    overlay.remove();
  };
  const join = (): void => {
    const ids = picked();
    const size = pickedSize();
    const isSame = !!finder && size === finder.minSize && ids.length === finder.dungeonIds.length && ids.every(id => finder.dungeonIds.includes(id));
    if (isSame) close();
    else wait(gameClient.sendJoinDungeonFinder(ids, size));
  };

  overlay.addEventListener('change', sync);
  overlay.addEventListener('click', (e) => {
    const target = e.target as Element;
    if (target === overlay || target.closest('.player-options-close')) return close();
    const action = target.closest<HTMLElement>('[data-finder]')?.dataset.finder;
    if (action === 'close') close();
    else if (action === 'stop') wait(gameClient.sendLeaveDungeonFinder());
    else if (action === 'join') join();
  });
  sync();
  document.body.appendChild(overlay);
  bringToFront(overlay, close, { view: 'dungeon_finder' });
  wireFocusOnInteract(overlay);
}
