import type { DungeonDefinition } from '@idle-party-rpg/shared';

/** Returned with the dungeons cheat sheet. Its encounters and item are made up. */
export const ROGUELIKE_EXAMPLE: DungeonDefinition = {
  id: 'example_shifting_vault',
  name: 'Example Shifting Vault',
  description: 'No two runs are the same, and nothing leaves the vault until the last door opens.',
  floors: [],
  roguelike: {
    floorCount: 5,
    bands: [
      {
        fromFloor: 1, toFloor: 4, gridShape: { cols: 3, rows: 3 },
        encounterTable: [{ encounterId: 'example_vault_guards', weight: 3 }, { encounterId: 'example_vault_beasts', weight: 1 }],
        twistChance: 0.25,
        twists: [{ name: 'Thin air', weight: 1, effects: [{ target: { kind: 'party' }, speedPercent: -10 }] }],
      },
      {
        fromFloor: 5, toFloor: 5, gridShape: { cols: 3, rows: 3 }, encounterTable: [{ encounterId: 'example_vault_keeper', weight: 1 }],
        isBoss: true, rewards: [{ itemId: 'example_vault_key', chance: 1 }],
      },
    ],
    boons: [
      { id: 'sharp_edges', name: 'Sharp Edges', description: 'Every blow bites deeper.', icon: '\u{2694}\u{FE0F}', weight: 2, maxPicks: 2, target: { kind: 'party' }, bonuses: { damagePercent: 8 } },
      { id: 'thick_hide', name: 'Thick Hide', icon: '\u{1F6E1}\u{FE0F}', weight: 2, target: { kind: 'party' }, bonuses: { percentHp: 10, fireResistPercent: 5 } },
      { id: 'steady_wall', name: 'Steady Wall', icon: '\u{1F9F1}', weight: 1, target: { kind: 'class', className: 'Knight' }, bonuses: { damageResistancePercent: 10 } },
    ],
    choices: 2,
  },
};
