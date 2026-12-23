import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CombatFx } from '../src/combat/CombatFx';
import type { GameClient } from '../src/network/GameClient';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { savedDamageNumbers, setDamageNumbers } from '../src/ui/damageNumbers';
import { applyGearEffects, savedGearEffects, setGearEffects } from '../src/ui/gearEffects';
import { emotesOn, savedEmotes } from '../src/ui/emoteSetting';
import { setReducedMotionOverride } from '../src/ui/motion';

const AT = { x: 10, y: 10, w: 20, h: 20 };

function openOptions(): void {
  document.body.innerHTML = '<div id="screen-settings"></div>';
  const client = { lastState: { username: 'me', character: { level: 3 } }, subscribe: () => () => {} } as unknown as GameClient;
  new SettingsScreen('screen-settings', client).openPlayerOptions();
}

const choose = (row: string, id: string) =>
  document.querySelector<HTMLButtonElement>(`.settings-option-row-${row} [data-choice="${id}"]`)!.click();

function combatFx(): CombatFx {
  const [layer, grid, banner] = [0, 1, 2].map(() => document.createElement('div'));
  document.body.append(layer, grid, banner);
  return new CombatFx(layer, grid, banner);
}

describe('damage numbers', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => setDamageNumbers('on'));

  it('are on unless turned off', () => {
    expect(savedDamageNumbers()).toBe('on');
    localStorage.setItem('damageNumbers', 'maybe');
    expect(savedDamageNumbers()).toBe('on');
  });

  it('stop at once when turned off in Player Options, while callouts stay', () => {
    openOptions();
    const fx = combatFx();
    fx.number('a', AT, 5, 'physical');
    expect(fx.liveFloaters).toBe(1);
    choose('numbers', 'off');
    expect(savedDamageNumbers()).toBe('off');
    fx.number('b', AT, 5, 'heal');
    expect(fx.liveFloaters).toBe(1);
    fx.text('b', AT, 'DODGE', 'text-info');
    expect(fx.liveFloaters).toBe(2);
    choose('numbers', 'on');
    fx.number('c', AT, 5, 'shield');
    expect(fx.liveFloaters).toBe(3);
  });
});

describe('gear effects', () => {
  const root = () => document.documentElement.dataset.gearEffects;
  beforeEach(() => localStorage.clear());
  afterEach(() => setGearEffects('on'));

  it('are on unless turned off in Player Options, which is remembered', () => {
    expect(savedGearEffects()).toBe('on');
    openOptions();
    choose('gear-effects', 'off');
    expect([savedGearEffects(), root()]).toEqual(['off', 'off']);
    delete document.documentElement.dataset.gearEffects;
    applyGearEffects();
    expect(root()).toBe('off');
    choose('gear-effects', 'on');
    expect([savedGearEffects(), root()]).toEqual(['on', undefined]);
  });
});

describe('emotes and poses', () => {
  beforeEach(() => localStorage.clear());

  it('are on unless turned off in Player Options, which is remembered', () => {
    expect(savedEmotes()).toBe('on');
    openOptions();
    choose('emotes', 'off');
    expect([savedEmotes(), emotesOn()]).toEqual(['off', false]);
    choose('emotes', 'on');
    expect([savedEmotes(), emotesOn()]).toEqual(['on', true]);
  });
});

