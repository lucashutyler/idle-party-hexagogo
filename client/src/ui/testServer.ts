import type { ServerInfo } from '@idle-party-rpg/shared';
import { t } from '../i18n';
import { shareHeight } from './shareHeight';

const DISMISSED_KEY = 'testServerNoticeHidden';
const TITLE_MARK = '[Test] ';

export async function loadServerInfo(): Promise<ServerInfo | null> {
  try {
    const res = await fetch('/api/server-info');
    return res.ok ? await res.json() as ServerInfo : null;
  } catch {
    return null;
  }
}

export function markTestTitle(): void {
  if (!document.title.startsWith(TITLE_MARK)) document.title = TITLE_MARK + document.title;
}

/** Marks the page title and shows the notice until it is hidden for this browser tab's session. */
export function showTestServer(host: HTMLElement = document.body): void {
  markTestTitle();
  if (sessionStorage.getItem(DISMISSED_KEY) || host.querySelector('.test-server-bar')) return;

  const bar = document.createElement('div');
  bar.className = 'test-server-bar';
  bar.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = t('testServer.notice');
  const hide = document.createElement('button');
  hide.type = 'button';
  hide.textContent = '✕';
  hide.setAttribute('aria-label', t('testServer.dismiss'));
  hide.addEventListener('click', () => {
    sessionStorage.setItem(DISMISSED_KEY, '1');
    stopSharing();
    bar.remove();
    delete document.documentElement.dataset.testServer;
  });
  bar.append(text, hide);
  document.documentElement.dataset.testServer = '';
  host.append(bar);
  const stopSharing = shareHeight(bar, '--test-server-height');
}
