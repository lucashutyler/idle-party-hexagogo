import {
  ALL_CLASS_NAMES, DEFAULT_BOON_CHOICES, ELIXIR_BONUS_FIELDS, MAX_BOON_DESCRIPTION, MAX_BOON_NAME, MAX_GRID_SIDE, ROGUELIKE_LIMITS, boonBonusMax,
  describeBoon, describeRoomEffect, roguelikeProblems, rollFloors,
} from '@idle-party-rpg/shared';
import type {
  BoonBonuses, BoonTarget, ClassName, DungeonReward, EncounterDefinition, EncounterTableEntry, ItemDefinition, MonsterDefinition,
  RoguelikeBand, RoguelikeBoon, RoguelikeRules, RoguelikeTwist,
} from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue } from '../api';
import { encounterRowHtml, parseRewardRow, rewardRowHtml, wireRowRemovers } from './DungeonRows';
import { mountRoomEffects, type RoomEffectsEditor } from './RoomEffects';

const BONUS_LABELS: Record<(typeof ELIXIR_BONUS_FIELDS)[number], string> = {
  cooldownReduction: 'Faster skills (seconds)', damagePercent: 'Damage %', damageResistancePercent: 'Damage resistance %',
  damageReductionMin: 'Damage reduction from', damageReductionMax: 'Damage reduction to',
  magicReductionMin: 'Magic reduction from', magicReductionMax: 'Magic reduction to',
  bonusAttackMin: 'Bonus attack from', bonusAttackMax: 'Bonus attack to', flatHp: 'HP', percentHp: 'HP %',
  stunResistPercent: 'Stun resistance %', dotResistPercent: 'Poison and bleed resistance %',
  fireResistPercent: 'Fire resistance %', coldResistPercent: 'Cold resistance %', natureResistPercent: 'Nature resistance %', darkResistPercent: 'Dark resistance %',
};

export interface RoguelikeEditorOptions {
  rules: RoguelikeRules | undefined;
  encounters: EncounterDefinition[];
  items: ItemDefinition[];
  monsters: readonly MonsterDefinition[];
  readOnly: boolean;
}

export interface RoguelikeEditor {
  /** `problems` holds what the form can't turn into rules; check the rules themselves with `roguelikeProblems`. */
  read(): { rules: RoguelikeRules; problems: string[] };
}

const BLANK_BAND: RoguelikeBand = { fromFloor: 1, toFloor: 1, gridShape: { cols: 3, rows: 3 }, encounterTable: [] };

