import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME_COLORS, MAX_PANEL_LUMINANCE, MAX_THEMES, MAX_WINDOW_LUMINANCE, THEME_COLORS, THEME_TOKENS, themeCountProblem, themeDesignProblems, themeProblems, themeTokens,
} from '../src/index';
import type { ThemeColors, ThemeDefinition } from '../src/index';

const theme = (extra: Record<string, unknown> = {}, colors: Partial<ThemeColors> = {}): ThemeDefinition =>
  ({ id: 'moss', name: 'Moss', colors: { background: '#08140c', panel: '#16301f', text: '#f4fff6', mutedText: '#bfdcc6', accent: '#e8c65a', action: '#3fae6a', ...colors }, ...extra }) as ThemeDefinition;

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (light + 0.05) / (dark + 0.05);
}
const hexes = (value: string): string[] => value.match(/#[0-9a-f]{6}/g)!;

describe('themeProblems', () => {
  it('accepts a full theme and the standard colours', () => {
    expect(themeProblems(theme({ description: 'Green and calm.', credit: 'Fern', corners: 'square', buttons: 'flat', chatSide: 'left' }))).toEqual([]);
    expect(themeProblems(theme({}, DEFAULT_THEME_COLORS))).toEqual([]);
    expect(themeDesignProblems({ name: 'Mine', colors: DEFAULT_THEME_COLORS })).toEqual([]);
  });

  it.each(['url(https://x.test/a.png)', 'var(--red)', 'expression(alert(1))', '#1c2656;', '#1c2656; color: red', '#abc', '#1c2656ff', 'red', '#1c2656\n', '', null, 7, ['#1c2656']])(
    'refuses %j as a colour', (value) => {
      expect(themeProblems(theme({}, { panel: value as string }))).toEqual(['colors.panel must be a colour like #1c2656.']);
    });

  it('names every field it does not know', () => {
    const sneaky = JSON.parse(JSON.stringify(theme()).replace('"name"', '"__proto__":{"a":1},"css":"* { display: none }","name"')) as unknown;
    expect(themeProblems(sneaky)).toEqual(["Unknown field '__proto__'.", "Unknown field 'css'."]);
    expect(themeProblems(theme({}, { '--red': '#000000' } as Partial<ThemeColors>))).toEqual(["Unknown field '--red' in colors."]);
    expect(themeDesignProblems(theme({ credit: 'Someone' }))).toEqual(["Unknown field 'id'.", "Unknown field 'credit'."]);
  });

  it.each([
    [{ id: '__proto__' }, 'id must be'], [{ id: 'constructor' }, 'reserved'], [{ id: 'default' }, 'reserved'], [{ id: 'a b' }, 'id must be'], [{ id: undefined }, 'id must be'],
    [{ name: '' }, 'name must be text'], [{ name: 'x'.repeat(31) }, 'at most 30'], [{ name: 'a\u202eb' }, 'hidden characters'], [{ name: '<img src=x>' }, 'HTML'],
    [{ description: 'x'.repeat(141) }, 'at most 140'], [{ credit: 'x'.repeat(21) }, 'at most 20'],
    [{ corners: 'pointy' }, 'corners must be one of round, soft, square'], [{ buttons: 'toString' }, 'buttons must be'], [{ chatSide: 'top' }, 'chatSide must be'],
    [{ colors: undefined }, 'colors must hold'],
  ])('refuses %j', (extra, message) => {
    expect(themeProblems(theme(extra)).join(' ')).toContain(message);
  });

  it.each(['\u200b', '\u3164', '\u115f \uffa0', '\u2800', '\u200d\ufe0f', '\u00ad'])('refuses the text %j, which nobody can see', (text) => {
    for (const field of ['name', 'description', 'credit']) {
      expect(themeProblems(theme({ [field]: text }))).toEqual([`${field} needs at least one character that can be seen.`]);
    }
  });

  it.each(['\u{1f468}\u200d\u{1f469}\u200d\u{1f467}', '\u2764\ufe0f', '\ud55c\uad6d', '!', 'na\u200dme'])('accepts the name %j', (name) => {
    expect(themeProblems(theme({ name }))).toEqual([]);
  });

  it.each([null, undefined, 'x', 3, []])('refuses %j instead of a theme', (raw) => {
    expect(themeProblems(raw)).toEqual(['A theme must be an object.']);
    expect(themeDesignProblems(raw)).toEqual(['A theme must be an object.']);
  });

  it.each([
    [{ panel: '#5a6ab0' }, 'panel is too light'], [{ background: '#ffffff' }, 'background is too light'], [{ text: '#8a9a8e' }, 'text is too faint on panels'],
    [{ mutedText: '#4a6a52' }, 'mutedText is too faint'], [{ accent: '#7a5a10' }, 'accent is too faint'], [{ action: '#1c4a2c' }, 'action is too faint'],
  ])('refuses %j, which could not be read', (colors, message) => {
    expect(themeProblems(theme({}, colors)).join(' ')).toContain(message);
  });

  it('allows a limited number of themes', () => {
    expect(themeCountProblem(MAX_THEMES)).toBeNull();
    expect(themeCountProblem(MAX_THEMES + 1)).toContain(String(MAX_THEMES));
  });
});

describe('themeTokens', () => {
  const VALUE = /^(#[0-9a-f]{6}|#00000000|\d{1,3}, \d{1,3}, \d{1,3}|\d{1,2}px|rgba\(\d{1,3}, \d{1,3}, \d{1,3}, 0\.\d{1,2}\)|(linear|radial)-gradient\([#0-9a-z%,. ()]+\))$/;
  const MEANING = /^--(rarity|con|dmg|heal|hp|red|green|blue|cyan|orange|purple|pink|pip|fs|font|card|z)\b|danger|success|boss/;

  it('sets only listed tokens, none of which carries a meaning', () => {
    const all = themeTokens(theme({ corners: 'square', buttons: 'flat' }));
    expect(Object.keys(all).sort()).toEqual([...THEME_TOKENS].sort());
    expect(THEME_TOKENS.filter(name => MEANING.test(name))).toEqual([]);
    const plain = themeTokens(theme());
    expect(Object.keys(plain)).not.toContain('--radius-md');
    expect(Object.keys(plain)).not.toContain('--btn-depth');
  });

  it('stays readable for 1,000 random themes that pass', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const color = (from: number, to: number) => `#${[0, 0, 0].map(() => Math.floor(from + random() * (to - from)).toString(16).padStart(2, '0')).join('')}`;
    let passed = 0;
    for (let tries = 0; tries < 60_000 && passed < 1_000; tries++) {
      const colors = { background: color(0, 60), panel: color(0, 75), text: color(190, 256), mutedText: color(130, 256), accent: color(60, 256), action: color(30, 256) };
      const made = theme({ buttons: random() < 0.5 ? 'flat' : 'raised' }, colors);
      if (themeProblems(made).length > 0) continue;
      passed++;
      const t = themeTokens(made) as Record<string, string>;
      for (const [name, value] of Object.entries(t)) expect(value, `${name} ${JSON.stringify(colors)}`).toMatch(VALUE);
      const low = (label: string, a: string, b: string, needs: number) => { if (contrast(a, b) < needs) throw new Error(`${label} ${contrast(a, b).toFixed(2)} ${JSON.stringify(colors)}`); };
      for (const under of ['--bg-0', '--bg-1', '--surface-1', '--surface-2', '--surface-3', '--grad-panel', '--grad-control', '--grad-raised', '--grad-nav', '--grad-hud', '--chat-bg']) {
        for (const on of hexes(t[under])) {
          low(`text on ${under}`, t['--text-1'], on, 7);
          low(`muted on ${under}`, t['--text-2'], on, 4.5);
          low(`faint on ${under}`, t['--text-3'], on, 4.5);
        }
      }
      for (const on of hexes(t['--grad-panel'])) low('accent in a window', t['--gold'], on, 4.5);
      for (const on of hexes(t['--grad-primary'])) low('primary label', t['--on-primary'], on, 4.5);
      for (const on of hexes(t['--grad-secondary'])) low('button label', t['--on-secondary'], on, 4.5);
      expect(luminance(t['--surface-1'])).toBeLessThanOrEqual(MAX_PANEL_LUMINANCE);
      expect(luminance(hexes(t['--grad-panel'])[0])).toBeLessThanOrEqual(MAX_WINDOW_LUMINANCE);
    }
    expect(passed).toBe(1_000);
  });

  it('needs every colour', () => {
    for (const name of THEME_COLORS) expect(themeProblems(theme({}, { [name]: undefined }))).toEqual([`colors.${name} must be a colour like #1c2656.`]);
  });
});
