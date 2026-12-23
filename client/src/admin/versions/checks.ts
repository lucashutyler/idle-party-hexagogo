import { GAME_RULES_KEYS, GAME_RULES_SECTIONS } from '@idle-party-rpg/shared';
import type { AdminContext } from '../AdminContext';
import { escapeHtml } from '../api';
import { openModal } from '../components/Modal';
import type { ContentData } from '../types';
import { fetchChecks, removeBrokenLinks } from './versionApi';
import type { ContentChecks, ContentSection } from './versionApi';

const PROBLEMS_SHOWN = 200;
const IDS_SHOWN = 60;

/** The entry's name when the version on screen is the one being checked, else its id. */
function entryName(content: ContentData | null, type: ContentSection, id: string): string {
  if (type === 'rooms') {
    const room = content?.world.tiles.find(t => t.id === id);
    return room ? `${room.name} (${room.col}, ${room.row})` : id;
  }
  if (type === 'maps' || type === 'mapScenery') return content?.world.maps.find(m => m.id === id)?.name ?? id;
  if (type === 'world') return 'World settings';
  if (type === 'gameRules') {
    const section = GAME_RULES_KEYS.find(key => key === id);
    return section ? GAME_RULES_SECTIONS[section].label : content?.gameRules.guildLevels?.perks.find(p => p.id === id)?.name ?? 'Game rules';
  }
  if (type === 'guildWar') return 'Guild war settings';
  const list = content?.[type] as Record<string, { name?: string; displayName?: string }> | undefined;
  const entry = list?.[id];
  return entry?.name || entry?.displayName || id;
}

export function checksHtml(checks: ContentChecks, content: ContentData | null, canFix: boolean): string {
  const { problems, advice, labels } = checks;
  const link = (type: ContentSection, id: string, text: string) =>
    `<button type="button" class="version-check-link" data-type="${type}" data-id="${escapeHtml(id)}">${escapeHtml(text)}</button>`;
  const fixable = problems.filter(p => p.fixable).length;

  const problemRows = problems.slice(0, PROBLEMS_SHOWN).map(p => `
    <li>
      <span class="admin-pill">${escapeHtml(labels[p.type] ?? p.type)}</span>
      ${link(p.type, p.id, entryName(content, p.type, p.id))}
      <div>${escapeHtml(p.message)}</div>
      ${p.fixable && canFix ? `<button type="button" class="admin-btn admin-btn-sm version-check-fix" data-type="${p.type}" data-id="${escapeHtml(p.id)}">Remove this entry's broken links</button>` : ''}
    </li>`).join('');
  const hidden = problems.length - PROBLEMS_SHOWN;

  const adviceRows = advice.map(a => `
    <details>
      <summary>${escapeHtml(a.title)} <span class="admin-muted">${a.ids.length}</span></summary>
      <div class="version-check-ids">
        ${a.ids.slice(0, IDS_SHOWN).map(id => link(a.type, id, entryName(content, a.type, id))).join('')}
        ${a.ids.length > IDS_SHOWN ? `<span class="admin-muted">and ${a.ids.length - IDS_SHOWN} more</span>` : ''}
      </div>
    </details>`).join('');

  return `
    <h4>Must fix before publishing (${problems.length})</h4>
    ${problems.length === 0 ? '<p class="admin-muted">Nothing. This version can be published.</p>' : ''}
    ${fixable > 0 && canFix ? `
      <p><button type="button" class="admin-btn" id="version-fix-all">Remove all ${fixable} broken link${fixable === 1 ? '' : 's'}</button>
      <span class="admin-form-hint">Drops links to things that no longer exist: drops, stock, doors, rewards and the like. Locks and quest steps are left for you.</span></p>` : ''}
    <ul class="version-check-problems">${problemRows}</ul>
    ${hidden > 0 ? `<p class="admin-muted">And ${hidden} more.</p>` : ''}
    <h4>Worth a look (${advice.length})</h4>
    <p class="admin-form-hint">These never stop a publish or a deploy.</p>
    ${adviceRows || '<p class="admin-muted">Nothing.</p>'}`;
}

/** The window listing what is wrong with a version and what looks forgotten. `reason` says why it opened by itself. */
export function openChecks(ctx: AdminContext, versionId: string, reason = ''): void {
  const version = ctx.versions.find(v => v.id === versionId);
  const canFix = version?.status === 'draft';
  const modal = openModal({
    title: `Check "${escapeHtml(version?.name ?? '')}"`,
    width: '760px',
    bodyHtml: `${reason ? `<div class="admin-warn-box">${escapeHtml(reason)}</div>` : ''}
      <div id="version-check-status" class="admin-form-hint" role="status"></div><div id="version-checks"><p class="admin-muted">Checking…</p></div>`,
  });
  const root = modal.body.querySelector<HTMLElement>('#version-checks')!;
  const status = modal.body.querySelector<HTMLElement>('#version-check-status')!;

  const load = async (): Promise<void> => {
    try {
      const checks = await fetchChecks(versionId);
      root.innerHTML = checksHtml(checks, ctx.selectedVersionId === versionId ? ctx.getDisplayContent() : null, canFix);
    } catch {
      root.innerHTML = '<div class="admin-warn-box">Couldn\'t check this version. Try again.</div>';
    }
  };

  const fix = async (button: HTMLButtonElement, only: { type: ContentSection; id: string } | null): Promise<void> => {
    if (!only && !confirm('Remove every link that points at something missing from this draft?')) return;
    button.disabled = true;
    try {
      const removed = await removeBrokenLinks(versionId, only);
      status.textContent = `Removed ${removed} broken link${removed === 1 ? '' : 's'}.`;
      if (ctx.selectedVersionId === versionId) await ctx.selectVersion(versionId);
      await load();
    } catch (err) {
      button.disabled = false;
      status.textContent = err instanceof Error ? err.message : 'That did not work.';
    }
  };

  root.addEventListener('click', e => {
    const button = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!button) return;
    const entry = { type: button.dataset.type as ContentSection, id: button.dataset.id ?? '' };
    if (button.id === 'version-fix-all') void fix(button, null);
    else if (button.classList.contains('version-check-fix')) void fix(button, entry);
    else if (button.classList.contains('version-check-link')) {
      modal.close();
      void ctx.openEntry(entry.type, entry.id, versionId);
    }
  });
  void load();
}
