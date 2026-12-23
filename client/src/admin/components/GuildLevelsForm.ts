import {
  GUILD_LEVEL_NUMBERS, GUILD_PERK_EFFECTS, GUILD_PERK_EFFECT_KINDS, HALL_STYLE_LABEL, MAX_GUILD_LEVEL_STEPS, MAX_GUILD_PERKS, MAX_GUILD_PERK_DESCRIPTION, MAX_GUILD_PERK_ICON, MAX_GUILD_PERK_NAME,
  MONSTER_TIERS, guildLevelsProblems, guildPointsAt,
} from '@idle-party-rpg/shared';
import type { GuildLevelRules, GuildLevelStep, GuildPerkDefinition, GuildPerkEffect, GuildPerkEffectKind } from '@idle-party-rpg/shared';
import { escapeHtml, escapeValue } from '../api';
import { renderArtworkSection, wireArtworkSection } from './ArtworkSection';

export interface GuildLevelsFormOptions {
  rules: GuildLevelRules | null;
  readOnly: boolean;
  /** Null turns guild levels off. Rejects with the reason it wasn't saved. */
  save: (rules: GuildLevelRules | null) => Promise<void>;
}

type NumberKey = keyof typeof GUILD_LEVEL_NUMBERS;

const NEW_RULES: GuildLevelRules = { killXp: {}, clearXp: NaN, memberDailyCap: NaN, levels: [{ xp: NaN }], perks: [] };

