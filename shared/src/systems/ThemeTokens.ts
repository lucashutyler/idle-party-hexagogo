import type { ThemeColor, ThemeColors, ThemeDesign } from './ThemeTypes.js';

type Rgb = readonly [number, number, number];

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

/**
 * Light limits, as WCAG relative luminance, that keep the colours a theme can't change readable:
 * danger red on a panel, epic purple on the top of a window. See docs/architecture/client.md → Themes.
 */
export const MAX_PANEL_LUMINANCE = 0.028;
export const MAX_WINDOW_LUMINANCE = 0.05;

/** How much lighter than the panel each raised surface is. */
const LIFT = { raised: 0.0145, window: 0.022, control: 0.032, high: 0.038 } as const;
const BUTTON_LABEL_CONTRAST = 4.5;

export const DEFAULT_THEME_COLORS: ThemeColors = {
  background: '#0a0f24', panel: '#1c2656', text: '#ffffff', mutedText: '#bcc6ee', accent: '#ffcb3d', action: '#428fee',
};

/** Every custom property a theme may set. */
export const THEME_TOKENS = [
  '--bg-0', '--bg-0-rgb', '--bg-1', '--bg-2', '--shade-rgb', '--outline', '--scrim', '--surface-1', '--surface-2', '--surface-3',
  '--text-1', '--text-2', '--text-3', '--gold', '--gold-rgb', '--gold-deep',
  '--grad-app', '--grad-panel', '--panel-lo-rgb', '--panel-head', '--grad-selected',
  '--grad-primary', '--edge-primary', '--on-primary', '--on-primary-soft', '--on-primary-strong', '--on-primary-chip', '--on-primary-shadow-rgb', '--on-gold',
  '--grad-secondary', '--edge-secondary', '--on-secondary', '--on-secondary-shadow-rgb',
  '--nav-bg', '--strip-bg', '--grad-hud', '--grad-nav', '--grad-rail',
  '--grad-control', '--grad-raised', '--edge-raised', '--grad-quiet', '--edge-quiet',
  '--sheet-hi-rgb', '--sheet-lo-rgb', '--world-bg', '--chat-bg',
  '--grad-stage', '--grad-card', '--grad-reaction', '--portrait-back', '--grad-skillbar', '--skillbar-bg', '--skillbar-passive',
  '--status-bg', '--log-bg', '--grad-log-full',
  '--radius-sm', '--radius-md', '--radius-lg', '--radius-xl', '--btn-depth',
] as const;
export type ThemeToken = typeof THEME_TOKENS[number];

const CORNERS = { soft: [5, 8, 10, 14], square: [2, 3, 4, 5] } as const;

const parse = (hex: string): Rgb => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;
const hex = (color: Rgb): string => `#${color.map(v => v.toString(16).padStart(2, '0')).join('')}`;
const triple = (color: Rgb): string => color.join(', ');
const down = (from: string, to: string): string => `linear-gradient(180deg, ${from} 0%, ${to} 100%)`;

function mix(a: Rgb, b: Rgb, share: number): Rgb {
  return a.map((v, i) => Math.round(v + (b[i] - v) * share)) as unknown as Rgb;
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (light + 0.05) / (dark + 0.05);
}

/** Of two `#rrggbb` colours, as WCAG measures it. */
export function hexContrast(a: string, b: string): number {
  return contrast(parse(a), parse(b));
}

/** The colour, lightened within its own hue by at most `lift` of luminance. */
function lighten(color: Rgb, lift: number): Rgb {
  const target = luminance(color) + lift;
  const top = Math.max(...color, 1);
  const tint = mix(color.map(v => Math.round((v / top) * 255)) as unknown as Rgb, WHITE, 0.35);
  let result = color;
  for (let share = 0.01; share <= 1; share += 0.01) {
    const next = mix(color, tint, share);
    if (luminance(next) > target) break;
    result = next;
  }
  return result;
}

interface Fill { top: Rgb; bottom: Rgb; label: Rgb; }

