import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_RULES_KEYS, changeGameRules, everyGameRule } from '@idle-party-rpg/shared';
import type { EconomyRules, GameRules, GuildLevelRules, SoloHelpRules } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { GameRulesTab } from '../src/admin/tabs/GameRulesTab';
import type { ContentData } from '../src/admin/types';

const ECONOMY = { bagSalePercent: 25 };
const MENTORING = { mentorMinLevel: 30, newcomerMaxLevel: 10, xpPercent: 10 };

describe('the Game Rules tab', () => {
  let host: HTMLElement;
  let gameRules: GameRules;
  let readOnly: boolean;
  const put = vi.fn<(url: string, body: unknown) => void>();
  const tab = new GameRulesTab();
  const ctx = {
    getDisplayContent: () => ({ gameRules }) as unknown as ContentData,
    isReadOnly: () => readOnly,
    versionQueryParam: () => '?versionId=draft',
    patchVersionContent: (patch: Partial<ContentData>) => { gameRules = patch.gameRules!; },
    rerenderTab: () => tab.render(host, ctx),
  } as unknown as AdminContext;
  let section: 'mentoring' | 'economy' | 'soloHelp';
  const field = (selector: string): HTMLInputElement => host.querySelector<HTMLInputElement>(`#gr-${section} ${selector}`)!;
  const rule = (key: keyof typeof MENTORING | keyof EconomyRules | keyof SoloHelpRules): HTMLInputElement => field(`[data-rule="${key}"]`);
  const turn = (on: boolean): void => {
    field('.gr-on').checked = on;
    field('.gr-on').dispatchEvent(new Event('change', { bubbles: true }));
  };
  const submit = async (): Promise<void> => {
    host.querySelector(`#gr-${section}`)!.dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise(resolve => setTimeout(resolve));
  };

  beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'));
    readOnly = false;
    section = 'mentoring';
    gameRules = everyGameRule();
    put.mockClear();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as unknown;
      put(url, body);
      const result = changeGameRules(gameRules, body);
      if ('error' in result) return { ok: false, status: 400, json: async () => result };
      return { ok: true, status: 200, json: async () => ({ gameRules: { ...gameRules, ...result.changed } }) };
    }));
    tab.render(host, ctx);
  });
  afterEach(() => { host.remove(); vi.unstubAllGlobals(); });

  it('turns mentoring on with all its numbers, then off again', async () => {
    expect(field('.gr-fields').hidden).toBe(true);
    expect(rule('xpPercent').disabled).toBe(true);
    turn(true);
    expect(field('.gr-fields').hidden).toBe(false);
    for (const [key, value] of Object.entries(MENTORING)) rule(key as keyof typeof MENTORING).value = String(value);
    await submit();
    expect(put).toHaveBeenLastCalledWith('/api/admin/game-rules?versionId=draft', { mentoring: MENTORING });
    expect(rule('mentorMinLevel').value).toBe('30');
    turn(false);
    await submit();
    expect(put).toHaveBeenLastCalledWith('/api/admin/game-rules?versionId=draft', { mentoring: null });
    expect(gameRules.mentoring).toBeNull();
    expect(field('.gr-on').checked).toBe(false);
  });

  it('says what is wrong in the words of the form instead of sending it', async () => {
    gameRules = { mentoring: MENTORING };
    tab.render(host, ctx);
    rule('mentorMinLevel').value = '12';
    await submit();
    expect(field('.gr-error').textContent).toBe('Mentoring: "Mentor from level" must be at least 5 above "New player up to level".');
    rule('xpPercent').value = '';
    await submit();
    expect(field('.gr-error').textContent).toContain('"Extra XP (percent)" must be a whole number from 1 to 25.');
    expect(put).not.toHaveBeenCalled();
  });

  it('sets what selling pays without dropping what was typed for mentoring', async () => {
    turn(true);
    rule('mentorMinLevel').value = '44';
    section = 'economy';
    turn(true);
    rule('bagSalePercent').value = '0';
    await submit();
    expect(field('.gr-error').textContent).toContain('"Sale price anywhere (percent)" must be a whole number from 1 to 100.');
    expect(put).not.toHaveBeenCalled();
    rule('bagSalePercent').value = '25';
    await submit();
    expect(put).toHaveBeenLastCalledWith('/api/admin/game-rules?versionId=draft', { economy: { ...ECONOMY, marketFeePercent: null, marketHours: null, marketMaxListings: null } });
    expect(gameRules.economy).toEqual(ECONOMY);
    expect(rule('marketFeePercent').placeholder).toBe('5');
    expect([field('.gr-error').textContent, field('.gr-saved').textContent]).toEqual(['', 'Saved.']);
    section = 'mentoring';
    expect(rule('mentorMinLevel').value).toBe('44');
    section = 'economy';
    turn(false);
    await submit();
    expect(put).toHaveBeenLastCalledWith('/api/admin/game-rules?versionId=draft', { economy: null });
    expect(gameRules.economy).toBeNull();
  });

  it('helps lone fighters of the classes given a number', async () => {
    section = 'soloHelp';
    expect(field('.gr-on').checked).toBe(false);
    turn(true);
    await submit();
    expect(field('.gr-error').textContent).toBe('Solo help: set at least one class above 0.');
    rule('archerPercent').value = '76';
    await submit();
    expect(field('.gr-error').textContent).toBe('Solo help: "Archer (percent)" must be a whole number from 0 to 75.');
    expect(put).not.toHaveBeenCalled();
    rule('archerPercent').value = '10';
    await submit();
    expect(gameRules.soloHelp).toEqual({ archerPercent: 10 });
    turn(false);
    await submit();
    expect(gameRules.soloHelp).toBeNull();
  });

  it('names the fields of a shop as the shop form does', () => {
    expect(host.textContent).toContain('A shop with a higher "Buyback (percent)" pays that in its own room.');
  });

  describe('guild levels', () => {
    const LEVELS: GuildLevelRules = {
      killXp: { trash: 1 }, clearXp: 50, memberDailyCap: 200, levels: [{ xp: 100 }, { xp: 300, points: 2 }],
      perks: [
        { id: 'p1', name: 'Shelves', description: 'Room.', level: 2, cost: 1, effect: { kind: 'bank_slots', amount: 10 } },
        { id: 'p2', name: 'Cellar', description: 'More room.', icon: '📦', level: 3, cost: 2, requires: ['p1'], effect: { kind: 'event_slots', amount: 2 } },
      ],
    };
    const part = (selector: string): HTMLInputElement => host.querySelector<HTMLInputElement>(selector)!;
    const save = async (): Promise<void> => {
      part('#gr-guild-levels').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      await new Promise(resolve => setTimeout(resolve));
    };
    const click = (selector: string): void => host.querySelector<HTMLElement>(selector)!.click();
    const problem = (): string => part('#gl-error').textContent!;
    const last = <T>(list: ArrayLike<T>): T => list[list.length - 1]!;

    it('keeps every field when nothing is changed', async () => {
      gameRules = { guildLevels: LEVELS };
      tab.render(host, ctx);
      await save();
      expect(put).toHaveBeenLastCalledWith('/api/admin/game-rules?versionId=draft', { guildLevels: LEVELS });
    });

    it('starts empty, says what is missing in its own words, and saves once it is complete', async () => {
      part('#gl-on').checked = true;
      await save();
      expect(problem()).toContain('"XP for a dungeon clear" must be');
      expect(problem()).toContain('Level 2: "XP needed" must be');
      expect(put).not.toHaveBeenCalled();
      for (const [selector, value] of [['[data-tier="boss"]', '20'], ['#gl-clear', '50'], ['#gl-cap', '200'], ['.gl-xp', '100']]) part(selector).value = value;
      await save();
      expect(put).toHaveBeenLastCalledWith(expect.any(String), { guildLevels: { killXp: { boss: 20 }, clearXp: 50, memberDailyCap: 200, levels: [{ xp: 100 }], perks: [] } });
    });

    it('adds levels and perks, and takes a deleted perk out of what others need', async () => {
      gameRules = { guildLevels: LEVELS };
      tab.render(host, ctx);
      click('#gl-add-level');
      last(host.querySelectorAll<HTMLInputElement>('.gl-xp')).value = '900';
      click('#gl-add-perk');
      await save();
      expect(problem()).toContain('Perk "Unnamed perk" needs a name');
      click('.gl-perk:last-child .gl-remove-perk');
      click('.gl-perk:first-child .gl-remove-perk');
      await save();
      const { requires: _, ...cellar } = LEVELS.perks[1]!;
      expect(put).toHaveBeenLastCalledWith(expect.any(String), { guildLevels: { ...LEVELS, levels: [...LEVELS.levels, { xp: 900 }], perks: [cellar] } });
    });

    it('names the perks that need each other', async () => {
      gameRules = { guildLevels: LEVELS };
      tab.render(host, ctx);
      part('[data-perk-id="p1"] .gl-requires').checked = true;
      await save();
      expect(problem()).toBe('These perks can never be bought, because they require each other: "Shelves", "Cellar".');
    });

    it('asks before turning off what was written, and saving one section keeps what was typed in the other', async () => {
      gameRules = { mentoring: MENTORING, guildLevels: LEVELS };
      tab.render(host, ctx);
      rule('xpPercent').value = '11';
      const ask = vi.fn(() => false);
      vi.stubGlobal('confirm', ask);
      part('#gl-on').checked = false;
      await save();
      expect(put).not.toHaveBeenCalled();
      ask.mockReturnValue(true);
      await save();
      expect(gameRules).toEqual({ mentoring: MENTORING, guildLevels: null });
      expect(rule('xpPercent').value).toBe('11');
    });

    it('opens a perk from the Check list', () => {
      gameRules = { guildLevels: LEVELS };
      tab.render(host, ctx);
      const perk = host.querySelector<HTMLDetailsElement>('[data-perk-id="p2"]')!;
      perk.scrollIntoView = vi.fn();
      tab.openEntry('p2');
      expect(perk.open).toBe(true);
    });
  });

  it.each(GAME_RULES_KEYS)('goes to the %s section from the Check list', key => {
    const section = host.querySelector(`#gr-${key}`)!;
    section.scrollIntoView = vi.fn();
    tab.openEntry(key);
    expect(section.scrollIntoView).toHaveBeenCalledOnce();
  });

  it('cannot change a version that is read only', async () => {
    readOnly = true;
    gameRules = { mentoring: MENTORING };
    tab.render(host, ctx);
    expect([...host.querySelectorAll('input')].every(input => input.disabled)).toBe(true);
    expect(host.querySelector('button')).toBeNull();
    await submit();
    expect(put).not.toHaveBeenCalled();
  });
});
