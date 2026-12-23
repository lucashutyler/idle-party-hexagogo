import { escapeHtml } from '../api';
import type { LinkTarget } from '../cutscenes/sceneLinks';

export type Choice = readonly [value: string, label: string];

export const option = ([value, label]: Choice, selected: string): string =>
  `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;

/** Lists the chosen id even when nothing by that id is left, so opening the form never changes it. */
export function targetOptions(targets: readonly LinkTarget[], selected: string): string {
  const groups = new Map<string, LinkTarget[]>();
  for (const target of targets) groups.set(target.group ?? '', [...(groups.get(target.group ?? '') ?? []), target]);
  const known = targets.some(target => target.id === selected);
  return [
    option(['', 'Choose…'], selected),
    known || !selected ? '' : option([selected, `Not found: ${selected}`], selected),
    ...[...groups].map(([group, entries]) => {
      const options = entries.map(({ id, label }) => option([id, label], selected)).join('');
      return group ? `<optgroup label="${escapeHtml(group)}">${options}</optgroup>` : options;
    }),
  ].join('');
}

export function numberOf(input: HTMLInputElement): number | undefined {
  return input.value.trim() === '' ? undefined : Number(input.value);
}
