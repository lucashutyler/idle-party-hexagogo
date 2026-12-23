import {
  ALL_CLASS_NAMES, MAX_CLASS_PENALTY_PERCENT, MAX_ROOM_EFFECTS, MAX_ROOM_EFFECT_NAME, MAX_ROOM_EFFECT_PERCENT, MAX_ROOM_EFFECT_TOTAL_PERCENT,
  MAX_ROOM_FAVOR_PERCENT, ROOM_EFFECT_STATS, cleanRoomEffects, roomEffectProblems,
} from '@idle-party-rpg/shared';
import type { ClassName, MonsterDefinition, RoomEffect, RoomEffectStat, RoomEffectTarget } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';

const STAT_LABELS: Record<RoomEffectStat, string> = {
  damagePercent: 'Damage %', damageTakenPercent: 'Damage taken %', hpPercent: 'HP %', speedPercent: 'Speed %',
};

export interface RoomEffectsResult {
  /** Undefined when there are none. */
  effects: RoomEffect[] | undefined;
  problems: string[];
}

export interface RoomEffectsOptions {
  effects: readonly RoomEffect[] | undefined;
  monsters: readonly Pick<MonsterDefinition, 'id' | 'name'>[];
  readOnly: boolean;
  /** Effects a dungeon run draws: they last for a floor, so they have no hours. */
  inDungeon?: boolean;
  onChange?: (result: RoomEffectsResult) => void;
}

export interface RoomEffectsEditor {
  read(): RoomEffectsResult;
}

/** The list of fight effects on a tile type or a room, shared by both forms. */
export function mountRoomEffects(host: HTMLElement, { effects, monsters, readOnly, inDungeon = false, onChange }: RoomEffectsOptions): RoomEffectsEditor {
  const sorted = [...monsters].sort((a, b) => a.name.localeCompare(b.name));
  const box = document.createElement('div');
  host.replaceChildren(box);
  box.innerHTML = `
    <div class="room-effect-rows">${(effects ?? []).map(effect => rowHtml(effect, sorted, readOnly)).join('')}</div>
    ${readOnly ? '' : '<button type="button" class="admin-btn admin-btn-sm room-effect-add">+ Add effect</button>'}
    <div class="admin-form-hint room-effect-problems" role="status"></div>
    <div class="admin-form-hint">Up to ${MAX_ROOM_EFFECT_PERCENT}% per change and ${MAX_ROOM_EFFECT_TOTAL_PERCENT}% per fighter. In total at most ${MAX_ROOM_FAVOR_PERCENT}% in the party's favor and ${MAX_CLASS_PENALTY_PERCENT}% against one class.${inDungeon ? '' : ' Not used in dungeons.'}</div>`;
  const rows = box.querySelector<HTMLElement>('.room-effect-rows')!;
  const problemsEl = box.querySelector<HTMLElement>('.room-effect-problems')!;

  const read = (): RoomEffectsResult => {
    const drafts = [...rows.querySelectorAll<HTMLElement>('.room-effect-row')].map(readRow);
    if (drafts.length === 0) return { effects: undefined, problems: [] };
    const problems = roomEffectProblems(drafts);
    return { effects: problems.length > 0 ? undefined : cleanRoomEffects(drafts), problems };
  };
  const changed = (): void => {
    const result = read();
    problemsEl.textContent = result.problems.join(' ');
    onChange?.(result);
  };
  const showParts = (row: HTMLElement): void => {
    const kind = row.querySelector<HTMLSelectElement>('.re-target')!.value;
    row.querySelector<HTMLElement>('.re-class-part')!.hidden = kind !== 'class';
    row.querySelector<HTMLElement>('.re-monsters-part')!.hidden = kind !== 'monster_ids';
    row.querySelector<HTMLElement>('.re-hours')!.hidden = inDungeon;
    row.querySelector<HTMLElement>('.re-window-part')!.hidden = inDungeon || !row.querySelector<HTMLInputElement>('.re-timed')!.checked;
  };

  rows.querySelectorAll<HTMLElement>('.room-effect-row').forEach(showParts);
  rows.addEventListener('change', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.room-effect-row');
    if (row) showParts(row);
    changed();
  });
  box.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('.room-effect-add')) {
      if (rows.children.length >= MAX_ROOM_EFFECTS) return;
      rows.insertAdjacentHTML('beforeend', rowHtml({ target: { kind: 'party' } }, sorted, readOnly));
      showParts(rows.lastElementChild as HTMLElement);
    } else if (target.closest('.re-remove')) {
      target.closest('.room-effect-row')?.remove();
    } else return;
    changed();
  });
  return { read };
}

