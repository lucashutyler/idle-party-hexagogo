import { escapeHtml } from '../ui/ItemIcon';
import { EN } from './en';
import { formatEntry, type TextArgs, type TextKey, type TextTable } from './format';

interface Locale {
  id: string;
  /** For `<html lang>` and for writing numbers, dates and plurals. */
  tag: string;
  /** In its own language. */
  name: string;
  /** Players can choose it. One that is not offered opens with `?locale=`. */
  offered: boolean;
  load: () => Promise<TextTable>;
}

const ENGLISH: Locale = { id: 'en', tag: 'en', name: 'English', offered: true, load: () => Promise.resolve(EN) };

export const LOCALES: readonly Locale[] = [
  ENGLISH,
  { id: 'pseudo', tag: 'en-XA', name: 'Pseudo', offered: false, load: () => import('./pseudo').then(m => m.PSEUDO) },
];

/** Text that is already safe markup, for a placeholder in `tHtml`. */
export interface SafeHtml {
  html: string;
}

const STORAGE_KEY = 'locale';
const URL_PARAM = 'locale';

let current = ENGLISH;
let table: TextTable = EN;

/** What to show in: the one asked for in the address, then the saved one, then the first offered one the browser asks for. */
export function pickLocale(
  asked: string | null,
  saved: string | null,
  browser: readonly string[],
  locales: readonly Locale[] = LOCALES,
): Locale {
  const byId = (id: string | null) => locales.find(locale => locale.id === id);
  const chosen = byId(asked) ?? byId(saved);
  if (chosen) return chosen;
  for (const tag of browser) {
    const language = tag.split('-')[0];
    const match = locales.find(l => l.offered && l.tag === tag) ?? locales.find(l => l.offered && l.tag.split('-')[0] === language);
    if (match) return match;
  }
  return ENGLISH;
}

/** Loads the language before the first screen is built. English shows if that fails. */
export async function initLocale(): Promise<void> {
  const asked = new URLSearchParams(window.location.search).get(URL_PARAM);
  if (asked && LOCALES.some(locale => locale.id === asked)) save(asked);
  await useLocale(pickLocale(asked, saved(), navigator.languages ?? []).id);
}

export async function useLocale(id: string): Promise<void> {
  const locale = LOCALES.find(l => l.id === id) ?? ENGLISH;
  try {
    table = await locale.load();
    current = locale;
  } catch {
    table = EN;
    current = ENGLISH;
  }
  document.documentElement.lang = current.tag;
}

/** Texts are read once as a screen is built, so a change of language reloads the page. */
export function changeLocale(id: string): void {
  save(id);
  const url = new URL(window.location.href);
  url.searchParams.delete(URL_PARAM);
  window.location.replace(url);
}

export function currentLocale(): Locale {
  return current;
}

/** Empty while there is nothing to choose between. */
export function localeChoices(locales: readonly Locale[] = LOCALES): { id: string; label: string }[] {
  const choices = locales.filter(locale => locale.offered || locale.id === current.id);
  return choices.length > 1 ? choices.map(({ id, name }) => ({ id, label: name })) : [];
}

export function t<K extends TextKey>(key: K, ...args: TextArgs<K>): string {
  return formatEntry(table[key] ?? EN[key], args[0] ?? {}, current.tag, formatValue);
}

/** `t` for markup: the text and its values are escaped, except values given as `SafeHtml`. */
export function tHtml<K extends TextKey>(key: K, ...args: TextArgs<K, string | number | SafeHtml>): string {
  return formatEntry(table[key] ?? EN[key], args[0] ?? {}, current.tag, writeHtml, escapeHtml);
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(current.tag, options).format(value);
}

export function formatDate(at: number | Date, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }): string {
  return new Intl.DateTimeFormat(current.tag, options).format(at);
}

function formatValue(value: unknown): string {
  return typeof value === 'number' ? formatNumber(value) : String(value);
}

function writeHtml(value: unknown): string {
  return typeof value === 'object' && value !== null ? (value as SafeHtml).html : escapeHtml(formatValue(value));
}

function saved(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function save(id: string): void {
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode */ }
}
