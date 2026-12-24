import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerThemeSubmissionsMessage, ThemeDefinition } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { TRIAL_SECONDS, openThemePicker } from '../src/ui/ThemePicker';
import { ownTheme, saveOwnTheme, saveTheme, savedTheme, startTheme, choiceOf } from '../src/ui/theme';
import { setVisitingFrom } from '../src/ui/visiting';
import { unnamedControls } from './accessibleNames';

const theme = (id: string, name: string, accent: string): ThemeDefinition => ({
  id, name, colors: { background: '#08140c', panel: '#16301f', text: '#f4fff6', mutedText: '#bfdcc6', accent, action: '#3fae6a' },
});
const MOSS = { ...theme('moss', 'Moss <3 &', '#e8c65a'), credit: 'a<3 friend' };
const EMBER = theme('ember', 'Ember', '#ffb36b');

let answer: (message: ServerThemeSubmissionsMessage) => void;
let online = true;
const client = {
  lastState: { username: 'me', character: { level: 3 } },
  subscribe: () => () => {},
  onThemeSubmissions: (listener: typeof answer) => { answer = listener; return () => { answer = () => {}; }; },
  sendRequestThemeSubmissions: vi.fn(() => online),
  sendSubmitTheme: vi.fn(() => online),
  sendWithdrawTheme: vi.fn(() => online),
} as unknown as GameClient;

