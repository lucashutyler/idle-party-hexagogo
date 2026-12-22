import { afterEach, expect, it } from 'vitest';
import { patchRows } from '../src/ui/playerRow';

const row = (name: string, level: number): string => `<div><button type="button" data-username="${name}">${name} ${level}</button></div>`;

afterEach(() => { document.body.innerHTML = ''; });

it('keeps focus on a player whose row is written again, also when it moves', () => {
  const list = document.createElement('div');
  document.body.appendChild(list);
  const focused = () => document.activeElement?.textContent;
  let shown = patchRows(list, [], [row('ann', 1), row('bob', 1)]);
  list.querySelector<HTMLElement>('[data-username="bob"]')!.focus();
  shown = patchRows(list, shown, [row('ann', 1), row('bob', 2)]);
  expect(focused()).toBe('bob 2');
  shown = patchRows(list, shown, [row('bob', 3), row('ann', 1)]);
  expect(focused()).toBe('bob 3');
  patchRows(list, shown, [row('ann', 1)]);
  expect(document.activeElement).toBe(document.body);
});
