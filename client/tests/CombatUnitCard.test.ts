import { describe, expect, it } from 'vitest';
import { UnitCard } from '../src/combat/CombatUnitCard';
import type { SetLook } from '@idle-party-rpg/shared';
import type { CardIdentity } from '../src/combat/CombatUnitCard';
import type { PlaybackUnit } from '../src/combat/CombatPlayback';
import { monsterLevelBadge } from '../src/combat/CombatFormat';

function identity(overrides: Partial<CardIdentity> = {}): CardIdentity {
  return { name: 'Goblin Chieftain', isSelf: false, henchman: false, passive: false, ...overrides };
}

function unit(overrides: Partial<PlaybackUnit> = {}): PlaybackUnit {
  return {
    key: 'monster:4', side: 'monster', pos: 4, hp: 50, maxHp: 100, shield: 0, stunMs: 0, stunTotalMs: 0,
    actionMs: 500, actionTotalMs: 1000, intervalMs: 1000, intervalKnown: true, cast: null, statuses: [], skills: null,
    enrage: null, t0: 0, castEndedAt: -Infinity, attacks: 0, waitIsCast: false, ...overrides,
  };
}

describe('UnitCard paint targets', () => {
  const ring = (card: UnitCard) => card.el.querySelector<HTMLElement>('.combat-card-ring')!.style.getPropertyValue('--act');

  it('writes the timers on the element that draws them, not the whole card', () => {
    const card = new UnitCard('monster:4', 'monster', 4);
    card.update(unit({ cast: { skill: 'Slam', skillId: 'slam', totalMs: 1000, remainingMs: 500 } }), 0);
    expect(ring(card)).toBe('0.50');
    expect(card.el.querySelector<HTMLElement>('.combat-card-cast-fill')!.style.getPropertyValue('--cast')).toBe('0.50');
    expect(card.el.style.getPropertyValue('--act')).toBe('');
    expect(card.el.style.getPropertyValue('--cast')).toBe('');
  });

  it('moves the action ring in steps of a tenth, but always lands on empty', () => {
    const card = new UnitCard('monster:4', 'monster', 4);
    card.update(unit({ actionMs: 500 }), 0);
    card.update(unit({ actionMs: 420 }), 0);
    expect(ring(card)).toBe('0.50');
    card.update(unit({ actionMs: 390 }), 0);
    expect(ring(card)).toBe('0.61');
    card.update(unit({ hp: 0 }), 0);
    expect(ring(card)).toBe('0.00');
  });

  it('keeps a slow action timer as smooth as a fast one', () => {
    const card = new UnitCard('monster:4', 'monster', 4);
    card.update(unit({ actionTotalMs: 4000, actionMs: 2000 }), 0);
    card.update(unit({ actionTotalMs: 4000, actionMs: 1880 }), 0);
    expect(ring(card)).toBe('0.53');
  });
});

describe('UnitCard look', () => {
  const art = (card: UnitCard) => card.el.querySelector<HTMLElement>('.combat-card-art')!;
  const companion = (card: UnitCard) => card.el.querySelector('.look-companion');

  it('dyes the portrait and nothing else, and follows a change', () => {
    const card = new UnitCard('player:4', 'player', 4);
    card.setIdentity(identity({ look: { dye: ['#446633', '#ccaa66'], companion: { id: 'fox', emoji: '🦊' } } }));
    expect(art(card).style.getPropertyValue('--dye-b')).toBe('#ccaa66');
    expect(card.el.querySelectorAll('[data-dye]')).toHaveLength(1);
    expect(companion(card)!.getAttribute('aria-hidden')).toBe('true');
    card.setIdentity(identity());
    expect(art(card).hasAttribute('data-dye')).toBe(false);
    expect(art(card).style.getPropertyValue('--dye-a')).toBe('');
    expect(companion(card)).toBeNull();
  });
});

describe('UnitCard set look', () => {
  const EMBERS: SetLook = { effect: 'embers', color: '#ff8a3d', color2: '#ffd27a' };
  const layer = (card: UnitCard) => card.el.querySelector<HTMLElement>('.set-look');

  it('goes behind the portrait, with parts that move only when asked', () => {
    const card = new UnitCard('player:4', 'player', 4);
    card.setIdentity(identity());
    card.setLook(EMBERS, 1);
    expect(card.el.querySelector('.combat-card-portrait')!.firstElementChild).toBe(layer(card));
    expect(layer(card)!.getAttribute('aria-hidden')).toBe('true');
    expect(layer(card)!.style.getPropertyValue('--look-b')).toBe('#ffd27a');
    expect(layer(card)!.children).toHaveLength(0);
    card.setLook(EMBERS, 1, true);
    expect(card.el.querySelectorAll('.set-look')).toHaveLength(1);
    expect(layer(card)!.children).toHaveLength(6);
    card.setLook({ effect: 'outline', color: '#ffffff' }, 1, true);
    expect(layer(card)!.children).toHaveLength(0);
  });

  it('is drawn again for a new fight only when it moves, and leaves with its player', () => {
    const card = new UnitCard('player:4', 'player', 4);
    card.setIdentity(identity());
    card.setLook(EMBERS, 1, true);
    const first = layer(card);
    card.setLook({ ...EMBERS }, 1, true);
    expect(layer(card)).toBe(first);
    card.setLook(EMBERS, 2, true);
    expect(layer(card)).not.toBe(first);
    card.setLook(EMBERS, 2);
    const still = layer(card);
    card.setLook(EMBERS, 3);
    expect(layer(card)).toBe(still);
    card.setIdentity(identity({ emoji: '🛡️' }));
    expect(layer(card)).toBe(still);
    card.setIdentity(identity({ name: 'Another' }));
    expect(layer(card)).toBeNull();
  });

  it('draws nothing it can\'t read', () => {
    const card = new UnitCard('player:4', 'player', 4);
    card.setLook({ effect: 'comet', color: '"><img>' } as never, 1, true);
    expect(layer(card)).toBeNull();
    expect(card.el.querySelector('img[src=""]')).toBeNull();
  });
});