/** The bands, twists and boons of a roguelike dungeon. */
export function mountRoguelikeEditor(host: HTMLElement, { rules, encounters, items, monsters, readOnly }: RoguelikeEditorOptions): RoguelikeEditor {
  const { floorCount, choices } = ROGUELIKE_LIMITS;
  const button = (className: string, label: string): string => (readOnly ? '' : `<button type="button" class="admin-btn admin-btn-sm ${className}">${label}</button>`);
  const originals = new WeakMap<HTMLElement, object>();
  const twistEffects = new WeakMap<HTMLElement, RoomEffectsEditor>();

  host.innerHTML = `
    <div class="admin-form-hint">Every run draws its own floors from the bands below, and the party picks a boon after each floor. XP is paid at once; coins and items only when the last floor is cleared. Nothing gets harder by itself: a floor is as hard as its band's encounters.</div>
    <div class="admin-form-grid">
      <label>Floors<input type="number" class="rl-floor-count" value="${escapeValue(rules?.floorCount ?? 10)}" min="${floorCount.min}" max="${floorCount.max}"></label>
      <label>Boons to choose from<input type="number" class="rl-choices" value="${escapeValue(rules?.choices ?? DEFAULT_BOON_CHOICES)}" min="${choices.min}" max="${choices.max}"></label>
    </div>
    <fieldset class="admin-form-fieldset"><legend>Bands ${button('rl-add-band', '+ Band')}</legend><div class="rl-bands"></div></fieldset>
    <fieldset class="admin-form-fieldset"><legend>Boons ${button('rl-add-boon', '+ Boon')}</legend><div class="rl-boons"></div></fieldset>
    ${button('rl-sample', 'Roll a sample')}
    <div class="rl-sample-result admin-form-hint" role="status"></div>`;
  const bandsEl = host.querySelector<HTMLElement>('.rl-bands')!;
  const boonsEl = host.querySelector<HTMLElement>('.rl-boons')!;

  const append = (list: HTMLElement, html: string, original?: object): HTMLElement => {
    list.insertAdjacentHTML('beforeend', html);
    const row = list.lastElementChild as HTMLElement;
    if (original) originals.set(row, original);
    return row;
  };
  const addTwist = (band: HTMLElement, twist: RoguelikeTwist, original?: RoguelikeTwist): void => {
    const row = append(band.querySelector<HTMLElement>('.rl-twists')!, twistHtml(twist, button), original);
    twistEffects.set(row, mountRoomEffects(row.querySelector<HTMLElement>('.rl-twist-effects')!, { effects: twist.effects, monsters, readOnly, inDungeon: true }));
  };
  const addBand = (band: RoguelikeBand, original?: RoguelikeBand): void => {
    const row = append(bandsEl, bandHtml(band, encounters, items, button), original);
    for (const twist of band.twists ?? []) addTwist(row, twist, twist);
    wireRowRemovers(host);
  };
  const addBoon = (boon: RoguelikeBoon, original?: RoguelikeBoon): HTMLElement => {
    const row = append(boonsEl, boonHtml(boon, button), original);
    showTitle(row);
    return row;
  };

  for (const band of rules?.bands ?? []) addBand(band, band);
  for (const boon of rules?.boons ?? []) addBoon(boon, boon);

  const read = (): { rules: RoguelikeRules; problems: string[] } => {
    const problems: string[] = [];
    const bands = rowsIn(bandsEl, '.rl-band').map((el, index): RoguelikeBand => {
      const twists = rowsIn(el, '.rl-twist').map((row): RoguelikeTwist => {
        const result = twistEffects.get(row)!.read();
        problems.push(...result.problems.map(problem => `Band ${index + 1}, ${text(row, '.rl-twist-name') || 'unnamed twist'}: ${problem}`));
        return { ...originals.get(row), name: text(row, '.rl-twist-name'), weight: number(row, '.rl-twist-weight') ?? 0, effects: result.effects ?? [] };
      });
      const table = rowsIn(el, '.df-enc-row').map((row): EncounterTableEntry => ({ encounterId: text(row, '.df-enc-id'), weight: number(row, '.df-enc-weight') ?? 0 }));
      const rewards = rowsIn(el, '.df-reward-row').map(parseRewardRow).filter((reward): reward is DungeonReward => reward !== null);
      return {
        ...originals.get(el),
        fromFloor: number(el, '.rl-from') ?? 0,
        toFloor: number(el, '.rl-to') ?? 0,
        gridShape: { cols: number(el, '.rl-cols') ?? 3, rows: number(el, '.rl-rows') ?? 3 },
        encounterTable: table.filter(entry => entry.encounterId),
        isBoss: checked(el, '.rl-boss') || undefined,
        rewards: rewards.length > 0 ? rewards : undefined,
        xpFactor: number(el, '.rl-xp-factor'),
        coinFactor: number(el, '.rl-coin-factor'),
        twists: twists.length > 0 ? twists : undefined,
        twistChance: number(el, '.rl-twist-chance'),
      };
    });
    const boons = rowsIn(boonsEl, '.rl-boon').map((el): RoguelikeBoon => {
      return {
        ...originals.get(el),
        id: text(el, '.rl-boon-id'),
        name: text(el, '.rl-boon-name'),
        description: text(el, '.rl-boon-description') || undefined,
        icon: text(el, '.rl-boon-icon'),
        weight: number(el, '.rl-boon-weight') ?? 0,
        maxPicks: number(el, '.rl-boon-picks'),
        ...boonEffect(el),
      };
    });
    return { rules: { ...rules, floorCount: number(host, '.rl-floor-count') ?? 0, bands, boons, choices: number(host, '.rl-choices') }, problems };
  };

  const showSample = (): void => {
    const out = host.querySelector<HTMLElement>('.rl-sample-result')!;
    const { rules: current, problems } = read();
    const found = [...problems, ...roguelikeProblems({ floors: [], roguelike: current })];
    if (found.length > 0) {
      out.textContent = `Fix these first: ${found.join(' ')}`;
      return;
    }
    const nameOf = (id: string): string => encounters.find(encounter => encounter.id === id)?.name ?? id;
    const lines = rollFloors(current, Math.random).map(({ encounterId, isBoss, twist }, index) => {
      const change = twist ? `. ${twist.name}: ${twist.effects.map(effect => describeRoomEffect(effect)).join('; ')}` : '';
      return `<li>${escapeHtml(`Floor ${index + 1}${isBoss ? ' (boss)' : ''}: ${nameOf(encounterId)}${change}`)}</li>`;
    });
    out.innerHTML = `One run could be:<ul>${lines.join('')}</ul>`;
  };

  host.addEventListener('change', (e) => {
    const boon = (e.target as HTMLElement).closest<HTMLElement>('.rl-boon');
    if (boon) showTitle(boon);
  });
  host.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const band = target.closest<HTMLElement>('.rl-band');
    if (target.closest('.rl-add-band')) {
      const last = rowsIn(bandsEl, '.rl-band').pop();
      const next = (last ? number(last, '.rl-to') ?? 0 : 0) + 1;
      addBand({ ...BLANK_BAND, fromFloor: next, toFloor: Math.max(next, number(host, '.rl-floor-count') ?? next) });
    } else if (target.closest('.rl-add-boon')) {
      const added = addBoon({ id: '', name: '', icon: '\u{2728}', weight: 1, target: { kind: 'party' }, bonuses: {} });
      added.setAttribute('open', '');
      added.querySelector<HTMLInputElement>('.rl-boon-id')!.focus();
    } else if (target.closest('.rl-sample')) showSample();
    else if (target.closest('.rl-remove-boon')) target.closest('.rl-boon')?.remove();
    else if (target.closest('.rl-remove-twist')) target.closest('.rl-twist')?.remove();
    else if (!band) return;
    else if (target.closest('.rl-remove-band')) band.remove();
    else if (target.closest('.rl-add-twist')) addTwist(band, { name: '', weight: 1, effects: [{ target: { kind: 'party' } }] });
    else if (target.closest('.rl-add-enc')) {
      append(band.querySelector<HTMLElement>('.rl-encounters')!, encounterRowHtml('rl-enc', 0, { encounterId: encounters[0]?.id ?? '', weight: 1 }, encounters));
      wireRowRemovers(host);
    } else if (target.closest('.rl-add-reward')) {
      append(band.querySelector<HTMLElement>('.rl-rewards')!, rewardRowHtml('rl-reward', 0, { itemId: items[0]?.id ?? '', chance: 1 }, items));
      wireRowRemovers(host);
    }
  });
  return { read };
}

