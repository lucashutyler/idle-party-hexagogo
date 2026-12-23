import { describe, expect, it } from 'vitest';
import type { QuestObjective, QuestReward } from '@idle-party-rpg/shared';
import { objectiveHtml, objectiveText, questStepHtml, rewardsText } from '../src/ui/QuestText';
import type { QuestResolutions } from '../src/ui/QuestText';

const resolutions: QuestResolutions = {
  monsters: { goblin: 'Goblin <Chief>' },
  items: { pelt: 'Wolf Pelt' },
  tiles: { dock: { name: 'Dock', zoneName: 'Shore' } },
  zones: { shore: 'Shore <East>' },
  dungeons: { crypt: 'Crypt & Co' },
};

function render(html: string): HTMLElement {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}

describe('rewardsText', () => {
  const faction = (id: string, name: string, opposes: { factionId: string; percent: number }[] = []) => ({ id, name, description: '', min: -9, max: 9, killFloor: 0, killCap: 9, tiers: [], opposes });
  const factions = { owls: faction('owls', 'Owls <&> Co', [{ factionId: 'rats', percent: 50 }, { factionId: 'gone', percent: 50 }]), rats: faction('rats', 'Rats') };
  const text = (rewards: QuestReward[]) => render(rewardsText(rewards, { ...resolutions, factions: { bats: 'Bats' } }, id => factions[id as 'owls'])).textContent;
  const standing = (factionId: string, amount: number): QuestReward => ({ kind: 'reputation', factionId, amount });

  it('says what a gain costs with rivals, added up as the server does', () => {
    expect(text([standing('owls', 3_001), { kind: 'gold', amount: 5 }])).toBe('5 Gold, +3,001 standing with Owls <&> Co, -1,500 standing with Rats');
    expect(text([standing('owls', 10), standing('rats', 20)])).toBe('+10 standing with Owls <&> Co, +15 standing with Rats');
    expect(text([standing('owls', -10)])).toBe('-10 standing with Owls <&> Co');
  });

  it('still names a faction the page could not load', () => {
    expect(text([standing('bats', 5), standing('cats', -5)])).toBe('+5 standing with Bats, -5 standing with an unknown faction');
    expect(text([])).toBe('none');
  });
});

describe('objectiveHtml', () => {
  it('links kill and collect targets to their Codex entries, escaping names', () => {
    const kill = render(objectiveHtml({ kind: 'kill', monsterId: 'goblin', count: 5 }, 2, resolutions, new Set()));
    expect(kill.textContent).toBe('Kill Goblin <Chief> (2/5)');
    expect(kill.querySelector('[data-codex]')!.getAttribute('data-codex')).toBe('monster:goblin');
    expect(kill.querySelector('[data-codex]')!.textContent).toBe('Goblin <Chief>');

    const collect = render(objectiveHtml({ kind: 'collect', itemId: 'pelt', count: 3 }, 9, resolutions, new Set()));
    expect(collect.textContent).toBe('Collect Wolf Pelt (3/3)');
    expect(collect.querySelector('[data-codex]')!.getAttribute('data-codex')).toBe('item:pelt');
  });

  it('links a room only once it is found', () => {
    const visit: QuestObjective = { kind: 'visit', tileId: 'dock' };
    const hidden = render(objectiveHtml(visit, 0, resolutions, new Set()));
    expect(hidden.textContent).toBe('Visit Dock, Shore');
    expect(hidden.querySelector('[data-codex]')).toBeNull();
    const found = render(objectiveHtml(visit, 1, resolutions, new Set(['dock'])));
    expect(found.textContent).toBe('Visit Dock, Shore — done');
    expect(found.querySelector('[data-codex]')!.getAttribute('data-codex')).toBe('room:dock');
  });

  it('leaves unknown names plain', () => {
    const el = render(objectiveHtml({ kind: 'kill', monsterId: 'ghost', count: 1 }, 0, resolutions, new Set()));
    expect(el.textContent).toBe('Kill unknown monster (0/1)');
    expect(el.querySelector('[data-codex]')).toBeNull();
  });

  it('matches objectiveText word for word, which stays plain', () => {
    const objectives: QuestObjective[] = [
      { kind: 'kill', monsterId: 'goblin', count: 5 },
      { kind: 'collect', itemId: 'pelt', count: 3 },
      { kind: 'visit', tileId: 'dock' },
    ];
    for (const obj of objectives) {
      const plain = render(objectiveText(obj, 1, resolutions));
      expect(plain.querySelector('[data-codex]')).toBeNull();
      expect(render(objectiveHtml(obj, 1, resolutions, new Set(['dock']))).textContent).toBe(plain.textContent);
    }
  });
});

