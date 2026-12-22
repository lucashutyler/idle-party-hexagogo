import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CombatLineKind, CombatLogEntry, CombatLogType } from '@idle-party-rpg/shared';
import { CombatLogBuffer } from '../src/combat/CombatLogBuffer';
import { CombatLogFormatter } from '../src/combat/CombatLogFormatter';
import { CombatLogView, FULL_LOG_MAX_LINES } from '../src/combat/CombatLogView';
import { LOG_FILTERS, lineFilter, savedLogFilters, showsLine, toggleLogFilter } from '../src/combat/combatLogFilter';
import type { LogFilterId } from '../src/combat/combatLogFilter';

const STORED = 'combatLogFilters';

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('log filter rules', () => {
  it.each<[CombatLogType, LogFilterId]>([
    ['loot', 'loot'], ['defeat', 'death'], ['move', 'rooms'], ['discover', 'rooms'], ['opened', 'rooms'], ['retreat', 'rooms'],
    ['notice', 'other'], ['victory', 'other'], ['levelup', 'other'], ['codex', 'other'],
  ])('puts a %s journal line under %s', (type, filter) => {
    expect(lineFilter({ type })).toBe(filter);
  });

  it('sorts live lines by their kind, not their type', () => {
    expect(lineFilter({ type: 'damage', kind: 'heal' })).toBe('heal');
    expect(lineFilter({ type: 'damage', kind: 'other' })).toBe('other');
  });

  it('shows everything when nothing is picked, and only the picked kinds otherwise', () => {
    expect(showsLine(new Set(), { type: 'loot' })).toBe(true);
    expect(showsLine(new Set(['heal']), { type: 'loot' })).toBe(false);
    expect(showsLine(new Set(['heal', 'loot']), { type: 'loot' })).toBe(true);
  });

  it('goes back to everything when the last filter is dropped or all are picked', () => {
    expect(toggleLogFilter(new Set(['loot']), 'loot').size).toBe(0);
    const allButOther = LOG_FILTERS.map(f => f.id).filter(id => id !== 'other');
    expect(toggleLogFilter(new Set(allButOther), 'other').size).toBe(0);
  });

  it.each(['not json', '{"loot":1}', 'null', '["gone"]'])('reads %s as no filter', (stored) => {
    localStorage.setItem(STORED, stored);
    expect(savedLogFilters().size).toBe(0);
  });

  it('keeps the filters it knows from a saved list', () => {
    localStorage.setItem(STORED, '["gone","loot"]');
    expect([...savedLogFilters()]).toEqual(['loot']);
  });
});

describe('live line kinds', () => {
  it('falls back to other when the server sends no kinds, too few or one it does not know', () => {
    const buffer = new CombatLogBuffer();
    buffer.pushLive(1, ['old server']);
    buffer.pushLive(1, ['a', 'b', 'c'], undefined, ['death', 'brand new' as CombatLineKind]);
    expect(buffer.entries.map(e => e.kind)).toEqual(['other', 'death', 'other', 'other']);
  });

  it('survive being held for playback and a resync', () => {
    const buffer = new CombatLogBuffer();
    buffer.setHoldLive(true);
    buffer.pushLive(1, ['hit'], 100, ['damage']);
    buffer.release(1, 100);
    expect(buffer.entries.map(e => e.kind)).toEqual(['damage']);
    buffer.replaceLive(1, ['hit', 'heal'], ['damage', 'heal']);
    expect(buffer.entries.map(e => e.kind)).toEqual(['damage', 'heal']);
  });
});

