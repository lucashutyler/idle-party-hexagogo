import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentFiles, installContent } from './install.js';
import type { ContentSnapshot } from './types.js';

function snapshot(): ContentSnapshot {
  return {
    monsters: { wolf: { id: 'wolf' } },
    items: {},
    zones: {},
    encounters: {},
    sets: {},
    shops: {},
    henchmen: {},
    tileTypes: {},
    recipes: {},
    npcs: {},
    quests: {},
    dungeons: { crypt: { id: 'crypt', name: 'Crypt' } },
    skills: {},
    skillSlotSchedules: { Knight: [{ type: 'passive', unlocksAtLevel: 1 }] },
    designNotes: {},
    world: { tiles: [] },
  } as unknown as ContentSnapshot;
}

describe('contentFiles', () => {
  it('writes sections as the arrays ContentStore loads', () => {
    const files = contentFiles(snapshot());
    expect(files['monsters.json']).toEqual([{ id: 'wolf' }]);
    expect(files['world.json']).toEqual({ tiles: [] });
    expect(files['skill-slots.json']).toEqual([{ className: 'Knight', slots: [{ type: 'passive', unlocksAtLevel: 1 }] }]);
  });

  it('writes the game rules as an object, and empty ones over an older install', () => {
    const gameRules = { mentoring: { xpPercent: 5 } };
    expect(contentFiles({ ...snapshot(), gameRules })['game-rules.json']).toEqual(gameRules);
    expect(contentFiles(snapshot())['game-rules.json']).toEqual({});
  });

  it('writes a file that has a folder of its own', () => {
    const dir = mkdtempSync(join(tmpdir(), 'content-lab-'));
    try {
      expect(installContent(snapshot(), join(dir, 'data'))).toContain('lore/pages.json');
      expect(readFileSync(join(dir, 'data', 'lore', 'pages.json'), 'utf8')).toBe('[]');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('adds the dungeon that stops DevSeed merging its world, and leaves the real ones intact', () => {
    const ids = (contentFiles(snapshot())['dungeons.json'] as { id: string }[]).map(d => d.id);
    expect(ids).toEqual(['crypt', 'dev_sunken_throne']);
  });
});
