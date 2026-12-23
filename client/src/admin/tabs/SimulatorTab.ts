import {
  ALL_CLASS_NAMES, CLASS_GLYPHS, DEFAULT_SIM_RUNS, DISPLAY_EQUIP_SLOTS, MAX_PARTY_SIZE, MAX_SIM_RUNS, PARTY_GRID, SIM_FIELDS, SIM_FIELD_LABELS,
  baseItemId, buildClientCombatSnapshot, combatRealElapsedMs, createSimBatch, defaultHorizonMs, encounterMonsterIds, getSlotSchedule, openSimFight, prepareSim,
  simChangeValue, stepSimFight, describeBoon,
} from '@idle-party-rpg/shared';
import type {
  ClassName, ClientCombatUnit, GridShape, HiredHenchman, PartyCombatState, PartyGridPosition, PlayerCombatSource, PlayerInspection, RoguelikeBoon, RoguelikeRules, SimBatch, SimChange,
  SimContent, SimFight, SimPlace, SimSetup, SimTargetKind,
} from '@idle-party-rpg/shared';
import { formatClock } from '../../combat/CombatFormat';
import type { AdminContext } from '../AdminContext';
import { escapeHtml, escapeValue, fetchAdmin } from '../api';
import {
  MAX_SIM_LEVEL, allowedSkills, changeClass, characterFromInspection, encountersAt, fightChoices, firstSkills, freeName, freeSeat, gearChoices, itemOf, missingFrom, newCharacter,
  placeFor, roguelikeOf, seatName, simContentOf, skillChoices, wearItem, withBoons,
} from '../simulator/simParty';
import type { FightChoice, FightKind } from '../simulator/simParty';
import { simReportHtml } from '../simulator/simReport';
import type { Tab } from './Tab';

const FIGHT_KINDS: Record<FightKind, string> = { encounter: 'An encounter', zone: 'A zone', room: 'A room with its own encounters or effects', floor: 'A dungeon floor' };
const TARGET_LABELS: Record<SimTargetKind, string> = { monster: 'Monster', item: 'Item', henchman: 'Henchman', character: 'Party member' };
const SPEEDS = [1, 4, 16];
const FRAME_MS = 100;
const SLICE_MS = 12;
const SLICE_STEPS = 100;
const MAX_FRAME_STEPS = 5000;
const LOG_LINES = 500;

type SimHire = Pick<HiredHenchman, 'henchmanId' | 'gridPosition'>;
type Section = 'party' | 'fight' | 'changes' | 'watch' | 'batch';

interface WatchedFight {
  state: PartyCombatState;
  rng: () => number;
  horizonMs: number;
  title: string;
}

interface BatchRun {
  before: SimBatch;
  after?: SimBatch;
  title: string;
  leftOut: string[];
}

/** Test fights in the browser, on the game's own engine. Nothing here is saved or sent to the server. See docs/architecture/admin-dashboard.md. */
export class SimulatorTab implements Tab {
  private root: HTMLElement | null = null;
  private ctx: AdminContext | null = null;
  private characters: PlayerCombatSource[] = [];
  private hires: SimHire[] = [];
  private openMember: string | null = null;
  private partyNote = '';
  private fightKind: FightKind = 'encounter';
  private fightId = '';
  private readonly boonCounts = new Map<string, number>();
  private changes: SimChange[] = [];
  private seed = 1;
  private runNumber = 1;
  private watchChanges = false;
  private watched: WatchedFight | null = null;
  private watchNote = '';
  private logLines: string[] = [];
  private speed = SPEEDS[0];
  private playTimer: ReturnType<typeof setInterval> | null = null;
  private runs = DEFAULT_SIM_RUNS;
  private batch: BatchRun | null = null;
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  private batchNote = '';
  private readonly onClick = (e: Event): void => this.handleClick(e);
  private readonly onChange = (e: Event): void => this.handleChange(e);

  render(container: HTMLElement, ctx: AdminContext): void {
    this.ctx = ctx;
    if (!ctx.getDisplayContent()) {
      container.innerHTML = '<div class="admin-page">No content loaded.</div>';
      return;
    }
    if (this.characters.length === 0) this.characters = [this.freshCharacter('Knight')];
    container.innerHTML = `
      <div class="admin-page sim-page">
        <div class="admin-page-header"><h2>Simulator</h2></div>
        <p class="admin-muted">Fights here use the game's own rules and the version picked above, and run on this computer. They pay nothing, change nothing and are not saved.</p>
        ${(['party', 'fight', 'changes', 'watch', 'batch'] as const).map(section => `<section class="sim-section" data-section="${section}"></section>`).join('')}
      </div>`;
    this.root = container.querySelector<HTMLElement>('.sim-page')!;
    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('change', this.onChange);
    this.paint('party', 'fight', 'changes', 'watch', 'batch');
  }

