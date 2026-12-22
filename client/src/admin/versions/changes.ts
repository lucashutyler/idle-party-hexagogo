import type { AdminContext } from '../AdminContext';
import { escapeHtml } from '../api';
import { openModal } from '../components/Modal';
import { fetchDiff } from './versionApi';
import type { EntryChange, FieldChange, SectionDiff } from './versionApi';

const ENTRIES_SHOWN = 100;
const MARKS: Record<EntryChange['change'], string> = { added: '+', removed: '−', changed: '~' };

function countsText({ added, removed, changed }: SectionDiff): string {
  return [
    added && `${added} added`,
    changed && `${changed} changed`,
    removed && `${removed} removed`,
  ].filter(Boolean).join(', ');
}

/** One line per kind of content, for the publish and deploy windows. */
export function changeSummaryHtml(sections: readonly SectionDiff[]): string {
  if (sections.length === 0) return '<p class="admin-muted">Nothing differs from what is live now.</p>';
  return `<ul class="version-change-summary">${sections.map(s => `<li><strong>${escapeHtml(s.label)}</strong>: ${countsText(s)}</li>`).join('')}</ul>`;
}

function fieldHtml({ field, before, after }: FieldChange): string {
  const side = (text: string | undefined, kind: 'before' | 'after') => text === undefined
    ? '<span class="admin-muted">not set</span>'
    : `<span class="version-diff-${kind}">${escapeHtml(text) || '<em>empty</em>'}</span>`;
  return `<li><code>${escapeHtml(field)}</code> ${side(before, 'before')} → ${side(after, 'after')}</li>`;
}

function entryHtml({ id, name, change, fields = [] }: EntryChange): string {
  const idText = name === id ? '' : ` <span class="admin-muted">${escapeHtml(id)}</span>`;
  return `
    <li class="version-diff-entry version-diff-${change}">
      <span class="version-diff-mark" aria-label="${change}">${MARKS[change]}</span>
      <div class="version-diff-body">${escapeHtml(name)}${idText}${fields.length > 0 ? `<ul>${fields.map(fieldHtml).join('')}</ul>` : ''}</div>
    </li>`;
}

export function changeListHtml(sections: readonly SectionDiff[]): string {
  if (sections.length === 0) return '<p class="admin-muted">No differences.</p>';
  return sections.map(section => {
    const more = section.entries.length - ENTRIES_SHOWN;
    return `
      <details class="version-diff-section"${sections.length === 1 ? ' open' : ''}>
        <summary>${escapeHtml(section.label)} <span class="admin-muted">${countsText(section)}</span></summary>
        <ul class="version-diff-entries">${section.entries.slice(0, ENTRIES_SHOWN).map(entryHtml).join('')}</ul>
        ${more > 0 ? `<p class="admin-muted">And ${more} more.</p>` : ''}
      </details>`;
  }).join('');
}

/** The window listing everything one version changes, against live or any other version. */
export function openChanges(ctx: AdminContext, versionId: string): void {
  const version = ctx.versions.find(v => v.id === versionId);
  const others = ctx.versions.filter(v => v.id !== versionId);
  const modal = openModal({
    title: `Changes in "${escapeHtml(version?.name ?? '')}"`,
    width: '860px',
    bodyHtml: `
      <label class="version-compare">Compared with
        <select id="version-compare">
          <option value="live">What is live now</option>
          ${others.map(v => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.name)}</option>`).join('')}
        </select>
      </label>
      <div id="version-changes" aria-live="polite"></div>`,
  });
  const select = modal.body.querySelector<HTMLSelectElement>('#version-compare')!;
  const list = modal.body.querySelector<HTMLElement>('#version-changes')!;
  let latest = 0;
  const load = async (): Promise<void> => {
    const request = ++latest;
    list.innerHTML = '<p class="admin-muted">Comparing…</p>';
    let html: string;
    try {
      html = changeListHtml(await fetchDiff(versionId, select.value));
    } catch {
      html = '<div class="admin-warn-box">Couldn\'t compare these versions. Try again.</div>';
    }
    if (request === latest) list.innerHTML = html;
  };
  select.addEventListener('change', () => void load());
  void load();
}
