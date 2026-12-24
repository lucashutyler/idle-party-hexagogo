import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { HELP_TOPICS, helpHtml, helpTopics } from '../src/ui/HelpTopics';
import { dismissTop } from '../src/ui/ModalStack';
import { onScreenOpened } from '../src/ui/screenOpened';
import type { GameClient } from '../src/network/GameClient';

function render(html: string): HTMLElement {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}

describe('helpHtml', () => {
  it('gives each topic one section, with only the first open', () => {
    const sections = [...render(helpHtml()).querySelectorAll<HTMLDetailsElement>('details.help-topic')];
    expect(sections.map(s => s.dataset.topic)).toEqual(HELP_TOPICS.map(t => t.id));
    expect(sections.map(s => s.open)).toEqual(HELP_TOPICS.map((_, i) => i === 0));
    expect(new Set(sections.map(s => s.getAttribute('name')))).toEqual(new Set(['help-topic']));
    expect(sections[0].querySelector('summary')!.textContent).toBe(HELP_TOPICS[0].title);
    expect(sections[0].querySelectorAll('p')).toHaveLength(HELP_TOPICS[0].body.length);
  });

  it('escapes what it is given', () => {
    const el = render(helpHtml([{ id: 'a"b', title: '<b>Bold</b>', body: ['1 < 2'] }]));
    expect(el.querySelector('summary')!.textContent).toBe('<b>Bold</b>');
    expect(el.querySelector('p')!.textContent).toBe('1 < 2');
    expect(el.querySelector('details')!.dataset.topic).toBe('a"b');
  });

  it('keeps every topic short, titled and unique', () => {
    expect(new Set(HELP_TOPICS.map(t => t.id)).size).toBe(HELP_TOPICS.length);
    for (const topic of HELP_TOPICS) {
      expect(topic.title.length).toBeGreaterThan(0);
      expect(topic.body.length).toBeGreaterThan(0);
      expect(topic.body.length).toBeLessThanOrEqual(3);
    }
  });

  it('mentions set looks only where a set has one, since a world may have none', () => {
    expect(HELP_TOPICS.find(t => t.id === 'set-looks')!.body[0]).toMatch(/^Where an item set has a look/);
    expect(HELP_TOPICS.find(t => t.id === 'looks')!.body.join(' ')).not.toMatch(/item set/);
  });

  it('mentions seasons as something a world may lack', () => {
    expect(HELP_TOPICS.find(t => t.id === 'seasons')!.body[0]).toMatch(/^Where a world has seasons/);
  });

  it('says rooms, never tiles', () => {
    expect(HELP_TOPICS.flatMap(t => [t.title, ...t.body]).join(' ')).not.toMatch(/\btiles?\b/i);
  });
});

describe('Help in Settings', () => {
  const opened = vi.fn();
  let hasDice = false;
  let hasInn = false;

  function mount(): SettingsScreen {
    document.body.innerHTML = '<div id="screen-settings"></div>';
    const client = { lastState: { username: 'me', character: { level: 1 } }, subscribe: () => () => {} };
    return new SettingsScreen('screen-settings', client as unknown as GameClient, () => hasDice, () => hasInn);
  }

  beforeEach(() => {
    opened.mockClear();
    hasDice = false;
    hasInn = false;
    onScreenOpened(opened);
  });

  afterEach(() => onScreenOpened(null));

  it('opens from the first row in Game and counts as opening Help', () => {
    mount();
    const row = document.querySelector<HTMLElement>('.settings-group .settings-row')!;
    expect(row.id).toBe('btn-help');
    expect(row.querySelector('.ui-row-title')!.textContent).toBe('Help');
    row.click();
    const sheet = document.querySelector('.help-modal')!;
    expect(sheet.getAttribute('aria-label')).toBe('Help');
    expect(sheet.querySelectorAll('details.help-topic')).toHaveLength(HELP_TOPICS.length - 5);
    expect(opened).toHaveBeenCalledWith('help');
  });

  it('has the dice topic only in a world with a dice table', () => {
    mount().openHelp();
    expect(document.querySelector('[data-topic="dice"]')).toBeNull();
    expect(document.querySelector('.help-modal')!.textContent).not.toMatch(/dice/i);
    document.body.innerHTML = '';
    hasDice = true;
    mount().openHelp();
    expect(document.querySelector('[data-topic="dice"]')).not.toBeNull();
    expect(helpTopics(true, true, true, true, true)).toEqual(HELP_TOPICS);
    expect(helpTopics(true, true, false, true, true).some(({ id }) => id === 'homes')).toBe(false);
    expect(helpTopics(true, true, true, false, true).some(({ id }) => id === 'worlds')).toBe(false);
    expect(helpTopics(true, true, true, true, false).some(({ id }) => id === 'guild-halls')).toBe(false);
  });

  it('has the inn topic only once the player has found one', () => {
    mount().openHelp();
    expect(document.querySelector('.help-modal')!.textContent).not.toMatch(/\binns?\b/i);
    document.body.innerHTML = '';
    hasInn = true;
    mount().openHelp();
    expect(document.querySelector('[data-topic="inns"]')).not.toBeNull();
  });

  it('keeps one sheet however often it is opened, and counts each time', () => {
    const screen = mount();
    screen.openHelp();
    screen.openHelp();
    expect(document.querySelectorAll('.help-modal')).toHaveLength(1);
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it('closes on Back, on its close button and when the screen is left', () => {
    const screen = mount();
    screen.openHelp();
    expect(dismissTop()).toBe(true);
    expect(document.querySelector('.help-modal')).toBeNull();

    screen.openHelp();
    document.querySelector<HTMLElement>('.help-modal .player-options-close')!.click();
    expect(document.querySelector('.help-modal')).toBeNull();

    screen.openHelp();
    screen.onDeactivate();
    expect(document.querySelector('.help-modal')).toBeNull();
  });
});