describe('UnitCard HP numbers', () => {
  it('shows current and max HP and rewrites them only when they change', () => {
    const card = new UnitCard('player:4', 'player', 4);
    const text = card.el.querySelector('.combat-card-hp-text')!;
    card.update(unit({ hp: 1234, maxHp: 15000 }), 0);
    expect(text.textContent).toBe('1234 / 15k');
    const current = text.querySelector('b')!.firstChild;
    card.update(unit({ hp: 1234, maxHp: 15000 }), 16);
    expect(text.querySelector('b')!.firstChild).toBe(current);
    card.update(unit({ hp: 0, maxHp: 15000 }), 32);
    expect(text.textContent).toBe('0 / 15k');
  });
});

describe('UnitCard level badge and tier frame', () => {
  it('shows an authored level coloured by the viewer and recolours when the viewer levels up', () => {
    const card = new UnitCard('monster:4', 'monster', 4);
    const badge = card.el.querySelector<HTMLElement>('.combat-card-level')!;
    card.setIdentity(identity({ level: monsterLevelBadge({ level: 6, levelSource: 'authored' }, 3) }));
    expect(card.el.classList.contains('has-level')).toBe(true);
    expect(badge.dataset.con).toBe('deadly');
    expect(badge.textContent).toBe('☠6');
    expect(badge.getAttribute('aria-label')).toBe('Level 6, Deadly');
    card.setIdentity(identity({ level: monsterLevelBadge({ level: 6, levelSource: 'authored' }, 6) }));
    expect(badge.dataset.con).toBe('even');
    expect(badge.getAttribute('aria-label')).toBe('Level 6, Even');
  });

  it('shows no number for derived levels', () => {
    const card = new UnitCard('monster:4', 'monster', 4);
    card.setIdentity(identity({ level: monsterLevelBadge({ level: 41, levelSource: 'derived' }, 3), tier: 'boss' }));
    expect(card.el.classList.contains('has-level')).toBe(false);
    expect(card.el.querySelector('.combat-card-level')!.textContent).toBe('');
    expect(card.el.dataset.tier).toBe('boss');
  });

  it('frames elite, boss and raid monsters and leaves trash plain', () => {
    const card = new UnitCard('monster:4', 'monster', 4);
    const glyph = card.el.querySelector('.combat-card-tier')!;
    card.setIdentity(identity({ tier: 'elite' }));
    expect(card.el.dataset.tier).toBe('elite');
    expect(glyph.textContent).toBe('◆');
    expect(card.el.title).toBe('Goblin Chieftain (Elite)');
    card.setIdentity(identity({ tier: 'trash' }));
    expect(card.el.dataset.tier).toBeUndefined();
    expect(glyph.textContent).toBe('');
    card.setIdentity(identity({ tier: 'raid' }));
    expect(card.el.dataset.tier).toBe('raid');
  });

  it('marks enraged units while they live', () => {
    const card = new UnitCard('monster:4', 'monster', 4);
    const enrage = { atMs: 0, stacks: 0, stepMs: 1000, stepPercent: 0.1, maxStacks: 5 };
    card.update(unit({ enrage }), 0);
    expect(card.el.classList.contains('enraged')).toBe(false);
    card.update(unit({ enrage: { ...enrage, stacks: 2 } }), 0);
    expect(card.el.classList.contains('enraged')).toBe(true);
    card.update(unit({ hp: 0, enrage: { ...enrage, stacks: 2 } }), 0);
    expect(card.el.classList.contains('enraged')).toBe(false);
  });
});

describe('UnitCard guild tag', () => {
  it('follows the name, and goes when the player leaves the guild', () => {
    const card = new UnitCard('player:4', 'player', 4);
    card.setIdentity(identity({ name: 'Mira', guildTag: 'LAN' }));
    const name = card.el.querySelector('.combat-card-name')!;
    expect(name.textContent).toBe('Mira [LAN]');
    card.setIdentity(identity({ name: 'Mira' }));
    expect(name.innerHTML).toBe('Mira');
  });
});
