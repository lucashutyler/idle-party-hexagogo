import type { AdminContext } from '../AdminContext';
import { escapeHtml } from '../api';
import { openModal } from '../components/Modal';
import { changeSummaryHtml, openChanges } from './changes';
import { openChecks } from './checks';
import { formatWhen } from './schedule';
import { deployVersion, fetchDiff, fetchSchedule, publishVersion } from './versionApi';
import type { DeployOutcome, ScheduledDeploy } from './versionApi';

const WARNINGS_LISTED = 10;

const WORDS = {
  publish: { title: 'Publish', button: 'Publish', text: 'Publishing freezes this draft. It can\'t be edited afterwards, and it doesn\'t go live until it is deployed.' },
  deploy: { title: 'Deploy', button: 'Deploy now', text: 'This becomes the live game at once. Parties whose room is gone, locked or cut off go to the starting room.' },
};

/** What deploying `versionId` now does to the deploy already waiting. */
export function scheduleWarningHtml(waiting: ScheduledDeploy | undefined, versionId: string): string {
  if (!waiting) return '';
  const when = escapeHtml(formatWhen(waiting.runAt));
  return `<div class="admin-warn-box">${waiting.versionId === versionId
    ? `This version is already set to deploy at ${when}. If you deploy it now, that one won't run.`
    : `"${escapeHtml(waiting.versionName)}" is set to deploy at ${when}. If you deploy this now, that one will be refused, because the live version will have changed.`}</div>`;
}

export function deployedText({ relocated, warnings, backup }: DeployOutcome): string {
  const kept = backup ? `\n\nThe live game had changes that no version held. They are kept in the version "${backup.name}".` : '';
  const moved = `Deployed. ${relocated} ${relocated === 1 ? 'party was' : 'parties were'} moved to the starting room.${kept}`;
  if (warnings.length === 0) return moved;
  const more = warnings.length - WARNINGS_LISTED;
  return [moved, '', 'It is live, but these are now broken:', ...warnings.slice(0, WARNINGS_LISTED).map(text => `- ${text}`), ...(more > 0 ? [`And ${more} more.`] : [])].join('\n');
}

/** Shows what is about to change and asks once more. A refused publish opens the checks. */
export function openReview(ctx: AdminContext, versionId: string, action: 'publish' | 'deploy'): void {
  const version = ctx.versions.find(v => v.id === versionId);
  const words = WORDS[action];
  const modal = openModal({
    title: `${words.title} "${escapeHtml(version?.name ?? '')}"?`,
    width: '620px',
    bodyHtml: `
      <p>${words.text}</p>
      <div id="version-review-schedule"></div>
      <h4>What changes from the live game</h4>
      <div id="version-review-changes"><p class="admin-muted">Comparing…</p></div>
      <div id="version-review-status" role="status"></div>
      <div class="admin-modal-actions">
        <button type="button" class="admin-btn admin-btn-secondary" id="version-review-all">See every change</button>
        <button type="button" class="admin-btn admin-btn-primary" id="version-review-go">${words.button}</button>
      </div>`,
  });
  const find = <T extends HTMLElement>(id: string) => modal.body.querySelector<T>(`#${id}`)!;
  const go = find<HTMLButtonElement>('version-review-go');

  fetchDiff(versionId).then(
    sections => { find('version-review-changes').innerHTML = changeSummaryHtml(sections); },
    () => { find('version-review-changes').innerHTML = '<p class="admin-muted">Couldn\'t compare it with the live game.</p>'; },
  );
  if (action === 'deploy') {
    fetchSchedule().then(deploys => {
      find('version-review-schedule').innerHTML = scheduleWarningHtml(deploys.find(d => d.status === 'scheduled'), versionId);
    }, () => {});
  }

  find('version-review-all').addEventListener('click', () => { modal.close(); openChanges(ctx, versionId); });
  go.addEventListener('click', async () => {
    go.disabled = true;
    find('version-review-status').textContent = action === 'publish' ? 'Publishing…' : 'Deploying…';
    try {
      const deployed = action === 'deploy' ? await deployVersion(versionId) : null;
      if (!deployed) await publishVersion(versionId);
      modal.close();
      await ctx.refreshVersions();
      ctx.refreshStatusBar();
      ctx.rerenderTab();
      if (deployed) alert(deployedText(deployed));
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'That did not work.';
      if (action === 'publish') {
        modal.close();
        openChecks(ctx, versionId, reason);
        return;
      }
      go.disabled = false;
      find('version-review-status').innerHTML = `<div class="admin-warn-box">${escapeHtml(reason)}</div>`;
    }
  });
}