  cleanup(): void {
    this.pause();
    this.stopBatch();
    this.root = null;
  }

  private get content(): SimContent {
    return simContentOf(this.ctx!.getDisplayContent()!);
  }

  private get place(): SimPlace | undefined {
    return placeFor(this.fightKind, this.fightId, this.ctx!.getDisplayContent()!);
  }

  private get roguelike(): RoguelikeRules | undefined {
    return roguelikeOf(this.fightKind, this.fightId, this.ctx!.getDisplayContent()!);
  }

  /** The boons ticked for this dungeon, one entry for each time taken. */
  private get boonIds(): string[] {
    return (this.roguelike?.boons ?? []).flatMap(({ id, maxPicks = 1 }) => Array<string>(Math.min(maxPicks, this.boonCounts.get(id) ?? 0)).fill(id));
  }

  private versionName(): string {
    const { versions, selectedVersionId } = this.ctx!;
    return versions.find(v => v.id === selectedVersionId)?.name ?? 'live content';
  }

  // ---- Painting ----

  private paint(...sections: Section[]): void {
    const { root } = this;
    if (!root) return;
    const focus = root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.focus : undefined;
    for (const section of sections) root.querySelector(`[data-section="${section}"]`)!.innerHTML = this.sectionHtml(section);
    if (sections.includes('watch')) this.paintWatched();
    if (focus) [...root.querySelectorAll<HTMLElement>('[data-focus]')].find(el => el.dataset.focus === focus)?.focus();
  }

  private sectionHtml(section: Section): string {
    switch (section) {
      case 'party': return this.partyHtml();
      case 'fight': return this.fightHtml();
      case 'changes': return this.changesHtml();
      case 'watch': return this.watchHtml();
      case 'batch': return this.batchHtml();
    }
  }

  private partyHtml(): string {
    const content = this.content;
    const full = this.characters.length + this.hires.length >= MAX_PARTY_SIZE;
    const free = Object.values(content.henchmen).filter(h => !this.hires.some(hire => hire.henchmanId === h.id)).sort((a, b) => a.name.localeCompare(b.name));
    return `
      <h3>Party</h3>
      ${this.characters.map((character, index) => this.characterHtml(character, index, content)).join('')}
      ${this.hires.map((hire, index) => `
        <div class="sim-member">
          <div class="sim-member-row">
            <span class="sim-member-name">${escapeHtml(content.henchmen[hire.henchmanId]?.name ?? hire.henchmanId)}</span>
            <span class="admin-muted">Henchman, level ${escapeValue(content.henchmen[hire.henchmanId]?.level ?? '?')}</span>
            ${this.seatHtml(hire.gridPosition, `hire:${index}`)}
            <button class="admin-btn admin-btn-sm admin-btn-secondary" data-act="dismiss" data-index="${index}">Remove</button>
          </div>
        </div>`).join('')}
      <div class="sim-row">
        <button class="admin-btn admin-btn-sm" data-act="add-character" data-focus="add-character" ${full ? 'disabled' : ''}>Add a character</button>
        ${free.length === 0 ? '' : `
          <select data-field="hire-pick" aria-label="Henchman to add">${free.map(h => `<option value="${escapeValue(h.id)}">${escapeHtml(h.name)} (level ${escapeValue(h.level)})</option>`).join('')}</select>
          <button class="admin-btn admin-btn-sm" data-act="add-hire" ${full ? 'disabled' : ''}>Add a henchman</button>`}
      </div>
      <div class="sim-row">
        <input type="search" list="sim-players" data-field="player-name" placeholder="Player name" aria-label="Player to copy">
        <datalist id="sim-players">${this.ctx!.accounts.flatMap(a => (a.username && a.className ? [`<option value="${escapeValue(a.username)}">`] : [])).join('')}</datalist>
        <button class="admin-btn admin-btn-sm" data-act="copy-player">Copy a player</button>
        <span class="admin-muted">Their gear, skills, potions, elixir and mastery as they are now. The player is not touched.</span>
      </div>
      <p role="status">${escapeHtml(this.partyNote)}</p>`;
  }

  private seatHtml(position: number, key: string): string {
    return `<label>Place<select data-field="seat" data-key="${key}" data-focus="seat:${key}">${Array.from({ length: 9 }, (_, pos) => `<option value="${pos}" ${pos === position ? 'selected' : ''}>${seatName(pos)}</option>`).join('')}</select></label>`;
  }

