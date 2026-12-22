import { beforeEach, describe, expect, it } from 'vitest';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { applyTextSize, savedTextSize } from '../src/ui/textSize';
import type { GameClient } from '../src/network/GameClient';

const scale = () => document.documentElement.style.getPropertyValue('--text-scale');

describe('text size', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="screen-settings"></div>';
  });

  it('falls back to normal for nothing saved or a value it does not know', () => {
    expect(savedTextSize()).toBe('normal');
    localStorage.setItem('textSize', 'huge');
    applyTextSize();
    expect(scale()).toBe('1');
  });

  it('applies and saves the choice made in Player Options', () => {
    const client = { lastState: { username: 'me', character: { level: 3 } }, subscribe: () => () => {} } as unknown as GameClient;
    new SettingsScreen('screen-settings', client).openPlayerOptions();
    const large = document.querySelector<HTMLButtonElement>('.settings-option-row-text [data-choice="large"]')!;
    large.click();
    expect(large.getAttribute('aria-checked')).toBe('true');
    expect(document.querySelectorAll('.settings-option-row-retreat [aria-checked="true"]')).toHaveLength(1);
    expect(scale()).toBe('1.15');
    expect(savedTextSize()).toBe('large');
  });
});