describe('hunts, dungeon clears and party rules', () => {
  const text = (obj: QuestObjective, progress: number) => render(objectiveText(obj, progress, resolutions)).textContent;

  it('words a hunt by what it counts, capped at its target', () => {
    expect(text({ kind: 'hunt', count: 50, monsterIds: ['goblin'] }, 7)).toBe('Kill Goblin <Chief> (7/50)');
    expect(text({ kind: 'hunt', count: 50, tier: 'elite', zoneId: 'shore' }, 99)).toBe('Kill elite monsters in Shore <East> (50/50)');
  });

  it('words a dungeon clear, with or without a known name', () => {
    expect(text({ kind: 'clear', dungeonId: 'crypt', count: 2 }, 1)).toBe('Clear Crypt & Co (1/2)');
    expect(text({ kind: 'clear', dungeonId: 'gone', count: 1 }, 0)).toBe('Clear a dungeon (0/1)');
  });

  it('adds the party rule to kills and hunts', () => {
    expect(text({ kind: 'kill', monsterId: 'goblin', count: 5, party: { minPlayers: 3 } }, 0)).toBe('Kill Goblin <Chief> (0/5) — 3+ players');
    expect(text({ kind: 'hunt', count: 5, tier: 'boss', party: { noHires: true } }, 0)).toBe('Kill bosses (0/5) — no hired fighters');
  });

  it('reads the same in the log, where the kill target stays a link', () => {
    const objectives: QuestObjective[] = [
      { kind: 'kill', monsterId: 'goblin', count: 5, party: { minPlayers: 2, noHires: true } },
      { kind: 'hunt', count: 9, monsterIds: ['goblin'], zoneId: 'shore' },
      { kind: 'clear', dungeonId: 'crypt', count: 1 },
    ];
    for (const obj of objectives) {
      expect(render(objectiveHtml(obj, 1, resolutions, new Set())).textContent).toBe(text(obj, 1));
    }
    expect(render(objectiveHtml(objectives[0], 1, resolutions, new Set())).querySelector('[data-codex]')).not.toBeNull();
  });
});

describe('questStepHtml', () => {
  const staged = {
    objectives: [{ kind: 'visit', tileId: 'dock' }, { kind: 'kill', monsterId: 'goblin', count: 1, stage: 2 }] as QuestObjective[],
    stageTexts: ['Find <the> dock.'],
  };

  it('is empty for a quest with one step', () => {
    expect(questStepHtml({ objectives: [{ kind: 'visit', tileId: 'dock' }] }, [0])).toBe('');
  });

  it('shows the step count and escapes the step text', () => {
    const first = render(questStepHtml(staged, [0, 0]));
    expect(first.querySelector('.quest-card-step-count')!.textContent).toBe('Step 1 of 2');
    expect(first.querySelector('.quest-card-step-text')!.textContent).toBe('Find <the> dock.');

    const second = render(questStepHtml(staged, [1, 0]));
    expect(second.textContent).toBe('Step 2 of 2');
  });
});

it('groups large XP and gold rewards', () => {
  expect(rewardsText([{ kind: 'xp', amount: 320000 }, { kind: 'gold', amount: 1054 }], resolutions))
    .toBe('320,000 XP, 1,054 Gold');
  expect(rewardsText([{ kind: 'recipe', recipeId: 'r1' }], { ...resolutions, recipes: { r1: 'Moon Blade' } })).toBe('Recipe: Moon Blade');
});