/** A button fill and the first label on it that can be read; the shine shrinks until one can. */
function fill(color: Rgb, flat: boolean): Fill {
  for (let shine = flat ? 0 : 0.25; shine > 0.01; shine -= 0.05) {
    const [top, bottom] = [mix(color, WHITE, shine), mix(color, BLACK, shine / 2)];
    const label = [mix(color, BLACK, 0.85), WHITE, BLACK].find(l => contrast(l, top) >= BUTTON_LABEL_CONTRAST && contrast(l, bottom) >= BUTTON_LABEL_CONTRAST);
    if (label) return { top, bottom, label };
  }
  const label = [mix(color, BLACK, 0.85), WHITE, BLACK].find(l => contrast(l, color) >= BUTTON_LABEL_CONTRAST)!;
  return { top: color, bottom: color, label };
}

const shadowOf = (label: Rgb): string => (luminance(label) > 0.5 ? '0, 0, 0' : '255, 255, 255');

export interface ThemeColorIssue {
  color: ThemeColor;
  /** Set when the colour is too faint; absent when it is too light. */
  faint?: { on: 'panels' | 'background'; ratio: number; needs: number };
}

/** Why colours that are each well formed can't be used together. */
export function themeColorIssues(colors: ThemeColors): ThemeColorIssue[] {
  const [background, panel, text, muted, accent, action] = [colors.background, colors.panel, colors.text, colors.mutedText, colors.accent, colors.action].map(parse);
  const light: ThemeColorIssue[] = [];
  if (luminance(panel) > MAX_PANEL_LUMINANCE) light.push({ color: 'panel' });
  if (luminance(background) > MAX_PANEL_LUMINANCE) light.push({ color: 'background' });
  if (light.length > 0) return light;
  const lightest = lighten(panel, LIFT.high);
  const inWindow = lighten(panel, LIFT.window);
  const pairs = [['text', text, lightest, 7], ['mutedText', muted, lightest, 4.5], ['accent', accent, inWindow, 4.5], ['action', action, inWindow, 3]] as const;
  return pairs.flatMap(([color, value, onPanel, needs]) => ([['panels', onPanel], ['background', background]] as const).flatMap(([on, under]) => {
    const ratio = contrast(value, under);
    return ratio < needs ? [{ color, faint: { on, ratio: Math.floor(ratio * 10) / 10, needs } }] : [];
  }));
}

/** `themeColorIssues` in words. */
export function themeColorProblems(colors: ThemeColors): string[] {
  return themeColorIssues(colors).map(({ color, faint }) => {
    if (faint) return `${color} is too faint on ${faint.on === 'panels' ? 'panels' : 'the background'}: ${faint.ratio.toFixed(1)} to 1, and it needs ${faint.needs} to 1.`;
    return color === 'panel'
      ? 'panel is too light: danger, rarity and damage colours would be hard to read on it. Pick a darker one.'
      : 'background is too light. Pick a darker one.';
  });
}