  private characterHtml(character: PlayerCombatSource, index: number, content: SimContent): string {
    const { username, className, level, gridPosition } = character;
    const open = this.openMember === username;
    const missing = missingFrom(character, content);
    return `
      <div class="sim-member" data-member="${index}">
        <div class="sim-member-row">
          <span class="sim-member-name">${escapeHtml(username)}</span>
          <label>Class<select data-field="class" data-focus="class:${index}">${ALL_CLASS_NAMES.map(name => `<option ${name === className ? 'selected' : ''}>${name}</option>`).join('')}</select></label>
          <label>Level<input type="number" min="1" max="${MAX_SIM_LEVEL}" value="${level}" data-field="level" data-focus="level:${index}"></label>
          ${this.seatHtml(gridPosition, `character:${index}`)}
          <button class="admin-btn admin-btn-sm admin-btn-secondary" data-act="toggle-gear" data-focus="gear:${index}" aria-expanded="${open}">Gear and skills</button>
          <button class="admin-btn admin-btn-sm admin-btn-secondary" data-act="remove-character">Remove</button>
        </div>
        ${missing.length > 0 ? `<p class="admin-error">Not in this version, so it counts for nothing: ${escapeHtml(missing.join(', '))}</p>` : ''}
        ${open ? this.gearHtml(character, index, content) : ''}
      </div>`;
  }

  private gearHtml(character: PlayerCombatSource, index: number, content: SimContent): string {
    const { className, equipment, equippedSkills, elixirItemId } = character;
    const option = (id: string, label: string, selected: boolean): string => `<option value="${escapeValue(id)}" ${selected ? 'selected' : ''}>${escapeHtml(label)}</option>`;
    const pick = (field: string, key: string, label: string, chosen: string | null | undefined, choices: { id: string; name: string }[]): string => {
      const missing = chosen && !choices.some(c => c.id === chosen) ? [option(chosen, itemOf(chosen, content)?.name ?? content.skills.skills[chosen]?.name ?? chosen, true)] : [];
      return `<label>${escapeHtml(label)}<select data-field="${field}" data-key="${key}" data-focus="${field}:${index}:${key}"><option value="">None</option>${[...missing, ...choices.map(c => option(c.id, c.name, c.id === chosen))].join('')}</select></label>`;
    };
    const consumables = (kind: 'potion' | 'elixir') => Object.values(content.items).filter(item => item[kind]).sort((a, b) => a.name.localeCompare(b.name));
    return `
      <div class="admin-form-grid">${DISPLAY_EQUIP_SLOTS.map(slot => pick('gear', slot, slot, equipment[slot], gearChoices(slot, className, content))).join('')}</div>
      <div class="admin-form-grid">
        ${getSlotSchedule(className, content.skills).map((slot, i) => pick('skill', String(i), `${slot.type === 'passive' ? 'Passive' : 'Active'} (level ${slot.unlocksAtLevel})`, equippedSkills[i], skillChoices(character, i, content))).join('')}
        ${pick('potion', '0', 'Potion', character.potionBelt?.[0], consumables('potion'))}
        ${pick('elixir', '0', 'Elixir', elixirItemId, consumables('elixir'))}
      </div>`;
  }

