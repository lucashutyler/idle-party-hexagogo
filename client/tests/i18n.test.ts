import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { changeLocale, currentLocale, formatDate, initLocale, LOCALES, localeChoices, pickLocale, t, tHtml, useLocale } from '../src/i18n';
import { EN } from '../src/i18n/en';
import { entryTexts, formatEntry, placeholdersIn, type Entry, type TextKey } from '../src/i18n/format';
import { PSEUDO } from '../src/i18n/pseudo';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';
import { ClassSelectScreen } from '../src/screens/ClassSelectScreen';
import { LoginScreen } from '../src/screens/LoginScreen';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { UsernameScreen } from '../src/screens/UsernameScreen';
import { BottomNav } from '../src/ui/BottomNav';
import { UtilityStrip } from '../src/ui/UtilityStrip';

const KEYS = Object.keys(EN) as TextKey[];

function sourceText(dir: string): string {
  return readdirSync(dir, { withFileTypes: true }).map((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'i18n' ? '' : sourceText(path);
    return path.endsWith('.ts') ? readFileSync(path, 'utf8') : '';
  }).join('\n');
}

describe('text tables', () => {
  it('has no text that nothing shows', () => {
    const source = sourceText(resolve(import.meta.dirname, '../src'));
    expect(KEYS.filter(key => !source.includes(`'${key}'`))).toEqual([]);
  });

  it('the test language has every text, with the same placeholders', () => {
    for (const key of KEYS) {
      const english = placeholdersIn(entryTexts(EN[key]).at(-1)!).sort();
      for (const text of entryTexts(PSEUDO[key]!)) {
        expect(placeholdersIn(text).sort(), key).toEqual(english);
        expect(text).toMatch(/^⟦.*⟧$/);
      }
    }
  });

  it('shows English for a text a language has not got', async () => {
    const mapText = PSEUDO['nav.map'];
    delete PSEUDO['nav.map'];
    await useLocale('pseudo');
    expect(t('nav.map')).toBe('Map');
    expect(t('nav.items')).not.toBe('Hero');
    PSEUDO['nav.map'] = mapText;
    await useLocale('en');
  });
});

describe('formatting', () => {
  afterEach(() => useLocale('en'));

  it('picks the plural form the language uses for the count', () => {
    const polish: Entry = { one: '{count} plik', few: '{count} pliki', many: '{count} plików', other: '{count} pliku' };
    const forms = [1, 3, 5].map(count => formatEntry(polish, { count }, 'pl', String));
    expect(forms).toEqual(['1 plik', '3 pliki', '5 plików']);
    expect(t('class.actsEvery', { count: 1 })).toBe('Acts every 1 second');
    expect(t('class.actsEvery', { count: 2.5 })).toBe('Acts every 2.5 seconds');
  });

  it('escapes values in markup, except markup given on purpose', () => {
    expect(tHtml('settings.signOut.signedInAs', { name: '<b>x</b>' })).toBe('Signed in as &lt;b&gt;x&lt;/b&gt;');
    expect(tHtml('settings.signOut.signedInAs', { name: { html: '<b>x</b>' } })).toBe('Signed in as <b>x</b>');
  });

  it('does not fill placeholders that came in with a value', () => {
    expect(t('nav.tabWithDetail', { tab: '{detail}', detail: 'x' })).toBe('{detail}, x');
  });

  it('writes dates in the language', () => {
    expect(formatDate(new Date(2026, 0, 5), { month: 'long' })).toBe('January');
  });
});

