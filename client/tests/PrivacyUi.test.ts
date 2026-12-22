import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRIVACY } from '@idle-party-rpg/shared';
import type { PrivacySettings } from '@idle-party-rpg/shared';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { placeText } from '../src/ui/playerPlace';
import { dismissTop } from '../src/ui/ModalStack';
import type { GameClient } from '../src/network/GameClient';

function open(connected = true) {
  const listeners = new Set<() => void>();
  const client = {
    lastState: { username: 'me', social: { privacy: { ...DEFAULT_PRIVACY } } } as unknown as { social: { privacy: PrivacySettings } },
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    sendSetPrivacy: vi.fn(() => connected),
  };
  document.body.innerHTML = '<div id="screen-settings"></div>';
  new SettingsScreen('screen-settings', client as unknown as GameClient).openPrivacy();
  const active = () => [...document.querySelectorAll<HTMLElement>('.privacy-modal .settings-seg-btn[aria-checked="true"]')].map(b => b.dataset.choice);
  const pick = (row: string, choice: string) => (document.querySelector(`.settings-option-row-${row} [data-choice="${choice}"]`) as HTMLElement).click();
  const push = (privacy: PrivacySettings) => { client.lastState = { ...client.lastState, social: { privacy } }; for (const l of listeners) l(); };
  return { client, listeners, active, pick, push };
}

afterEach(() => {
  while (dismissTop()) { /* drain */ }
  document.body.innerHTML = '';
});

describe('Privacy settings', () => {
  it('shows the account\'s choices and sends the whole set on a change', () => {
    const t = open();
    expect(t.active()).toEqual(['requests', 'everyone', 'on']);
    t.pick('shareLocation', 'off');
    expect(t.client.sendSetPrivacy).toHaveBeenCalledWith({ ...DEFAULT_PRIVACY, shareLocation: false });
    t.pick('directMessages', 'nobody');
    expect(t.client.sendSetPrivacy).toHaveBeenLastCalledWith({ ...DEFAULT_PRIVACY, directMessages: 'nobody' });
  });

  it('follows a change from another device and stops once closed', () => {
    const t = open();
    t.push({ directMessages: 'known', friendRequests: 'nobody', shareLocation: false });
    expect(t.active()).toEqual(['known', 'nobody', 'off']);
    dismissTop();
    expect(t.listeners.size).toBe(0);
    expect(document.querySelector('.privacy-modal')).toBeNull();
  });

  it('goes back to the saved choice when nothing could be sent', () => {
    const t = open(false);
    t.pick('friendRequests', 'nobody');
    expect(t.active()).toEqual(['requests', 'everyone', 'on']);
  });
});

it('describes a place with only the names it was given', () => {
  expect(placeText({ roomName: 'Mill', zoneName: 'Vale' })).toBe('Mill, Vale');
  expect(placeText({ inDungeon: true, dungeonName: 'Crypt', roomName: 'Mill', zoneName: 'Vale' })).toBe('In Crypt, Vale');
  expect(placeText({ inDungeon: true })).toBe('In a dungeon');
  expect(placeText({})).toBe('Somewhere you haven\'t found');
});
