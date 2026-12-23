import {
  ARENA_AWAY_DAYS, ARENA_REWARD_PLACES, ARENA_RULE_INFO, ARENA_RULE_KEYS, ARENA_TOURNAMENT_SIZES, COSMETIC_KIND_INFO, GUILD_WAR_DEFAULTS, MAX_ARENA_LEVEL, MAX_ARENA_NAME,
  MAX_ARENA_REWARD_COSMETICS, MAX_ARENA_ROUND_MINUTES, MAX_ARENA_TEAM, MAX_ARENA_TEXT, MAX_ARENA_TOURNAMENTS, MAX_TOURNAMENT_ROUND_MINUTES, MIN_ARENA_ROUND_MINUTES,
  MIN_ARENA_TEAM, MIN_TOURNAMENT_ROUND_MINUTES, MIN_TOURNAMENT_TEAMS, arenaProblems, isSoldCosmetic,
} from '@idle-party-rpg/shared';
import type { ArenaAdminStatus, ArenaDefinition, ArenaReward, ArenaRules, ArenaTournament } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import type { LinkTarget } from '../cutscenes/sceneLinks';
import type { Tab } from './Tab';
import { deleteAdmin, escapeHtml, escapeValue, fetchAdmin, putAdmin } from '../api';
import { openModal } from '../components/Modal';
import { readScheduleFields, scheduleFieldsHtml, wireScheduleFields } from '../components/ScheduleFields';
import { numberOf, option, targetOptions } from '../components/TargetOptions';
import { bothTimes } from './SeasonsTab';

type ArenasReply = { arenas: Record<string, ArenaDefinition> };

const PLACE_LABELS: Record<ArenaReward['toPlace'], string> = { 1: 'Winner', 2: 'Down to the other finalist', 4: 'Down to the semi-finalists' };
const STATE_LABELS: Record<ArenaAdminStatus['arenas'][number]['tournaments'][number]['state'], string> = {
  open: 'taking entries', running: 'under way', over: 'over', called_off: 'called off',
};

function levelsText({ minLevel, maxLevel }: ArenaDefinition): string {
  if (minLevel === undefined && maxLevel === undefined) return 'Any level';
  return maxLevel === undefined ? `Level ${minLevel} and up` : `Levels ${minLevel ?? 1} to ${maxLevel}`;
}

function rowHtml(arena: ArenaDefinition, readOnly: boolean): string {
  const problems = arenaProblems(arena);
  const id = escapeHtml(String(arena.id));
  const cells = problems.length > 0 ? `<td colspan="4">${escapeHtml(problems.join(' '))}</td>` : `
        <td>${arena.teamSize} players</td>
        <td>${escapeHtml(levelsText(arena))}</td>
        <td>${arena.closed ? 'Closed' : `Every ${arena.roundMinutes} min`}</td>
        <td>${(arena.tournaments ?? []).map(({ name }) => `<div>${escapeHtml(name)}</div>`).join('')}</td>`;
  return `
      <tr>
        <td>${escapeHtml(String(arena.icon ?? ''))}</td>
        <td>${escapeHtml(String(arena.name))}</td>${cells}
        ${readOnly ? '' : `<td class="admin-actions-cell">
          <button type="button" class="admin-btn admin-btn-sm ar-edit" data-id="${id}">Edit</button>
          <button type="button" class="admin-btn admin-btn-sm admin-btn-danger ar-delete" data-id="${id}">Delete</button>
        </td>`}
      </tr>`;
}