function rowHtml(effect: RoomEffect, monsters: readonly Pick<MonsterDefinition, 'id' | 'name'>[], readOnly: boolean): string {
  const { target, window } = effect;
  const disabled = readOnly ? ' disabled' : '';
  const option = (value: string, label: string, selected: boolean): string =>
    `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  const targets: [RoomEffectTarget['kind'], string][] = [
    ['party', 'The party'], ['class', 'One class'], ['monsters', 'All monsters'], ['monster_ids', 'Chosen monsters'],
  ];
  const chosen = new Set(target.kind === 'monster_ids' ? target.monsterIds : []);
  const hours = (selected: number | undefined): string =>
    Array.from({ length: 24 }, (_, hour) => option(String(hour), `${String(hour).padStart(2, '0')}:00`, hour === (selected ?? 0))).join('');
  return `
    <div class="room-effect-row admin-form-fieldset">
      <div class="admin-form-grid">
        <label>Name (players see it)<input type="text" class="re-name" maxlength="${MAX_ROOM_EFFECT_NAME}" value="${escapeHtml(effect.name ?? '')}" placeholder="Swamp mist"${disabled}></label>
        <label>Affects<select class="re-target"${disabled}>${targets.map(([kind, label]) => option(kind, label, kind === target.kind)).join('')}</select></label>
        <label class="re-class-part">Class<select class="re-class"${disabled}>${ALL_CLASS_NAMES.map(name => option(name, name, target.kind === 'class' && target.className === name)).join('')}</select></label>
        ${ROOM_EFFECT_STATS.map(stat => `<label>${STAT_LABELS[stat]}<input type="number" class="re-stat" data-stat="${stat}" min="${-MAX_ROOM_EFFECT_PERCENT}" max="${MAX_ROOM_EFFECT_PERCENT}" step="1" value="${effect[stat] ?? ''}"${disabled}></label>`).join('')}
      </div>
      <div class="re-monsters-part">
        <label>Monsters<select multiple size="5" class="re-monsters"${disabled}>${monsters.map(m => option(m.id, m.name, chosen.has(m.id))).join('')}</select></label>
        <label>Players read them as<input type="text" class="re-group" maxlength="${MAX_ROOM_EFFECT_NAME}" value="${escapeHtml(target.kind === 'monster_ids' ? target.groupName ?? '' : '')}" placeholder="Undead"${disabled}></label>
      </div>
      <label class="admin-form-checkbox re-hours"><input type="checkbox" class="re-timed"${window ? ' checked' : ''}${disabled}> Only at some hours</label>
      <div class="admin-form-grid re-window-part">
        <label>From (UTC)<select class="re-from"${disabled}>${hours(window?.fromHour)}</select></label>
        <label>Until (UTC)<select class="re-to"${disabled}>${hours(window?.toHour)}</select></label>
      </div>
      ${readOnly ? '' : '<button type="button" class="admin-btn admin-btn-sm admin-btn-danger re-remove">Remove effect</button>'}
    </div>`;
}

function readRow(row: HTMLElement): RoomEffect {
  const value = (selector: string): string => row.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!.value.trim();
  const effect: RoomEffect = { target: readTarget(row, value) };
  if (value('.re-name')) effect.name = value('.re-name');
  if (row.querySelector<HTMLInputElement>('.re-timed')!.checked) effect.window = { fromHour: Number(value('.re-from')), toHour: Number(value('.re-to')) };
  for (const input of row.querySelectorAll<HTMLInputElement>('.re-stat')) {
    const percent = Number(input.value);
    if (percent) effect[input.dataset.stat as RoomEffectStat] = percent;
  }
  return effect;
}

function readTarget(row: HTMLElement, value: (selector: string) => string): RoomEffectTarget {
  const kind = value('.re-target') as RoomEffectTarget['kind'];
  if (kind === 'class') return { kind, className: value('.re-class') as ClassName };
  if (kind !== 'monster_ids') return { kind };
  const monsterIds = [...row.querySelectorAll<HTMLOptionElement>('.re-monsters option')].filter(o => o.selected).map(o => o.value);
  return { kind, monsterIds, ...(value('.re-group') ? { groupName: value('.re-group') } : {}) };
}