describe('motion setting', () => {
  let deviceReduces: boolean;
  let onChange: () => void;
  const root = () => document.documentElement.dataset.motion;

  async function load() {
    vi.resetModules();
    return import('../src/ui/motion');
  }

  beforeEach(() => {
    localStorage.clear();
    deviceReduces = false;
    onChange = () => {};
    vi.stubGlobal('matchMedia', () => ({
      get matches() { return deviceReduces; },
      addEventListener: (_: string, cb: () => void) => { onChange = cb; },
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.motion;
  });

  it('follows the device on Auto, live', async () => {
    const motion = await load();
    motion.applyMotion();
    expect([root(), motion.reducedMotion()]).toEqual(['full', false]);
    deviceReduces = true;
    onChange();
    expect([root(), motion.reducedMotion()]).toEqual(['reduced', true]);
  });

  it('beats the device both ways, and is remembered', async () => {
    const motion = await load();
    motion.setMotion('reduced');
    expect([root(), motion.reducedMotion()]).toEqual(['reduced', true]);
    deviceReduces = true;
    motion.setMotion('full');
    onChange();
    expect([root(), motion.reducedMotion()]).toEqual(['full', false]);

    const reloaded = await load();
    expect(reloaded.savedMotion()).toBe('full');
    reloaded.applyMotion();
    expect(root()).toBe('full');
  });

  it('treats a value it does not know as Auto', async () => {
    localStorage.setItem('motion', 'wild');
    expect((await load()).savedMotion()).toBe('auto');
  });

  it('is offered in Player Options', () => {
    openOptions();
    choose('motion', 'reduced');
    expect(root()).toBe('reduced');
    expect(localStorage.getItem('motion')).toBe('reduced');
    choose('motion', 'auto');
    expect(root()).toBe('full');
  });

  it('turns off flashes and shakes when reduced', () => {
    const fx = combatFx();
    const target = document.createElement('div');
    const animate = vi.fn(() => ({ finished: Promise.resolve() }));
    (target as unknown as { animate: unknown }).animate = animate;
    fx.flash(target);
    expect(animate).toHaveBeenCalledTimes(1);
    setReducedMotionOverride(true);
    fx.flash(target);
    fx.recoil(target, 1, 0);
    fx.lunge(target, 1, 0);
    setReducedMotionOverride(null);
    expect(animate).toHaveBeenCalledTimes(1);
  });
});

/** A selector list as single selectors, with each `:is()` spelled out. */
function selectorsOf(list: string): string[] {
  const parts = list.trim().replace(/\s+/g, ' ').split(/,(?![^()]*\))/).map(part => part.trim());
  return parts.flatMap(part => {
    const is = /^(.*?):is\(([^()]*)\)(.*)$/.exec(part);
    return is ? is[2].split(',').flatMap(option => selectorsOf(is[1] + option.trim() + is[3])) : [part];
  });
}

describe('stylesheets', () => {
  const dir = resolve(__dirname, '../src/styles');

  it('read data-motion rather than the device preference, except for the splash', () => {
    const uses = readdirSync(dir).flatMap(file => {
      const css = readFileSync(resolve(dir, file), 'utf8');
      return [...css.matchAll(/@media \(prefers-reduced-motion[^{]*\{\s*([^{]*)\{/g)].map(m => `${file}: ${m[1].trim()}`);
    });
    expect(uses).toEqual(['pixel-theme.css: :root:not([data-motion]) :is(.splash-wordmark, .splash-loader span)']);
  });

  it('still every keyframe animation when reduced, with a rule that wins over it', () => {
    const main = readFileSync(resolve(__dirname, '../src/main.ts'), 'utf8');
    const css = [...main.matchAll(/'\.\/styles\/([\w-]+\.css)'/g)]
      .map(m => readFileSync(resolve(dir, m[1]), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
    const guard = ':where(:root[data-motion="reduced"]) ';
    const animated = new Map<string, number>();
    const guarded = new Map<string, number>();
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const value = /(?:^|[;\s])animation(?:-name|-duration)?:\s*([^;]+)/.exec(rule[2])?.[1].trim();
      if (!value) continue;
      for (const selector of selectorsOf(rule[1])) {
        if (selector.startsWith(guard)) guarded.set(selector.slice(guard.length), rule.index);
        else if (value !== 'none') animated.set(selector, rule.index);
      }
    }
    expect(animated.size).toBeGreaterThan(30);
    const wins = (selector: string, at: number) => [...guarded].some(([g, i]) => i > at && (g === selector || g.endsWith(` ${selector}`)));
    const loose = [...animated].filter(([selector, at]) => !wins(selector, at)).map(([selector]) => selector);
    expect(loose).toEqual([]);
  });
});