/** Arenas in the version shown, and how those on this server are doing. */
export class ArenasTab implements Tab {
  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const arenas = Object.values(content.arenas ?? {}).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const readOnly = ctx.isReadOnly();
    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Arenas <span class="admin-count-badge">${arenas.length}</span></h2>
          ${readOnly ? '' : '<button type="button" class="admin-btn" id="ar-add">+ Add Arena</button>'}
        </div>
        <p class="admin-form-hint">A party signs up once, and the game fights its matches against teams of similar rating while everyone plays on. Prizes are titles and badges only. For a ladder with prizes, add an arena ladder to a season.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th></th><th>Name</th><th>Teams of</th><th>Levels</th><th>Rounds</th><th>Tournaments</th>${readOnly ? '' : '<th>Actions</th>'}</tr></thead>
            <tbody>${arenas.map(arena => rowHtml(arena, readOnly)).join('')}</tbody>
          </table>
        </div>
        <div class="admin-page-header"><h2>On this server now</h2></div>
        <div id="ar-status"><p class="admin-form-hint">Loading…</p></div>
      </div>`;
    container.querySelector('#ar-add')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.ar-edit').forEach(btn => btn.addEventListener('click', () => this.openEntry(btn.dataset.id!, ctx)));
    container.querySelectorAll<HTMLButtonElement>('.ar-delete').forEach(btn => btn.addEventListener('click', () => void this.deleteArena(btn.dataset.id!, ctx)));
    void this.loadStatus(container.querySelector('#ar-status')!);
  }

  openEntry(id: string, ctx: AdminContext): void {
    const arena = ctx.getDisplayContent()?.arenas?.[id];
    if (arena && !ctx.isReadOnly()) this.openForm(arena, ctx);
  }

  private async loadStatus(el: HTMLElement): Promise<void> {
    try {
      el.innerHTML = arenaStatusHtml(await fetchAdmin<ArenaAdminStatus>('/api/admin/arena-status'));
    } catch {
      el.innerHTML = '<p class="admin-form-hint">Couldn\'t load the arenas.</p>';
    }
  }

  private openForm(arena: ArenaDefinition | null, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) return;
    const prizes: LinkTarget[] = Object.values(content.cosmetics ?? {})
      .filter(cosmetic => !isSoldCosmetic(cosmetic))
      .map(({ id, name, kind }) => ({ id, label: name, group: COSMETIC_KIND_INFO[kind]?.label ?? kind }))
      .sort((a, b) => a.label.localeCompare(b.label));
    const number = (id: string, label: string, value: number | undefined, min: number, max: number, placeholder = ''): string =>
      `<label>${label}<input type="number" id="${id}" min="${min}" max="${max}" step="1" value="${escapeValue(value)}" placeholder="${placeholder}"></label>`;
    const modal = openModal({
      title: arena ? `Edit: ${escapeHtml(String(arena.name))}` : 'Add Arena',
      width: '720px',
      bodyHtml: `
        <div class="admin-form-grid">
          <label>Name<input type="text" id="arf-name" maxlength="${MAX_ARENA_NAME}" value="${escapeValue(arena?.name)}"></label>
          <label>Icon (emoji)<input type="text" id="arf-icon" value="${escapeValue(arena?.icon)}"></label>
        </div>
        <label>What players read<textarea id="arf-description" rows="2" maxlength="${MAX_ARENA_TEXT}">${escapeHtml(String(arena?.description ?? ''))}</textarea></label>
        <div class="admin-form-grid">
          ${number('arf-size', 'Players in a team', arena?.teamSize ?? MAX_ARENA_TEAM, MIN_ARENA_TEAM, MAX_ARENA_TEAM)}
          ${number('arf-same', 'Most of one class', arena?.maxSameClass, 1, MAX_ARENA_TEAM, 'No limit')}
          ${number('arf-min', 'From level', arena?.minLevel, 1, MAX_ARENA_LEVEL, 'Any')}
          ${number('arf-max', 'To level', arena?.maxLevel, 1, MAX_ARENA_LEVEL, 'Any')}
          ${number('arf-round', 'Minutes between rounds', arena?.roundMinutes ?? 60, MIN_ARENA_ROUND_MINUTES, MAX_ARENA_ROUND_MINUTES)}
        </div>
        <label class="admin-checkbox"><input type="checkbox" id="arf-closed"${arena?.closed ? ' checked' : ''}> Closed: keep teams and ratings, but no rounds, sign-ups or new tournaments</label>
        <div class="admin-form-hint">A team sits out while it breaks one of these limits, or while a player in it has been away for more than ${ARENA_AWAY_DAYS} days. A new team size makes every team sign up again.</div>
        <fieldset class="admin-form-fieldset">
          <legend>How a match goes</legend>
          <div class="admin-form-grid">${ARENA_RULE_KEYS.map(key => ruleHtml(key, arena?.rules?.[key])).join('')}</div>
        </fieldset>
        <div id="arf-tournaments">${(arena?.tournaments ?? []).map(tournament => tournamentHtml(tournament, prizes)).join('')}</div>
        <button type="button" class="admin-btn admin-btn-sm" id="arf-add-tournament">+ Add tournament</button>
        <div class="admin-form-hint">A tournament is a knockout, best of three, that changes no rating. It needs at least ${MIN_TOURNAMENT_TEAMS} teams. One that teams have entered goes on as it was, whatever you change here.</div>
        <div class="admin-modal-actions">
          <button class="admin-btn" id="arf-save" type="button">${arena ? 'Save' : 'Add'}</button>
          <button class="admin-btn admin-btn-secondary" id="arf-cancel" type="button">Cancel</button>
        </div>`,
    });
    const root = modal.body;
    wireForm(root, prizes);
    root.querySelector('#arf-cancel')!.addEventListener('click', modal.close);
    root.querySelector('#arf-save')!.addEventListener('click', () => void this.save(readArenaForm(root, arena?.id ?? crypto.randomUUID()), ctx, modal.close));
  }

  private async save(arena: ArenaDefinition, ctx: AdminContext, close: () => void): Promise<void> {
    const problems = arenaProblems(arena);
    if (problems.length > 0) { alert(problems.join('\n')); return; }
    try {
      const data = await putAdmin<ArenasReply>(`/api/admin/arenas/${encodeURIComponent(arena.id)}${ctx.versionQueryParam()}`, arena);
      ctx.patchVersionContent({ arenas: data.arenas });
      close();
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deleteArena(id: string, ctx: AdminContext): Promise<void> {
    const arena = ctx.getDisplayContent()?.arenas?.[id];
    if (!arena || !confirm(`Delete arena "${arena.name}"? Players no longer see it. Its teams and ratings come back only if an arena with the same id does. To stop it for a while, close it instead.`)) return;
    try {
      const data = await deleteAdmin<ArenasReply>(`/api/admin/arenas/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ arenas: data.arenas });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}