/** The value of every token for a theme that passed `themeProblems`. Corners and button height only when the theme changes them. */
export function themeTokens({ colors, corners, buttons }: Pick<ThemeDesign, 'colors' | 'corners' | 'buttons'>): Partial<Record<ThemeToken, string>> {
  const [background, panel, text, muted, accent, action] = [colors.background, colors.panel, colors.text, colors.mutedText, colors.accent, colors.action].map(parse);
  const flat = buttons === 'flat';
  const between = (share: number): Rgb => mix(background, panel, share);
  const raised = lighten(panel, LIFT.raised);
  const window = lighten(panel, LIFT.window);
  const control = lighten(panel, LIFT.control);
  const high = lighten(panel, LIFT.high);
  const shade = mix(background, BLACK, 0.4);
  const outline = mix(background, BLACK, 0.55);
  const gradient = (top: Rgb, bottom: Rgb): string => down(hex(flat ? bottom : top), hex(bottom));
  const edge = (color: Rgb): string => (flat ? '#00000000' : hex(mix(color, BLACK, 0.5)));

  let faint = muted;
  for (let share = 0.05; share <= 0.4; share += 0.05) {
    const next = mix(muted, panel, share);
    if (contrast(next, high) < 4.5 || contrast(next, background) < 4.5) break;
    faint = next;
  }

  const primary = fill(accent, flat);
  const secondary = fill(action, flat);
  const onPrimary = hex(primary.label);
  const radii = corners === 'soft' || corners === 'square' ? CORNERS[corners] : undefined;
  return {
    '--bg-0': hex(background),
    '--bg-0-rgb': triple(background),
    '--bg-1': hex(between(0.35)),
    '--bg-2': hex(between(0.75)),
    '--shade-rgb': triple(shade),
    '--outline': hex(outline),
    '--scrim': `rgba(${triple(outline)}, 0.72)`,
    '--surface-1': hex(panel),
    '--surface-2': hex(raised),
    '--surface-3': hex(high),
    '--text-1': hex(text),
    '--text-2': hex(muted),
    '--text-3': hex(faint),
    '--gold': hex(accent),
    '--gold-rgb': triple(accent),
    '--gold-deep': hex(mix(accent, BLACK, 0.25)),
    '--grad-app': `radial-gradient(120% 80% at 50% 0%, ${hex(raised)} 0%, ${hex(between(0.4))} 55%, ${hex(background)} 100%)`,
    '--grad-panel': down(hex(window), hex(panel)),
    '--panel-lo-rgb': triple(panel),
    '--panel-head': `rgba(${triple(raised)}, 0.97)`,
    '--grad-selected': down(hex(high), hex(raised)),
    '--grad-primary': down(hex(primary.top), hex(primary.bottom)),
    '--edge-primary': edge(accent),
    '--on-primary': onPrimary,
    '--on-primary-soft': onPrimary,
    '--on-primary-strong': onPrimary,
    '--on-primary-chip': onPrimary,
    '--on-primary-shadow-rgb': shadowOf(primary.label),
    '--on-gold': onPrimary,
    '--grad-secondary': down(hex(secondary.top), hex(secondary.bottom)),
    '--edge-secondary': edge(action),
    '--on-secondary': hex(secondary.label),
    '--on-secondary-shadow-rgb': shadowOf(secondary.label),
    '--nav-bg': hex(between(0.7)),
    '--strip-bg': hex(between(0.3)),
    '--grad-hud': down(hex(between(0.45)), hex(between(0.3))),
    '--grad-nav': down(hex(between(0.7)), hex(between(0.45))),
    '--grad-rail': `linear-gradient(90deg, ${hex(between(0.6))} 0%, ${hex(between(0.7))} 100%)`,
    '--grad-control': gradient(control, raised),
    '--grad-raised': gradient(high, raised),
    '--edge-raised': edge(panel),
    '--grad-quiet': gradient(control, panel),
    '--edge-quiet': edge(panel),
    '--sheet-hi-rgb': triple(panel),
    '--sheet-lo-rgb': triple(between(0.6)),
    '--world-bg': hex(between(0.5)),
    '--chat-bg': hex(mix(background, BLACK, 0.05)),
    '--grad-stage': `linear-gradient(180deg, ${hex(panel)} 0%, ${hex(between(0.7))} 40%, ${hex(between(0.45))} 60%, ${hex(between(0.15))} 100%)`,
    '--grad-card': `linear-gradient(180deg, rgba(${triple(panel)}, 0.94) 0%, rgba(${triple(between(0.2))}, 0.95) 100%)`,
    '--grad-reaction': down(hex(raised), hex(between(0.6))),
    '--portrait-back': hex(between(0.5)),
    '--grad-skillbar': down(hex(between(0.45)), hex(between(0.15))),
    '--skillbar-bg': hex(between(0.15)),
    '--skillbar-passive': hex(between(0.75)),
    '--status-bg': `rgba(${triple(shade)}, 0.94)`,
    '--log-bg': `rgba(${triple(shade)}, 0.94)`,
    '--grad-log-full': `linear-gradient(180deg, rgba(${triple(between(0.25))}, 0.98) 0%, rgba(${triple(shade)}, 0.98) 100%)`,
    ...(radii && { '--radius-sm': `${radii[0]}px`, '--radius-md': `${radii[1]}px`, '--radius-lg': `${radii[2]}px`, '--radius-xl': `${radii[3]}px` }),
    ...(flat && { '--btn-depth': '0px' }),
  };
}
