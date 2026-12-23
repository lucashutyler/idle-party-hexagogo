import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { ApproveScreen } from '../src/screens/ApproveScreen';
import { ClassSelectScreen } from '../src/screens/ClassSelectScreen';
import { LoginScreen } from '../src/screens/LoginScreen';
import { OfflineScreen } from '../src/screens/OfflineScreen';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { SuspensionScreen } from '../src/screens/SuspensionScreen';
import { UsernameScreen } from '../src/screens/UsernameScreen';
import { VerifyScreen } from '../src/screens/VerifyScreen';
import { unnamedControls } from './accessibleNames';

const client = {
  lastState: { username: 'me', character: { level: 3, codexVersion: 1 } },
  subscribe: () => () => {},
  onServerError: () => () => {},
} as unknown as GameClient;
const cache = { getSkillContent: () => ({ skills: {} }) } as unknown as WorldCache;

const SCREENS: Record<string, (id: string) => { onActivate(): void }> = {
  'sign-in': id => new LoginScreen(id, vi.fn(), vi.fn()),
  username: id => new UsernameScreen(id, vi.fn(), vi.fn()),
  'class select': id => new ClassSelectScreen(id, client, cache, vi.fn()),
  settings: id => new SettingsScreen(id, client),
  suspension: id => new SuspensionScreen(id),
  offline: id => new OfflineScreen(id, vi.fn()),
  verify: id => new VerifyScreen(id, vi.fn()),
  approve: id => new ApproveScreen(id),
};

function mount(name: string): HTMLElement {
  document.body.innerHTML = '<div id="screen"></div>';
  SCREENS[name]('screen').onActivate();
  return document.getElementById('screen')!;
}

describe('names for screen readers', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('finds controls that only look labelled', () => {
    document.body.innerHTML = `
      <button>×</button><button aria-label="Close">×</button><button><span aria-hidden="true">Go</span></button>
      <input placeholder="Name"><label for="a">Name</label><input id="a"><div role="dialog">Text</div>`;
    expect(unnamedControls()).toEqual(['<button>', '<button>', '<input placeholder="Name">', '<div role="dialog">']);
  });

  it.each(Object.keys(SCREENS))('are on every control of the %s screen', (name) => {
    const screen = mount(name);
    expect(screen.querySelectorAll('button, input, a').length).toBeGreaterThan(0);
    expect(unnamedControls(screen)).toEqual([]);
  });

  it.each(['username', 'sign-in', 'verify', 'approve', 'class select'])('an error on the %s screen is announced', (name) => {
    expect(mount(name).querySelector('.login-error')!.getAttribute('role')).toBe('alert');
  });

  it('are on every control of the Player Options and Privacy windows', () => {
    document.body.innerHTML = '<div id="screen"></div>';
    const settings = new SettingsScreen('screen', client);
    settings.openPlayerOptions();
    settings.openPrivacy();
    expect(document.querySelectorAll('[role="radiogroup"]').length).toBeGreaterThan(5);
    expect(unnamedControls()).toEqual([]);
  });
});
