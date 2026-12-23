import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_TOKENS, themeTokens } from '@idle-party-rpg/shared';
import type { ThemeDefinition } from '@idle-party-rpg/shared';
import {
  OWN_THEME_ID, applyTheme, choiceOf, loadThemes, ownTheme, refreshTheme, restoreTheme, saveOwnTheme, saveTheme, savedTheme, startTheme, themesPaused,
} from '../src/ui/theme';
import { STANDARD_SHAPE, themePreviewHtml } from '../src/ui/themePreview';

const root = document.documentElement;
const MOSS: ThemeDefinition = {
  id: 'moss', name: 'Moss', credit: 'someone', corners: 'square', buttons: 'flat', chatSide: 'left',
  colors: { background: '#08140c', panel: '#16301f', text: '#f4fff6', mutedText: '#bfdcc6', accent: '#e8c65a', action: '#3fae6a' },
};
const MOSS_CHOICE = choiceOf(MOSS);
const serve = (themes: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => ({ themes }) })));
const setTokens = () => THEME_TOKENS.filter(name => root.style.getPropertyValue(name) !== '');

beforeEach(() => {
  localStorage.clear();
  document.head.innerHTML = '<meta name="theme-color" content="#0a0f24">';
  startTheme('');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('applying a theme', () => {
  it('sets only the tokens a theme may set, and takes them all away again', () => {
    root.style.setProperty('--text-scale', '1.3');
    applyTheme(MOSS_CHOICE);
    expect(setTokens().sort()).toEqual(Object.keys(themeTokens(MOSS)).sort());
    expect(Array.from(root.style).filter(name => name !== '--text-scale' && !(THEME_TOKENS as readonly string[]).includes(name))).toEqual([]);
    expect(root.dataset.chatSide).toBe('left');
    expect(document.querySelector('meta')!.content).toBe('#08140c');
    applyTheme(null);
    expect(setTokens()).toEqual([]);
    expect(root.dataset.chatSide).toBeUndefined();
    expect(document.querySelector('meta')!.content).toBe('#0a0f24');
    expect(root.style.getPropertyValue('--text-scale')).toBe('1.3');
  });

  it('takes the last theme\'s corners away when the next has none', () => {
    applyTheme(MOSS_CHOICE);
    applyTheme({ id: 'x', design: { name: 'X', colors: MOSS.colors } });
    expect(root.style.getPropertyValue('--radius-sm')).toBe('');
    expect(root.style.getPropertyValue('--btn-depth')).toBe('');
  });

  it('comes back at the next start, unless the address says off', () => {
    saveTheme(MOSS_CHOICE);
    applyTheme(null);
    startTheme('?theme=off');
    expect(themesPaused()).toBe(true);
    expect(setTokens()).toEqual([]);
    restoreTheme();
    expect(setTokens()).toEqual([]);
    expect(savedTheme()).toEqual(MOSS_CHOICE);
    startTheme('');
    expect(root.style.getPropertyValue('--gold')).toBe('#e8c65a');
  });

  it('starts again once a theme is chosen after ?theme=off', () => {
    startTheme('?theme=off');
    saveTheme(MOSS_CHOICE);
    expect(themesPaused()).toBe(false);
    expect(root.style.getPropertyValue('--gold')).toBe('#e8c65a');
  });

  it('still applies when the browser refuses to save', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('private'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('private'); });
    expect(savedTheme()).toBeNull();
    saveTheme(MOSS_CHOICE);
    expect(root.style.getPropertyValue('--gold')).toBe('#e8c65a');
  });
});

describe('a saved theme that was edited', () => {
  const design = MOSS_CHOICE.design;
  it.each([
    ['not JSON', '{'],
    ['text', '"moss"'],
    ['null', 'null'],
    ['no design', '{"id":"moss"}'],
    ['no id', JSON.stringify({ design })],
    ['a value with CSS in it', JSON.stringify({ id: 'moss', design: { ...design, colors: { ...design.colors, accent: 'red;background:url(x)' } } })],
    ['an extra token', JSON.stringify({ id: 'moss', design: { ...design, tokens: { '--red': '#000000' } } })],
    ['colours too faint to read', JSON.stringify({ id: 'moss', design: { ...design, colors: { ...design.colors, text: '#16301f' } } })],
    ['a light panel', JSON.stringify({ id: 'moss', design: { ...design, colors: { ...design.colors, panel: '#ffffff' } } })],
    ['a prototype key', `{"id":"moss","design":{"__proto__":{"x":1},"name":"x","colors":${JSON.stringify(design.colors)}}}`],
  ])('is refused: %s', (_, stored) => {
    localStorage.setItem('theme', stored);
    localStorage.setItem('ownTheme', stored);
    expect(savedTheme()).toBeNull();
    expect(ownTheme()).toBeNull();
    startTheme('');
    expect(setTokens()).toEqual([]);
  });
});

