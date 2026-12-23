import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DAMAGE_TYPES, DEFAULT_THEME_COLORS, ELEMENTS, THEME_TOKENS, themeColorIssues, themeProblems, themeTokens } from '@idle-party-rpg/shared';
import type { ThemeColors } from '@idle-party-rpg/shared';
import { RARITY_COLORS } from '../src/ui/ItemIcon';

type Rgb = number[];
type Vision = 'normal' | 'protan' | 'deutan' | 'tritan';

const css = (name: string) => readFileSync(resolve(__dirname, `../src/styles/${name}.css`), 'utf8');

function tokensOf(sheet: string, selector: string): Record<string, string> {
  const start = sheet.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = sheet.slice(start, sheet.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
}

const base = tokensOf(css('pixel-theme'), ':root');
const palettes = {
  off: base,
  redgreen: { ...base, ...tokensOf(css('color-vision'), ':root[data-color-vision="redgreen"]') },
  blueyellow: { ...base, ...tokensOf(css('color-vision'), ':root[data-color-vision="blueyellow"]') },
};

/** Full-strength dichromacy, Machado, Oliveira and Fernandes (2009), on linear RGB. */
const SIMULATION: Record<Exclude<Vision, 'normal'>, number[][]> = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
};

function colour(tokens: Record<string, string>, name: string): Rgb {
  const value = tokens[name];
  const alias = value?.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (alias) return colour(tokens, alias);
  expect(value, name).toMatch(/^#[0-9a-f]{6}$/i);
  return [1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
}

const mix = (rows: number[][], rgb: Rgb): Rgb => rows.map(row => row.reduce((sum, share, i) => sum + share * rgb[i], 0));

function oklab(rgb: Rgb): number[] {
  const cones = mix([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], rgb).map(Math.cbrt);
  return mix([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], cones);
}

function seenAs(rgb: Rgb, vision: Vision): number[] {
  return oklab(vision === 'normal' ? rgb : mix(SIMULATION[vision], rgb).map(v => Math.min(1, Math.max(0, v))));
}

/** OKLab distance × 100; two colours under about 10 are hard to tell apart. */
function distance(a: Rgb, b: Rgb, vision: Vision): number {
  const [p, q] = [seenAs(a, vision), seenAs(b, vision)];
  return 100 * Math.hypot(...p.map((v, i) => v - q[i]));
}

const luminance = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (light + 0.05) / (dark + 0.05);
}

const GROUPS = {
  rarity: Object.keys(RARITY_COLORS).map(rarity => `--rarity-${rarity}`),
  difficulty: ['trivial', 'easy', 'even', 'hard', 'deadly'].map(level => `--con-${level}`),
  numbers: ['--dmg-physical', '--dmg-magical', '--dmg-holy', '--dmg-shield', '--heal'],
};
/** Always shown with an icon or in words, so they may come closer to the rest. */
const ELEMENT_TOKENS = ELEMENTS.map(element => `--dmg-${element}`);
const COLOURED_NUMBERS = [...GROUPS.numbers, ...ELEMENT_TOKENS];
const MODES: [keyof typeof palettes, Vision[]][] = [
  ['redgreen', ['normal', 'protan', 'deutan']],
  ['blueyellow', ['normal', 'tritan']],
];

describe.each(MODES)('the %s palette', (mode, visions) => {
  const tokens = palettes[mode];

  it.each(Object.entries(GROUPS))('keeps %s colours apart', (_, names) => {
    const close = visions.flatMap(vision => names.flatMap((a, i) => names.slice(i + 1).flatMap((b) => {
      const apart = distance(colour(tokens, a), colour(tokens, b), vision);
      return apart < 12 ? [`${vision}: ${a} and ${b} ${apart.toFixed(1)}`] : [];
    })));
    expect(close).toEqual([]);
  });

  it('keeps elements apart from each other and from the other numbers', () => {
    const close = visions.flatMap(vision => ELEMENT_TOKENS.flatMap(a => COLOURED_NUMBERS.filter(b => b !== a).flatMap((b) => {
      const apart = distance(colour(tokens, a), colour(tokens, b), vision);
      return apart < 9 ? [`${vision}: ${a} and ${b} ${apart.toFixed(1)}`] : [];
    })));
    expect(close).toEqual([]);
  });

  it('keeps an ally health bar apart from an enemy one until it is critical', () => {
    const close = visions.flatMap(vision => ['', '-mid', '-low'].flatMap(ally => ['', '-critical'].flatMap(enemy => ['a', 'b'].flatMap((end) => {
      const apart = distance(colour(tokens, `--hp-ally${ally}-${end}`), colour(tokens, `--hp-enemy${enemy}-${end}`), vision);
      return apart < 12 ? [`${vision}: ally${ally} and enemy${enemy} ${end} ${apart.toFixed(1)}`] : [];
    }))));
    expect(close).toEqual([]);
  });
});

it('keeps the standard rarity colours apart', () => {
  const names = GROUPS.rarity;
  const nearest = Math.min(...names.flatMap((a, i) => names.slice(i + 1).map(b => distance(colour(base, a), colour(base, b), 'normal'))));
  expect(nearest).toBeGreaterThanOrEqual(12);
});

it('changes the same rarity, difficulty and number tokens in both palettes', () => {
  for (const mode of ['redgreen', 'blueyellow']) {
    const own = tokensOf(css('color-vision'), `:root[data-color-vision="${mode}"]`);
    for (const name of [...Object.values(GROUPS).flat(), ...ELEMENT_TOKENS]) expect(own, `${mode} ${name}`).toHaveProperty(name);
  }
});

it.each(Object.keys(palettes) as (keyof typeof palettes)[])('%s: colours used for words stand out from panels', (mode) => {
  const tokens = palettes[mode];
  const low = [...GROUPS.rarity, ...GROUPS.difficulty, ...COLOURED_NUMBERS, '--text-2', '--text-3'].flatMap((name) => {
    const ratio = contrast(colour(tokens, name), colour(tokens, '--surface-1'));
    return ratio < 4.5 ? [`${name} ${ratio.toFixed(2)}`] : [];
  });
  expect(low).toEqual([]);
  const windowTop = { window: tokens['--grad-panel'].match(/#[0-9a-f]{6}/i)![0] };
  for (const name of GROUPS.rarity) expect(contrast(colour(tokens, name), colour(windowTop, 'window')), `${name} on a window`).toBeGreaterThanOrEqual(4.5);
});

it('colours every damage number, critical ones too, from a checked token', () => {
  const combat = css('combat');
  const kinds = `(?:${DAMAGE_TYPES.join('|')}|heal|shield)`;
  const rules = [...combat.matchAll(/^(\.combat-floater[^{,]*) \{([^}]*)\}/gm)].filter(([, selector]) =>
    new RegExp(`^\\.combat-floater(?:\\.crit|\\.dot|-${kinds})*$`).test(selector));
  expect(rules.map(([, selector]) => selector)).toEqual(expect.arrayContaining(['.combat-floater', '.combat-floater.crit', '.combat-floater-holy', '.combat-floater-dark']));
  const used = rules.flatMap(([, selector, body]) => [...body.matchAll(/(?:^|[\s;])color:\s*([^;]+);/g)].map(([, value]) => [selector, value]));
  expect(used.filter(([, value]) => !COLOURED_NUMBERS.some(name => value === `var(${name})`))).toEqual([]);
  expect(used.filter(([selector]) => selector.includes('.crit'))).toEqual([]);
});

it('gives every rarity a step of the bar, in order', () => {
  const steps = [...css('color-vision').matchAll(/\[data-rarity="(\w+)"\] \{ --rarity-rank: (\d); \}/g)].map(([, rarity, rank]) => [rarity, Number(rank)]);
  expect(steps).toEqual(Object.keys(RARITY_COLORS).map((rarity, i) => [rarity, i + 1]));
});

it('loads after every other stylesheet in main.ts', () => {
  const main = readFileSync(resolve(__dirname, '../src/main.ts'), 'utf8');
  expect([...main.matchAll(/import '\.\/styles\/([\w-]+)\.css';/g)].at(-1)![1]).toBe('color-vision');
});

/** Panels as light as a theme may have them, in every direction of the colour circle, and the darkest. */
const THEMES: Record<string, ThemeColors> = Object.fromEntries(Object.entries({
  standard: {},
  black: { background: '#000000', panel: '#000000' },
  grey: { background: '#2d2d2d', panel: '#2d2d2d' },
  red: { background: '#1a0508', panel: '#5a1414' },
  green: { background: '#04140a', panel: '#12341b' },
  blue: { background: '#04081c', panel: '#1a2a62' },
  purple: { background: '#0e0618', panel: '#421c58' },
  brown: { background: '#120c04', panel: '#40280c' },
}).map(([name, colors]) => [name, { ...DEFAULT_THEME_COLORS, text: '#ffffff', mutedText: '#dfe4f4', ...colors }]));

describe.each(Object.entries(THEMES))('with a %s theme', (_, colors) => {
  const set = themeTokens({ colors });

  it('is allowed', () => {
    expect(themeProblems({ id: 'probe', name: 'Probe', colors })).toEqual([]);
  });

  it.each(Object.keys(palettes) as (keyof typeof palettes)[])('%s: colours used for words stand out', (mode) => {
    const tokens: Record<string, string> = { ...palettes[mode], ...set };
    const top = { top: tokens['--grad-panel'].match(/#[0-9a-f]{6}/i)![0] };
    const low = (names: string[], under: Record<string, string>, on: string) => names.flatMap((name) => {
      const ratio = contrast(colour(tokens, name), colour(under, on));
      return ratio < 4.5 ? [`${name} on ${on} ${ratio.toFixed(2)}`] : [];
    });
    expect([
      ...low([...GROUPS.rarity, ...GROUPS.difficulty, ...COLOURED_NUMBERS, '--red', '--text-2', '--text-3'], tokens, '--surface-1'),
      ...low(COLOURED_NUMBERS, tokens, '--bg-1'),
      ...low(GROUPS.rarity, top, 'top'),
    ]).toEqual([]);
  });
});

it('a theme sets only tokens the standard look has, and none a colour-vision mode sets', () => {
  const extra = css('color-vision');
  expect(THEME_TOKENS.filter(name => !(name in base))).toEqual([]);
  expect(THEME_TOKENS.filter(name => new RegExp(`${name}:`).test(extra))).toEqual([]);
});

it('no theme changes the colour of a damage type, as a number or as a word', () => {
  const set = new Set<string>(THEME_TOKENS);
  const themed = (name: string): boolean => {
    const alias = base[name]?.match(/^var\((--[\w-]+)\)$/)?.[1];
    return set.has(name) || (alias !== undefined && themed(alias));
  };
  const words = [...css('pixel-theme').matchAll(/^\.dmg-(\w+) \{ color: var\((--[\w-]+)\); \}/gm)];
  expect(words.map(([, type]) => type).sort()).toEqual([...DAMAGE_TYPES].sort());
  expect([...words.map(([, , token]) => token), ...COLOURED_NUMBERS].filter(themed)).toEqual([]);
});

/** The lightest colour in a random direction that validation still allows for a panel or background. */
function lightestAllowed(random: () => number): string {
  const direction = [random(), random(), random()];
  const hex = (scale: number) => `#${direction.map(v => Math.round(Math.min(1, v * scale) * 255).toString(16).padStart(2, '0')).join('')}`;
  let [low, high] = [0, 4];
  for (let i = 0; i < 16; i++) {
    const middle = (low + high) / 2;
    const allowed = !themeColorIssues({ ...DEFAULT_THEME_COLORS, panel: hex(middle) }).some(({ color, faint }) => color === 'panel' && !faint);
    if (allowed) low = middle;
    else high = middle;
  }
  return hex(low);
}

it('every colour with a meaning can be read, in all palettes, on 500 random panels as light as is allowed', () => {
  let seed = 323;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const names = [...GROUPS.rarity, ...GROUPS.difficulty, ...COLOURED_NUMBERS, '--red'];
  const low = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const colors = { ...DEFAULT_THEME_COLORS, text: '#ffffff', mutedText: '#e8ecf8', accent: '#ffe28a', panel: lightestAllowed(random), background: lightestAllowed(random) };
    expect(themeProblems({ id: 'probe', name: 'Probe', colors }), JSON.stringify(colors)).toEqual([]);
    const set = themeTokens({ colors });
    for (const [mode, palette] of Object.entries(palettes)) {
      const tokens: Record<string, string> = { ...palette, ...set, top: set['--grad-panel']!.match(/#[0-9a-f]{6}/i)![0] };
      for (const name of names) {
        for (const under of ['--surface-1', '--bg-0', ...(COLOURED_NUMBERS.includes(name) ? ['--bg-1'] : []), ...(name.startsWith('--rarity') ? ['top'] : [])]) {
          if (contrast(colour(tokens, name), colour(tokens, under)) < 4.5) low.add(`${mode}: ${name} on ${under}`);
        }
      }
    }
  }
  expect([...low]).toEqual([]);
}, 30_000);
