import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeGameRules, everyGameRule } from '@idle-party-rpg/shared';
import type { GameRules } from '@idle-party-rpg/shared';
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
  let section: 'mentoring' | 'economy';
  const field = (selector: string): HTMLInputElement => host.querySelector<HTMLInputElement>(`#gr-${section} ${selector}`)!;
  const rule = (key: keyof typeof MENTORING | keyof typeof ECONOMY): HTMLInputElement => field(`[data-rule="${key}"]`);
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
    expect(put).toHaveBeenLastCalledWith('/api/admin/game-rules?versionId=draft', { economy: ECONOMY });
    expect([field('.gr-error').textContent, field('.gr-saved').textContent]).toEqual(['', 'Saved.']);
    section = 'mentoring';
    expect(rule('mentorMinLevel').value).toBe('44');
    section = 'economy';
    turn(false);
    await submit();
    expect(put).toHaveBeenLastCalledWith('/api/admin/game-rules?versionId=draft', { economy: null });
    expect(gameRules.economy).toBeNull();
  });

  it('names the fields of a shop as the shop form does', () => {
    expect(host.textContent).toContain('A shop with a higher "Buyback (percent)" pays that in its own room.');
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
