import { escapeHtml } from './ItemIcon';
import { confirmDialog } from './ConfirmDialog';
import { deferWhilePressed, setHtml } from './render';

const ROUTE = '/api/notifications/discord';
const NO_ANSWER = 'Could not reach the server. Try again.';

type DiscordProblem = 'refused' | 'no_shared_server' | 'untested';

/** `configured` is false on a server without Discord, and until the server has said otherwise. A link can remain from before Discord was switched off. */
export interface DiscordStatus {
  configured: boolean;
  inviteUrl?: string;
  link: { name: string; problem?: DiscordProblem } | null;
}

export const NO_DISCORD: DiscordStatus = { configured: false, link: null };

interface Note {
  text: string;
  isError?: boolean;
}

// Not cached: linking happens on another page, and Discord can refuse a message at any time.
async function fetchStatus(): Promise<DiscordStatus | null> {
  try {
    const res = await fetch(ROUTE, { credentials: 'include' });
    return res.ok ? await res.json() as DiscordStatus : null;
  } catch {
    return null;
  }
}

async function post<T extends object>(action: string): Promise<T & { error?: string }> {
  try {
    const res = await fetch(`${ROUTE}/${action}`, { method: 'POST', credentials: 'include' });
    const answer = await res.json() as T & { error?: string };
    return res.ok ? answer : { ...answer, error: answer.error ?? 'That didn\'t work. Try again.' };
  } catch {
    return { error: NO_ANSWER } as T & { error?: string };
  }
}

function buttonHtml(action: string, label: string): string {
  return `<button type="button" class="pixel-btn notif-discord-btn" data-discord="${action}">${label}</button>`;
}

function linkHtml({ configured, inviteUrl, link }: DiscordStatus): string {
  if (!configured) {
    const off = '<p>Discord is off on this server, so nothing is sent there.';
    return link ? `${off} You are still linked to <strong>${escapeHtml(link.name)}</strong>.</p><div class="notif-discord-actions">${buttonHtml('unlink', 'Unlink')}</div>` : `${off}</p>`;
  }
  if (!link) {
    return `<p>Get notifications as Discord messages.</p><div class="notif-discord-actions">${buttonHtml('start', 'Link Discord')}</div>`;
  }
  const name = `<strong>${escapeHtml(link.name)}</strong>`;
  const unlink = buttonHtml('unlink', 'Unlink');
  if (!link.problem) {
    return `<p>Linked to ${name}. Choose what to send in the Discord column below.</p><div class="notif-discord-actions">${buttonHtml('test', 'Send a test')}${unlink}</div>`;
  }
  if (link.problem === 'untested') {
    return `<p>Linked to ${name}, but no message has got through yet.</p><div class="notif-discord-actions">${buttonHtml('test', 'Try again')}${unlink}</div>`;
  }
  const join = inviteUrl ? `<a class="pixel-btn notif-discord-btn" href="${escapeHtml(inviteUrl)}" target="_blank" rel="noopener noreferrer">Join our server</a>` : '';
  const advice = inviteUrl ? 'Join our Discord server, allow direct messages from it, then try again.' : 'Allow direct messages in Discord\'s privacy settings, then try again.';
  return `<p>Discord won't let us message ${name}. ${advice}</p><div class="notif-discord-actions">${join}${buttonHtml('test', 'Try again')}${unlink}</div>`;
}

/** The Discord box over the channel grid. It stays hidden on a server without Discord unless a link is left to remove, and calls `onStatus` whenever the link changes. */
export function renderDiscordSettings(container: HTMLElement, onStatus: (status: DiscordStatus) => void): void {
  let status = NO_DISCORD;
  let note: Note | null = null;
  let busy = false;
  container.hidden = true;
  container.innerHTML = '<h2 class="notif-digest-title" tabindex="-1">Discord</h2><div class="notif-discord-link"></div><p class="notif-discord-note" role="status"></p>';
  const body = container.querySelector<HTMLElement>('.notif-discord-link')!;
  const noteEl = container.querySelector<HTMLElement>('.notif-discord-note')!;

  const paint = (): void => deferWhilePressed(container, () => {
    const hadFocus = body.contains(document.activeElement);
    container.hidden = !status.configured && !status.link && !note;
    setHtml(body, linkHtml(status));
    if (hadFocus && !body.contains(document.activeElement)) {
      (body.querySelector<HTMLElement>('.notif-discord-btn') ?? container.querySelector('h2')!).focus({ preventScroll: true });
    }
    // Not disabled, which would drop the keyboard's place: `act` ignores a second press.
    container.setAttribute('aria-busy', String(busy));
    noteEl.textContent = note?.text ?? '';
    noteEl.classList.toggle('notif-discord-error', note?.isError === true);
  });

  const refresh = async (): Promise<void> => {
    const next = await fetchStatus();
    if (!next || !container.isConnected) return;
    const changed = JSON.stringify(next) !== JSON.stringify(status);
    status = next;
    paint();
    if (changed) onStatus(status);
  };

  const act = async (doing: string, work: () => Promise<Note>): Promise<void> => {
    if (busy) return;
    busy = true;
    note = { text: doing };
    paint();
    note = await work();
    busy = false;
    await refresh();
    paint();
  };

  const actions: Readonly<Record<string, () => Promise<void>>> = {
    start: () => act('Opening Discord...', async () => {
      const { url, error } = await post<{ url?: string }>('start');
      if (!url) return { text: error ?? NO_ANSWER, isError: true };
      window.location.assign(url);
      return { text: 'Opening Discord...' };
    }),
    test: () => act('Sending a message...', async () => {
      const { error } = await post('test');
      return error ? { text: error, isError: true } : { text: 'Sent. Look at your Discord messages.' };
    }),
    unlink: async () => {
      const agreed = await confirmDialog({
        title: 'Unlink Discord?',
        body: 'We forget your Discord account and send nothing more there. Messages you already got stay in Discord.',
        confirmLabel: 'Unlink',
        danger: true,
      });
      if (agreed) await act('Unlinking...', async () => {
        const { error } = await post('unlink');
        return error ? { text: error, isError: true } : { text: 'Unlinked.' };
      });
    },
  };
  body.addEventListener('click', event => {
    const action = (event.target as Element).closest<HTMLElement>('[data-discord]')?.dataset.discord;
    if (action) void actions[action]();
  });

  const onReturn = (): void => {
    if (!container.isConnected) {
      document.removeEventListener('visibilitychange', onReturn);
      return;
    }
    if (document.visibilityState === 'visible' && !busy) void refresh();
  };
  document.addEventListener('visibilitychange', onReturn);
  void refresh();
}