function ruleHtml(key: keyof ArenaRules, value: number | boolean | undefined): string {
  const info = ARENA_RULE_INFO[key];
  const fallback = GUILD_WAR_DEFAULTS[key];
  const hint = `<span class="admin-form-hint">${escapeHtml(info.description)}</span>`;
  if (info.kind === 'flag') {
    const chosen = value === undefined ? '' : String(value);
    return `<label>${escapeHtml(info.label)}<select data-rule="${key}">${option(['', `Default (${fallback ? 'yes' : 'no'})`], chosen)}${option(['true', 'Yes'], chosen)}${option(['false', 'No'], chosen)}</select>${hint}</label>`;
  }
  const limits = info.kind === 'number' ? ` min="${info.min}" max="${info.max}"` : '';
  return `<label>${escapeHtml(info.label)}<input type="number" step="any"${limits} data-rule="${key}" value="${escapeValue(value)}" placeholder="${escapeValue(fallback)}">${hint}</label>`;
}

function tournamentHtml({ id, name, schedule, maxTeams, roundMinutes, rewards = [] }: Partial<ArenaTournament>, prizes: readonly LinkTarget[]): string {
  return `
        <fieldset class="admin-form-fieldset ar-tournament" data-id="${escapeHtml(id ?? crypto.randomUUID())}">
          <legend>Tournament</legend>
          <div class="admin-form-grid">
            <label>Name<input type="text" class="ar-name" maxlength="${MAX_ARENA_NAME}" value="${escapeValue(name)}"></label>
            <label>Most teams<select class="ar-teams">${ARENA_TOURNAMENT_SIZES.map(size => option([String(size), String(size)], String(maxTeams ?? 16))).join('')}</select></label>
            <label>Minutes between rounds<input type="number" class="ar-round" min="${MIN_TOURNAMENT_ROUND_MINUTES}" max="${MAX_TOURNAMENT_ROUND_MINUTES}" step="1" value="${escapeValue(roundMinutes ?? 15)}"></label>
          </div>
          <div class="admin-form-hint">When teams can enter. The first round is fought as soon as that ends.</div>
          ${scheduleFieldsHtml(schedule, 360)}
          <div class="ar-rewards">${rewards.map(reward => rewardHtml(reward, prizes)).join('')}</div>
          <button type="button" class="admin-btn admin-btn-sm ar-add-reward">+ Add prize</button>
          <button type="button" class="admin-btn admin-btn-sm admin-btn-danger ar-remove-tournament">Remove tournament</button>
        </fieldset>`;
}

function rewardHtml({ toPlace, cosmeticIds }: ArenaReward, prizes: readonly LinkTarget[]): string {
  const picks = Array.from({ length: MAX_ARENA_REWARD_COSMETICS }, (_, i) => `<label>Prize ${i + 1}<select class="ar-prize">${targetOptions(prizes, cosmeticIds[i] ?? '')}</select></label>`);
  return `
            <div class="admin-form-grid ar-reward">
              <label>For<select class="ar-place">${ARENA_REWARD_PLACES.map(place => option([String(place), PLACE_LABELS[place]], String(toPlace))).join('')}</select></label>
              ${picks.join('')}
              <div><button type="button" class="admin-btn admin-btn-sm admin-btn-danger ar-remove-reward">Remove prize</button></div>
            </div>`;
}