type Button = (className: string, label: string) => string;

function rowsIn(el: HTMLElement, selector: string): HTMLElement[] {
  return [...el.querySelectorAll<HTMLElement>(selector)];
}

function text(el: HTMLElement, selector: string): string {
  return el.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!.value.trim();
}

function number(el: HTMLElement, selector: string): number | undefined {
  const value = text(el, selector);
  return value !== '' && Number.isFinite(Number(value)) ? Number(value) : undefined;
}

function checked(el: HTMLElement, selector: string): boolean {
  return el.querySelector<HTMLInputElement>(selector)!.checked;
}

function boonEffect(el: HTMLElement): Pick<RoguelikeBoon, 'target' | 'bonuses'> {
  const className = text(el, '.rl-boon-target');
  const target: BoonTarget = className === '' ? { kind: 'party' } : { kind: 'class', className: className as ClassName };
  const bonuses: BoonBonuses = {};
  for (const input of el.querySelectorAll<HTMLInputElement>('.rl-bonus')) {
    const value = Number(input.value);
    if (value) bonuses[input.dataset.field as (typeof ELIXIR_BONUS_FIELDS)[number]] = value;
  }
  return { target, bonuses };
}

function showTitle(boon: HTMLElement): void {
  const effect = boonEffect(boon);
  const name = text(boon, '.rl-boon-name') || 'New boon';
  boon.querySelector<HTMLElement>('.rl-boon-title')!.textContent = Object.keys(effect.bonuses).length > 0 ? `${name}. ${describeBoon(effect)}` : name;
}

