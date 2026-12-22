import { describe, expect, it } from 'vitest';
import {
  SEED_DUNGEONS, SEED_ENCOUNTERS, SEED_HENCHMEN, SEED_ITEMS, SEED_MONSTERS, SEED_NPCS, SEED_RECIPES, SEED_SKILLS, SEED_SKILL_SLOT_SCHEDULES,
  SEED_TILE_TYPES, SEED_ZONES,
} from '@idle-party-rpg/shared';
import { ADMIN_BODIES } from '../src/validation/bodySchemas.js';

const SEED: Record<string, readonly unknown[]> = {
  'PUT /monsters/:id': Object.values(SEED_MONSTERS),
  'PUT /items/:id': Object.values(SEED_ITEMS),
  'PUT /zones/:id': Object.values(SEED_ZONES),
  'PUT /encounters/:id': Object.values(SEED_ENCOUNTERS),
  'PUT /tile-types/:id': SEED_TILE_TYPES,
  'PUT /recipes/:id': Object.values(SEED_RECIPES),
  'PUT /npcs/:id': Object.values(SEED_NPCS),
  'PUT /henchmen/:id': Object.values(SEED_HENCHMEN),
  'PUT /dungeons/:id': Object.values(SEED_DUNGEONS),
  'PUT /skills/:id': Object.values(SEED_SKILLS),
  'PUT /skill-slots/:className': Object.values(SEED_SKILL_SLOT_SCHEDULES).map(slots => ({ slots })),
};

describe('admin body checks on real definitions', () => {
  it.each(Object.keys(SEED))('%s accepts every seed definition', (route) => {
    const problems = SEED[route].map(def => ADMIN_BODIES[route].safeParse(JSON.parse(JSON.stringify(def)))).filter(result => !result.success);
    expect(problems).toEqual([]);
  });
});
