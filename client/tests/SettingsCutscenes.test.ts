import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameClient } from '../src/network/GameClient';
import { SettingsScreen } from '../src/screens/SettingsScreen';

function open(sent = true) {
  const listeners: (() => void)[] = [];
  const client = {
    lastState: { username: 'me', character: { level: 3 }, social: {} } as Record<string, unknown>,
    sendSetCutsceneAutoplay: vi.fn(() => sent),
    subscribe(cb: () => void) {
      listeners.push(cb);
      return () => {};
    },
  };
  const container = document.createElement('div');
  container.id = 'screen-settings';
  document.body.appendChild(container);
  new SettingsScreen('screen-settings', client as unknown as GameClient).openPlayerOptions();
  const button = (choice: string) => document.querySelector<HTMLButtonElement>(`.settings-option-row-cutscenes [data-choice="${choice}"]`)!;
  const chosen = () => document.querySelector<HTMLElement>('.settings-option-row-cutscenes [aria-checked="true"]')!.dataset.choice;
  const push = (cutscenes?: object): void => {
    client.lastState = { ...client.lastState, cutscenes };
    for (const cb of listeners) cb();
  };
  return { client, button, chosen, push };
}

describe('Play cutscenes automatically', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('is on until the server says otherwise, and sends a change', () => {
    const { client, button, chosen, push } = open();
    expect(chosen()).toBe('on');
    button('off').click();
    expect(client.sendSetCutsceneAutoplay).toHaveBeenCalledWith(false);
    expect(chosen()).toBe('off');
    push({ autoPlay: false });
    expect(chosen()).toBe('off');
    push(undefined);
    expect(chosen()).toBe('on');
  });

  it('goes back and says so when there is no connection', () => {
    const { button, chosen } = open(false);
    button('off').click();
    expect(chosen()).toBe('on');
    expect(document.querySelector('.toast')!.textContent).toContain('Not connected');
  });
});