function bandHtml(band: RoguelikeBand, encounters: EncounterDefinition[], items: ItemDefinition[], button: Button): string {
  const { max } = ROGUELIKE_LIMITS.floorCount;
  return `
    <fieldset class="admin-form-fieldset rl-band">
      <legend>Band ${button('admin-btn-danger rl-remove-band', 'Remove')}</legend>
      <div class="admin-form-grid">
        <label>From floor<input type="number" class="rl-from" value="${escapeValue(band.fromFloor)}" min="1" max="${max}"></label>
        <label>To floor<input type="number" class="rl-to" value="${escapeValue(band.toFloor)}" min="1" max="${max}"></label>
        <label>Grid Cols<input type="number" class="rl-cols" value="${escapeValue(band.gridShape.cols)}" min="1" max="${MAX_GRID_SIDE}"></label>
        <label>Grid Rows<input type="number" class="rl-rows" value="${escapeValue(band.gridShape.rows)}" min="1" max="${MAX_GRID_SIDE}"></label>
        <label class="admin-checkbox"><input type="checkbox" class="rl-boss" ${band.isBoss ? 'checked' : ''}> Boss floors</label>
        <label title="0 to 1: what these floors' monsters pay in XP. Blank pays in full.">XP factor<input type="number" class="rl-xp-factor" value="${escapeValue(band.xpFactor)}" min="0" max="1" step="any"></label>
        <label title="0 to 1: what these floors' monsters pay in coin. Blank pays in full.">Coin factor<input type="number" class="rl-coin-factor" value="${escapeValue(band.coinFactor)}" min="0" max="1" step="any"></label>
      </div>
      <fieldset class="admin-form-fieldset"><legend>Encounter Table ${button('rl-add-enc', '+ Encounter')}</legend>
        <div class="rl-encounters">${(band.encounterTable ?? []).map((entry, i) => encounterRowHtml('rl-enc', i, entry, encounters)).join('')}</div></fieldset>
      <fieldset class="admin-form-fieldset"><legend>Floor Rewards ${button('rl-add-reward', '+ Reward')}</legend>
        <div class="rl-rewards">${(band.rewards ?? []).map((reward, i) => rewardRowHtml('rl-reward', i, reward, items)).join('')}</div></fieldset>
      <fieldset class="admin-form-fieldset"><legend>Twists ${button('rl-add-twist', '+ Twist')}</legend>
        <label>Chance per floor (0 to 1)<input type="number" class="rl-twist-chance" value="${escapeValue(band.twistChance)}" min="0" max="1" step="any"></label>
        <div class="rl-twists"></div></fieldset>
    </fieldset>`;
}

function twistHtml(twist: RoguelikeTwist, button: Button): string {
  return `
    <div class="admin-form-fieldset rl-twist">
      <div class="admin-form-grid">
        <label>Twist name (players see it)<input type="text" class="rl-twist-name" maxlength="${MAX_BOON_NAME}" value="${escapeValue(twist.name)}"></label>
        <label>Weight<input type="number" class="rl-twist-weight" value="${escapeValue(twist.weight)}" min="0" step="any"></label>
      </div>
      <div class="rl-twist-effects"></div>
      ${button('admin-btn-danger rl-remove-twist', 'Remove twist')}
    </div>`;
}

function boonHtml(boon: RoguelikeBoon, button: Button): string {
  const { maxPicks } = ROGUELIKE_LIMITS;
  const chosen = boon.target.kind === 'class' ? boon.target.className : '';
  const targets = [['', 'The whole party'], ...ALL_CLASS_NAMES.map(name => [name, `${name}s only`])];
  return `
    <details class="admin-form-fieldset rl-boon">
      <summary class="rl-boon-title"></summary>
      <div class="admin-form-grid">
        <label>Id<input type="text" class="rl-boon-id" maxlength="64" value="${escapeValue(boon.id)}" placeholder="sharp_edges"></label>
        <label>Name<input type="text" class="rl-boon-name" maxlength="${MAX_BOON_NAME}" value="${escapeValue(boon.name)}"></label>
        <label>Emoji<input type="text" class="rl-boon-icon" maxlength="16" value="${escapeValue(boon.icon)}"></label>
        <label>Weight<input type="number" class="rl-boon-weight" value="${escapeValue(boon.weight)}" min="0" step="any"></label>
        <label>Times per run<input type="number" class="rl-boon-picks" value="${escapeValue(boon.maxPicks)}" min="${maxPicks.min}" max="${maxPicks.max}" placeholder="1"></label>
        <label>For<select class="rl-boon-target">${targets.map(([value, label]) => `<option value="${value}"${value === chosen ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      </div>
      <label>Description<input type="text" class="rl-boon-description" maxlength="${MAX_BOON_DESCRIPTION}" value="${escapeValue(boon.description)}"></label>
      <div class="admin-form-grid">
        ${ELIXIR_BONUS_FIELDS.map(field => `<label>${BONUS_LABELS[field]}<input type="number" class="rl-bonus" data-field="${field}" value="${escapeValue(boon.bonuses[field])}" min="0" max="${boonBonusMax(field)}" step="1"></label>`).join('')}
      </div>
      ${button('admin-btn-danger rl-remove-boon', 'Remove boon')}
    </details>`;
}