/** The guild levels section of the Game Rules tab: what members earn, the level curve and the perks. */
export function mountGuildLevelsForm(host: HTMLElement, { rules, readOnly, save }: GuildLevelsFormOptions): void {
  const disabled = readOnly ? ' disabled' : '';
  const saved = new Set(rules?.perks.map(perk => perk.id));
  const shown = rules ?? NEW_RULES;
  host.innerHTML = `
    <form id="gr-guild-levels" novalidate>
      <h3>Guild levels</h3>
      <p class="admin-form-hint">Members earn XP for their guild by winning fights and clearing dungeons. Levels give points, and the leader spends them on perks. Off, players see nothing of it, and what guilds earned before is kept.</p>
      <label class="admin-form-checkbox"><input type="checkbox" id="gl-on"${rules ? ' checked' : ''}${disabled}> Guild levels are on</label>
      <div id="gl-fields"${rules ? '' : ' hidden'}>
        <fieldset class="admin-form-fieldset"><legend>What members earn</legend>
          <div class="admin-form-grid">
            ${MONSTER_TIERS.map(tier => numberHtml('killXp', `${GUILD_LEVEL_NUMBERS.killXp.label} (${tier})`, shown.killXp[tier], `data-tier="${tier}" placeholder="0"`, disabled)).join('')}
            ${numberHtml('clearXp', GUILD_LEVEL_NUMBERS.clearXp.label, shown.clearXp, 'id="gl-clear"', disabled)}
            ${numberHtml('memberDailyCap', GUILD_LEVEL_NUMBERS.memberDailyCap.label, shown.memberDailyCap, 'id="gl-cap"', disabled)}
          </div>
          <span class="admin-form-hint">Each member in the fight or the party earns this for their own guild. A tier left empty gives nothing. Days are UTC.</span>
        </fieldset>
        <fieldset class="admin-form-fieldset"><legend>Levels</legend>
          <span class="admin-form-hint">Every guild starts at level 1. XP needed is the total, not the step from the level before. Empty points count as 1.</span>
          <div id="gl-levels"></div>
          ${readOnly ? '' : '<div class="admin-form-row"><button type="button" class="admin-btn admin-btn-sm" id="gl-add-level">+ Add level</button><button type="button" class="admin-btn admin-btn-sm" id="gl-remove-level">Remove last level</button></div>'}
        </fieldset>
        <fieldset class="admin-form-fieldset"><legend>Perks</legend>
          <span class="admin-form-hint">A perk that is deleted stops working for the guilds that bought it, and their points come back.</span>
          <div id="gl-perks"></div>
          ${readOnly ? '' : '<button type="button" class="admin-btn admin-btn-sm" id="gl-add-perk">+ Add perk</button>'}
          <div class="admin-form-hint" id="gl-points" role="status"></div>
        </fieldset>
      </div>
      <div id="gl-error" class="admin-map-sidebar-error" role="alert"></div>
      ${readOnly
        ? '<div class="admin-form-hint">Switch to a draft version to edit.</div>'
        : '<div class="admin-modal-actions"><button type="submit" class="admin-btn admin-btn-primary" id="gl-save">Save guild levels</button></div>'}
    </form>`;
  const form = host.querySelector('form')!;
  const on = form.querySelector<HTMLInputElement>('#gl-on')!;
  const levels = form.querySelector<HTMLElement>('#gl-levels')!;
  const perks = form.querySelector<HTMLElement>('#gl-perks')!;
  const error = form.querySelector<HTMLElement>('#gl-error')!;

  const showPoints = (): void => {
    const steps = readLevels(levels);
    const cost = readPerks(perks).reduce((sum, perk) => sum + (perk.cost || 0), 0);
    form.querySelector('#gl-points')!.textContent = `All perks together cost ${cost}. All levels together give ${guildPointsAt({ levels: steps }, steps.length + 1) || 0}.`;
  };
  const drawPerks = (list: readonly GuildPerkDefinition[], open: ReadonlySet<string>): void => {
    perks.innerHTML = list.map(perk => perkHtml(perk, list, open.has(perk.id), disabled)).join('');
    for (const el of perks.querySelectorAll<HTMLElement>('.gl-perk')) {
      const id = saved.has(el.dataset.perkId!) ? el.dataset.perkId! : '';
      const slot = el.querySelector<HTMLElement>('.gl-art-upload');
      if (!slot) continue;
      slot.innerHTML = renderArtworkSection({ kind: 'guild-hall', id });
      wireArtworkSection(slot, { kind: 'guild-hall', id });
    }
    showPoints();
  };
  const openPerks = (): Set<string> => new Set([...perks.querySelectorAll<HTMLElement>('.gl-perk[open]')].map(el => el.dataset.perkId!));

  levels.innerHTML = shown.levels.map((step, i) => levelHtml(step, i, disabled)).join('');
  drawPerks(shown.perks, new Set());

  on.addEventListener('change', () => { form.querySelector<HTMLElement>('#gl-fields')!.hidden = !on.checked; });
  form.addEventListener('input', (e) => {
    const target = e.target as HTMLInputElement;
    if (target.matches('.gl-name')) {
      const { perkId } = target.closest<HTMLElement>('.gl-perk')!.dataset;
      for (const el of perks.querySelectorAll<HTMLElement>('[data-name-of]')) if (el.dataset.nameOf === perkId) el.textContent = target.value || 'Unnamed perk';
    }
    showPoints();
  });
  perks.addEventListener('change', (e) => {
    const target = e.target as HTMLSelectElement;
    if (target.matches('.gl-effect')) showEffectFields(target.closest<HTMLElement>('.gl-perk')!, target.value === 'hall_style');
  });
  form.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('#gl-add-level')) {
      if (levels.children.length >= MAX_GUILD_LEVEL_STEPS) return;
      levels.insertAdjacentHTML('beforeend', levelHtml({ xp: NaN }, levels.children.length, disabled));
      levels.lastElementChild!.querySelector('input')!.focus();
    } else if (target.closest('#gl-remove-level')) {
      if (levels.children.length > 1) levels.lastElementChild!.remove();
    } else if (target.closest('#gl-add-perk')) {
      const list = readPerks(perks);
      if (list.length >= MAX_GUILD_PERKS) return;
      const id = crypto.randomUUID();
      drawPerks([...list, { id, name: '', description: '', level: NaN, cost: NaN, effect: { kind: 'bank_slots', amount: NaN } }], openPerks().add(id));
      perks.lastElementChild!.querySelector<HTMLElement>('.gl-name')!.focus();
    } else if (target.closest('.gl-remove-perk')) {
      const { perkId } = target.closest<HTMLElement>('.gl-perk')!.dataset;
      drawPerks(withoutPerk(readPerks(perks), perkId!), openPerks());
      form.querySelector<HTMLElement>('#gl-add-perk')!.focus();
    } else return;
    showPoints();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (readOnly) return;
    const next = on.checked ? readRules(form) : null;
    if (!next && rules && !confirm('Turn guild levels off? The levels and perks written here are removed from this version.')) return;
    const problems = next ? guildLevelsProblems(next) : [];
    error.textContent = next ? inWords(problems.join(' '), next) : '';
    if (problems.length > 0) return;
    save(next).catch((err: unknown) => { error.textContent = err instanceof Error ? inWords(err.message, next) : 'Network error'; });
  });
}