describe('choosing a language', () => {
  const GERMAN = { id: 'de', tag: 'de', name: 'Deutsch', offered: true, load: () => Promise.resolve({}) };
  const locales = [...LOCALES, GERMAN];

  afterEach(async () => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
    await useLocale('en');
  });

  it('takes the address first, then the saved choice, then the browser', () => {
    expect(pickLocale('pseudo', 'de', ['en'], locales).id).toBe('pseudo');
    expect(pickLocale('nonsense', 'de', ['en'], locales).id).toBe('de');
    expect(pickLocale(null, null, ['fr-FR', 'de-AT', 'en'], locales).id).toBe('de');
    expect(pickLocale(null, null, ['fr-FR'], locales).id).toBe('en');
  });

  it('never picks a language from the browser that players are not offered', () => {
    expect(pickLocale(null, null, ['en-XA']).id).toBe('en');
  });

  it('offers players nothing while English is the only choice', () => {
    expect(LOCALES.filter(l => l.offered).map(l => l.id)).toEqual(['en']);
    expect(localeChoices()).toEqual([]);
    expect(localeChoices(locales).map(l => l.id)).toEqual(['en', 'de']);
  });

  it('opens the test language from the address, remembers it, and can go back', async () => {
    window.history.replaceState(null, '', '/?locale=pseudo');
    await initLocale();
    expect(currentLocale().id).toBe('pseudo');
    expect(document.documentElement.lang).toBe('en-XA');
    window.history.replaceState(null, '', '/');
    await initLocale();
    expect(currentLocale().id).toBe('pseudo');
    expect(localeChoices().map(l => l.id)).toEqual(['en', 'pseudo']);

    window.history.replaceState(null, '', '/?locale=en');
    await initLocale();
    expect(currentLocale().id).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('saves a change and reloads without the address asking for another', () => {
    window.history.replaceState(null, '', '/?locale=pseudo&x=1');
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    changeLocale('en');
    expect(localStorage.getItem('locale')).toBe('en');
    expect(String(replace.mock.calls[0][0])).not.toContain('locale');
    replace.mockRestore();
  });
});

describe('screens in the test language', () => {
  const client = {
    lastState: { username: '⟦me⟧', character: { level: 3, codexVersion: 1, combatPrefs: { autoRetreatBelowPct: 40 } } },
    subscribe: () => () => {},
    onServerError: () => () => {},
  } as unknown as GameClient;
  const cache = { getSkillContent: () => ({ skills: {} }) } as unknown as WorldCache;
  /** Names of things, and class text that comes from the game's data. */
  const NOT_IN_TABLE = '.login-title:not(:first-child), .login-logo, [aria-hidden="true"], .class-card-title, .class-card-desc, .class-card-passive, .class-card-icon';

  function untranslated(root: Element): string[] {
    const found: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent!.trim();
      const parent = walker.currentNode.parentElement!;
      if (/[a-z]/i.test(text) && !text.includes('⟦') && !text.includes('⟧') && !parent.closest(NOT_IN_TABLE)) found.push(text);
    }
    for (const attr of ['aria-label', 'placeholder', 'alt', 'title']) {
      for (const el of root.querySelectorAll(`[${attr}]`)) {
        const text = el.getAttribute(attr)!;
        if (/[a-z]/i.test(text) && !text.includes('⟦') && !el.closest(NOT_IN_TABLE)) found.push(`${attr}: ${text}`);
      }
    }
    return found;
  }

  afterEach(async () => {
    document.body.innerHTML = '';
    await useLocale('en');
  });

  it.each<[string, (id: string) => { onActivate(): void }]>([
    ['sign-in', id => new LoginScreen(id, vi.fn(), vi.fn())],
    ['username', id => new UsernameScreen(id, vi.fn(), vi.fn())],
    ['class select', id => new ClassSelectScreen(id, client, cache, vi.fn())],
    ['settings', id => new SettingsScreen(id, client)],
  ])('%s has no text outside the table', async (_name, build) => {
    await useLocale('pseudo');
    document.body.innerHTML = '<div id="screen"></div>';
    build('screen').onActivate();
    const root = document.getElementById('screen')!;
    expect(root.textContent).toContain('⟦');
    expect(untranslated(root)).toEqual([]);
  });

  it('navigation has no text outside the table', async () => {
    await useLocale('pseudo');
    document.body.innerHTML = '<div id="root"><div id="utility-strip"></div><nav id="bottom-nav"></nav></div>';
    const nav = new BottomNav([{ id: 'items', labelKey: 'nav.items', glyph: 'H' }, { id: 'chat', labelKey: 'nav.chat', glyph: 'C' }], 'items', vi.fn(), client);
    new UtilityStrip(client, { onOpenChat: vi.fn(), onOpenQuests: vi.fn() });
    nav.setChatUnread(3);
    expect(untranslated(document.getElementById('root')!)).toEqual([]);
    expect(document.querySelector('[data-screen="chat"]')!.getAttribute('aria-label')).toContain('3');
  });
});
