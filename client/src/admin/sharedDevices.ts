import { MAX_DEVICE_NOTE } from '@idle-party-rpg/shared';
import type { DeviceReviewStatus, SharedDeviceGroup } from '@idle-party-rpg/shared';
import { escapeHtml, putAdmin } from './api';
import type { AccountData } from './types';

export type DeviceFilter = '' | 'any' | 'unreviewed' | DeviceReviewStatus;

export const DEVICE_FILTERS: Record<DeviceFilter, string> = {
  '': 'All accounts',
  any: 'Any shared device',
  unreviewed: 'Shared, to review',
  watching: 'Shared, watching',
  allowed: 'Shared, allowed',
};

const BADGES: Record<Exclude<DeviceFilter, '' | 'any'>, { text: string; className: string }> = {
  unreviewed: { text: 'Shared device', className: 'admin-pill admin-pill-danger' },
  watching: { text: 'Watching', className: 'admin-pill admin-pill-gold' },
  allowed: { text: 'Shared, allowed', className: 'admin-pill' },
};

function stateOf(group: SharedDeviceGroup): Exclude<DeviceFilter, '' | 'any'> {
  return group.review?.status ?? 'unreviewed';
}

export function matchesDeviceFilter(group: SharedDeviceGroup | undefined, filter: DeviceFilter): boolean {
  if (filter === '') return true;
  return !!group && (filter === 'any' || stateOf(group) === filter);
}

export function deviceBadge(group: SharedDeviceGroup | undefined): string {
  if (!group) return '';
  const { text, className } = BADGES[stateOf(group)];
  const others = group.emails.length - 1;
  return `<span class="${className}" title="Signed in from the same browser as ${others} other account${others === 1 ? '' : 's'}">${text}</span>`;
}

/** The group and what staff decided about it. Saving only files it: no account is touched. */
export function deviceGroupHtml(group: SharedDeviceGroup, email: string, accounts: readonly AccountData[]): string {
  const { review, outdated } = group;
  const others = group.emails.filter(other => other !== email).map(other => {
    const name = accounts.find(a => a.email === other)?.username;
    return `<li>${name ? escapeHtml(name) : '<em>no username</em>'} (${escapeHtml(other)})</li>`;
  }).join('');
  const decided = review ?? outdated;
  const words = decided && (decided.status === 'allowed' ? 'Allowed' : 'Being watched');
  const history = decided
    ? `<p>${outdated ? 'Another account has joined since this was decided. Before that: ' : ''}${words} by ${escapeHtml(decided.by)}, ${new Date(decided.at).toLocaleDateString()}.</p>`
    : '';
  const button = (status: DeviceReviewStatus | '', label: string): string =>
    `<button type="button" class="admin-btn${review?.status === status ? '' : ' admin-btn-secondary'}" data-device-status="${status}">${label}</button>`;
  return `<div class="${stateOf(group) === 'unreviewed' ? 'admin-warn-box' : 'admin-info-box'} device-review">
    <strong>Shares a device with:</strong>
    <ul>${others}</ul>
    ${history}
    <p>Families and friends often share one. This only files the group for staff; nothing happens to the accounts.</p>
    <label>Note for staff, stored about these players
      <textarea data-device-note rows="2" maxlength="${MAX_DEVICE_NOTE}">${escapeHtml(decided?.note ?? '')}</textarea>
    </label>
    <div class="admin-modal-actions">
      ${button('allowed', review?.status === 'allowed' ? 'Save as allowed' : 'Allow')}
      ${button('watching', review?.status === 'watching' ? 'Keep watching' : 'Watch')}
      ${review ? button('', 'Clear the decision and note') : ''}
    </div>
  </div>`;
}

export function wireDeviceGroup(root: HTMLElement, group: SharedDeviceGroup, saved: (groups: SharedDeviceGroup[]) => void, refused: () => void): void {
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('[data-device-status]')];
  for (const button of buttons) {
    button.addEventListener('click', async () => {
      const note = root.querySelector<HTMLTextAreaElement>('[data-device-note]')!.value;
      const status = button.dataset.deviceStatus || null;
      for (const b of buttons) b.disabled = true;
      try {
        const { groups } = await putAdmin<{ groups: SharedDeviceGroup[] }>('/api/admin/shared-devices', { emails: group.emails, status, note });
        saved(groups);
      } catch (err) {
        alert(err instanceof Error ? err.message : 'That could not be saved.');
        for (const b of buttons) b.disabled = false;
        refused();
      }
    });
  }
}