const accent = () => document.documentElement.style.getPropertyValue('--gold');
const el = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const click = (selector: string) => el(selector).click();
const type = (selector: string, value: string) => {
  el<HTMLInputElement>(selector).value = value;
  el(selector).dispatchEvent(new Event('input', { bubbles: true }));
};
let close: () => void;
const open = async () => {
  close = openThemePicker(client, () => {});
  await vi.waitFor(() => expect(el('.theme-status').textContent).toBe(''));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearInterval', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
  localStorage.clear();
  online = true;
  document.body.innerHTML = '';
  startTheme('');
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ themes: [MOSS, EMBER] }) })));
});
afterEach(() => {
  close?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('picking a theme', () => {
  it('asks for nothing guests can\'t send in', async () => {
    setVisitingFrom('Eastmarch');
    try {
      await open();
      expect(client.sendRequestThemeSubmissions).not.toHaveBeenCalled();
      expect(el('.theme-send').hidden).toBe(true);
    } finally {
      setVisitingFrom(undefined);
    }
  });

  it('lists the standard look and every theme, escaped and named', async () => {
    await open();
    expect([...document.querySelectorAll('.theme-card-name')].map(name => name.textContent)).toEqual(['Standard', 'Moss <3 &', 'Ember']);
    expect(document.body.textContent).toContain('by a<3 friend');
    expect(document.querySelectorAll('.theme-list :is(b, i)')).toHaveLength(0);
    expect(el('[data-theme="default"]').getAttribute('aria-disabled')).toBe('true');
    expect(unnamedControls()).toEqual([]);
  });

  it('shows a theme at once and keeps it only when told to', async () => {
    await open();
    click('[data-theme="moss"]');
    expect(accent()).toBe('#e8c65a');
    expect(savedTheme()).toBeNull();
    expect(document.activeElement).toBe(el('.theme-keep'));
    click('.theme-keep');
    expect(savedTheme()?.id).toBe('moss');
    expect(el('.theme-trial').hidden).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(accent()).toBe('#e8c65a');
    expect(el('[data-theme="moss"]').getAttribute('aria-disabled')).toBe('true');
  });

  it('goes back by itself, on Undo, and when the window closes', async () => {
    saveTheme(choiceOf(EMBER));
    await open();
    click('[data-theme="moss"]');
    vi.advanceTimersByTime((TRIAL_SECONDS - 1) * 1000);
    expect(accent()).toBe('#e8c65a');
    vi.advanceTimersByTime(1500);
    expect(accent()).toBe('#ffb36b');
    click('[data-theme="moss"]');
    click('.theme-undo');
    expect(accent()).toBe('#ffb36b');
    click('[data-theme="moss"]');
    close();
    expect(accent()).toBe('#ffb36b');
    expect(savedTheme()?.id).toBe('ember');
  });

  it('restarts the time for a second theme, and the standard look needs no trial', async () => {
    await open();
    click('[data-theme="moss"]');
    vi.advanceTimersByTime(10_000);
    click('[data-theme="ember"]');
    vi.advanceTimersByTime(10_000);
    expect(accent()).toBe('#ffb36b');
    click('.theme-keep');
    click('[data-theme="default"]');
    expect(accent()).toBe('');
    expect(savedTheme()).toBeNull();
  });

  it('says when the list can\'t be loaded, with the standard look still there', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    close = openThemePicker(client, () => {});
    await vi.waitFor(() => expect(el('.theme-status').textContent).toContain('couldn\'t be loaded'));
    expect(document.querySelectorAll('.theme-card')).toHaveLength(1);
  });

  it('opens from Player Options, which shows the name, and closes with it', async () => {
    document.body.innerHTML = '<div id="screen-settings"></div>';
    const settings = new SettingsScreen('screen-settings', client);
    settings.openPlayerOptions();
    expect(el('.theme-setting-name').textContent).toBe('Standard');
    click('.theme-choose');
    await vi.waitFor(() => expect(el('[data-theme="moss"]')).not.toBeNull());
    click('[data-theme="moss"]');
    click('.theme-keep');
    expect(el('.theme-setting-name').textContent).toBe('Moss <3 &');
    settings.onDeactivate();
    expect(document.querySelector('.theme-modal')).toBeNull();
  });
});

describe('making a theme', () => {
  it('can be saved only once every colour can be read', async () => {
    await open();
    click('.theme-make');
    expect(unnamedControls()).toEqual([]);
    const save = el<HTMLButtonElement>('.theme-save');
    expect(save.disabled).toBe(false);
    type('[data-hex="mutedText"]', '#444444');
    expect(save.disabled).toBe(true);
    expect(el('.theme-form-problems').textContent).toMatch(/Quiet text: too faint on panels\. The contrast is \d\.\d and must be at least 4\.5\./);
    type('[data-hex="mutedText"]', 'nonsense');
    expect(el('.theme-form-problems').textContent).toBe('Quiet text: write it like #1c2656.');
    type('[data-hex="panel"]', '#ffffff');
    type('[data-hex="mutedText"]', 'D0D8F0');
    expect(el<HTMLInputElement>('[data-pick="mutedText"]').value).toBe('#d0d8f0');
    expect(el('.theme-form-problems').textContent).toContain('Panels: too light');
    type('[data-hex="panel"]', '#1c2656');
    type('.theme-name', ' ');
    expect(el('.theme-form-problems').textContent).toBe('Give the theme a name.');
    type('.theme-name', 'Mine');
    save.click();
    expect(ownTheme()).toMatchObject({ name: 'Mine', colors: { mutedText: '#d0d8f0' } });
    expect(savedTheme()).toBeNull();
    click('.theme-keep');
    expect(savedTheme()).toEqual({ id: 'custom', design: ownTheme() });
  });

  it('undoing an edit keeps the look that was saved, and the edited theme can be used later', async () => {
    saveOwnTheme(choiceOf(MOSS).design);
    saveTheme({ id: 'custom', design: choiceOf(MOSS).design });
    await open();
    click('.theme-make');
    type('[data-pick="accent"]', '#ffb36b');
    expect(el<HTMLInputElement>('[data-hex="accent"]').value).toBe('#ffb36b');
    click('.theme-save');
    expect(accent()).toBe('#ffb36b');
    click('.theme-undo');
    expect(accent()).toBe('#e8c65a');
    expect(el('[data-theme="custom"]').hasAttribute('aria-disabled')).toBe(false);
  });

  it('keeps unsaved work when the window is closed, until Reset', async () => {
    await open();
    click('.theme-make');
    type('[data-hex="accent"]', '#ffb36b');
    click('.theme-editor-modal .player-options-close');
    click('.theme-make');
    expect(el<HTMLInputElement>('[data-hex="accent"]').value).toBe('#ffb36b');
    click('.theme-reset');
    expect(el<HTMLInputElement>('[data-hex="accent"]').value).toBe('#ffcb3d');
  });

  it('discarding an edit goes back to the saved theme, also after closing and after Reset', async () => {
    const own = choiceOf(MOSS).design;
    saveOwnTheme(own);
    await open();
    click('.theme-make');
    expect(el('.theme-discard').hidden).toBe(true);
    type('[data-hex="accent"]', '#ffb36b');
    expect(el('.theme-discard').hidden).toBe(false);
    click('.theme-editor-modal .player-options-close');
    click('.theme-make');
    expect(el('.theme-discard').hidden).toBe(false);
    click('.theme-discard');
    expect(el<HTMLInputElement>('[data-hex="accent"]').value).toBe('#e8c65a');
    expect(el('.theme-discard').hidden).toBe(true);
    expect(document.activeElement).toBe(el('.theme-name'));
    click('.theme-reset');
    click('.theme-discard');
    click('.theme-save');
    expect(ownTheme()).toEqual(own);
  });

  it('has nothing to discard before a theme is saved', async () => {
    await open();
    click('.theme-make');
    type('[data-hex="accent"]', '#ffb36b');
    expect(el('.theme-discard').hidden).toBe(true);
  });

  it('puts a description of several lines on one, and says plainly what text can\'t be used', async () => {
    await open();
    answer({ type: 'theme_submissions', canSubmit: true, submissions: [] });
    click('.theme-make');
    const problems = () => el('.theme-form-problems').textContent;
    type('.theme-description', 'Dark\n\n and\tcalm. ');
    expect(el<HTMLButtonElement>('.theme-save').disabled).toBe(false);
    type('.theme-name', '\u3164');
    expect(problems()).toMatch(/^Name: it holds characters that can't be seen/);
    type('.theme-name', '<b');
    expect(problems()).toBe('Name: leave out the “<”, or put a space after it.');
    type('.theme-name', 'Dusk');
    type('.theme-description', 'a\u202eb');
    expect(problems()).toMatch(/^Description: it holds characters/);
    type('.theme-description', 'Dark\nand calm.');
    click('.theme-save');
    expect(ownTheme()?.description).toBe('Dark and calm.');
  });

  it('deleting it takes it off', async () => {
    saveOwnTheme(choiceOf(MOSS).design);
    saveTheme({ id: 'custom', design: choiceOf(MOSS).design });
    await open();
    click('.theme-make');
    click('.theme-delete');
    click('.confirm-ok-danger');
    await vi.waitFor(() => expect(ownTheme()).toBeNull());
    expect(savedTheme()).toBeNull();
    expect(accent()).toBe('');
  });
});

describe('sending a theme in', () => {
  const message = (changes: Partial<ServerThemeSubmissionsMessage>): ServerThemeSubmissionsMessage => ({ type: 'theme_submissions', canSubmit: true, submissions: [], ...changes });

  it('is not offered to players staff have not chosen', async () => {
    saveOwnTheme(choiceOf(MOSS).design);
    await open();
    expect(el('.theme-send').hidden).toBe(true);
    answer(message({ canSubmit: false }));
    expect(el('.theme-send').hidden).toBe(true);
  });

  it('asks for a theme first, then sends it without the name unless asked', async () => {
    await open();
    answer(message({}));
    expect(el('.theme-send-btn').hidden).toBe(true);
    close();
    saveOwnTheme(choiceOf(MOSS).design);
    await open();
    answer(message({}));
    click('.theme-send-btn');
    expect(client.sendSubmitTheme).toHaveBeenLastCalledWith(choiceOf(MOSS).design, false);
    click('.theme-show-name');
    click('.theme-send-btn');
    expect(client.sendSubmitTheme).toHaveBeenLastCalledWith(choiceOf(MOSS).design, true);
    online = false;
    click('.theme-send-btn');
    expect(document.body.textContent).toContain('Not connected');
  });

  it('shows what became of each, and why one was refused', async () => {
    await open();
    const design = choiceOf(MOSS).design;
    answer(message({
      canSubmit: false,
      error: 'Too many <today>',
      submissions: [
        { id: 'a', theme: design, showName: true, status: 'waiting', createdAt: 1 },
        { id: 'b', theme: design, showName: false, status: 'declined', createdAt: 1, reason: 'Too <dark>' },
      ],
    }));
    expect(el('.theme-send-form').hidden).toBe(true);
    expect(el('.theme-send-error').textContent).toBe('Too many <today>');
    expect(el('.theme-sent').textContent).toContain('Too <dark>');
    expect(document.querySelectorAll('.theme-withdraw')).toHaveLength(1);
    click('.theme-withdraw');
    expect(client.sendWithdrawTheme).toHaveBeenCalledWith('a');
  });
});