describe('themes from the server', () => {
  it('leaves out ones that fail the checks', async () => {
    serve([MOSS, { ...MOSS, id: 'bad', colors: { ...MOSS.colors, panel: '#ffffff' } }, null]);
    expect((await loadThemes()).map(theme => theme.id)).toEqual(['moss']);
    serve('nonsense');
    expect(await loadThemes()).toEqual([]);
  });

  it('asks nothing for the standard look or an own theme', async () => {
    serve([]);
    await refreshTheme();
    saveTheme({ id: OWN_THEME_ID, design: MOSS_CHOICE.design });
    expect(await refreshTheme()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('follows a change to the chosen theme', async () => {
    saveTheme(MOSS_CHOICE);
    serve([{ ...MOSS, colors: { ...MOSS.colors, accent: '#ffcb3d' } }]);
    expect(await refreshTheme()).toBeNull();
    expect(savedTheme()!.design.colors.accent).toBe('#ffcb3d');
    expect(root.style.getPropertyValue('--gold')).toBe('#ffcb3d');
  });

  it('goes back to the standard look when the theme is gone, and says which', async () => {
    saveTheme(MOSS_CHOICE);
    serve([]);
    expect(await refreshTheme()).toBe('Moss');
    expect(savedTheme()).toBeNull();
    expect(setTokens()).toEqual([]);
    expect(localStorage.getItem('themeSplash')).toBeNull();
  });

  it('keeps the theme when the server can\'t be asked', async () => {
    saveTheme(MOSS_CHOICE);
    serve([], false);
    expect(await refreshTheme()).toBeNull();
    expect(savedTheme()).toEqual(MOSS_CHOICE);
  });

  it('does not undo a choice made while it waited, nor end a preview', async () => {
    saveTheme(MOSS_CHOICE);
    serve([]);
    const waiting = refreshTheme();
    const own = { id: OWN_THEME_ID, design: MOSS_CHOICE.design };
    saveTheme(own);
    expect(await waiting).toBeNull();
    expect(savedTheme()).toEqual(own);

    saveTheme(MOSS_CHOICE);
    applyTheme(own);
    expect(await refreshTheme()).toBe('Moss');
    expect(root.style.getPropertyValue('--gold')).toBe('#e8c65a');
  });
});

it('keeps an own theme apart from the chosen one', () => {
  saveOwnTheme(MOSS_CHOICE.design);
  expect(ownTheme()).toEqual(MOSS_CHOICE.design);
  expect(savedTheme()).toBeNull();
  saveOwnTheme(null);
  expect(ownTheme()).toBeNull();
});

describe('the splash', () => {
  const page = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
  const script = page.match(/<script>([\s\S]*?)<\/script>/)![1];
  const run = (address = '') => {
    root.removeAttribute('style');
    new Function('location', script)({ search: address });
    return Array.from(root.style);
  };

  it('has the saved theme\'s background from the start', () => {
    saveTheme(MOSS_CHOICE);
    expect(run()).toEqual(['--bg-0', '--grad-app']);
    expect(root.style.getPropertyValue('--grad-app')).toBe('#08140c');
    expect(run('?theme=off')).toEqual([]);
    expect(run('?x=1&theme=off')).toEqual([]);
  });

  it('takes nothing but a colour', () => {
    expect(run()).toEqual([]);
    localStorage.setItem('themeSplash', 'url(https://example.test/x)');
    expect(run()).toEqual([]);
  });
});

it('a sample does not take its shape from the theme that is on', () => {
  const sheet = readFileSync(resolve(__dirname, '../src/styles/pixel-theme.css'), 'utf8');
  for (const [name, value] of Object.entries(STANDARD_SHAPE)) {
    expect(sheet).toContain(`${name}: ${value};`);
    expect(themePreviewHtml({ colors: MOSS.colors })).toContain(`${name}:${value}`);
  }
  expect(themePreviewHtml(MOSS)).toContain('--btn-depth:0px');
});
