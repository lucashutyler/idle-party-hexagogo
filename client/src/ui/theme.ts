import { THEME_TOKENS, themeDesignProblems, themeProblems, themeTokens } from '@idle-party-rpg/shared';
import type { ThemeDefinition, ThemeDesign } from '@idle-party-rpg/shared';

/** The interface theme chosen on this device. See docs/architecture/client.md → Themes. */

export interface ThemeChoice {
  /** A theme's id, or `OWN_THEME_ID`. */
  id: string;
  design: ThemeDesign;
}

export const OWN_THEME_ID = 'custom';
const CHOICE_KEY = 'theme';
const OWN_KEY = 'ownTheme';
/** index.html reads it for the splash. */
const SPLASH_KEY = 'themeSplash';
const STANDARD_BACKGROUND = '#0a0f24';

let active: ThemeChoice | null = null;
let paused = false;

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* private mode */ }
}

function checkedDesign(raw: unknown): ThemeDesign | null {
  return themeDesignProblems(raw).length === 0 ? raw as ThemeDesign : null;
}

/** Null for the standard look, and for anything saved that isn't a sound theme. */
export function savedTheme(): ThemeChoice | null {
  const saved = read(CHOICE_KEY) as Partial<ThemeChoice> | null;
  const design = checkedDesign(saved?.design);
  return design && typeof saved!.id === 'string' ? { id: saved!.id, design } : null;
}

export function ownTheme(): ThemeDesign | null {
  return checkedDesign(read(OWN_KEY));
}

export function saveOwnTheme(design: ThemeDesign | null): void {
  write(OWN_KEY, design && JSON.stringify(design));
}

/** Shows a theme without saving it; null is the standard look. */
export function applyTheme(choice: ThemeChoice | null): void {
  active = choice;
  const root = document.documentElement;
  const tokens = choice ? themeTokens(choice.design) : {};
  for (const name of THEME_TOKENS) {
    const value = tokens[name];
    if (value === undefined) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
  }
  if (choice?.design.chatSide === 'left') root.dataset.chatSide = 'left';
  else delete root.dataset.chatSide;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', choice?.design.colors.background ?? STANDARD_BACKGROUND);
}

export function saveTheme(choice: ThemeChoice | null): void {
  paused = false;
  store(choice);
  applyTheme(choice);
}

/** `?theme=off` keeps the standard look for this visit, so a theme can never lock anyone out. */
export function startTheme(search = window.location.search): void {
  paused = new URLSearchParams(search).get('theme') === 'off';
  applyTheme(paused ? null : savedTheme());
}

export function themesPaused(): boolean {
  return paused;
}

/** Back to what is saved, after `applyTheme`. */
export function restoreTheme(): void {
  applyTheme(paused ? null : savedTheme());
}

export function sameTheme(a: ThemeChoice | null, b: ThemeChoice | null): boolean {
  return a?.id === b?.id && JSON.stringify(a?.design) === JSON.stringify(b?.design);
}

/** A theme from the server as a choice: its credit is not part of the look. */
export function choiceOf({ id, credit: _credit, ...design }: ThemeDefinition): ThemeChoice {
  return { id, design };
}

export async function loadThemes(): Promise<ThemeDefinition[]> {
  const res = await fetch('/api/themes');
  if (!res.ok) throw new Error(`Themes: ${res.status}`);
  const { themes } = await res.json() as { themes?: unknown };
  return Array.isArray(themes) ? themes.filter((theme): theme is ThemeDefinition => themeProblems(theme).length === 0) : [];
}

/** Brings the saved theme in line with the server's. Returns the name of one that is gone, now replaced by the standard look. */
export async function refreshTheme(): Promise<string | null> {
  const saved = savedTheme();
  if (!saved || saved.id === OWN_THEME_ID) return null;
  let themes: ThemeDefinition[];
  try {
    themes = await loadThemes();
  } catch {
    return null;
  }
  if (!sameTheme(savedTheme(), saved)) return null;
  const live = themes.find(theme => theme.id === saved.id);
  const next = live ? choiceOf(live) : null;
  if (sameTheme(next, saved)) return null;
  const shown = sameTheme(active, saved);
  store(next);
  if (shown) applyTheme(next);
  return live ? null : saved.design.name;
}

function store(choice: ThemeChoice | null): void {
  write(CHOICE_KEY, choice && JSON.stringify(choice));
  write(SPLASH_KEY, choice && choice.design.colors.background);
}
