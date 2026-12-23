import type { Tab } from './Tab';
import type { AdminContext } from '../AdminContext';
import type {
  MonsterTier,
  QuestDefinition,
  QuestObjective,
  QuestPartyRule,
  QuestReward,
  QuestScope,
  QuestRepeat,
} from '@idle-party-rpg/shared';
import { MAX_PARTY_SIZE, MONSTER_TIERS, QUEST_SCREENS, isQuestScreen, objectiveStage, questStageCount } from '@idle-party-rpg/shared';
import { escapeHtml, putAdmin, deleteAdmin } from '../api';
import { openModal } from '../components/Modal';
import { factionTargets, gateOptions, readGate } from '../components/FactionFields';
import { targetOptions } from '../components/TargetOptions';

export class QuestsTab implements Tab {
  /** Mutable working draft inside the modal — replaced on each open. */
  private working: QuestDefinition | null = null;

  render(container: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    if (!content) {
      container.innerHTML = '<div class="admin-page-empty">No data</div>';
      return;
    }
    const quests = Object.values(content.quests ?? {});
    const readOnly = ctx.isReadOnly();

    const rows = quests.map(q => {
      const actions = readOnly ? '' : `
        <td class="admin-actions-cell">
          <button class="admin-btn admin-btn-sm quest-edit-btn" data-id="${q.id}">Edit</button>
          <button class="admin-btn admin-btn-sm admin-btn-danger quest-delete-btn" data-id="${q.id}">Del</button>
        </td>
      `;
      const staged = questStageCount(q) > 1;
      const objectiveSummary = q.objectives.map(o => (staged ? `${objectiveStage(o)}: ` : '') + objectiveSummaryText(o)).join(', ');
      const rewardSummary = q.rewards.map(r => {
        if (r.kind === 'xp') return `${r.amount} XP`;
        if (r.kind === 'gold') return `${r.amount}g`;
        if (r.kind === 'recipe') return `Recipe: ${content.recipes?.[r.recipeId]?.name ?? r.recipeId}`;
        if (r.kind === 'reputation') return `${r.amount > 0 ? '+' : ''}${r.amount} standing: ${content.factions?.[r.factionId]?.name ?? r.factionId}`;
        return `${r.quantity}× ${r.itemId}`;
      }).join(', ');
      return `<tr>
        <td>${escapeHtml(q.name)}</td>
        <td>${q.scope}</td>
        <td>${escapeHtml(objectiveSummary)}</td>
        <td>${escapeHtml(rewardSummary)}</td>
        <td>${q.repeat ?? 'once'}</td>
        ${actions}
      </tr>`;
    }).join('');

    const addBtn = readOnly ? '' : '<button class="admin-btn" id="quest-add-btn">+ Add Quest</button>';
    const actionsHeader = readOnly ? '' : '<th>Actions</th>';

    container.innerHTML = `
      <div class="admin-page">
        <div class="admin-page-header">
          <h2>Quests <span class="admin-count-badge">${quests.length}</span></h2>
          ${addBtn}
        </div>
        <p class="admin-form-hint">Quests are offered by NPCs. Assign quests to an NPC from the NPCs tab.</p>
        <div class="admin-table-wrap">
          <table class="admin-table">
            <thead><tr><th>Name</th><th>Scope</th><th>Objectives</th><th>Rewards</th><th>Repeat</th>${actionsHeader}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelector('#quest-add-btn')?.addEventListener('click', () => this.openForm(null, ctx));
    container.querySelectorAll<HTMLButtonElement>('.quest-edit-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const quest = (ctx.getDisplayContent()?.quests ?? {})[btn.dataset.id!];
        if (quest) this.openForm(quest, ctx);
      });
    });
    container.querySelectorAll<HTMLButtonElement>('.quest-delete-btn').forEach(btn => {
      btn.addEventListener('click', () => this.deleteQuest(ctx, btn.dataset.id!));
    });
  }

  openEntry(id: string, ctx: AdminContext): void {
    const entry = ctx.getDisplayContent()?.quests?.[id];
    if (entry && !ctx.isReadOnly()) this.openForm(entry, ctx);
  }

  private openForm(quest: QuestDefinition | null, ctx: AdminContext): void {
    const isNew = !quest;
    const content = ctx.getDisplayContent();
    if (!content) return;
    this.working = quest
      ? JSON.parse(JSON.stringify(quest))
      : {
          id: '',
          name: '',
          description: '',
          scope: 'party_shared' as QuestScope,
          objectives: [],
          rewards: [],
          repeat: 'once' as QuestRepeat,
        };

    const modal = openModal({
      title: isNew ? 'Add Quest' : `Edit: ${quest!.name}`,
      bodyHtml: '<div id="quest-form-body"></div>',
      width: '720px',
    });
    const root = modal.body;

    this.renderForm(root, ctx);

    root.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.id === 'qf-save') this.saveForm(ctx, modal.close);
      else if (target.id === 'qf-cancel') modal.close();
      else if (target.classList.contains('qf-add-objective')) this.addObjective(target.dataset.kind as QuestObjective['kind'], root, ctx);
      else if (target.classList.contains('qf-add-reward')) this.addReward(target.dataset.kind as QuestReward['kind'], root, ctx);
      else if (target.classList.contains('qf-hunt-remove')) {
        const obj = this.working?.objectives[parseInt(target.dataset.idx ?? '-1', 10)];
        if (obj?.kind === 'hunt') {
          const ids = (obj.monsterIds ?? []).filter(id => id !== target.dataset.monster);
          obj.monsterIds = ids.length > 0 ? ids : undefined;
          this.renderForm(root, ctx);
        }
      } else if (target.classList.contains('qf-remove-objective')) {
        const idx = parseInt(target.dataset.idx ?? '-1', 10);
        if (idx >= 0 && this.working) {
          this.working.objectives.splice(idx, 1);
          this.renderForm(root, ctx);
        }
      } else if (target.classList.contains('qf-remove-reward')) {
        const idx = parseInt(target.dataset.idx ?? '-1', 10);
        if (idx >= 0 && this.working) {
          this.working.rewards.splice(idx, 1);
          this.renderForm(root, ctx);
        }
      }
    });

    root.addEventListener('input', (e) => this.handleFieldInput(e));
    root.addEventListener('change', (e) => {
      this.handleFieldInput(e);
      if (this.handleStructureChange(e)) this.renderForm(root, ctx);
    });
  }

  private renderForm(root: HTMLElement, ctx: AdminContext): void {
    const content = ctx.getDisplayContent();
    const w = this.working;
    if (!content || !w) return;

    const monsterOpts = Object.values(content.monsters).map(m =>
      `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`).join('');
    const itemOpts = Object.values(content.items).map(i =>
      `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)}</option>`).join('');
    const tileOpts = content.world.tiles.map(t =>
      `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)} (${t.col},${t.row})</option>`).join('');
    const zoneOpts = Object.values(content.zones).map(z =>
      `<option value="${escapeHtml(z.id)}">${escapeHtml(z.displayName)}</option>`).join('');
    const dungeonOpts = Object.values(content.dungeons).map(d =>
      `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}</option>`).join('');
    const objectiveRows = w.objectives.map((obj, i) => {
      let body = '';
      if (obj.kind === 'kill') {
        body = `
          <select class="qf-obj-monster" data-idx="${i}"><option value="">(monster…)</option>${monsterOpts.replace(`value="${obj.monsterId}"`, `value="${obj.monsterId}" selected`)}</select>
          <label>Count <input type="number" class="qf-obj-count" data-idx="${i}" min="1" value="${obj.count}"></label>
          ${partyRuleFields(obj.party, i)}
        `;
      } else if (obj.kind === 'hunt') {
        const chosen = (obj.monsterIds ?? []).map(id => `
          <span class="admin-form-coords">${escapeHtml(content.monsters[id]?.name ?? id)}
            <button class="admin-btn admin-btn-sm admin-btn-danger qf-hunt-remove" data-idx="${i}" data-monster="${escapeHtml(id)}" type="button">×</button>
          </span>`).join('');
        const tierOpts = MONSTER_TIERS.map(tier => `<option value="${tier}" ${obj.tier === tier ? 'selected' : ''}>${tier}</option>`).join('');
        body = `
          <label>Count <input type="number" class="qf-obj-count" data-idx="${i}" min="1" value="${obj.count}"></label>
          <select class="qf-hunt-tier" data-idx="${i}"><option value="">(any tier)</option>${tierOpts}</select>
          <select class="qf-hunt-zone" data-idx="${i}"><option value="">(any zone)</option>${zoneOpts.replace(`value="${obj.zoneId}"`, `value="${obj.zoneId}" selected`)}</select>
          ${partyRuleFields(obj.party, i)}
          ${chosen}
          <select class="qf-hunt-add" data-idx="${i}"><option value="">(add a monster…)</option>${monsterOpts}</select>
        `;
      } else if (obj.kind === 'clear') {
        body = `
          <select class="qf-obj-dungeon" data-idx="${i}"><option value="">(dungeon…)</option>${dungeonOpts.replace(`value="${obj.dungeonId}"`, `value="${obj.dungeonId}" selected`)}</select>
          <label>Runs <input type="number" class="qf-obj-count" data-idx="${i}" min="1" value="${obj.count}"></label>
        `;
      } else if (obj.kind === 'collect') {
        body = `
          <select class="qf-obj-item" data-idx="${i}"><option value="">(item…)</option>${itemOpts.replace(`value="${obj.itemId}"`, `value="${obj.itemId}" selected`)}</select>
          <label>Count <input type="number" class="qf-obj-count" data-idx="${i}" min="1" value="${obj.count}"></label>
        `;
      } else if (obj.kind === 'open') {
        const screenOpts = QUEST_SCREENS.map(screen => `<option value="${screen}" ${obj.screen === screen ? 'selected' : ''}>${screen}</option>`).join('');
        body = `<select class="qf-obj-screen" data-idx="${i}">${screenOpts}</select>`;
      } else {
        body = `
          <select class="qf-obj-tile" data-idx="${i}"><option value="">(room…)</option>${tileOpts.replace(`value="${obj.tileId}"`, `value="${obj.tileId}" selected`)}</select>
        `;
      }
      return `
        <div class="admin-form-row qf-objective">
          <span class="admin-form-coords">${obj.kind}</span>
          <label>Step <input type="number" class="qf-obj-stage" data-idx="${i}" min="1" value="${objectiveStage(obj)}"></label>
          ${body}
          <button class="admin-btn admin-btn-sm admin-btn-danger qf-remove-objective" data-idx="${i}" type="button">×</button>
        </div>
      `;
    }).join('');

    const steps = questStageCount(w);
    const stageTextRows = steps <= 1 ? '' : Array.from({ length: steps }, (_, i) => `
      <label>Step ${i + 1} text
        <input type="text" class="qf-stage-text" data-idx="${i}" value="${escapeHtml(w.stageTexts?.[i] ?? '')}" placeholder="(shown in the Quest Log under this step)">
      </label>`).join('');

    const rewardRows = w.rewards.map((r, i) => {
      let body = '';
      if (r.kind === 'xp') {
        body = `<label>XP <input type="number" class="qf-rwd-amount" data-idx="${i}" min="0" value="${r.amount}"></label>`;
      } else if (r.kind === 'gold') {
        body = `<label>Gold <input type="number" class="qf-rwd-amount" data-idx="${i}" min="0" value="${r.amount}"></label>`;
      } else if (r.kind === 'recipe') {
        const options = Object.values(content.recipes ?? {})
          .filter(recipe => recipe.mustLearn || recipe.id === r.recipeId)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(recipe => `<option value="${escapeHtml(recipe.id)}" ${recipe.id === r.recipeId ? 'selected' : ''}>${escapeHtml(recipe.name)}</option>`).join('');
        body = `<select class="qf-rwd-recipe" data-idx="${i}"><option value="">(recipe that must be learned…)</option>${options}</select>`;
      } else if (r.kind === 'reputation') {
        body = `
          <select class="qf-rwd-faction" data-idx="${i}" aria-label="Faction">${targetOptions(factionTargets(content.factions), r.factionId)}</select>
          <label>Standing <input type="number" class="qf-rwd-standing" data-idx="${i}" step="1" value="${r.amount}"></label>
        `;
      } else {
        body = `
          <select class="qf-rwd-item" data-idx="${i}"><option value="">(item…)</option>${itemOpts.replace(`value="${r.itemId}"`, `value="${r.itemId}" selected`)}</select>
          <label>Qty <input type="number" class="qf-rwd-qty" data-idx="${i}" min="1" value="${r.quantity}"></label>
        `;
      }
      return `
        <div class="admin-form-row">
          <span class="admin-form-coords">${r.kind}</span>
          ${body}
          <button class="admin-btn admin-btn-sm admin-btn-danger qf-remove-reward" data-idx="${i}" type="button">×</button>
        </div>
      `;
    }).join('');

    const canGate = w.requiredReputation !== undefined || Object.keys(content.factions ?? {}).length > 0;
    const prereqIds = new Set(w.prerequisiteQuestIds ?? []);
    const prereqHtml = Object.values(content.quests ?? {})
      .filter(q => q.id !== w.id)
      .map(q => `
        <label class="admin-checkbox">
          <input type="checkbox" class="qf-prereq" value="${escapeHtml(q.id)}" ${prereqIds.has(q.id) ? 'checked' : ''}>
          ${escapeHtml(q.name)}
        </label>
      `).join('');

    root.innerHTML = `
      <div id="quest-form-body">
        <div class="admin-form-grid">
          <label>Name <input type="text" id="qf-name" value="${escapeHtml(w.name)}"></label>
          <label>Scope
            <select id="qf-scope">
              <option value="party_shared" ${w.scope === 'party_shared' ? 'selected' : ''}>Party shared</option>
              <option value="solo" ${w.scope === 'solo' ? 'selected' : ''}>Solo</option>
            </select>
          </label>
          <label>Required Level <input type="number" id="qf-required-level" min="1" value="${w.requiredLevel ?? ''}" placeholder="(any)"></label>
          <label>Repeat
            <select id="qf-repeat">
              <option value="once" ${(w.repeat ?? 'once') === 'once' ? 'selected' : ''}>Once</option>
              <option value="weekly" ${w.repeat === 'weekly' ? 'selected' : ''}>Weekly</option>
            </select>
          </label>
          ${canGate ? `<label>Needs standing <select id="qf-required-reputation">${gateOptions(content.factions, w.requiredReputation)}</select></label>` : ''}
          <label>Level limit <input type="number" id="qf-level-cap" min="2" value="${w.levelCap ?? ''}" placeholder="(none)"></label>
          <label class="admin-checkbox"><input type="checkbox" id="qf-ends-tutorial" ${w.endsTutorial ? 'checked' : ''}> Finishing this quest ends the tutorial</label>
        </div>
        <div class="admin-form-hint">Ends the tutorial: a friend who came by an invite link joins their friend's party once they turn this quest in, and players can invite friends from then on. Players who never turned it in can't invite until they do, whatever their level, so pick a quest established players have done. Analytics counts it as finishing the tutorial too, unless staff chose another quest there; moving the mark dates that step again for everyone. Tick it on one quest at most.</div>
        <div class="admin-form-hint">Level limit: players gain no XP once they reach this level, until they turn this quest in. Use it on a main-story quest they can finish before that level.</div>
        ${canGate ? '<div class="admin-form-hint">Needs standing: players can take the quest only while a faction thinks well enough of them. Not for the main story, a quest with a level limit, the one that ends the tutorial, one that a room or door asks for, or any quest those wait for.</div>' : ''}
        <label>Description
          <textarea id="qf-description" rows="3">${escapeHtml(w.description)}</textarea>
        </label>
        <label>Completion Text (NPC says this when you turn in)
          <textarea id="qf-completion-text" rows="2" placeholder="Wow, you did it! Take this as thanks.">${escapeHtml(w.completionText ?? '')}</textarea>
        </label>
        <fieldset class="admin-form-fieldset">
          <legend>Objectives</legend>
          ${objectiveRows || '<div class="admin-form-hint">No objectives yet.</div>'}
          <div class="admin-form-row">
            <button class="admin-btn admin-btn-sm qf-add-objective" data-kind="kill" type="button">+ Kill</button>
            <button class="admin-btn admin-btn-sm qf-add-objective" data-kind="hunt" type="button">+ Hunt</button>
            <button class="admin-btn admin-btn-sm qf-add-objective" data-kind="clear" type="button">+ Clear dungeon</button>
            <button class="admin-btn admin-btn-sm qf-add-objective" data-kind="collect" type="button">+ Collect</button>
            <button class="admin-btn admin-btn-sm qf-add-objective" data-kind="visit" type="button">+ Visit</button>
            <button class="admin-btn admin-btn-sm qf-add-objective" data-kind="open" type="button">+ Open a screen</button>
          </div>
          <div class="admin-form-hint">A step opens once every earlier step is done. Open a screen counts only when the player opens it themselves, so it never finishes while they are away. A hunt counts kills that pass every filter set; it needs at least one. Party rules: kills count only in a fight with that many players, or with no hired fighter.</div>
          ${stageTextRows}
        </fieldset>
        <fieldset class="admin-form-fieldset">
          <legend>Rewards</legend>
          ${rewardRows || '<div class="admin-form-hint">No rewards yet.</div>'}
          <div class="admin-form-row">
            <button class="admin-btn admin-btn-sm qf-add-reward" data-kind="xp" type="button">+ XP</button>
            <button class="admin-btn admin-btn-sm qf-add-reward" data-kind="gold" type="button">+ Gold</button>
            <button class="admin-btn admin-btn-sm qf-add-reward" data-kind="item" type="button">+ Item</button>
            <button class="admin-btn admin-btn-sm qf-add-reward" data-kind="recipe" type="button">+ Recipe</button>
            <button class="admin-btn admin-btn-sm qf-add-reward" data-kind="reputation" type="button">+ Standing</button>
          </div>
        </fieldset>
        <fieldset class="admin-form-fieldset">
          <legend>Prerequisite Quests</legend>
          ${prereqHtml || '<div class="admin-form-hint">(no other quests yet)</div>'}
        </fieldset>
        <div class="admin-modal-actions">
          <button class="admin-btn" id="qf-save" type="button">Save</button>
          <button class="admin-btn admin-btn-secondary" id="qf-cancel" type="button">Cancel</button>
        </div>
      </div>
    `;
  }

  private addObjective(kind: QuestObjective['kind'], root: HTMLElement, ctx: AdminContext): void {
    if (!this.working) return;
    if (kind === 'kill') this.working.objectives.push({ kind: 'kill', monsterId: '', count: 1 });
    else if (kind === 'hunt') this.working.objectives.push({ kind: 'hunt', count: 1 });
    else if (kind === 'clear') this.working.objectives.push({ kind: 'clear', dungeonId: '', count: 1 });
    else if (kind === 'collect') this.working.objectives.push({ kind: 'collect', itemId: '', count: 1 });
    else if (kind === 'open') this.working.objectives.push({ kind: 'open', screen: 'help' });
    else this.working.objectives.push({ kind: 'visit', tileId: '' });
    this.renderForm(root, ctx);
  }

  private addReward(kind: QuestReward['kind'], root: HTMLElement, ctx: AdminContext): void {
    if (!this.working) return;
    if (kind === 'xp') this.working.rewards.push({ kind: 'xp', amount: 100 });
    else if (kind === 'gold') this.working.rewards.push({ kind: 'gold', amount: 50 });
    else if (kind === 'recipe') this.working.rewards.push({ kind: 'recipe', recipeId: '' });
    else if (kind === 'reputation') this.working.rewards.push({ kind: 'reputation', factionId: '', amount: 100 });
    else this.working.rewards.push({ kind: 'item', itemId: '', quantity: 1 });
    this.renderForm(root, ctx);
  }

  /** Changes that add or remove form rows. Returns whether the form must be redrawn. */
  private handleStructureChange(e: Event): boolean {
    if (!this.working) return false;
    const target = e.target as HTMLInputElement | HTMLSelectElement;
    const obj = this.working.objectives[parseInt(target.dataset.idx ?? '-1', 10)];
    if (target.classList.contains('qf-obj-stage')) return true;
    if (!target.classList.contains('qf-hunt-add') || obj?.kind !== 'hunt' || !target.value) return false;
    obj.monsterIds = [...new Set([...(obj.monsterIds ?? []), target.value])];
    return true;
  }

  private handleFieldInput(e: Event): void {
    if (!this.working) return;
    const target = e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

    if (target.id === 'qf-name') this.working.name = target.value;
    else if (target.id === 'qf-description') this.working.description = target.value;
    else if (target.id === 'qf-completion-text') this.working.completionText = target.value || undefined;
    else if (target.id === 'qf-scope') this.working.scope = target.value as QuestScope;
    else if (target.id === 'qf-repeat') this.working.repeat = target.value as QuestRepeat;
    else if (target.id === 'qf-required-level') {
      const v = parseInt(target.value, 10);
      this.working.requiredLevel = isNaN(v) || v <= 0 ? undefined : v;
    } else if (target.id === 'qf-required-reputation') {
      this.working.requiredReputation = readGate(target.value);
    } else if (target.id === 'qf-level-cap') {
      const v = parseInt(target.value, 10);
      this.working.levelCap = isNaN(v) || v <= 0 ? undefined : v;
    } else if (target.id === 'qf-ends-tutorial') {
      this.working.endsTutorial = (target as HTMLInputElement).checked || undefined;
    } else if (target.classList.contains('qf-obj-screen')) {
      const obj = this.working.objectives[parseInt(target.dataset.idx ?? '-1', 10)];
      if (obj?.kind === 'open' && isQuestScreen(target.value)) obj.screen = target.value;
    } else if (target.classList.contains('qf-prereq')) {
      const checkbox = target as HTMLInputElement;
      const ids = new Set(this.working.prerequisiteQuestIds ?? []);
      if (checkbox.checked) ids.add(checkbox.value);
      else ids.delete(checkbox.value);
      this.working.prerequisiteQuestIds = ids.size > 0 ? Array.from(ids) : undefined;
    } else if (target.classList.contains('qf-obj-monster')) {
      const idx = parseInt(target.dataset.idx ?? '-1', 10);
      const obj = this.working.objectives[idx];
      if (obj?.kind === 'kill') obj.monsterId = target.value;
    } else if (target.classList.contains('qf-obj-item')) {
      const idx = parseInt(target.dataset.idx ?? '-1', 10);
      const obj = this.working.objectives[idx];
      if (obj?.kind === 'collect') obj.itemId = target.value;
    } else if (target.classList.contains('qf-obj-tile')) {
      const idx = parseInt(target.dataset.idx ?? '-1', 10);
      const obj = this.working.objectives[idx];
      if (obj?.kind === 'visit') obj.tileId = target.value;
    } else if (target.classList.contains('qf-obj-count')) {
      const idx = parseInt(target.dataset.idx ?? '-1', 10);
      const obj = this.working.objectives[idx];
      if (obj && obj.kind !== 'visit' && obj.kind !== 'open') obj.count = Math.max(1, parseInt(target.value, 10) || 1);
    } else if (target.classList.contains('qf-obj-stage')) {
      const obj = this.working.objectives[parseInt(target.dataset.idx ?? '-1', 10)];
      const stage = Math.max(1, parseInt(target.value, 10) || 1);
      if (obj) obj.stage = stage > 1 ? stage : undefined;
    } else if (target.classList.contains('qf-stage-text')) {
      const texts = [...(this.working.stageTexts ?? [])];
      texts[parseInt(target.dataset.idx ?? '0', 10)] = target.value;
      this.working.stageTexts = texts;
    } else if (target.classList.contains('qf-obj-dungeon')) {
      const obj = this.working.objectives[parseInt(target.dataset.idx ?? '-1', 10)];
      if (obj?.kind === 'clear') obj.dungeonId = target.value;
    } else if (target.classList.contains('qf-hunt-tier')) {
      const obj = this.working.objectives[parseInt(target.dataset.idx ?? '-1', 10)];
      if (obj?.kind === 'hunt') obj.tier = (target.value || undefined) as MonsterTier | undefined;
    } else if (target.classList.contains('qf-hunt-zone')) {
      const obj = this.working.objectives[parseInt(target.dataset.idx ?? '-1', 10)];
      if (obj?.kind === 'hunt') obj.zoneId = target.value || undefined;
    } else if (target.classList.contains('qf-party-min') || target.classList.contains('qf-party-nohires')) {
      const obj = this.working.objectives[parseInt(target.dataset.idx ?? '-1', 10)];
      if (obj?.kind !== 'kill' && obj?.kind !== 'hunt') return;
      const rule: QuestPartyRule = { ...obj.party };
      if (target.classList.contains('qf-party-min')) {
        const min = Math.min(MAX_PARTY_SIZE, parseInt(target.value, 10) || 0);
        rule.minPlayers = min > 1 ? min : undefined;
      } else {
        rule.noHires = (target as HTMLInputElement).checked || undefined;
      }
      obj.party = rule.minPlayers || rule.noHires ? rule : undefined;
    } else if (target.classList.contains('qf-rwd-amount')) {
      const idx = parseInt(target.dataset.idx ?? '-1', 10);
      const r = this.working.rewards[idx];
      if (r && (r.kind === 'xp' || r.kind === 'gold')) r.amount = Math.max(0, parseInt(target.value, 10) || 0);
    } else if (target.classList.contains('qf-rwd-item')) {
      const idx = parseInt(target.dataset.idx ?? '-1', 10);
      const r = this.working.rewards[idx];
      if (r?.kind === 'item') r.itemId = target.value;
    } else if (target.classList.contains('qf-rwd-recipe')) {
      const r = this.working.rewards[parseInt(target.dataset.idx ?? '-1', 10)];
      if (r?.kind === 'recipe') r.recipeId = target.value;
    } else if (target.classList.contains('qf-rwd-faction')) {
      const r = this.working.rewards[parseInt(target.dataset.idx ?? '-1', 10)];
      if (r?.kind === 'reputation') r.factionId = target.value;
    } else if (target.classList.contains('qf-rwd-standing')) {
      const r = this.working.rewards[parseInt(target.dataset.idx ?? '-1', 10)];
      if (r?.kind === 'reputation') r.amount = Number(target.value);
    } else if (target.classList.contains('qf-rwd-qty')) {
      const idx = parseInt(target.dataset.idx ?? '-1', 10);
      const r = this.working.rewards[idx];
      if (r?.kind === 'item') r.quantity = Math.max(1, parseInt(target.value, 10) || 1);
    }
  }

  private async saveForm(ctx: AdminContext, close: () => void): Promise<void> {
    const w = this.working;
    if (!w) return;
    if (!w.name.trim()) { alert('Name is required.'); return; }
    if (w.objectives.length === 0) { alert('At least one objective is required.'); return; }
    for (const o of w.objectives) {
      if (o.kind === 'kill' && !o.monsterId) { alert('Each kill objective needs a monster.'); return; }
      if (o.kind === 'collect' && !o.itemId) { alert('Each collect objective needs an item.'); return; }
      if (o.kind === 'visit' && !o.tileId) { alert('Each visit objective needs a room.'); return; }
      if (o.kind === 'clear' && !o.dungeonId) { alert('Each clear objective needs a dungeon.'); return; }
      if (o.kind === 'hunt' && !o.monsterIds?.length && !o.tier && !o.zoneId) { alert('Each hunt objective needs a monster, a tier or a zone.'); return; }
    }
    const steps = questStageCount(w);
    for (let step = 1; step <= steps; step++) {
      if (!w.objectives.some(o => objectiveStage(o) === step)) { alert(`Step ${step} has no objective. Number the steps 1, 2, 3 without gaps.`); return; }
    }
    const stageTexts = steps > 1 ? Array.from({ length: steps }, (_, i) => w.stageTexts?.[i]?.trim() ?? '') : [];
    w.stageTexts = stageTexts.some(Boolean) ? stageTexts : undefined;
    for (const r of w.rewards) {
      if (r.kind === 'item' && !r.itemId) { alert('Each item reward needs an item.'); return; }
      if (r.kind === 'recipe' && !r.recipeId) { alert('Each recipe reward needs a recipe.'); return; }
      if (r.kind === 'reputation' && !r.factionId) { alert('Each standing reward needs a faction.'); return; }
      if (r.kind === 'reputation' && (!Number.isInteger(r.amount) || r.amount === 0)) { alert('Standing must be a whole number, and not 0.'); return; }
    }
    const id = w.id || crypto.randomUUID();
    const payload: QuestDefinition = { ...w, id };

    try {
      const data = await putAdmin<{ quests: Record<string, QuestDefinition> }>(
        `/api/admin/quests/${encodeURIComponent(id)}${ctx.versionQueryParam()}`, payload);
      ctx.patchVersionContent({ quests: data.quests });
      close();
      this.working = null;
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }

  private async deleteQuest(ctx: AdminContext, id: string): Promise<void> {
    const quest = (ctx.getDisplayContent()?.quests ?? {})[id];
    if (!quest) return;
    if (!confirm(`Delete quest "${quest.name}"?`)) return;
    try {
      const data = await deleteAdmin<{ quests: Record<string, QuestDefinition> }>(
        `/api/admin/quests/${encodeURIComponent(id)}${ctx.versionQueryParam()}`);
      ctx.patchVersionContent({ quests: data.quests });
      ctx.rerenderTab();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Network error');
    }
  }
}

function objectiveSummaryText(o: QuestObjective): string {
  if (o.kind === 'kill') return `kill ${o.count}× ${o.monsterId}${partyRuleSummary(o.party)}`;
  if (o.kind === 'collect') return `collect ${o.count}× ${o.itemId}`;
  if (o.kind === 'clear') return `clear ${o.count}× ${o.dungeonId}`;
  if (o.kind === 'visit') return `visit ${o.tileId}`;
  if (o.kind === 'open') return `open ${o.screen}`;
  const filters = [o.monsterIds?.join('|'), o.tier, o.zoneId ? `in ${o.zoneId}` : ''].filter(Boolean).join(' ');
  return `hunt ${o.count}× ${filters}${partyRuleSummary(o.party)}`;
}

function partyRuleSummary(rule: QuestPartyRule | undefined): string {
  const parts = [rule?.minPlayers ? `${rule.minPlayers}+ players` : '', rule?.noHires ? 'no hires' : ''].filter(Boolean);
  return parts.length > 0 ? ` [${parts.join(', ')}]` : '';
}

function partyRuleFields(rule: QuestPartyRule | undefined, idx: number): string {
  return `
    <label>Min players <input type="number" class="qf-party-min" data-idx="${idx}" min="1" max="${MAX_PARTY_SIZE}" value="${rule?.minPlayers ?? ''}" placeholder="(any)"></label>
    <label class="admin-checkbox"><input type="checkbox" class="qf-party-nohires" data-idx="${idx}" ${rule?.noHires ? 'checked' : ''}> No hires</label>
  `;
}
