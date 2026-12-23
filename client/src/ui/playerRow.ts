import { classIconHtml } from '@idle-party-rpg/shared';
import type { PlayerLook } from '@idle-party-rpg/shared';
import { taggedNameHtml } from './guildTag';
import { escapeHtml } from './ItemIcon';
import { lookBadgeHtml, lookTitleHtml } from './look';
import { keepFocus } from './sameControl';

export interface PlayerRowOptions {
  username: string;
  online: boolean;
  className?: string;
  guildTag?: string;
  look?: PlayerLook;
  /** Escaped HTML for the line under the name. */
  sub?: string;
  /** Plain text for a second line under the name. */
  note?: string;
  lead?: string;
  trail?: string;
  actions?: string;
  rowClass?: string;
}

export function statusDotHtml(online: boolean | undefined): string {
  return `<span class="social-status-dot ${online ? 'online' : 'offline'}" role="img" aria-label="${online ? 'Online' : 'Offline'}"></span>`;
}

/** One player as a row; the name opens the user popup through `.social-user-name-clickable`. */
export function playerRowHtml(o: PlayerRowOptions): string {
  const name = escapeHtml(o.username);
  return `<div class="social-user-row${o.rowClass ? ` ${o.rowClass}` : ''}" data-username="${name}">
    ${o.lead ?? ''}
    <button type="button" class="social-user-name-clickable" data-username="${name}">
      <span class="social-user-media">${classIconHtml(o.className)}${statusDotHtml(o.online)}</span>
      <span class="social-user-text">
        <span class="social-user-title">${taggedNameHtml(o.username, o.guildTag)}${lookBadgeHtml(o.look)}</span>
        ${lookTitleHtml(o.look)}
        ${o.sub ? `<span class="social-user-sub">${o.sub}</span>` : ''}
        ${o.note ? `<span class="social-user-sub social-user-note">${escapeHtml(o.note)}</span>` : ''}
      </span>
    </button>
    ${o.trail ?? ''}
    ${o.actions ? `<div class="social-user-actions">${o.actions}</div>` : ''}
  </div>`;
}

/** Writes only the rows whose markup changed, so a level-up elsewhere in a long list doesn't rebuild it. Focus stays on the same control. Each entry is one element. */
export function patchRows(list: Element, shown: readonly string[], rows: string[]): string[] {
  if (list.children.length !== shown.length) {
    list.innerHTML = '';
    shown = [];
  }
  const changed = rows.flatMap((html, i) => (html === shown[i] ? [] : [i]));
  const parsed = document.createElement('template');
  parsed.innerHTML = changed.map(i => rows[i]).join('');
  const replacements = [...parsed.content.children];
  keepFocus(list, () => {
    changed.forEach((rowIndex, i) => {
      const current = list.children[rowIndex];
      if (current) current.replaceWith(replacements[i]);
      else list.appendChild(replacements[i]);
    });
    while (list.children.length > rows.length) list.lastElementChild!.remove();
  });
  return rows;
}