describe('the full log', () => {
  let wrapper: HTMLElement;
  let buffer: CombatLogBuffer;
  let view: CombatLogView;

  const mount = (): void => {
    wrapper = document.createElement('div');
    document.body.appendChild(wrapper);
    buffer = new CombatLogBuffer();
    view = new CombatLogView(wrapper, buffer, new CombatLogFormatter());
    view.setActive(true);
    view.setOpen(true);
  };
  const lines = () => [...wrapper.querySelectorAll('.combat-log .log-entry')].map(el => el.textContent);
  const ticker = () => [...wrapper.querySelectorAll('.combat-log-ticker .log-entry')].map(el => el.textContent);
  const chip = (id: LogFilterId | '') => wrapper.querySelector<HTMLButtonElement>(`[data-log-filter="${id}"]`)!;
  const pressed = () => [...wrapper.querySelectorAll<HTMLElement>('[data-log-filter][aria-pressed="true"]')].map(c => c.dataset.logFilter);
  const loot = (id: number): CombatLogEntry => ({ id, text: `loot ${id}`, type: 'loot' });
  const settle = () => vi.advanceTimersByTime(1000);
  const scrollUp = () => {
    const full = wrapper.querySelector<HTMLElement>('.combat-log')!;
    Object.defineProperty(full, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(full, 'clientHeight', { value: 100, configurable: true });
    full.scrollTop = 0;
    full.dispatchEvent(new Event('scroll'));
  };
  const resume = () => wrapper.querySelector<HTMLElement>('.log-resume-btn')!;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    mount();
  });
  afterEach(() => {
    view.setOpen(false);
    view.setActive(false);
    vi.useRealTimers();
  });

  it('starts on All and narrows to the picked kinds, leaving the ticker alone', () => {
    buffer.pushLive(1, ['hit', 'mend', 'dies'], undefined, ['damage', 'heal', 'death']);
    settle();
    expect(pressed()).toEqual(['']);
    chip('heal').click();
    expect(lines()).toEqual(['mend']);
    chip('death').click();
    expect(lines()).toEqual(['mend', 'dies']);
    expect(pressed()).toEqual(['heal', 'death']);
    expect(ticker()).toEqual(['hit', 'mend', 'dies']);
    chip('').click();
    expect(lines()).toEqual(['hit', 'mend', 'dies']);
    expect(pressed()).toEqual(['']);
  });

  it('appends only matching lines, without redrawing the ones already there', () => {
    buffer.ingestJournal([loot(1)]);
    chip('loot').click();
    const first = wrapper.querySelector('.combat-log .log-entry');
    buffer.pushLive(1, ['hit'], undefined, ['damage']);
    settle();
    buffer.ingestJournal([loot(1), loot(2)]);
    settle();
    expect(lines()).toEqual(['loot 1', 'loot 2']);
    expect(wrapper.querySelector('.combat-log .log-entry')).toBe(first);
  });

  it('fills an empty filtered log when the first match arrives', () => {
    chip('loot').click();
    buffer.pushLive(1, ['hit'], undefined, ['damage']);
    settle();
    expect(wrapper.querySelector('.combat-log')!.childNodes).toHaveLength(0);
    buffer.ingestJournal([loot(1)]);
    settle();
    expect(lines()).toEqual(['loot 1']);
  });

  it('holds still while paused and catches up with matching lines on Resume', () => {
    buffer.ingestJournal([loot(1)]);
    chip('loot').click();
    scrollUp();
    buffer.pushLive(1, ['hit'], undefined, ['damage']);
    buffer.ingestJournal([loot(1), loot(2)]);
    settle();
    expect(lines()).toEqual(['loot 1']);
    expect(resume().style.display).toBe('');
    resume().click();
    expect(lines()).toEqual(['loot 1', 'loot 2']);
    expect(resume().style.display).toBe('none');
  });

  it('goes live again when the filter changes while paused', () => {
    buffer.pushLive(1, ['hit', 'mend'], undefined, ['damage', 'heal']);
    settle();
    scrollUp();
    chip('heal').click();
    expect(resume().style.display).toBe('none');
    buffer.pushLive(1, ['mend again'], undefined, ['heal']);
    settle();
    expect(lines()).toEqual(['mend', 'mend again']);
  });

  it('draws a bounded number of lines but finds older matches in the buffer', () => {
    buffer.ingestJournal([loot(1)]);
    const texts = Array.from({ length: FULL_LOG_MAX_LINES }, (_, i) => `hit ${i}`);
    buffer.pushLive(1, texts, undefined, texts.map(() => 'damage'));
    settle();
    buffer.pushLive(1, ['last'], undefined, ['damage']);
    settle();
    expect(lines()).toHaveLength(FULL_LOG_MAX_LINES);
    expect(lines()[0]).toBe('hit 1');
    expect(lines().at(-1)).toBe('last');
    chip('loot').click();
    expect(lines()).toEqual(['loot 1']);
  });

  it('remembers the choice on this device', () => {
    chip('loot').click();
    view.setOpen(false);
    view.setActive(false);
    mount();
    expect(pressed()).toEqual(['loot']);
  });
});