/** Shows one perk's fields, as a link from a list of problems does. */
export function openPerkFields(root: ParentNode, perkId: string): void {
  const perk = [...root.querySelectorAll<HTMLDetailsElement>('.gl-perk')].find(el => el.dataset.perkId === perkId);
  if (!perk) return;
  perk.open = true;
  perk.scrollIntoView({ block: 'center' });
}

function showEffectFields(perk: HTMLElement, isHallLook: boolean): void {
  perk.querySelector<HTMLElement>('.gl-amount-field')!.hidden = isHallLook;
  perk.querySelector<HTMLElement>('.gl-art')!.hidden = !isHallLook;
}

function effectLabel(kind: GuildPerkEffectKind): string {
  return kind === 'hall_style' ? HALL_STYLE_LABEL : `${GUILD_PERK_EFFECTS[kind].label} (up to +${GUILD_PERK_EFFECTS[kind].max})`;
}

function withoutPerk(perks: readonly GuildPerkDefinition[], id: string): GuildPerkDefinition[] {
  return perks.filter(perk => perk.id !== id).map(({ requires, ...perk }) => {
    const left = requires?.filter(other => other !== id) ?? [];
    return left.length > 0 ? { ...perk, requires: left } : perk;
  });
}

function numberValue(value: number | undefined): string {
  return value === undefined || Number.isNaN(value) ? '' : escapeValue(value);
}

function numberHtml(key: NumberKey, label: string, value: number | undefined, attributes: string, disabled: string, max: number = GUILD_LEVEL_NUMBERS[key].max): string {
  return `<label>${escapeHtml(label)}<input type="number" min="${GUILD_LEVEL_NUMBERS[key].min}" max="${max}" step="1" ${attributes} value="${numberValue(value)}"${disabled}></label>`;
}

function levelHtml({ xp, points }: GuildLevelStep, index: number, disabled: string): string {
  const level = index + 2;
  const number = (key: 'levelXp' | 'levelPoints', kind: string, value: number | undefined, rest = ''): string =>
    numberHtml(key, GUILD_LEVEL_NUMBERS[key].label, value, `class="${kind}" aria-label="Level ${level}: ${GUILD_LEVEL_NUMBERS[key].label}"${rest}`, disabled);
  return `<div class="admin-form-row gl-level"><strong>Level ${level}</strong>${number('levelXp', 'gl-xp', xp)}${number('levelPoints', 'gl-level-points', points, ' placeholder="1"')}</div>`;
}

function perkHtml(perk: GuildPerkDefinition, all: readonly GuildPerkDefinition[], open: boolean, disabled: string): string {
  const id = escapeHtml(perk.id);
  const name = (p: GuildPerkDefinition): string => `<span data-name-of="${escapeHtml(p.id)}">${escapeHtml(p.name || 'Unnamed perk')}</span>`;
  const isHallLook = perk.effect.kind === 'hall_style';
  const others = all.filter(other => other.id !== perk.id);
  return `
    <details class="gl-perk" data-perk-id="${id}"${open ? ' open' : ''}>
      <summary>${name(perk)}</summary>
      <div class="admin-form-grid">
        <label>Name<input type="text" class="gl-name" maxlength="${MAX_GUILD_PERK_NAME}" value="${escapeValue(perk.name)}"${disabled}></label>
        <label>Icon (one emoji, optional)<input type="text" class="gl-icon" maxlength="${MAX_GUILD_PERK_ICON}" value="${escapeValue(perk.icon)}"${disabled}></label>
        <label>Guild level needed<input type="number" class="gl-perk-level" min="1" step="1" value="${numberValue(perk.level)}"${disabled}></label>
        ${numberHtml('perkCost', 'Cost in points', perk.cost, 'class="gl-cost"', disabled)}
        <label>What it does<select class="gl-effect"${disabled}>${GUILD_PERK_EFFECT_KINDS.map(kind => `<option value="${kind}"${kind === perk.effect.kind ? ' selected' : ''}>${escapeHtml(effectLabel(kind))}</option>`).join('')}</select></label>
        <label class="gl-amount-field"${isHallLook ? ' hidden' : ''}>How many more<input type="number" class="gl-amount" min="1" step="1" value="${numberValue(perk.effect.kind === 'hall_style' ? undefined : perk.effect.amount)}"${disabled}></label>
      </div>
      <fieldset class="admin-form-fieldset gl-art"${isHallLook ? '' : ' hidden'}><legend>Picture of the hall</legend>
        <span class="admin-form-hint">Shown behind the guild hall in place of the room's own backdrop, for guilds whose leader picks this look. Uploads are live at once.</span>
        ${disabled ? '' : '<div class="gl-art-upload"></div>'}
      </fieldset>
      <label class="admin-form-fullrow">Description<textarea class="gl-description" rows="2" maxlength="${MAX_GUILD_PERK_DESCRIPTION}"${disabled}>${escapeHtml(perk.description)}</textarea></label>
      ${others.length === 0 ? '' : `<fieldset class="admin-form-fieldset"><legend>Needs these perks first</legend>${others.map(other => `
        <label class="admin-form-checkbox gl-need"><input type="checkbox" class="gl-requires" value="${escapeHtml(other.id)}"${perk.requires?.includes(other.id) ? ' checked' : ''}${disabled}> ${name(other)}</label>`).join('')}</fieldset>`}
      ${disabled ? '' : '<button type="button" class="admin-btn admin-btn-sm admin-btn-danger gl-remove-perk">Delete perk</button>'}
    </details>`;
}