  private fightHtml(): string {
    const choices = this.choices();
    return `
      <h3>Fight</h3>
      <div class="sim-row">
        <label>Against<select data-field="fight-kind" data-focus="fight-kind">${Object.entries(FIGHT_KINDS).map(([kind, label]) => `<option value="${kind}" ${kind === this.fightKind ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <label>Which one<select data-field="fight-id" data-focus="fight-id">${choices.map(c => `<option value="${escapeValue(c.id)}" ${c.id === this.fightId ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('') || '<option value="">None in this version</option>'}</select></label>
      </div>
      ${this.fightKind === 'floor' ? '<p class="admin-muted">One floor on its own. Henchmen can\'t go into a dungeon, so they sit this out.</p>' : ''}
      ${this.boonsHtml()}
      ${this.fightKind === 'room' ? '<p class="admin-muted">Uses the room\'s effects that work at this hour. World events are left out.</p>' : ''}`;
  }

  private boonsHtml(): string {
    const { roguelike } = this;
    if (!roguelike) return '';
    const field = ({ id, name, maxPicks = 1, ...boon }: RoguelikeBoon): string =>
      `<label title="${escapeValue(describeBoon(boon))}">${escapeHtml(name)} (0 to ${maxPicks})<input type="number" min="0" max="${maxPicks}" value="${Math.min(maxPicks, this.boonCounts.get(id) ?? 0)}" data-field="boon" data-key="${escapeValue(id)}" data-focus="boon:${escapeValue(id)}"></label>`;
    return `
      <p class="admin-muted">Each fight draws this floor again from its band. A party has one boon for each floor it has cleared; without any set here, it fights with none.</p>
      <details class="sim-boons"${this.boonIds.length > 0 ? ' open' : ''}><summary>Boons taken by this floor</summary><div class="sim-row">${roguelike.boons.map(field).join('')}</div></details>`;
  }

  private choices(): FightChoice[] {
    const choices = fightChoices(this.fightKind, this.ctx!.getDisplayContent()!);
    if (!choices.some(c => c.id === this.fightId)) this.fightId = choices[0]?.id ?? '';
    return choices;
  }

  private changesHtml(): string {
    const { content } = this;
    return `
      <h3>What if</h3>
      <p class="admin-muted">Try other numbers without saving them anywhere.</p>
      ${this.changes.map((change, index) => {
        const known = this.targets(change.target, content);
        const targets = known.some(t => t.id === change.id) ? known : [{ id: change.id, label: `${change.id || 'Nothing'} (not here)` }, ...known];
        const now = simChangeValue(change, this.setup(), content);
        return `
          <div class="sim-row" data-change="${index}">
            <label>Change<select data-field="change-target" data-focus="target:${index}">${Object.entries(TARGET_LABELS).map(([kind, label]) => `<option value="${kind}" ${kind === change.target ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
            <label>Which one<select data-field="change-id" data-focus="id:${index}">${targets.map(t => `<option value="${escapeValue(t.id)}" ${t.id === change.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}</select></label>
            <label>Stat<select data-field="change-field" data-focus="field:${index}">${SIM_FIELDS[change.target].map(field => `<option value="${field}" ${field === change.field ? 'selected' : ''}>${SIM_FIELD_LABELS[field]}</option>`).join('')}</select></label>
            <label>New value (now ${escapeValue(now ?? 'unknown')})<input type="number" min="0" step="any" value="${Number.isFinite(change.value) ? change.value : ''}" data-field="change-value" data-focus="value:${index}"></label>
            <button class="admin-btn admin-btn-sm admin-btn-secondary" data-act="remove-change">Remove</button>
          </div>`;
      }).join('')}
      <button class="admin-btn admin-btn-sm" data-act="add-change" data-focus="add-change">Add a change</button>`;
  }

  /** What can be changed, with whatever is in this fight at the top. */
  private targets(kind: SimTargetKind, content: SimContent): FightChoice[] {
    if (kind === 'character') return this.characters.map(c => ({ id: c.username, label: c.username }));
    const here = new Set<string>();
    if (kind === 'monster') {
      for (const { encounterId } of encountersAt(this.place ?? {}, content)) {
        for (const id of encounterMonsterIds(encounterId, content.monsters, content.encounters)) here.add(id);
      }
    } else if (kind === 'item') {
      for (const { equipment } of this.characters) for (const id of Object.values(equipment)) if (id) here.add(baseItemId(id));
    } else {
      for (const { henchmanId } of this.hires) here.add(henchmanId);
    }
    const all = kind === 'monster' ? content.monsters : kind === 'item' ? content.items : content.henchmen;
    return Object.values(all)
      .filter(def => kind !== 'item' || 'equipSlot' in def)
      .map(({ id, name }) => ({ id, label: here.has(id) ? `${name} (in this fight)` : name }))
      .sort((a, b) => Number(here.has(b.id)) - Number(here.has(a.id)) || a.label.localeCompare(b.label));
  }

  private watchHtml(): string {
    return `
      <h3>Watch one fight</h3>
      <div class="sim-row">
        <label>Seed<input type="number" min="0" step="1" value="${this.seed}" data-field="seed" data-focus="seed"></label>
        <label>Fight number<input type="number" min="1" max="${MAX_SIM_RUNS}" step="1" value="${this.runNumber}" data-field="run-number" data-focus="run-number"></label>
        ${this.changes.length > 0 ? `<label class="admin-form-checkbox"><input type="checkbox" data-field="watch-changes" data-focus="watch-changes" ${this.watchChanges ? 'checked' : ''}> With the changes above</label>` : ''}
        <button class="admin-btn admin-btn-sm admin-btn-primary" data-act="start" data-focus="start">Start</button>
      </div>
      <p class="admin-muted">The same seed, number and setup give the same fight every time. Fight 7 here is the 7th fight of the test below.</p>
      <p role="status">${escapeHtml(this.watchNote)}</p>
      <div class="sim-watched"></div>`;
  }

  private paintWatched(): void {
    const box = this.root?.querySelector<HTMLElement>('.sim-watched');
    if (!box || !this.watched) return;
    const { title } = this.watched;
    box.innerHTML = `
      <p>${escapeHtml(title)}</p>
      <div class="sim-row">
        <button class="admin-btn admin-btn-sm" data-act="play" data-focus="play"></button>
        <button class="admin-btn admin-btn-sm" data-act="tick" data-focus="tick">One tick</button>
        <button class="admin-btn admin-btn-sm" data-act="next" data-focus="next">Next event</button>
        <button class="admin-btn admin-btn-sm" data-act="end" data-focus="end">To the end</button>
        <label>Speed<select data-field="speed" data-focus="speed">${SPEEDS.map(s => `<option value="${s}" ${s === this.speed ? 'selected' : ''}>${s}x</option>`).join('')}</select></label>
        <span class="sim-clock"></span>
      </div>
      <div class="sim-field"></div>
      <div class="sim-log" role="log" tabindex="0" aria-label="Fight log"></div>`;
    this.paintFrame(0);
  }

  /** Redraws the fight and adds the log lines after the first `shown`. The buttons stay put, so a click is never lost. */
  private paintFrame(shown: number): void {
    const { root, watched } = this;
    const field = root?.querySelector<HTMLElement>('.sim-field');
    if (!root || !watched || !field) return;
    const { state } = watched;
    const { units } = buildClientCombatSnapshot(state, 0, true);
    const side = (name: 'player' | 'monster', grid: GridShape): string => `
      <div class="sim-grid" style="grid-template-columns: repeat(${grid.cols}, minmax(0, 1fr)); grid-template-rows: repeat(${grid.rows}, auto)">${units.filter(u => u.side === name).map(u => unitHtml(u, grid)).join('')}</div>`;
    field.innerHTML = side('player', PARTY_GRID) + side('monster', state.monsterGrid ?? PARTY_GRID);

    const log = root.querySelector<HTMLElement>('.sim-log')!;
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    log.insertAdjacentHTML('beforeend', this.logLines.slice(Math.max(shown, this.logLines.length - LOG_LINES)).map(line => `<div>${line}</div>`).join(''));
    while (log.childElementCount > LOG_LINES) log.firstElementChild!.remove();
    if (atEnd) log.scrollTop = log.scrollHeight;

    const over = this.isOver();
    root.querySelector('.sim-clock')!.textContent = `${formatClock(combatRealElapsedMs(state))}${over ? `, ${resultText(state)}` : ''}`;
    root.querySelector('[data-act="play"]')!.textContent = this.playTimer ? 'Pause' : 'Play';
    for (const button of root.querySelectorAll<HTMLButtonElement>('.sim-watched button')) button.disabled = over;
  }

  private batchHtml(): string {
    const running = this.batchTimer !== null;
    return `
      <h3>Test many fights</h3>
      <div class="sim-row">
        <label>Fights<input type="number" min="1" max="${MAX_SIM_RUNS}" step="1" value="${this.runs}" data-field="runs" data-focus="runs"></label>
        <button class="admin-btn admin-btn-sm admin-btn-primary" data-act="run" data-focus="run" ${running ? 'disabled' : ''}>Run</button>
        <button class="admin-btn admin-btn-sm admin-btn-secondary" data-act="cancel" ${running ? '' : 'disabled'}>Stop</button>
        <span class="sim-progress" role="status">${escapeHtml(this.batchNote)}</span>
      </div>
      <p class="admin-muted">With changes above, the same seeds are fought twice: as things are, then with the changes.</p>
      ${!running && this.batch && this.batch.before.runs > 0 ? this.resultHtml(this.batch) : ''}`;
  }

  private resultHtml({ before, after, title, leftOut }: BatchRun): string {
    const { henchmen } = this.content;
    return `
      <p>${escapeHtml(title)}</p>
      ${leftOut.length > 0 ? `<p class="admin-muted">Left out of the fight: ${escapeHtml(leftOut.map(id => henchmen[id]?.name ?? id).join(', '))}</p>` : ''}
      ${simReportHtml(before.report(), after && after.runs > 0 ? after.report() : undefined)}`;
  }

  // ---- Input ----

  private handleChange(e: Event): void {
    const input = e.target as HTMLInputElement | HTMLSelectElement;
    const { field, key = '' } = input.dataset;
    const member = Number(input.closest<HTMLElement>('[data-member]')?.dataset.member ?? NaN);
    const changeIndex = Number(input.closest<HTMLElement>('[data-change]')?.dataset.change ?? NaN);
    const character = this.characters[member];
    const { value } = input;
    const number = wholeNumber(value);
    switch (field) {
      case 'class': this.replace(member, changeClass(character, value as ClassName, this.content)); break;
      case 'level': this.setLevel(member, clamp(number ?? character.level, 1, MAX_SIM_LEVEL)); break;
      case 'seat': this.setSeat(key, Number(value) as PartyGridPosition); break;
      case 'gear': {
        const next = wearItem(character, key, value || null, this.content);
        this.replace(member, { ...next, equippedSkills: allowedSkills(next, this.content) });
        break;
      }
      case 'skill': this.replace(member, { ...character, equippedSkills: withSkill(character.equippedSkills, Number(key), value || null) }); break;
      case 'potion': this.replace(member, { ...character, potionBelt: [value || null], inventory: value ? { ...character.inventory, [value]: character.inventory?.[value] ?? 99 } : character.inventory }); break;
      case 'elixir': this.replace(member, { ...character, elixirItemId: value || undefined }); break;
      case 'fight-kind': this.fightKind = value as FightKind; this.fightId = ''; this.paint('fight', 'changes'); break;
      case 'fight-id': this.fightId = value; this.paint('fight', 'changes'); break;
      case 'boon': {
        const count = clamp(number ?? 0, 0, this.roguelike?.boons.find(boon => boon.id === key)?.maxPicks ?? 1);
        this.boonCounts.set(key, count);
        input.value = String(count);
        break;
      }
      case 'change-target': this.setChange(changeIndex, this.newChange(value as SimTargetKind)); break;
      case 'change-id': this.setChange(changeIndex, this.withCurrentValue({ ...this.changes[changeIndex], id: value })); break;
      case 'change-field': this.setChange(changeIndex, this.withCurrentValue({ ...this.changes[changeIndex], field: value })); break;
      case 'change-value': this.changes[changeIndex].value = value === '' ? NaN : Number(value); break;
      case 'watch-changes': this.watchChanges = (input as HTMLInputElement).checked; break;
      case 'seed': this.seed = clamp(number ?? this.seed, 0, Number.MAX_SAFE_INTEGER); this.paint('watch'); break;
      case 'run-number': this.runNumber = clamp(number ?? this.runNumber, 1, MAX_SIM_RUNS); this.paint('watch'); break;
      case 'speed': this.speed = Number(value); break;
      case 'runs': this.runs = clamp(number ?? this.runs, 1, MAX_SIM_RUNS); input.value = String(this.runs); break;
    }
  }

  private handleClick(e: Event): void {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-act]');
    if (!button || button.disabled) return;
    const member = Number(button.closest<HTMLElement>('[data-member]')?.dataset.member ?? NaN);
    switch (button.dataset.act) {
      case 'add-character': this.characters.push(this.freshCharacter(ALL_CLASS_NAMES[this.characters.length % ALL_CLASS_NAMES.length])); this.paint('party', 'changes'); break;
      case 'remove-character': this.dropChangesTo(this.characters.splice(member, 1)[0].username); this.paint('party', 'changes', 'watch'); break;
      case 'toggle-gear': {
        const { username } = this.characters[member];
        this.openMember = this.openMember === username ? null : username;
        this.paint('party');
        break;
      }
      case 'add-hire': this.addHire(this.root!.querySelector<HTMLSelectElement>('[data-field="hire-pick"]')!.value); break;
      case 'dismiss': this.hires.splice(Number(button.dataset.index), 1); this.paint('party', 'changes'); break;
      case 'copy-player': void this.copyPlayer(this.root!.querySelector<HTMLInputElement>('[data-field="player-name"]')!.value.trim()); break;
      case 'add-change': this.changes.push(this.newChange('monster')); this.paint('changes', 'watch'); break;
      case 'remove-change': this.changes.splice(Number(button.closest<HTMLElement>('[data-change]')!.dataset.change), 1); this.paint('changes', 'watch'); break;
      case 'start': this.startFight(); break;
      case 'play': if (this.playTimer) this.pause(); else this.play(); this.paintFrame(this.logLines.length); break;
      case 'tick': this.stepBy(1); break;
      case 'next': { const lines = this.logLines.length; this.stepUntil(() => this.logLines.length > lines); break; }
      case 'end': this.stepUntil(() => false); break;
      case 'run': this.startBatch(); break;
      case 'cancel': this.stopBatch(); break;
    }
  }

  // ---- Party ----

  private get seats(): number[] {
    return [...this.characters, ...this.hires].map(m => m.gridPosition);
  }

  private freshCharacter(className: ClassName): PlayerCombatSource {
    const level = this.characters[0]?.level ?? 1;
    return newCharacter(className, level, freeSeat(this.seats), freeName('Test', this.characters.map(c => c.username)), this.content);
  }

  private replace(index: number, character: PlayerCombatSource): void {
    this.characters[index] = character;
    this.paint('party', 'changes');
  }

  /** Skills picked by hand stay; slots the level opens are filled. */
  private setLevel(index: number, level: number): void {
    const next = { ...this.characters[index], level };
    const filled = firstSkills(next, this.content);
    const kept = allowedSkills(next, this.content);
    this.replace(index, { ...next, equippedSkills: filled.map((id, slot) => kept[slot] ?? (id && !kept.includes(id) ? id : null)) });
  }

  /** Taking someone's place swaps the two. */
  private setSeat(key: string, seat: PartyGridPosition): void {
    const [kind, index] = key.split(':');
    const mover = kind === 'hire' ? this.hires[Number(index)] : this.characters[Number(index)];
    const other = [...this.characters, ...this.hires].find(m => m !== mover && m.gridPosition === seat);
    if (other) other.gridPosition = mover.gridPosition;
    mover.gridPosition = seat;
    this.paint('party');
  }

  private addHire(henchmanId: string): void {
    this.hires.push({ henchmanId, gridPosition: freeSeat(this.seats) });
    this.paint('party', 'changes');
  }

  private async copyPlayer(name: string): Promise<void> {
    if (!name) return;
    this.partyNote = `Loading ${name}...`;
    this.paint('party');
    try {
      const player = await fetchAdmin<PlayerInspection>(`/api/admin/players/${encodeURIComponent(name)}/state`);
      const index = this.characters.findIndex(c => c.username === player.username);
      const isPlaceholder = this.characters.length === 1 && this.characters[0].username === 'Test' && Object.values(this.characters[0].equipment).every(id => !id);
      const at = index >= 0 ? index : isPlaceholder ? 0 : this.characters.length;
      const copy = characterFromInspection(player, this.characters[at]?.gridPosition ?? freeSeat(this.seats));
      if (!copy) this.partyNote = `${player.username} has no character yet.`;
      else if (!this.characters[at] && this.seats.length >= MAX_PARTY_SIZE) this.partyNote = `The party is full (${MAX_PARTY_SIZE}). Remove someone first.`;
      else {
        this.characters[at] = copy;
        this.partyNote = `Copied ${player.username} as they were at ${new Date(player.takenAt).toLocaleTimeString()}.`;
      }
    } catch (err) {
      this.partyNote = err instanceof Error && err.message.includes('404') ? `There is no player called ${name} with a saved game.` : `${name} could not be loaded.`;
    }
    this.paint('party', 'changes');
  }

  // ---- Changes ----

  private newChange(target: SimTargetKind): SimChange {
    const id = this.targets(target, this.content)[0]?.id ?? '';
    return this.withCurrentValue({ target, id, field: SIM_FIELDS[target][0], value: 0 });
  }

  private withCurrentValue(change: SimChange): SimChange {
    return { ...change, value: simChangeValue(change, this.setup(), this.content) ?? 0 };
  }

  private setChange(index: number, change: SimChange): void {
    this.changes[index] = change;
    this.paint('changes');
  }

  private dropChangesTo(username: string): void {
    this.changes = this.changes.filter(c => c.target !== 'character' || c.id !== username);
  }

  private setup(changes: readonly SimChange[] = []): SimSetup {
    return { characters: withBoons(this.characters, this.boonIds, this.roguelike), hires: this.hires, place: this.place ?? {}, changes };
  }

  private prepare(changes: readonly SimChange[]): SimFight | { problem: string } {
    return this.place ? prepareSim(this.setup(changes), this.content) : { problem: 'Pick a fight first.' };
  }

  private fightTitle(): string {
    const boons = this.boonIds.length;
    return `${this.choices().find(c => c.id === this.fightId)?.label ?? ''}${boons > 0 ? ` with ${boons} boon${boons === 1 ? '' : 's'}` : ''}, from ${this.versionName()}, seed ${this.seed}`;
  }

  // ---- One fight ----

  private startFight(): void {
    this.pause();
    const changes = this.watchChanges ? this.changes : [];
    const fight = this.prepare(changes);
    this.logLines = [];
    this.watched = null;
    this.watchNote = 'problem' in fight ? fight.problem : '';
    if (!('problem' in fight)) {
      const opened = openSimFight(fight, this.seed, this.runNumber - 1);
      if (opened.state.monsters.length === 0) this.watchNote = 'There are no monsters in this version to fight.';
      else this.watched = { ...opened, horizonMs: defaultHorizonMs(opened.state), title: `${this.fightTitle()}, fight ${this.runNumber}${changes.length > 0 ? ', with changes' : ''}` };
    }
    this.paint('watch');
  }

  private isOver(): boolean {
    const { state, horizonMs } = this.watched!;
    return state.finished || state.elapsedMs >= horizonMs;
  }

  private play(): void {
    if (!this.watched || this.isOver()) return;
    let shownMs = combatRealElapsedMs(this.watched.state);
    this.playTimer = setInterval(() => {
      if (!this.watched) return;
      shownMs += FRAME_MS * this.speed;
      this.stepUntil(() => combatRealElapsedMs(this.watched!.state) >= shownMs, MAX_FRAME_STEPS);
    }, FRAME_MS);
  }

  private pause(): void {
    if (this.playTimer) clearInterval(this.playTimer);
    this.playTimer = null;
  }

  private stepBy(steps: number): void {
    this.stepUntil(() => steps-- <= 0);
  }

  private stepUntil(reached: () => boolean, maxSteps = Infinity): void {
    const { watched } = this;
    if (!watched) return;
    const shown = this.logLines.length;
    for (let i = 0; i < maxSteps && !this.isOver() && !reached(); i++) {
      const { logEntries } = stepSimFight(watched);
      const clock = formatClock(combatRealElapsedMs(watched.state));
      for (const line of logEntries) this.logLines.push(`<span class="admin-muted">${clock}</span> ${escapeHtml(line)}`);
    }
    if (this.isOver()) this.pause();
    this.paintFrame(shown);
  }

  // ---- Many fights ----

  private startBatch(): void {
    this.stopBatch();
    this.batch = null;
    const before = this.prepare([]);
    const after = this.changes.length > 0 ? this.prepare(this.changes) : undefined;
    const problem = 'problem' in before ? before.problem : after && 'problem' in after ? after.problem : undefined;
    if (problem !== undefined || 'problem' in before || (after && 'problem' in after)) {
      this.batchNote = problem ?? '';
      this.paint('batch');
      return;
    }
    this.batch = {
      before: createSimBatch(before, this.runs, this.seed),
      ...(after ? { after: createSimBatch(after, this.runs, this.seed) } : {}),
      title: this.fightTitle(),
      leftOut: before.leftOut,
    };
    this.batchTimer = setTimeout(this.runSlice, 0);
    this.batchNote = 'Starting...';
    this.paint('batch');
  }

  /** Works in short slices so the page stays usable. */
  private readonly runSlice = (): void => {
    const { batch } = this;
    if (!batch) return;
    const { before, after } = batch;
    const started = performance.now();
    do {
      if (!before.done) before.advance(SLICE_STEPS);
      else after?.advance(SLICE_STEPS);
    } while (performance.now() - started < SLICE_MS && !(before.done && (after?.done ?? true)));
    const ran = before.runs + (after?.runs ?? 0);
    const total = before.total + (after?.total ?? 0);
    if (ran >= total) {
      this.batchTimer = null;
      this.batchNote = 'Done.';
      this.paint('batch');
      return;
    }
    this.batchNote = `${ran} of ${total} fights`;
    const progress = this.root?.querySelector('.sim-progress');
    if (progress) progress.textContent = this.batchNote;
    this.batchTimer = setTimeout(this.runSlice, 0);
  };

  private stopBatch(): void {
    if (this.batchTimer === null) return;
    clearTimeout(this.batchTimer);
    this.batchTimer = null;
    const { before, after } = this.batch!;
    this.batchNote = 'Stopped early.';
    // Two samples of different sizes would not have met the same dice.
    if (after && after.runs < before.runs) this.batch = { ...this.batch!, after: undefined };
    this.paint('batch');
  }
}

function unitHtml(unit: ClientCombatUnit, grid: GridShape): string {
  const { name = '', hp, maxHp = 1, shield, stunMs, cast, statuses = [], pos, className } = unit;
  const share = clamp((hp / Math.max(1, maxHp)) * 100, 0, 100);
  const notes = [
    ...(shield ? [`Shield ${Math.ceil(shield)}`] : []),
    ...(stunMs ? ['Stunned'] : []),
    ...(cast ? [`Casting ${cast.skill}`] : []),
    ...statuses.map(s => `${s.name}${s.stacks && s.stacks > 1 ? ` x${s.stacks}` : ''}`),
  ];
  const icon = className ? CLASS_GLYPHS[className as ClassName] ?? '' : '';
  return `
    <div class="sim-unit${hp <= 0 ? ' down' : ''}" style="grid-column: ${pos % grid.cols + 1}; grid-row: ${Math.floor(pos / grid.cols) + 1}">
      <div class="sim-unit-name">${icon} ${escapeHtml(name)}</div>
      <div class="sim-bar"><span style="width: ${share}%"></span></div>
      <div class="sim-unit-hp">${Math.max(0, Math.ceil(hp)).toLocaleString()} / ${Math.ceil(maxHp).toLocaleString()}</div>
      ${notes.length > 0 ? `<div class="sim-unit-notes">${escapeHtml(notes.join(', '))}</div>` : ''}
    </div>`;
}

function resultText(state: PartyCombatState): string {
  if (!state.finished) return 'out of time';
  if (state.result === 'victory') return 'the party wins';
  return state.players.some(p => p.currentHp > 0) ? 'a stall, which the game counts as a loss' : 'the party loses';
}

function withSkill(equipped: readonly (string | null)[], slot: number, id: string | null): (string | null)[] {
  const next: (string | null)[] = Array.from({ length: Math.max(equipped.length, slot + 1) }, (_, i) => equipped[i] ?? null);
  if (id) next.forEach((other, i) => { if (other === id) next[i] = null; });
  next[slot] = id;
  return next;
}

function wholeNumber(text: string): number | undefined {
  const value = Math.floor(Number(text));
  return text.trim() !== '' && Number.isFinite(value) ? value : undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
