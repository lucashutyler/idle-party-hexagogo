import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeGameRules, everyGameRule } from '@idle-party-rpg/shared';
import type { GameRules } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { GameRulesTab } from '../src/admin/tabs/GameRulesTab';
import type { ContentData } from '../src/admin/types';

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
  const field = (selector: string): HTMLInputElement => host.querySelector<HTMLInputElement>(selector)!;
  const rule = (key: keyof typeof MENTORING): HTMLInputElement => field(`[data-rule="${key}"]`);
  const turn = (on: boolean): void => {
    field('#gr-mentoring-on').checked = on;
    field('#gr-mentoring-on').dispatchEvent(new Event('change', { bubbles: true }));
  };
  const submit = async (): Promise<void> => {
    field('#gr-mentoring').dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise(resolve => setTimeout(resolve));
  };

  beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'));
    readOnly = false;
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
    expect(field('#gr-mentoring-fields').hidden).toBe(true);
    expect(rule('xpPercent').disabled).toBe(true);
    turn(true);
    expect(field('#gr-mentoring-fields').hidden).toBe(false);
    for (const [key, value] of Object.entries(MENTORING)) rule(key as keyof typeof MENTORING).value = String(value);
    await submit();
    expect(put).toHaveBeenLastCalledWith('/api/admin/game-rules?versionId=draft', { mentoring: MENTORING });
    expect(rule('mentorMinLevel').value).toBe('30');
    turn(false);
    await submit();
    expect(put).toHaveBeenLastCalledWith('/api/admin/game-rules?versionId=draft', { mentoring: null });
    expect(gameRules.mentoring).toBeNull();
    expect(field('#gr-mentoring-on').checked).toBe(false);
  });

  it('says what is wrong in the words of the form instead of sending it', async () => {
    gameRules = { mentoring: MENTORING };
    tab.render(host, ctx);
    rule('mentorMinLevel').value = '12';
    await submit();
    expect(field('#gr-error').textContent).toBe('Mentoring: "Mentor from level" must be at least 5 above "New player up to level".');
    rule('xpPercent').value = '';
    await submit();
    expect(field('#gr-error').textContent).toContain('"Extra XP (percent)" must be a whole number from 1 to 25.');
    expect(put).not.toHaveBeenCalled();
  });

  it('cannot change a version that is read only', async () => {
    readOnly = true;
    gameRules = { mentoring: MENTORING };
    tab.render(host, ctx);
    expect([...host.querySelectorAll('input')].every(input => input.disabled)).toBe(true);
    expect(host.querySelector('#gr-save')).toBeNull();
    await submit();
    expect(put).not.toHaveBeenCalled();
  });
});