function text(root: ParentNode, selector: string): string {
  return root.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(selector)!.value.trim();
}

/** NaN when empty, which the checks refuse. */
function number(root: ParentNode, selector: string): number {
  const typed = text(root, selector);
  return typed === '' ? NaN : Number(typed);
}

function readLevels(root: ParentNode): GuildLevelStep[] {
  return [...root.querySelectorAll('.gl-level')].map((row) => {
    const points = number(row, '.gl-level-points');
    return { xp: number(row, '.gl-xp'), ...(Number.isNaN(points) ? {} : { points }) };
  });
}

function readEffect(root: ParentNode): GuildPerkEffect {
  const kind = text(root, '.gl-effect') as GuildPerkEffectKind;
  return kind === 'hall_style' ? { kind } : { kind, amount: number(root, '.gl-amount') };
}

function readPerks(root: ParentNode): GuildPerkDefinition[] {
  return [...root.querySelectorAll<HTMLElement>('.gl-perk')].map((el) => {
    const icon = text(el, '.gl-icon');
    const requires = [...el.querySelectorAll<HTMLInputElement>('.gl-requires:checked')].map(box => box.value);
    return {
      id: el.dataset.perkId!,
      name: text(el, '.gl-name'),
      description: text(el, '.gl-description'),
      ...(icon ? { icon } : {}),
      level: number(el, '.gl-perk-level'),
      cost: number(el, '.gl-cost'),
      ...(requires.length > 0 ? { requires } : {}),
      effect: readEffect(el),
    };
  });
}

function readRules(form: HTMLElement): GuildLevelRules {
  const killXp = Object.fromEntries(MONSTER_TIERS.flatMap((tier) => {
    const xp = number(form, `[data-tier="${tier}"]`);
    return Number.isNaN(xp) ? [] : [[tier, xp]];
  }));
  return { killXp, clearXp: number(form, '#gl-clear'), memberDailyCap: number(form, '#gl-cap'), levels: readLevels(form), perks: readPerks(form) };
}

/** The checks speak of field names and ids; the form shows labels and names. */
function inWords(problems: string, rules: GuildLevelRules | null): string {
  const names = new Map((rules?.perks ?? []).map(perk => [perk.id, perk.name || 'Unnamed perk']));
  return problems
    .replace(/levels\[\d+\] \(level (\d+)\) (xp|points)\b/g, (_, level: string, part: string) => `Level ${level}: "${GUILD_LEVEL_NUMBERS[part === 'xp' ? 'levelXp' : 'levelPoints'].label}"`)
    .replace(/killXp\.(\w+)/g, (_, tier: string) => `"${GUILD_LEVEL_NUMBERS.killXp.label} (${tier})"`)
    .replace(/\b(clearXp|memberDailyCap)\b/g, (_, key: 'clearXp' | 'memberDailyCap') => `"${GUILD_LEVEL_NUMBERS[key].label}"`)
    .replace(/'([\w-]+)'/g, (whole, id: string) => (names.has(id) ? `"${names.get(id)}"` : whole))
    .replace(/(require each other: )([\w-]+(?:, [\w-]+)*)/g, (_, lead: string, ids: string) => lead + ids.split(', ').map(id => `"${names.get(id) ?? id}"`).join(', '));
}