function wireForm(root: HTMLElement, prizes: readonly LinkTarget[]): void {
  const tournaments = root.querySelector<HTMLElement>('#arf-tournaments')!;
  for (const tournament of tournaments.querySelectorAll<HTMLElement>('.ar-tournament')) wireScheduleFields(tournament);
  root.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const tournament = target.closest('.ar-tournament');
    if (target.closest('.ar-remove-reward')) target.closest('.ar-reward')?.remove();
    else if (target.closest('.ar-remove-tournament')) tournament?.remove();
    else if (target.closest('.ar-add-reward')) {
      const rewards = tournament!.querySelector('.ar-rewards')!;
      const toPlace = ARENA_REWARD_PLACES[rewards.children.length];
      if (toPlace) rewards.insertAdjacentHTML('beforeend', rewardHtml({ toPlace, cosmeticIds: [] }, prizes));
    } else if (target.closest('#arf-add-tournament') && tournaments.children.length < MAX_ARENA_TOURNAMENTS) {
      tournaments.insertAdjacentHTML('beforeend', tournamentHtml({}, prizes));
      wireScheduleFields(tournaments.lastElementChild!);
    }
  });
}

/** Fields left empty are left out, so they mean what they did before. */
export function readArenaForm(root: ParentNode, id: string): ArenaDefinition {
  const input = (parent: ParentNode, selector: string): HTMLInputElement => parent.querySelector<HTMLInputElement>(selector)!;
  const text = (parent: ParentNode, selector: string): string => input(parent, selector).value.trim();
  const optional = (key: string, value: unknown): object => (value === undefined || value === '' ? {} : { [key]: value });
  const rules = Object.fromEntries(ARENA_RULE_KEYS.flatMap((key) => {
    const value = text(root, `[data-rule="${key}"]`);
    return value === '' ? [] : [[key, ARENA_RULE_INFO[key].kind === 'flag' ? value === 'true' : Number(value)]];
  })) as Partial<ArenaRules>;
  const tournaments = [...root.querySelectorAll<HTMLElement>('.ar-tournament')].map((el): ArenaTournament => {
    const rewards = [...el.querySelectorAll<HTMLElement>('.ar-reward')].map((reward): ArenaReward => ({
      toPlace: Number(text(reward, '.ar-place')) as ArenaReward['toPlace'],
      cosmeticIds: [...reward.querySelectorAll<HTMLSelectElement>('.ar-prize')].map(select => select.value).filter(Boolean),
    }));
    return {
      id: el.dataset.id!, name: text(el, '.ar-name'), schedule: readScheduleFields(el), maxTeams: Number(text(el, '.ar-teams')) as ArenaTournament['maxTeams'],
      roundMinutes: Number(text(el, '.ar-round')), ...(rewards.length > 0 ? { rewards } : {}),
    };
  });
  return {
    id, name: text(root, '#arf-name'), description: text(root, '#arf-description'), ...optional('icon', text(root, '#arf-icon')),
    teamSize: Number(text(root, '#arf-size')), ...optional('maxSameClass', numberOf(input(root, '#arf-same'))),
    ...optional('minLevel', numberOf(input(root, '#arf-min'))), ...optional('maxLevel', numberOf(input(root, '#arf-max'))),
    roundMinutes: Number(text(root, '#arf-round')),
    ...(Object.keys(rules).length > 0 ? { rules } : {}), ...(tournaments.length > 0 ? { tournaments } : {}),
    ...(input(root, '#arf-closed').checked ? { closed: true } : {}),
  };
}

export function arenaStatusHtml({ arenas }: ArenaAdminStatus): string {
  if (arenas.length === 0) return '<p class="admin-form-hint">There is no arena on this server.</p>';
  return arenas.map(({ id, name, active, proposed, sittingOut, nextRoundAt, matchesLeft, tournaments }) => `
        <h3>${escapeHtml(name ?? `Deleted arena ${id}`)}</h3>
        <p>${Number(active)} teams signed up, ${Number(sittingOut)} of them sitting out. ${Number(proposed)} waiting for everyone to agree.</p>
        <p>${matchesLeft > 0 ? `${Number(matchesLeft)} matches of this round still to fight.` : nextRoundAt === undefined ? 'No round is planned.' : `Next round: ${escapeHtml(bothTimes(nextRoundAt))}.`}</p>
        ${tournaments.length === 0 ? '' : `<ul>${tournaments.map(({ name: title, state, entrants, owed }) =>
          `<li>${escapeHtml(title)}: ${STATE_LABELS[state]}, ${Number(entrants)} teams${owed ? `. ${Number(owed)} player(s) still wait for their prizes` : ''}</li>`).join('')}</ul>`}`).join('');
}
