import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BossSchedule } from '@idle-party-rpg/shared';
import type { AdminContext } from '../src/admin/AdminContext';
import { BossSchedulesTab, opensAgain, readBossForm } from '../src/admin/tabs/BossSchedulesTab';

const NOW = Date.parse('2027-01-01T18:30:00Z');
const WARDEN: BossSchedule = {
  id: 'warden', name: 'The <Warden>', description: 'Rises.', icon: 'X', tileId: 'r1', encounterId: 'court', announceMinutes: 0, rewardXp: 5, rewardGold: 7,
  schedule: { kind: 'weekly', days: [5, 6], time: '18:00', durationMinutes: 60 },
  rewards: [{ itemId: 'gem', chance: 0.5, minQty: 1, maxQty: 2, classRestriction: ['Mage'] }],
};
const BARE: BossSchedule = {
  id: 'bare', name: 'Bare', description: 'Once.', tileId: 'r1', encounterId: 'court',
  schedule: { kind: 'once', startsAt: '2027-01-01T18:00:00.000Z', endsAt: '2027-01-01T19:00:00.000Z' },
};

function context(bosses: BossSchedule[], readOnly = false): AdminContext {
  const explicit = (id: string, monsterId: string) => ({ id, name: `Fight ${id}`, type: 'explicit', placements: [{ monsterId, gridPosition: 4 }] });
  return {
    getDisplayContent: () => ({
      bossSchedules: Object.fromEntries(bosses.map(b => [b.id, b])),
      items: { gem: { id: 'gem', name: 'Gem' } }, monsters: { king: { id: 'king', tier: 'boss' }, rat: { id: 'rat' } },
      encounters: { court: explicit('court', 'king'), rats: explicit('rats', 'rat') }, zones: {},
      world: { defaultMapId: 'm', startTile: { col: 0, row: 0 }, maps: [{ id: 'm', name: 'Main' }], tiles: [{ id: 'r1', mapId: 'm', col: 1, row: 0, type: 'field', zone: 'z', name: 'Gull Point' }] },
    }),
    isReadOnly: () => readOnly, versionQueryParam: () => '?versionId=v1', patchVersionContent: vi.fn(), rerenderTab: vi.fn(),
  } as unknown as AdminContext;
}

function open(boss: BossSchedule): void {
  new BossSchedulesTab().openEntry(boss.id, context([boss]));
  // happy-dom picks the wrong option of a select parsed inside other elements.
  for (const option of document.querySelectorAll<HTMLOptionElement>('select option[selected]')) option.closest('select')!.value = option.value;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('BossSchedulesTab', () => {
  it('lists bosses in words, without buttons on a published version', () => {
    const page = document.createElement('div');
    new BossSchedulesTab().render(page, context([WARDEN]));
    for (const text of ['The <Warden>', 'Gull Point', 'Fight court', 'Fri, Sat at 18:00 UTC for 60 min', '5 XP, 7 gold, 1 item']) expect(page.textContent).toContain(text);
    new BossSchedulesTab().render(page, context([WARDEN], true));
    expect(page.querySelectorAll('button')).toHaveLength(0);
  });

  it('shows a damaged one instead of failing', () => {
    const page = document.createElement('div');
    new BossSchedulesTab().render(page, context([{ id: 'bad', name: 'Bad' } as BossSchedule]));
    expect(page.textContent).toContain('needs a tileId');
  });

  it('says that the announcement also sends notifications', () => {
    open(WARDEN);
    expect(document.body.textContent).toContain('0 sends neither');
  });

  it('gives back from the form what it opened with', () => {
    for (const boss of [WARDEN, BARE]) {
      open(boss);
      expect(readBossForm(document, boss.id)).toEqual(boss);
      document.body.innerHTML = '';
    }
  });

  it('offers only encounters with a boss, and adds and removes rewards', () => {
    open(WARDEN);
    const offered = [...document.querySelectorAll<HTMLOptionElement>('#bsf-encounter option')].map(o => o.value).filter(Boolean);
    expect(offered).toEqual(['court']);
    document.querySelector<HTMLElement>('#bsf-add-reward')!.click();
    expect(document.querySelectorAll('.hn-loot-row')).toHaveLength(2);
    for (const button of document.querySelectorAll<HTMLElement>('.hn-remove')) button.click();
    expect(readBossForm(document, 'warden')).not.toHaveProperty('rewards');
  });

  it('knows when a change lets everyone be paid again', () => {
    const at = (time: string): BossSchedule => ({ ...WARDEN, schedule: { kind: 'weekly', days: [5], time, durationMinutes: 60 } });
    expect(opensAgain(at('18:00'), at('18:15'), NOW)).toBe(true);
    expect(opensAgain(at('18:00'), at('17:45'), NOW)).toBe(false);
    expect(opensAgain(at('18:00'), { ...at('18:00'), name: 'New' }, NOW)).toBe(false);
    expect(opensAgain(at('12:00'), at('18:15'), NOW)).toBe(false);
  });
});
