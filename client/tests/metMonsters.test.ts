import { describe, expect, it } from 'vitest';
import type { ServerCodexMessage } from '@idle-party-rpg/shared';
import { metMonsterNames, metMonstersText } from '../src/ui/metMonsters';

const CODEX = {
  monsters: [{ id: 'rat', name: 'Rat' }, { id: 'bat', name: 'Bat' }],
  tables: [{ key: 'z:vale', monsters: ['rat', 'unmet'], fights: [] }, { key: 'r:den', monsters: ['bat'], fights: [] }],
} as unknown as ServerCodexMessage;
const TABLE = [{ encounterId: 'e', weight: 1 }];

describe('metMonsterNames', () => {
  it('reads the room\'s own table, else its zone\'s', () => {
    expect(metMonsterNames({ id: 'field', zone: 'vale' }, CODEX)).toEqual(['Rat']);
    expect(metMonsterNames({ id: 'den', zone: 'vale', encounterTable: TABLE }, CODEX)).toEqual(['Bat']);
    expect(metMonsterNames({ id: 'lair', zone: 'vale', encounterTable: TABLE }, CODEX)).toEqual([]);
  });

  it('says nothing before the Codex arrives, and follows a new one', () => {
    expect(metMonsterNames({ id: 'field', zone: 'vale' }, null)).toBeNull();
    const next = { ...CODEX, tables: [{ key: 'z:vale', monsters: ['rat', 'bat'], fights: [] }] };
    expect(metMonsterNames({ id: 'field', zone: 'vale' }, next)).toEqual(['Rat', 'Bat']);
  });

  it('says nothing about a guild hall without known monsters, as training never makes one known', () => {
    expect(metMonsterNames({ id: 'lair', zone: 'vale', encounterTable: TABLE }, CODEX, true)).toBeNull();
    expect(metMonsterNames({ id: 'den', zone: 'vale', encounterTable: TABLE }, CODEX, true)).toEqual(['Bat']);
  });

  it('shortens a long list and never counts the unmet', () => {
    expect(metMonstersText(['A', 'B', 'C', 'D', 'E'], 3)).toBe('A, B, C +2 more');
    expect(metMonstersText(['A'], 3)).toBe('A');
    expect(metMonstersText([], 3)).toBe('Monsters unknown');
  });
});
